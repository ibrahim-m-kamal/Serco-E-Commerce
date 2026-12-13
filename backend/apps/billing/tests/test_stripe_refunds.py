"""WP-F05-5 Task 4: Stripe Refunds, Reservation Safety, refund.updated Webhooks & PostgreSQL Concurrency."""
from __future__ import annotations

from collections.abc import Mapping
from datetime import timedelta
from decimal import Decimal
import hashlib
import hmac
import json
import threading
import time
from unittest.mock import MagicMock, patch

from django.db import connections, transaction
from django.test import TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.test import APITestCase
import stripe

from apps.accounts.models import (
    Account,
    AccountRole,
    AccountStatus,
    AdminPermission,
    AuditLog,
    CustomerProfile,
)
from apps.billing.models import (
    Payment,
    PaymentAttemptStatus,
    PaymentMethod,
    Refund,
    RefundStatus,
    StripeWebhookEvent,
    StripeWebhookEventStatus,
)
from apps.billing.services import process_refund, refund_remaining, request_refund
from apps.orders.models import OrderPaymentStatus, OrderStatus, SalesOrder
from common.exceptions import ToolHubDomainError

TEST_WEBHOOK_SECRET = "whsec_test_refund_signing_secret_98765"


def _sign_payload(payload_bytes: bytes, secret: str = TEST_WEBHOOK_SECRET) -> str:
    timestamp = int(time.time())
    signed = f"{timestamp}.".encode("utf-8") + payload_bytes
    sig = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    return f"t={timestamp},v1={sig}"


def _build_refund_updated_event(
    *,
    event_id: str,
    stripe_refund_id: str = "re_test_001",
    payment_intent: str = "pi_test_refund_001",
    amount: object = 50000,
    currency: str = "egp",
    status: str = "succeeded",
    refund_id: int | str | None = None,
    payment_id: int | str | None = None,
    order_number: str = "TH-ORD-2026-880001",
    livemode: object = False,
) -> dict[str, object]:
    metadata: dict[str, object] = {"order_number": order_number}
    if refund_id is not None:
        metadata["refund_id"] = str(refund_id)
    if payment_id is not None:
        metadata["payment_id"] = str(payment_id)
    return {
        "id": event_id,
        "object": "event",
        "type": "refund.updated",
        "livemode": livemode,
        "data": {
            "object": {
                "id": stripe_refund_id,
                "object": "refund",
                "payment_intent": payment_intent,
                "amount": amount,
                "currency": currency,
                "status": status,
                "metadata": metadata,
            }
        },
    }


def _make_stripe_refund_mock(
    *,
    refund_id: str = "re_test_001",
    payment_intent: str = "pi_test_refund_001",
    amount: object = 50000,
    currency: str = "egp",
    status: str = "succeeded",
    livemode: object = False,
    metadata: dict[str, object] | None = None,
) -> dict[str, object]:
    obj: dict[str, object] = {
        "id": refund_id,
        "object": "refund",
        "payment_intent": payment_intent,
        "amount": amount,
        "currency": currency,
        "status": status,
        "livemode": livemode,
    }
    if metadata is not None:
        obj["metadata"] = metadata
    return obj


