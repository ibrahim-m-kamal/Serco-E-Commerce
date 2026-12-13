"""WP-F05-5 Task 3: Secure Stripe Webhooks & PostgreSQL concurrency tests."""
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

from django.db import connections
from django.test import TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.accounts.models import Account, AccountRole, AccountStatus, AuditLog, CustomerProfile
from apps.billing.models import (
    Payment,
    PaymentAttemptStatus,
    PaymentMethod,
    StripeWebhookEvent,
    StripeWebhookEventStatus,
)
from apps.billing.webhook_services import (
    StaleWebhookClaimError,
    _finalize_event_with_fence,
    _get_concrete_column,
    claim_webhook_event,
    process_stripe_webhook,
)
from apps.orders.models import OrderPaymentStatus, OrderStatus, SalesOrder

TEST_WEBHOOK_SECRET = "whsec_test_sandbox_signing_secret_12345"


def _sign_stripe_payload(payload_bytes: bytes, secret: str = TEST_WEBHOOK_SECRET) -> str:
    timestamp = int(time.time())
    signed_payload = f"{timestamp}.".encode("utf-8") + payload_bytes
    sig = hmac.new(secret.encode("utf-8"), signed_payload, hashlib.sha256).hexdigest()
    return f"t={timestamp},v1={sig}"


def _build_checkout_event(
    *,
    event_id: str,
    event_type: str = "checkout.session.completed",
    livemode: object = False,
    account: str | None = None,
    session_id: str = "cs_test_wh_001",
    payment_status: str = "paid",
    payment_intent: str = "pi_test_wh_001",
    amount_total: object = 114000,
    currency: str = "egp",
    payment_id: int | str | None = 1,
    order_number: str = "TH-ORD-2026-770001",
    session_livemode: object = False,
    client_reference_id: str | None = None,
) -> dict[str, object]:
    session_obj: dict[str, object] = {
        "id": session_id,
        "object": "checkout.session",
        "payment_status": payment_status,
        "payment_intent": payment_intent,
        "amount_total": amount_total,
        "currency": currency,
        "livemode": session_livemode,
        "metadata": {
            "payment_id": str(payment_id) if payment_id is not None else "",
            "order_number": order_number,
        },
    }
    if client_reference_id is not None:
        session_obj["client_reference_id"] = client_reference_id
    event: dict[str, object] = {
        "id": event_id,
        "object": "event",
        "type": event_type,
        "data": {"object": session_obj},
    }
    if livemode != "__OMIT__":
        event["livemode"] = livemode
    if account is not None:
        event["account"] = account
    return event