@override_settings(
    STRIPE_SECRET_KEY="sk_test_refund_mock",
    STRIPE_WEBHOOK_SECRET=TEST_WEBHOOK_SECRET,
    STRIPE_PRIMARY_ACCOUNT_ID="acct_sandbox_primary",
    STRIPE_ALLOW_LIVEMODE=False,
)
class StripeRefundsAPITests(APITestCase):
    """Phases 1–3 unit & API tests for Stripe Refunds and refund.updated webhooks."""

    def setUp(self) -> None:
        self.superadmin = Account.objects.create_user(
            email="ref-superadmin@serco.eg",
            password="StrongPassword123!",
            first_name="Ref",
            last_name="SuperAdmin",
            role=AccountRole.ADMIN,
            is_staff=True,
            is_superuser=True,
            status=AccountStatus.ACTIVE,
        )
        self.admin = Account.objects.create_user(
            email="ref-admin@serco.eg",
            password="StrongPassword123!",
            first_name="Ref",
            last_name="Admin",
            role=AccountRole.ADMIN,
            is_staff=True,
            status=AccountStatus.ACTIVE,
        )
        AdminPermission.objects.create(
            account=self.admin,
            permission_code="refunds.process",
            effect="ALLOW",
            granted_by=self.superadmin,
        )
        AdminPermission.objects.create(
            account=self.admin,
            permission_code="orders.manage",
            effect="ALLOW",
            granted_by=self.superadmin,
        )

        self.customer = Account.objects.create_user(
            email="ref-buyer@serco.eg",
            password="StrongPassword123!",
            first_name="Ref",
            last_name="Buyer",
            role=AccountRole.CUSTOMER,
            status=AccountStatus.ACTIVE,
        )
        self.profile = CustomerProfile.objects.create(account=self.customer)
        now = timezone.now()
        self.order = SalesOrder.objects.create(
            order_number="TH-ORD-2026-880001",
            customer=self.profile,
            status=OrderStatus.CONFIRMED,
            payment_status=OrderPaymentStatus.PAID,
            currency="EGP",
            subtotal=Decimal("1000.00"),
            vat_rate=Decimal("0.0000"),
            vat_amount=Decimal("0.00"),
            shipping_fee=Decimal("0.00"),
            total=Decimal("1000.00"),
            ship_recipient_name="Ref Buyer",
            ship_phone="+201000000088",
            ship_line1="123 Industrial Rd",
            ship_city="Cairo",
            ship_governorate="Cairo",
            confirmed_at=now,
            stock_committed_at=now,
            confirmed_by=self.admin,
        )
        self.payment = Payment.objects.create(
            sales_order=self.order,
            method=PaymentMethod.STRIPE_CHECKOUT,
            status=PaymentAttemptStatus.COMPLETED,
            amount=Decimal("1000.00"),
            refunded_amount=Decimal("0.00"),
            currency="EGP",
            stripe_checkout_session_id="cs_test_ref_001",
            stripe_payment_intent_id="pi_test_refund_001",
            paid_at=now,
        )
        self.webhook_url = "/api/v1/webhooks/stripe/"

    def _mock_client(self, stripe_refund_return: object = None, side_effect: Exception | None = None) -> MagicMock:
        mock_client = MagicMock()
        mock_client.v1.accounts.retrieve_current.return_value = MagicMock(
            id="acct_sandbox_primary",
            livemode=False,
        )
        if side_effect is not None:
            mock_client.v1.refunds.create.side_effect = side_effect
        elif stripe_refund_return is not None:
            mock_client.v1.refunds.create.return_value = stripe_refund_return
        return mock_client

    def _post_webhook(self, payload: Mapping[str, object]):
        raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        return self.client.post(
            self.webhook_url,
            data=raw,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=_sign_payload(raw),
        )

    # --- Phase 1: Reservation, Quarantine, and refund_remaining() ---

    def test_phase1_reservations_quarantine_and_cancel_hook(self) -> None:
        self.client.force_authenticate(user=self.admin)

        # Create PENDING refund of 600 -> succeeds
        r1 = self.client.post(
            f"/api/v1/payments/{self.payment.pk}/refunds/",
            {"amount": "600.00", "reason": "Partial 1"},
            format="json",
        )
        self.assertEqual(r1.status_code, 201)

        # Second PENDING refund of 500 exceeds remaining 400 -> 409
        r2 = self.client.post(
            f"/api/v1/payments/{self.payment.pk}/refunds/",
            {"amount": "500.00", "reason": "Over-reserve"},
            format="json",
        )
        self.assertEqual(r2.status_code, 409)

        # Order cancellation refund_remaining() reserves only remaining unreserved 400 as PENDING
        with transaction.atomic():
            cancel_refunds = refund_remaining(self.order, actor=self.admin)
        self.assertEqual(len(cancel_refunds), 1)
        self.assertEqual(cancel_refunds[0]["amount"], "400.00")
        self.assertEqual(cancel_refunds[0]["status"], RefundStatus.PENDING)
        self.payment.refresh_from_db()
        self.assertEqual(self.payment.status, PaymentAttemptStatus.COMPLETED)
        self.assertEqual(self.payment.refunded_amount, Decimal("0.00"))

        # Repeated refund_remaining() is idempotent and does not double-reserve
        with transaction.atomic():
            cancel_refunds_2 = refund_remaining(self.order, actor=self.admin)
        self.assertEqual(len(cancel_refunds_2), 1)
        self.assertEqual(Refund.objects.filter(payment=self.payment).count(), 2)

        # Quarantined payment blocks API-067 and API-068
        self.payment.is_quarantined = True
        self.payment.quarantined_at = timezone.now()
        self.payment.quarantine_reason = "Test quarantine"
        self.payment.save(update_fields=["is_quarantined", "quarantined_at", "quarantine_reason"])

        r_q_create = self.client.post(
            f"/api/v1/payments/{self.payment.pk}/refunds/",
            {"amount": "10.00"},
            format="json",
        )
        self.assertEqual(r_q_create.status_code, 409)

        r_q_proc = self.client.post(
            f"/api/v1/refunds/{r1.json()['refund_number']}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(r_q_proc.status_code, 409)

    # --- Phase 2: Real Stripe Refund Execution via API-068 ---

    @patch("apps.billing.services.get_stripe_client")
    def test_phase2_stripe_refund_succeeded_partial_and_full(self, mock_get_client: MagicMock) -> None:
        self.client.force_authenticate(user=self.admin)

        # Partial refund 400.00
        ref1, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("400.00"), actor=self.admin)
        mock_get_client.return_value = self._mock_client(
            _make_stripe_refund_mock(
                refund_id="re_test_part_1",
                amount=40000,
                metadata={"refund_id": str(ref1.pk), "payment_id": str(self.payment.pk)},
            )
        )
        res1 = self.client.post(
            f"/api/v1/refunds/{ref1.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res1.status_code, 200)
        ref1.refresh_from_db()
        self.payment.refresh_from_db()
        self.order.refresh_from_db()
        self.assertEqual(ref1.status, RefundStatus.COMPLETED)
        self.assertEqual(ref1.stripe_refund_id, "re_test_part_1")
        self.assertEqual(self.payment.refunded_amount, Decimal("400.00"))
        self.assertEqual(self.payment.status, PaymentAttemptStatus.PARTIALLY_REFUNDED)
        self.assertEqual(self.order.payment_status, OrderPaymentStatus.PARTIALLY_REFUNDED)

        # Remaining refund 600.00 -> FULL REFUNDED
        ref2, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("600.00"), actor=self.admin)
        mock_get_client.return_value = self._mock_client(
            _make_stripe_refund_mock(
                refund_id="re_test_part_2",
                amount=60000,
                metadata={"refund_id": str(ref2.pk), "payment_id": str(self.payment.pk)},
            )
        )
        res2 = self.client.post(
            f"/api/v1/refunds/{ref2.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res2.status_code, 200)
        self.payment.refresh_from_db()
        self.order.refresh_from_db()
        self.assertEqual(self.payment.refunded_amount, Decimal("1000.00"))
        self.assertEqual(self.payment.status, PaymentAttemptStatus.REFUNDED)
        self.assertEqual(self.order.payment_status, OrderPaymentStatus.REFUNDED)

    @patch("apps.billing.services.get_stripe_client")
    def test_phase2_timeout_retry_in_flight_guard_and_23h_boundary(self, mock_get_client: MagicMock) -> None:
        self.client.force_authenticate(user=self.admin)
        ref, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("500.00"), actor=self.admin)

        # Ambiguous timeout -> stays PROCESSING with idempotency key
        mock_get_client.return_value = self._mock_client(
            side_effect=stripe.APIConnectionError("Network timeout")
        )
        res1 = self.client.post(
            f"/api/v1/refunds/{ref.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res1.status_code, 500)
        ref.refresh_from_db()
        self.assertEqual(ref.status, RefundStatus.PROCESSING)
        first_idem = ref.stripe_idempotency_key
        self.assertIsNotNone(first_idem)

        # Immediate duplicate click within 30s -> 409
        res_dup = self.client.post(
            f"/api/v1/refunds/{ref.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res_dup.status_code, 409)

        # After 31s (within 23h) -> retries with EXACT same idempotency key and succeeds
        Refund.objects.filter(pk=ref.pk).update(
            last_stripe_attempt_at=timezone.now() - timedelta(seconds=35)
        )
        client_ok = self._mock_client(
            _make_stripe_refund_mock(refund_id="re_test_retry_ok", amount=50000)
        )
        mock_get_client.return_value = client_ok
        res_retry = self.client.post(
            f"/api/v1/refunds/{ref.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res_retry.status_code, 200)
        _, call_kwargs = client_ok.v1.refunds.create.call_args
        self.assertEqual(call_kwargs["options"]["idempotency_key"], first_idem)

        # Separate refund exceeding 23h window -> RECONCILIATION_REQUIRED + quarantine
        ref_old, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("100.00"), actor=self.admin)
        Refund.objects.filter(pk=ref_old.pk).update(
            status=RefundStatus.PROCESSING,
            stripe_idempotency_key="ref-old-23h",
            first_stripe_request_at=timezone.now() - timedelta(hours=23, minutes=1),
            last_stripe_attempt_at=timezone.now() - timedelta(minutes=5),
            processed_by=self.admin,
        )
        res_23h = self.client.post(
            f"/api/v1/refunds/{ref_old.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res_23h.status_code, 409)
        ref_old.refresh_from_db()
        self.payment.refresh_from_db()
        self.assertEqual(ref_old.status, RefundStatus.RECONCILIATION_REQUIRED)
        self.assertTrue(self.payment.is_quarantined)

    @patch("apps.billing.services.get_stripe_client")
    def test_phase2_validation_failures_and_local_fail_reject(self, mock_get_client: MagicMock) -> None:
        self.client.force_authenticate(user=self.admin)

        # FAIL / REJECT never call Stripe
        ref_rej, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("100.00"), actor=self.admin)
        res_rej = self.client.post(
            f"/api/v1/refunds/{ref_rej.refund_number}/process/",
            {"decision": "REJECT", "failure_reason": "Policy rejected"},
            format="json",
        )
        self.assertEqual(res_rej.status_code, 200)
        mock_get_client.assert_not_called()

        # livemode=True quarantined
        ref_live, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("100.00"), actor=self.admin)
        mock_get_client.return_value = self._mock_client(
            _make_stripe_refund_mock(refund_id="re_live_bad", amount=10000, livemode=True)
        )
        res_live = self.client.post(
            f"/api/v1/refunds/{ref_live.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res_live.status_code, 500)
        ref_live.refresh_from_db()
        self.payment.refresh_from_db()
        self.assertEqual(ref_live.status, RefundStatus.RECONCILIATION_REQUIRED)
        self.assertTrue(self.payment.is_quarantined)

    # --- Phase 3: refund.updated Webhook Integration ---

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_phase3_refund_updated_webhook_lifecycle_and_contradictions(self, mock_get_client: MagicMock) -> None:
        mock_get_client.return_value = self._mock_client()

        # Early webhook succeeded completes PROCESSING refund (matched via metadata.refund_id)
        ref, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("500.00"), actor=self.admin)
        Refund.objects.filter(pk=ref.pk).update(
            status=RefundStatus.PROCESSING,
            processed_by=self.admin,
            processed_at=timezone.now(),
        )
        ev_ok = _build_refund_updated_event(
            event_id="evt_ref_ok_1",
            stripe_refund_id="re_test_wh_001",
            amount=50000,
            status="succeeded",
            refund_id=ref.pk,
            payment_id=self.payment.pk,
        )
        res_ok = self._post_webhook(ev_ok)
        self.assertEqual(res_ok.status_code, 200)
        ref.refresh_from_db()
        self.payment.refresh_from_db()
        self.assertEqual(ref.status, RefundStatus.COMPLETED)
        self.assertEqual(ref.stripe_refund_id, "re_test_wh_001")
        self.assertEqual(self.payment.refunded_amount, Decimal("500.00"))

        # Duplicate succeeded -> idempotent no-op
        res_dup = self._post_webhook(ev_ok)
        self.assertEqual(res_dup.status_code, 200)
        self.payment.refresh_from_db()
        self.assertEqual(self.payment.refunded_amount, Decimal("500.00"))

        # Late failed after COMPLETED -> quarantines payment & event, never downgrades
        ev_late_fail = _build_refund_updated_event(
            event_id="evt_ref_late_fail",
            stripe_refund_id="re_test_wh_001",
            amount=50000,
            status="failed",
            refund_id=ref.pk,
            payment_id=self.payment.pk,
        )
        res_lf = self._post_webhook(ev_late_fail)
        self.assertEqual(res_lf.status_code, 200)
        self.assertTrue(res_lf.json().get("quarantined"))
        ref.refresh_from_db()
        self.payment.refresh_from_db()
        self.assertEqual(ref.status, RefundStatus.COMPLETED)
        self.assertTrue(self.payment.is_quarantined)

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_phase3_late_succeeded_after_failed_and_null_processed_by_quarantine(
        self, mock_get_client: MagicMock
    ) -> None:
        mock_get_client.return_value = self._mock_client()

        # FAILED refund receiving late succeeded -> RECONCILIATION_REQUIRED + payment quarantined
        ref_failed, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("200.00"), actor=self.admin)
        Refund.objects.filter(pk=ref_failed.pk).update(
            status=RefundStatus.FAILED,
            failure_reason="Earlier failure",
            processed_by=self.admin,
        )
        res_late = self._post_webhook(
            _build_refund_updated_event(
                event_id="evt_ref_late_succ",
                stripe_refund_id="re_test_late_succ",
                amount=20000,
                status="succeeded",
                refund_id=ref_failed.pk,
                payment_id=self.payment.pk,
            )
        )
        self.assertEqual(res_late.status_code, 200)
        self.assertTrue(res_late.json().get("quarantined"))
        ref_failed.refresh_from_db()
        self.payment.refresh_from_db()
        self.assertEqual(ref_failed.status, RefundStatus.RECONCILIATION_REQUIRED)
        self.assertTrue(self.payment.is_quarantined)
        self.assertEqual(self.payment.refunded_amount, Decimal("0.00"))
        self.assertEqual(
            StripeWebhookEvent.objects.get(stripe_event_id="evt_ref_late_succ").status,
            StripeWebhookEventStatus.QUARANTINED,
        )

    # --- Task 4.1: M-1, M-2, and L-1 Regression Tests ---

    @patch("apps.billing.services.get_stripe_client")
    def test_m1_tx2_stale_state_revalidation_and_early_webhook_race(
        self, mock_get_client: MagicMock
    ) -> None:
        self.client.force_authenticate(user=self.admin)

        # Case A: Early webhook marks Refund FAILED before Tx 2 -> Tx 2 quarantines, never COMPLETED
        ref_a, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("200.00"), actor=self.admin)

        def _stripe_create_then_fail(**_kwargs: object) -> dict[str, object]:
            Refund.objects.filter(pk=ref_a.pk).update(
                status=RefundStatus.FAILED,
                failure_reason="Early webhook failed",
            )
            return _make_stripe_refund_mock(refund_id="re_m1_case_a", amount=20000, status="succeeded")

        client_a = self._mock_client()
        client_a.v1.refunds.create.side_effect = _stripe_create_then_fail
        mock_get_client.return_value = client_a

        res_a = self.client.post(
            f"/api/v1/refunds/{ref_a.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res_a.status_code, 409)
        ref_a.refresh_from_db()
        self.payment.refresh_from_db()
        self.assertEqual(ref_a.status, RefundStatus.RECONCILIATION_REQUIRED)
        self.assertTrue(self.payment.is_quarantined)
        self.assertEqual(self.payment.refunded_amount, Decimal("0.00"))

        # Reset quarantine for Case C: Early webhook already COMPLETED -> Tx 2 idempotent
        self.payment.is_quarantined = False
        self.payment.quarantined_at = None
        self.payment.quarantine_reason = None
        self.payment.save(update_fields=["is_quarantined", "quarantined_at", "quarantine_reason"])

        ref_c, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("300.00"), actor=self.admin)

        def _stripe_create_then_complete(**_kwargs: object) -> dict[str, object]:
            now = timezone.now()
            Refund.objects.filter(pk=ref_c.pk).update(
                status=RefundStatus.COMPLETED,
                stripe_refund_id="re_m1_case_c",
                completed_at=now,
            )
            Payment.objects.filter(pk=self.payment.pk).update(
                refunded_amount=Decimal("300.00"),
                status=PaymentAttemptStatus.PARTIALLY_REFUNDED,
                refunded_at=now,
            )
            return _make_stripe_refund_mock(refund_id="re_m1_case_c", amount=30000, status="succeeded")

        client_c = self._mock_client()
        client_c.v1.refunds.create.side_effect = _stripe_create_then_complete
        mock_get_client.return_value = client_c

        res_c = self.client.post(
            f"/api/v1/refunds/{ref_c.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res_c.status_code, 200)
        self.payment.refresh_from_db()
        self.assertEqual(self.payment.refunded_amount, Decimal("300.00"))

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_m2_webhook_explicit_over_refund_protection(self, mock_get_client: MagicMock) -> None:
        mock_get_client.return_value = self._mock_client()

        # Simulate payment already refunded 800.00, and a PROCESSING refund of 300.00 arrives as succeeded
        now = timezone.now()
        Payment.objects.filter(pk=self.payment.pk).update(
            refunded_amount=Decimal("800.00"),
            status=PaymentAttemptStatus.PARTIALLY_REFUNDED,
            refunded_at=now,
        )
        ref_over = Refund.objects.create(
            refund_number="TH-REF-2026-990001",
            payment=self.payment,
            amount=Decimal("300.00"),
            currency="EGP",
            status=RefundStatus.PROCESSING,
            requested_by=self.admin,
            processed_by=self.admin,
            requested_at=now,
            processed_at=now,
        )
        ev_over = _build_refund_updated_event(
            event_id="evt_m2_over_refund",
            stripe_refund_id="re_m2_over_001",
            amount=30000,
            status="succeeded",
            refund_id=ref_over.pk,
            payment_id=self.payment.pk,
        )
        res = self._post_webhook(ev_over)
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json().get("quarantined"))

        ref_over.refresh_from_db()
        self.payment.refresh_from_db()
        ev_row = StripeWebhookEvent.objects.get(stripe_event_id="evt_m2_over_refund")
        self.assertEqual(ref_over.status, RefundStatus.RECONCILIATION_REQUIRED)
        self.assertTrue(self.payment.is_quarantined)
        self.assertEqual(self.payment.refunded_amount, Decimal("800.00"))
        self.assertEqual(ev_row.status, StripeWebhookEventStatus.QUARANTINED)
        self.assertIsNone(ev_row.resolved_at)

        # Duplicate delivery remains quarantined and does not mutate balance
        res_dup = self._post_webhook(ev_over)
        self.assertEqual(res_dup.status_code, 200)
        self.assertTrue(res_dup.json().get("duplicate"))
        self.payment.refresh_from_db()
        self.assertEqual(self.payment.refunded_amount, Decimal("800.00"))

    @patch("apps.billing.services.get_stripe_client")
    def test_l1_stripe_response_validation_definitive_errors_and_tx2_rollback(
        self, mock_get_client: MagicMock
    ) -> None:
        self.client.force_authenticate(user=self.admin)

        # Pending, failed, canceled, and definitive InvalidRequestError
        ref_p, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("100.00"), actor=self.admin)
        mock_get_client.return_value = self._mock_client(
            _make_stripe_refund_mock(refund_id="re_l1_pend", amount=10000, status="pending")
        )
        self.assertEqual(
            self.client.post(f"/api/v1/refunds/{ref_p.refund_number}/process/", {"decision": "COMPLETE"}, format="json").status_code,
            200,
        )
        ref_p.refresh_from_db()
        self.assertEqual(ref_p.status, RefundStatus.PROCESSING)
        self.assertEqual(ref_p.stripe_refund_id, "re_l1_pend")

        ref_f, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("100.00"), actor=self.admin)
        mock_get_client.return_value = self._mock_client(
            _make_stripe_refund_mock(refund_id="re_l1_fail", amount=10000, status="failed")
        )
        self.assertEqual(
            self.client.post(f"/api/v1/refunds/{ref_f.refund_number}/process/", {"decision": "COMPLETE"}, format="json").status_code,
            200,
        )
        ref_f.refresh_from_db()
        self.assertEqual(ref_f.status, RefundStatus.FAILED)

        ref_inv, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("100.00"), actor=self.admin)
        mock_get_client.return_value = self._mock_client(
            side_effect=stripe.InvalidRequestError("Charge already refunded", param=None)
        )
        self.assertEqual(
            self.client.post(f"/api/v1/refunds/{ref_inv.refund_number}/process/", {"decision": "COMPLETE"}, format="json").status_code,
            409,
        )
        ref_inv.refresh_from_db()
        self.assertEqual(ref_inv.status, RefundStatus.FAILED)

        # Tx 2 audit failure rolls back cleanly and preserves PROCESSING + idempotency key
        ref_rb, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("100.00"), actor=self.admin)
        mock_get_client.return_value = self._mock_client(
            _make_stripe_refund_mock(refund_id="re_l1_rb", amount=10000, status="succeeded")
        )
        with patch("apps.billing.services.record_audit", side_effect=RuntimeError("audit db blip")):
            res_rb = self.client.post(
                f"/api/v1/refunds/{ref_rb.refund_number}/process/",
                {"decision": "COMPLETE"},
                format="json",
            )
        self.assertEqual(res_rb.status_code, 500)
        ref_rb.refresh_from_db()
        self.payment.refresh_from_db()
        self.assertEqual(ref_rb.status, RefundStatus.PROCESSING)
        self.assertIsNotNone(ref_rb.stripe_idempotency_key)
        self.assertEqual(self.payment.refunded_amount, Decimal("0.00"))

        # Adversarial validation cases: boolean amount, wrong currency, unknown status
        bad_payloads = [
            _make_stripe_refund_mock(refund_id="re_bad_bool", amount=True),
            _make_stripe_refund_mock(refund_id="re_bad_cur", amount=10000, currency="usd"),
            _make_stripe_refund_mock(refund_id="re_bad_st", amount=10000, status="mystery"),
        ]
        for idx, bad in enumerate(bad_payloads):
            self.payment.is_quarantined = False
            self.payment.quarantined_at = None
            self.payment.quarantine_reason = None
            self.payment.save(update_fields=["is_quarantined", "quarantined_at", "quarantine_reason"])
            ref_bad, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("100.00"), actor=self.admin)
            mock_get_client.return_value = self._mock_client(bad)
            res_bad = self.client.post(
                f"/api/v1/refunds/{ref_bad.refund_number}/process/",
                {"decision": "COMPLETE"},
                format="json",
            )
            self.assertEqual(res_bad.status_code, 500, f"Case {idx} should fail closed")
            ref_bad.refresh_from_db()
            self.payment.refresh_from_db()
            self.assertEqual(ref_bad.status, RefundStatus.RECONCILIATION_REQUIRED)
            self.assertTrue(self.payment.is_quarantined)

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_l1_refund_updated_webhook_edge_cases(self, mock_get_client: MagicMock) -> None:
        mock_get_client.return_value = self._mock_client()

        # Unknown local refund -> quarantined
        res_unk = self._post_webhook(
            _build_refund_updated_event(
                event_id="evt_l1_unk",
                stripe_refund_id="re_unknown_999",
                refund_id=999999,
            )
        )
        self.assertEqual(res_unk.status_code, 200)
        self.assertTrue(res_unk.json().get("quarantined"))

        # processed_by=None on succeeded -> quarantined without relaxing ck_refund_completed
        ref_null_actor, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("100.00"), actor=self.admin)
        res_na = self._post_webhook(
            _build_refund_updated_event(
                event_id="evt_l1_null_actor",
                stripe_refund_id="re_l1_null_actor",
                amount=10000,
                status="succeeded",
                refund_id=ref_null_actor.pk,
                payment_id=self.payment.pk,
            )
        )
        self.assertEqual(res_na.status_code, 200)
        self.assertTrue(res_na.json().get("quarantined"))
        ref_null_actor.refresh_from_db()
        self.assertEqual(ref_null_actor.status, RefundStatus.RECONCILIATION_REQUIRED)

        # Boolean amount & wrong currency -> quarantined
        self.payment.is_quarantined = False
        self.payment.save(update_fields=["is_quarantined"])
        ref_b, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("0.01"), actor=self.admin)
        res_bool = self._post_webhook(
            _build_refund_updated_event(
                event_id="evt_l1_bool_amt",
                stripe_refund_id="re_l1_bool_amt",
                amount=True,
                status="succeeded",
                refund_id=ref_b.pk,
                payment_id=self.payment.pk,
            )
        )
        self.assertEqual(res_bool.status_code, 200)
        self.assertTrue(res_bool.json().get("quarantined"))

    @patch("apps.billing.services.get_stripe_client")
    def test_l1_api068_permissions_enforced(self, mock_get_client: MagicMock) -> None:
        ref, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("100.00"), actor=self.admin)

        # Customer receives 403 and Stripe is never called
        self.client.force_authenticate(user=self.customer)
        res_cust = self.client.post(
            f"/api/v1/refunds/{ref.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res_cust.status_code, 403)
        mock_get_client.assert_not_called()

        # Admin explicitly denied refunds.process receives 403 and Stripe is never called
        no_perm_admin = Account.objects.create_user(
            email="ref-noperm-admin@serco.eg",
            password="StrongPassword123!",
            first_name="NoPerm",
            last_name="Admin",
            role=AccountRole.ADMIN,
            is_staff=True,
            status=AccountStatus.ACTIVE,
        )
        AdminPermission.objects.create(
            account=no_perm_admin,
            permission_code="refunds.process",
            effect="DENY",
            granted_by=self.superadmin,
        )
        self.client.force_authenticate(user=no_perm_admin)
        res_np = self.client.post(
            f"/api/v1/refunds/{ref.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res_np.status_code, 403)
        mock_get_client.assert_not_called()

    @patch("apps.billing.services.get_stripe_client")
    def test_l1_remaining_m1_validation_and_23h_exact_boundary(
        self, mock_get_client: MagicMock
    ) -> None:
        self.client.force_authenticate(user=self.admin)

        # M-1 Case B: Early webhook sets RECONCILIATION_REQUIRED before Tx 2
        ref_b, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("100.00"), actor=self.admin)

        def _stripe_create_then_reconcile(**_kwargs: object) -> dict[str, object]:
            Refund.objects.filter(pk=ref_b.pk).update(status=RefundStatus.RECONCILIATION_REQUIRED)
            return _make_stripe_refund_mock(refund_id="re_m1_case_b", amount=10000, status="succeeded")

        client_b = self._mock_client()
        client_b.v1.refunds.create.side_effect = _stripe_create_then_reconcile
        mock_get_client.return_value = client_b
        res_b = self.client.post(
            f"/api/v1/refunds/{ref_b.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res_b.status_code, 409)
        ref_b.refresh_from_db()
        self.payment.refresh_from_db()
        self.assertEqual(ref_b.status, RefundStatus.RECONCILIATION_REQUIRED)
        self.assertTrue(self.payment.is_quarantined)
        self.assertEqual(self.payment.refunded_amount, Decimal("0.00"))

        # Reset quarantine for remaining validation permutations
        self.payment.is_quarantined = False
        self.payment.quarantined_at = None
        self.payment.quarantine_reason = None
        self.payment.save(update_fields=["is_quarantined", "quarantined_at", "quarantine_reason"])

        # Stripe status canceled -> FAILED
        ref_can, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("50.00"), actor=self.admin)
        mock_get_client.return_value = self._mock_client(
            _make_stripe_refund_mock(refund_id="re_l1_can", amount=5000, status="canceled")
        )
        res_can = self.client.post(
            f"/api/v1/refunds/{ref_can.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res_can.status_code, 200)
        ref_can.refresh_from_db()
        self.assertEqual(ref_can.status, RefundStatus.FAILED)

        # Exact 23h boundary -> RECONCILIATION_REQUIRED + quarantine
        ref_23, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("50.00"), actor=self.admin)
        Refund.objects.filter(pk=ref_23.pk).update(
            status=RefundStatus.PROCESSING,
            stripe_idempotency_key="ref-exact-23h",
            first_stripe_request_at=timezone.now() - timedelta(hours=23),
            last_stripe_attempt_at=timezone.now() - timedelta(minutes=5),
            processed_by=self.admin,
        )
        res_23 = self.client.post(
            f"/api/v1/refunds/{ref_23.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res_23.status_code, 409)
        ref_23.refresh_from_db()
        self.payment.refresh_from_db()
        self.assertEqual(ref_23.status, RefundStatus.RECONCILIATION_REQUIRED)
        self.assertTrue(self.payment.is_quarantined)

        # Omitted livemode on Stripe Refund object is accepted (matches real Stripe /v1/refunds API)
        self.payment.is_quarantined = False
        self.payment.quarantined_at = None
        self.payment.quarantine_reason = None
        self.payment.save(update_fields=["is_quarantined", "quarantined_at", "quarantine_reason"])
        omitted_lm: dict[str, object] = _make_stripe_refund_mock(refund_id="re_omit_lm_ok", amount=5000)
        omitted_lm.pop("livemode")
        ref_om, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("50.00"), actor=self.admin)
        mock_get_client.return_value = self._mock_client(omitted_lm)
        res_om = self.client.post(
            f"/api/v1/refunds/{ref_om.refund_number}/process/",
            {"decision": "COMPLETE"},
            format="json",
        )
        self.assertEqual(res_om.status_code, 200)
        ref_om.refresh_from_db()
        self.assertEqual(ref_om.status, RefundStatus.COMPLETED)

        # Remaining invalid Stripe refund response permutations:
        # wrong PI, wrong amount, missing id, empty id, metadata mismatch
        missing_id: dict[str, object] = _make_stripe_refund_mock(refund_id="re_miss", amount=5000)
        missing_id.pop("id")
        invalid_cases: list[dict[str, object]] = [
            _make_stripe_refund_mock(refund_id="re_bad_pi", payment_intent="pi_wrong_999", amount=5000),
            _make_stripe_refund_mock(refund_id="re_bad_amt", amount=9999),
            missing_id,
            _make_stripe_refund_mock(refund_id="", amount=5000),
            _make_stripe_refund_mock(
                refund_id="re_bad_meta",
                amount=5000,
                metadata={"refund_id": "999999", "payment_id": str(self.payment.pk)},
            ),
        ]
        for idx, bad_obj in enumerate(invalid_cases):
            self.payment.is_quarantined = False
            self.payment.quarantined_at = None
            self.payment.quarantine_reason = None
            self.payment.save(update_fields=["is_quarantined", "quarantined_at", "quarantine_reason"])
            ref_i, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("50.00"), actor=self.admin)
            mock_get_client.return_value = self._mock_client(bad_obj)
            res_i = self.client.post(
                f"/api/v1/refunds/{ref_i.refund_number}/process/",
                {"decision": "COMPLETE"},
                format="json",
            )
            self.assertEqual(res_i.status_code, 500, f"Invalid case {idx} should fail closed")
            ref_i.refresh_from_db()
            self.payment.refresh_from_db()
            self.assertEqual(ref_i.status, RefundStatus.RECONCILIATION_REQUIRED)
            self.assertTrue(self.payment.is_quarantined)

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_l1_remaining_webhook_permutations(self, mock_get_client: MagicMock) -> None:
        mock_get_client.return_value = self._mock_client()

        # pending -> attaches stripe_refund_id, keeps PROCESSING, event PROCESSED
        ref_p, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("100.00"), actor=self.admin)
        Refund.objects.filter(pk=ref_p.pk).update(status=RefundStatus.PROCESSING, processed_by=self.admin)
        res_p = self._post_webhook(
            _build_refund_updated_event(
                event_id="evt_l1_wh_pend",
                stripe_refund_id="re_l1_wh_pend",
                amount=10000,
                status="pending",
                refund_id=ref_p.pk,
                payment_id=self.payment.pk,
            )
        )
        self.assertEqual(res_p.status_code, 200)
        ref_p.refresh_from_db()
        self.assertEqual(ref_p.status, RefundStatus.PROCESSING)
        self.assertEqual(ref_p.stripe_refund_id, "re_l1_wh_pend")

        # canceled -> transitions to FAILED, duplicate failed is idempotent
        res_c = self._post_webhook(
            _build_refund_updated_event(
                event_id="evt_l1_wh_can",
                stripe_refund_id="re_l1_wh_pend",
                amount=10000,
                status="canceled",
                refund_id=ref_p.pk,
                payment_id=self.payment.pk,
            )
        )
        self.assertEqual(res_c.status_code, 200)
        ref_p.refresh_from_db()
        self.assertEqual(ref_p.status, RefundStatus.FAILED)

        res_dup_fail = self._post_webhook(
            _build_refund_updated_event(
                event_id="evt_l1_wh_dup_fail",
                stripe_refund_id="re_l1_wh_pend",
                amount=10000,
                status="failed",
                refund_id=ref_p.pk,
                payment_id=self.payment.pk,
            )
        )
        self.assertEqual(res_dup_fail.status_code, 200)
        self.assertFalse(res_dup_fail.json().get("quarantined", False))

        # Late succeeded after REJECTED -> RECONCILIATION_REQUIRED + quarantine
        ref_rej, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("100.00"), actor=self.admin)
        Refund.objects.filter(pk=ref_rej.pk).update(
            status=RefundStatus.REJECTED,
            failure_reason="Rejected",
            processed_by=self.admin,
        )
        res_rej_late = self._post_webhook(
            _build_refund_updated_event(
                event_id="evt_l1_wh_rej_late",
                stripe_refund_id="re_l1_wh_rej_late",
                amount=10000,
                status="succeeded",
                refund_id=ref_rej.pk,
                payment_id=self.payment.pk,
            )
        )
        self.assertEqual(res_rej_late.status_code, 200)
        self.assertTrue(res_rej_late.json().get("quarantined"))
        ref_rej.refresh_from_db()
        self.assertEqual(ref_rej.status, RefundStatus.RECONCILIATION_REQUIRED)

        # Wrong PI, wrong amount, wrong currency, metadata mismatch -> all quarantined
        self.payment.is_quarantined = False
        self.payment.quarantined_at = None
        self.payment.quarantine_reason = None
        self.payment.save(update_fields=["is_quarantined", "quarantined_at", "quarantine_reason"])
        ref_m, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("100.00"), actor=self.admin)
        bad_wh_events = [
            _build_refund_updated_event(
                event_id="evt_l1_wh_bad_pi",
                stripe_refund_id="re_l1_wh_m1",
                payment_intent="pi_wrong_999",
                amount=10000,
                refund_id=ref_m.pk,
                payment_id=self.payment.pk,
            ),
            _build_refund_updated_event(
                event_id="evt_l1_wh_bad_amt",
                stripe_refund_id="re_l1_wh_m2",
                amount=99999,
                refund_id=ref_m.pk,
                payment_id=self.payment.pk,
            ),
            _build_refund_updated_event(
                event_id="evt_l1_wh_bad_cur",
                stripe_refund_id="re_l1_wh_m3",
                amount=10000,
                currency="usd",
                refund_id=ref_m.pk,
                payment_id=self.payment.pk,
            ),
            _build_refund_updated_event(
                event_id="evt_l1_wh_bad_meta",
                stripe_refund_id="re_l1_wh_m4",
                amount=10000,
                refund_id=ref_m.pk,
                payment_id=999999,
            ),
        ]
        for ev in bad_wh_events:
            res_ev = self._post_webhook(ev)
            self.assertEqual(res_ev.status_code, 200)
            self.assertTrue(res_ev.json().get("quarantined"))