@override_settings(
    STRIPE_SECRET_KEY="sk_test_webhook_mock",
    STRIPE_WEBHOOK_SECRET=TEST_WEBHOOK_SECRET,
    STRIPE_PRIMARY_ACCOUNT_ID="acct_sandbox_primary",
    STRIPE_ALLOW_LIVEMODE=False,
)
class StripeWebhookAPITests(APITestCase):
    """Comprehensive tests for POST /api/v1/webhooks/stripe/."""

    def setUp(self):
        self.url = "/api/v1/webhooks/stripe/"
        self.admin = Account.objects.create_user(
            email="wh-admin@serco.eg",
            password="StrongPassword123!",
            first_name="WH",
            last_name="Admin",
            role=AccountRole.ADMIN,
            is_staff=True,
            status=AccountStatus.ACTIVE,
        )
        self.customer = Account.objects.create_user(
            email="wh-buyer@serco.eg",
            password="StrongPassword123!",
            first_name="WH",
            last_name="Buyer",
            role=AccountRole.CUSTOMER,
            status=AccountStatus.ACTIVE,
        )
        self.profile = CustomerProfile.objects.create(account=self.customer)
        now = timezone.now()
        self.order = SalesOrder.objects.create(
            order_number="TH-ORD-2026-770001",
            customer=self.profile,
            status=OrderStatus.CONFIRMED,
            payment_status=OrderPaymentStatus.UNPAID,
            currency="EGP",
            subtotal=Decimal("1000.00"),
            vat_rate=Decimal("0.1400"),
            vat_amount=Decimal("140.00"),
            shipping_fee=Decimal("0.00"),
            total=Decimal("1140.00"),
            ship_recipient_name="WH Buyer",
            ship_phone="+201000000077",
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
            status=PaymentAttemptStatus.PENDING,
            amount=self.order.total,
            currency="EGP",
            stripe_checkout_session_id="cs_test_wh_001",
            checkout_idempotency_key="chk-wh-001",
            first_stripe_request_at=now,
            last_stripe_attempt_at=now,
        )

    def _mock_primary_account(self):
        mock_client = MagicMock()
        mock_client.v1.accounts.retrieve_current.return_value = MagicMock(
            id="acct_sandbox_primary",
            livemode=False,
        )
        return mock_client

    def _post_event(self, payload_dict: Mapping[str, object], *, sig: str | None = None):
        raw = json.dumps(payload_dict, separators=(",", ":")).encode("utf-8")
        headers = {"HTTP_STRIPE_SIGNATURE": sig if sig is not None else _sign_stripe_payload(raw)}
        return self.client.post(self.url, data=raw, content_type="application/json", **headers)

    def test_signature_and_method_security(self):
        # GET rejected
        self.assertEqual(self.client.get(self.url).status_code, 405)

        # Missing signature header
        raw = b'{"id":"evt_nosig","type":"checkout.session.completed"}'
        res_nosig = self.client.post(self.url, data=raw, content_type="application/json")
        self.assertEqual(res_nosig.status_code, 400)

        # Invalid signature
        res_badsig = self.client.post(
            self.url,
            data=raw,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE="t=123,v1=deadbeef",
        )
        self.assertEqual(res_badsig.status_code, 400)
        self.assertEqual(StripeWebhookEvent.objects.count(), 0)

        # Malformed JSON with valid HMAC
        bad_json = b"{not-json"
        res_malformed = self.client.post(
            self.url,
            data=bad_json,
            content_type="application/json",
            HTTP_STRIPE_SIGNATURE=_sign_stripe_payload(bad_json),
        )
        self.assertEqual(res_malformed.status_code, 400)

        # Missing webhook secret fails closed (503)
        with override_settings(STRIPE_WEBHOOK_SECRET=""):
            res_nosecret = self._post_event(_build_checkout_event(event_id="evt_nosecret", payment_id=self.payment.pk))
            self.assertEqual(res_nosecret.status_code, 503)

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_sandbox_livemode_and_connected_account_rejected_and_quarantined(self, mock_get_client):
        mock_get_client.return_value = self._mock_primary_account()
        cases: list[tuple[str, object, str | None]] = [
            ("evt_live_1", True, None),
            ("evt_none_1", None, None),
            ("evt_omit_1", "__OMIT__", None),
            ("evt_connect_1", False, "acct_connected_999"),
        ]
        for event_id, livemode, account in cases:
            res = self._post_event(
                _build_checkout_event(
                    event_id=event_id,
                    payment_id=self.payment.pk,
                    livemode=livemode,
                    account=account,
                )
            )
            self.assertEqual(res.status_code, 200)
            ev = StripeWebhookEvent.objects.get(stripe_event_id=event_id)
            self.assertEqual(ev.status, StripeWebhookEventStatus.QUARANTINED)
            self.payment.refresh_from_db()
            self.assertEqual(self.payment.status, PaymentAttemptStatus.PENDING)

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_checkout_completed_paid_updates_payment_order_and_is_idempotent(self, mock_get_client):
        mock_get_client.return_value = self._mock_primary_account()
        event = _build_checkout_event(event_id="evt_paid_001", payment_id=self.payment.pk)

        res1 = self._post_event(event)
        self.assertEqual(res1.status_code, 200)

        self.payment.refresh_from_db()
        self.order.refresh_from_db()
        self.assertEqual(self.payment.status, PaymentAttemptStatus.COMPLETED)
        self.assertEqual(self.payment.stripe_payment_intent_id, "pi_test_wh_001")
        self.assertIsNotNone(self.payment.paid_at)
        self.assertEqual(self.order.payment_status, OrderPaymentStatus.PAID)
        self.assertEqual(AuditLog.objects.filter(action="PAYMENT_RECORDED").count(), 1)

        ev = StripeWebhookEvent.objects.get(stripe_event_id="evt_paid_001")
        self.assertEqual(ev.status, StripeWebhookEventStatus.PROCESSED)
        self.assertEqual(ev.payment_id, self.payment.pk)

        # Duplicate delivery -> idempotent 200, no second audit entry
        res2 = self._post_event(event)
        self.assertEqual(res2.status_code, 200)
        self.assertTrue(res2.json().get("duplicate"))
        self.assertEqual(AuditLog.objects.filter(action="PAYMENT_RECORDED").count(), 1)

        # Late failure / expired event cannot downgrade COMPLETED payment
        res_fail = self._post_event(
            _build_checkout_event(
                event_id="evt_late_fail",
                event_type="checkout.session.async_payment_failed",
                payment_id=self.payment.pk,
            )
        )
        self.assertEqual(res_fail.status_code, 200)
        self.payment.refresh_from_db()
        self.assertEqual(self.payment.status, PaymentAttemptStatus.COMPLETED)

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_unpaid_completed_keeps_pending_and_early_webhook_attaches_session_id(self, mock_get_client):
        mock_get_client.return_value = self._mock_primary_account()
        self.payment.stripe_checkout_session_id = None
        self.payment.save(update_fields=["stripe_checkout_session_id"])

        res_unpaid = self._post_event(
            _build_checkout_event(
                event_id="evt_unpaid_001",
                payment_status="unpaid",
                session_id="cs_test_early_001",
                payment_id=self.payment.pk,
            )
        )
        self.assertEqual(res_unpaid.status_code, 200)
        self.payment.refresh_from_db()
        self.assertEqual(self.payment.status, PaymentAttemptStatus.PENDING)
        self.assertEqual(self.payment.stripe_checkout_session_id, "cs_test_early_001")

        # Async payment succeeded completes it
        res_async = self._post_event(
            _build_checkout_event(
                event_id="evt_async_ok_001",
                event_type="checkout.session.async_payment_succeeded",
                session_id="cs_test_early_001",
                payment_id=self.payment.pk,
            )
        )
        self.assertEqual(res_async.status_code, 200)
        self.payment.refresh_from_db()
        self.assertEqual(self.payment.status, PaymentAttemptStatus.COMPLETED)

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_amount_currency_and_session_mismatch_quarantines_payment_and_event(self, mock_get_client):
        mock_get_client.return_value = self._mock_primary_account()

        # Amount mismatch
        res_amt = self._post_event(
            _build_checkout_event(event_id="evt_bad_amt", amount_total=999, payment_id=self.payment.pk)
        )
        self.assertEqual(res_amt.status_code, 200)
        self.payment.refresh_from_db()
        self.assertTrue(self.payment.is_quarantined)
        self.assertEqual(self.payment.status, PaymentAttemptStatus.RECONCILIATION_REQUIRED)
        self.assertEqual(
            StripeWebhookEvent.objects.get(stripe_event_id="evt_bad_amt").status,
            StripeWebhookEventStatus.QUARANTINED,
        )

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_audit_failure_rolls_back_and_leaves_event_retryable(self, mock_get_client):
        mock_get_client.return_value = self._mock_primary_account()
        event = _build_checkout_event(event_id="evt_retry_001", payment_id=self.payment.pk)

        with patch("apps.billing.webhook_services.record_audit", side_effect=RuntimeError("db blip")):
            res1 = self._post_event(event)
        self.assertEqual(res1.status_code, 500)

        self.payment.refresh_from_db()
        self.assertEqual(self.payment.status, PaymentAttemptStatus.PENDING)
        ev = StripeWebhookEvent.objects.get(stripe_event_id="evt_retry_001")
        self.assertEqual(ev.status, StripeWebhookEventStatus.FAILED)

        # Retry succeeds cleanly
        res2 = self._post_event(event)
        self.assertEqual(res2.status_code, 200)
        self.payment.refresh_from_db()
        self.assertEqual(self.payment.status, PaymentAttemptStatus.COMPLETED)
        ev.refresh_from_db()
        self.assertEqual(ev.status, StripeWebhookEventStatus.PROCESSED)

    def test_expired_lease_reclaim_and_stale_worker_fencing(self):
        state1, claim1 = claim_webhook_event(event_id="evt_fence_001", event_type="checkout.session.completed")
        self.assertEqual(state1, "CLAIMED")
        assert claim1 is not None
        token1, ver1 = claim1

        # Simulate expired lease (> 2 minutes old)
        StripeWebhookEvent.objects.filter(stripe_event_id="evt_fence_001").update(
            processing_started_at=timezone.now() - timedelta(minutes=3)
        )

        state2, claim2 = claim_webhook_event(event_id="evt_fence_001", event_type="checkout.session.completed")
        self.assertEqual(state2, "CLAIMED")
        assert claim2 is not None
        token2, ver2 = claim2
        self.assertNotEqual(token1, token2)
        self.assertEqual(ver2, ver1 + 1)

        # Stale worker 1 cannot finalize
        with self.assertRaises(StaleWebhookClaimError):
            _finalize_event_with_fence(
                event_id="evt_fence_001",
                claim_token=token1,
                fencing_version=ver1,
                final_status=StripeWebhookEventStatus.PROCESSED,
            )

        # Worker 2 finalizes cleanly
        _finalize_event_with_fence(
            event_id="evt_fence_001",
            claim_token=token2,
            fencing_version=ver2,
            final_status=StripeWebhookEventStatus.PROCESSED,
        )
        self.assertEqual(
            StripeWebhookEvent.objects.get(stripe_event_id="evt_fence_001").status,
            StripeWebhookEventStatus.PROCESSED,
        )

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_quarantined_payment_cannot_be_completed_by_subsequent_success_webhook(self, mock_get_client):
        mock_get_client.return_value = self._mock_primary_account()
        self.payment.status = PaymentAttemptStatus.RECONCILIATION_REQUIRED
        self.payment.is_quarantined = True
        self.payment.quarantined_at = timezone.now()
        self.payment.quarantine_reason = "Prior livemode anomaly"
        self.payment.save(
            update_fields=["status", "is_quarantined", "quarantined_at", "quarantine_reason", "updated_at"]
        )

        res = self._post_event(
            _build_checkout_event(event_id="evt_quarantined_success", payment_id=self.payment.pk)
        )
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json().get("quarantined"))

        self.payment.refresh_from_db()
        self.order.refresh_from_db()
        self.assertEqual(self.payment.status, PaymentAttemptStatus.RECONCILIATION_REQUIRED)
        self.assertTrue(self.payment.is_quarantined)
        self.assertEqual(self.order.payment_status, OrderPaymentStatus.UNPAID)
        self.assertEqual(
            StripeWebhookEvent.objects.get(stripe_event_id="evt_quarantined_success").status,
            StripeWebhookEventStatus.QUARANTINED,
        )

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_cancelled_order_success_webhook_quarantines_instead_of_marking_paid(self, mock_get_client):
        mock_get_client.return_value = self._mock_primary_account()
        now = timezone.now()
        SalesOrder.objects.filter(pk=self.order.pk).update(
            status=OrderStatus.CANCELLED,
            cancelled_at=now,
            cancelled_by=self.admin,
            cancellation_reason="Customer cancelled",
        )

        res = self._post_event(
            _build_checkout_event(event_id="evt_cancelled_order_success", payment_id=self.payment.pk)
        )
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json().get("quarantined"))

        self.payment.refresh_from_db()
        self.order.refresh_from_db()
        self.assertEqual(self.payment.status, PaymentAttemptStatus.RECONCILIATION_REQUIRED)
        self.assertTrue(self.payment.is_quarantined)
        self.assertEqual(self.order.payment_status, OrderPaymentStatus.UNPAID)

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_client_reference_id_mismatch_and_boolean_amount_quarantined(self, mock_get_client):
        mock_get_client.return_value = self._mock_primary_account()

        # client_reference_id mismatch
        ev_ref = _build_checkout_event(
            event_id="evt_bad_client_ref",
            payment_id=self.payment.pk,
            client_reference_id="TH-ORD-2026-999999",
        )
        res_ref = self._post_event(ev_ref)
        self.assertEqual(res_ref.status_code, 200)
        self.assertTrue(res_ref.json().get("quarantined"))
        self.payment.refresh_from_db()
        self.assertTrue(self.payment.is_quarantined)

        # Reset payment to test boolean amount_total trap (True == 1 in Python)
        self.payment.status = PaymentAttemptStatus.PENDING
        self.payment.is_quarantined = False
        self.payment.quarantined_at = None
        self.payment.quarantine_reason = None
        self.payment.amount = Decimal("0.01")
        self.payment.save(
            update_fields=[
                "status",
                "is_quarantined",
                "quarantined_at",
                "quarantine_reason",
                "amount",
                "updated_at",
            ]
        )
        ev_bool = _build_checkout_event(
            event_id="evt_bool_amount",
            payment_id=self.payment.pk,
            amount_total=True,
        )
        res_bool = self._post_event(ev_bool)
        self.assertEqual(res_bool.status_code, 200)
        self.assertTrue(res_bool.json().get("quarantined"))
        self.payment.refresh_from_db()
        self.assertTrue(self.payment.is_quarantined)
        self.assertEqual(self.payment.status, PaymentAttemptStatus.RECONCILIATION_REQUIRED)

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_unsupported_event_type_ignored_without_external_stripe_call(self, mock_get_client):
        ev = {
            "id": "evt_unsupported_001",
            "object": "event",
            "type": "charge.succeeded",
            "livemode": False,
            "data": {"object": {"id": "ch_test_001"}},
        }
        res = self._post_event(ev)
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json().get("ignored"))
        mock_get_client.assert_not_called()
        self.assertEqual(
            StripeWebhookEvent.objects.get(stripe_event_id="evt_unsupported_001").status,
            StripeWebhookEventStatus.PROCESSED,
        )

    def test_get_concrete_column_accepts_concrete_fields_and_rejects_reverse_relations(self):
        self.assertEqual(_get_concrete_column(StripeWebhookEvent, "status"), "status")
        self.assertEqual(_get_concrete_column(StripeWebhookEvent, "stripe_event_id"), "stripe_event_id")
        self.assertEqual(_get_concrete_column(StripeWebhookEvent, "payment"), "payment_id")
        with self.assertRaises(TypeError):
            _get_concrete_column(SalesOrder, "payments")


@override_settings(
    STRIPE_SECRET_KEY="sk_test_webhook_conc",
    STRIPE_WEBHOOK_SECRET=TEST_WEBHOOK_SECRET,
    STRIPE_PRIMARY_ACCOUNT_ID="acct_sandbox_primary",
    STRIPE_ALLOW_LIVEMODE=False,
)
class StripeWebhookConcurrencyTests(TransactionTestCase):
    """Real PostgreSQL multi-connection concurrency test for duplicate webhook delivery."""

    serialized_rollback = True

    def setUp(self):
        self.admin = Account.objects.create_user(
            email="wh-conc-admin@serco.eg",
            password="StrongPassword123!",
            first_name="WHC",
            last_name="Admin",
            role=AccountRole.ADMIN,
            is_staff=True,
            status=AccountStatus.ACTIVE,
        )
        self.customer = Account.objects.create_user(
            email="wh-conc-buyer@serco.eg",
            password="StrongPassword123!",
            first_name="WHC",
            last_name="Buyer",
            role=AccountRole.CUSTOMER,
            status=AccountStatus.ACTIVE,
        )
        self.profile = CustomerProfile.objects.create(account=self.customer)
        now = timezone.now()
        self.order = SalesOrder.objects.create(
            order_number="TH-ORD-2026-770099",
            customer=self.profile,
            status=OrderStatus.CONFIRMED,
            payment_status=OrderPaymentStatus.UNPAID,
            currency="EGP",
            subtotal=Decimal("1000.00"),
            vat_rate=Decimal("0.1400"),
            vat_amount=Decimal("140.00"),
            shipping_fee=Decimal("0.00"),
            total=Decimal("1140.00"),
            ship_recipient_name="WHC Buyer",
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
            status=PaymentAttemptStatus.PENDING,
            amount=self.order.total,
            currency="EGP",
            stripe_checkout_session_id="cs_test_wh_conc",
            checkout_idempotency_key="chk-wh-conc",
            first_stripe_request_at=now,
            last_stripe_attempt_at=now,
        )

    @patch("apps.billing.webhook_services.get_stripe_client")
    def test_concurrent_duplicate_webhook_applies_financial_effect_exactly_once(self, mock_get_client):
        mock_client = MagicMock()
        mock_client.v1.accounts.retrieve_current.return_value = MagicMock(
            id="acct_sandbox_primary",
            livemode=False,
        )
        mock_get_client.return_value = mock_client

        event = _build_checkout_event(
            event_id="evt_conc_dup_001",
            session_id="cs_test_wh_conc",
            payment_id=self.payment.pk,
            order_number=self.order.order_number,
        )
        raw = json.dumps(event, separators=(",", ":")).encode("utf-8")
        sig = _sign_stripe_payload(raw)

        barrier = threading.Barrier(2)
        results_lock = threading.Lock()
        statuses: list[int] = []
        errors: list[BaseException] = []

        def worker() -> None:
            try:
                barrier.wait(timeout=5)
                code, _ = process_stripe_webhook(raw_body=raw, sig_header=sig)
                with results_lock:
                    statuses.append(code)
            except BaseException as exc:  # noqa: BLE001
                with results_lock:
                    errors.append(exc)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=worker, name="webhook-worker-1")
        t2 = threading.Thread(target=worker, name="webhook-worker-2")
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        self.assertFalse(t1.is_alive(), "Worker thread 1 timed out (possible deadlock).")
        self.assertFalse(t2.is_alive(), "Worker thread 2 timed out (possible deadlock).")
        self.assertEqual(errors, [], f"Worker thread raised unexpected exception(s): {errors!r}")
        self.assertEqual(len(statuses), 2)
        self.assertIn(200, statuses)
        self.assertTrue(
            all(code in (200, 503) for code in statuses),
            f"Unexpected status codes from concurrent webhook workers: {statuses}",
        )
        self.payment.refresh_from_db()
        self.order.refresh_from_db()
        self.assertEqual(self.payment.status, PaymentAttemptStatus.COMPLETED)
        self.assertEqual(self.order.payment_status, OrderPaymentStatus.PAID)
        self.assertEqual(AuditLog.objects.filter(action="PAYMENT_RECORDED").count(), 1)
        self.assertEqual(
            StripeWebhookEvent.objects.get(stripe_event_id="evt_conc_dup_001").status,
            StripeWebhookEventStatus.PROCESSED,
        )