@override_settings(
    STRIPE_SECRET_KEY="sk_test_refund_conc",
    STRIPE_WEBHOOK_SECRET=TEST_WEBHOOK_SECRET,
    STRIPE_PRIMARY_ACCOUNT_ID="acct_sandbox_primary",
    STRIPE_ALLOW_LIVEMODE=False,
)
class StripeRefundConcurrencyTests(TransactionTestCase):
    """Phase 4: Real PostgreSQL 16 multi-connection concurrency tests (Scenarios A–D)."""

    serialized_rollback = True

    def setUp(self) -> None:
        self.admin = Account.objects.create_user(
            email="ref-conc-admin@serco.eg",
            password="StrongPassword123!",
            first_name="RefC",
            last_name="Admin",
            role=AccountRole.ADMIN,
            is_staff=True,
            status=AccountStatus.ACTIVE,
        )
        self.customer = Account.objects.create_user(
            email="ref-conc-buyer@serco.eg",
            password="StrongPassword123!",
            first_name="RefC",
            last_name="Buyer",
            role=AccountRole.CUSTOMER,
            status=AccountStatus.ACTIVE,
        )
        self.profile = CustomerProfile.objects.create(account=self.customer)
        now = timezone.now()
        self.order = SalesOrder.objects.create(
            order_number="TH-ORD-2026-880099",
            customer=self.profile,
            status=OrderStatus.CONFIRMED,
            payment_status=OrderPaymentStatus.PAID,
            currency="EGP",
            subtotal=Decimal("1000.00"),
            vat_rate=Decimal("0.0000"),
            vat_amount=Decimal("0.00"),
            shipping_fee=Decimal("0.00"),
            total=Decimal("1000.00"),
            ship_recipient_name="RefC Buyer",
            ship_phone="+201000000099",
            ship_line1="123 Industrial Rd",
            ship_city="Cairo",
            ship_governorate="Cairo",
            confirmed_at=now,
            stock_committed_at=now,
            confirmed_by=self.admin,
        )
        self.payment = Payment.objects.create(
            sales_order=self.order,
            method=PaymentMethod.STRIPE_CHECKOUT,
            status=PaymentAttemptStatus.COMPLETED,
            amount=Decimal("1000.00"),
            refunded_amount=Decimal("0.00"),
            currency="EGP",
            stripe_checkout_session_id="cs_test_ref_conc",
            stripe_payment_intent_id="pi_test_refund_conc",
            paid_at=now,
        )

    def test_scenario_a_concurrent_refund_reservations_prevent_over_reservation(self) -> None:
        barrier = threading.Barrier(2)
        lock = threading.Lock()
        created_count = 0
        conflict_count = 0
        unexpected: list[BaseException] = []

        def worker() -> None:
            nonlocal created_count, conflict_count
            try:
                barrier.wait(timeout=5)
                request_refund(payment_id=self.payment.pk, amount=Decimal("700.00"), actor=self.admin)
                with lock:
                    created_count += 1
            except ToolHubDomainError as exc:
                if exc.error_code == "REFUND_EXCEEDS_BALANCE":
                    with lock:
                        conflict_count += 1
                else:
                    with lock:
                        unexpected.append(exc)
            except BaseException as exc:  # noqa: BLE001
                with lock:
                    unexpected.append(exc)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=worker, name="ref-res-1")
        t2 = threading.Thread(target=worker, name="ref-res-2")
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        self.assertFalse(t1.is_alive())
        self.assertFalse(t2.is_alive())
        self.assertEqual(unexpected, [])
        self.assertEqual(created_count, 1)
        self.assertEqual(conflict_count, 1)
        self.assertEqual(Refund.objects.filter(payment=self.payment).count(), 1)

    @patch("apps.billing.services.get_stripe_client")
    def test_scenario_b_concurrent_stripe_refund_processing_calls_stripe_once(
        self, mock_get_client: MagicMock
    ) -> None:
        ref, _ = request_refund(payment_id=self.payment.pk, amount=Decimal("500.00"), actor=self.admin)
        mock_client = MagicMock()
        mock_client.v1.accounts.retrieve_current.return_value = MagicMock(
            id="acct_sandbox_primary", livemode=False
        )
        mock_client.v1.refunds.create.return_value = _make_stripe_refund_mock(
            refund_id="re_test_conc_once",
            payment_intent="pi_test_refund_conc",
            amount=50000,
        )
        mock_get_client.return_value = mock_client

        barrier = threading.Barrier(2)
        lock = threading.Lock()
        ok_count = 0
        conflict_count = 0
        unexpected: list[BaseException] = []

        def worker() -> None:
            nonlocal ok_count, conflict_count
            try:
                barrier.wait(timeout=5)
                process_refund(
                    refund_number=ref.refund_number,
                    decision="COMPLETE",
                    actor=self.admin,
                )
                with lock:
                    ok_count += 1
            except ToolHubDomainError as exc:
                if exc.error_code == "REFUND_STATE_CONFLICT":
                    with lock:
                        conflict_count += 1
                else:
                    with lock:
                        unexpected.append(exc)
            except BaseException as exc:  # noqa: BLE001
                with lock:
                    unexpected.append(exc)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=worker, name="ref-proc-1")
        t2 = threading.Thread(target=worker, name="ref-proc-2")
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        self.assertFalse(t1.is_alive())
        self.assertFalse(t2.is_alive())
        self.assertEqual(unexpected, [])
        self.assertEqual(ok_count, 1)
        self.assertEqual(conflict_count, 1)
        self.assertEqual(mock_client.v1.refunds.create.call_count, 1)
        self.payment.refresh_from_db()
        self.assertEqual(self.payment.refunded_amount, Decimal("500.00"))
        self.assertEqual(AuditLog.objects.filter(action="REFUND_PROCESSED").count(), 1)

    def test_scenario_d_cancel_vs_refund_reservation_serializes_safely(self) -> None:
        barrier = threading.Barrier(2)
        lock = threading.Lock()
        unexpected: list[BaseException] = []

        def worker_reserve() -> None:
            try:
                barrier.wait(timeout=5)
                try:
                    request_refund(payment_id=self.payment.pk, amount=Decimal("600.00"), actor=self.admin)
                except ToolHubDomainError as exc:
                    if exc.error_code != "REFUND_EXCEEDS_BALANCE":
                        raise
            except BaseException as exc:  # noqa: BLE001
                with lock:
                    unexpected.append(exc)
            finally:
                connections.close_all()

        def worker_cancel() -> None:
            try:
                barrier.wait(timeout=5)
                with transaction.atomic():
                    locked_order = SalesOrder.objects.select_for_update().get(pk=self.order.pk)
                    refund_remaining(locked_order, actor=self.admin)
            except BaseException as exc:  # noqa: BLE001
                with lock:
                    unexpected.append(exc)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=worker_reserve, name="ref-cancel-res")
        t2 = threading.Thread(target=worker_cancel, name="ref-cancel-hook")
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        self.assertFalse(t1.is_alive())
        self.assertFalse(t2.is_alive())
        self.assertEqual(unexpected, [])
        total_reserved = sum(
            (r.amount for r in Refund.objects.filter(payment=self.payment)),
            Decimal("0.00"),
        )
        self.assertEqual(total_reserved, Decimal("1000.00"))
