"""WP-F05-5 Task 2: Secure Stripe Checkout Session API tests (PostgreSQL 16)."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone as dt_timezone
from decimal import Decimal
import threading
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from django.db import close_old_connections, connections
from django.test import TransactionTestCase, override_settings
from django.utils import timezone
from rest_framework.test import APITestCase
import stripe

from apps.accounts.models import Account, AccountRole, AccountStatus, AuditLog, CustomerProfile
from apps.billing.models import Payment, PaymentAttemptStatus, PaymentMethod
from apps.billing.services import create_stripe_checkout_session
from apps.orders.models import OrderPaymentStatus, OrderStatus, SalesOrder


@override_settings(
    STRIPE_SECRET_KEY="sk_test_checkout_api_mock",
    STRIPE_PRIMARY_ACCOUNT_ID="acct_sandbox_primary",
    STRIPE_ALLOW_LIVEMODE=False,
    FRONTEND_BASE_URL="http://localhost:5173",
)
class StripeCheckoutSessionAPITests(APITestCase):
    """End-to-end API tests for POST /api/v1/orders/{order_number}/payments/stripe/checkout-session/."""

    def setUp(self):
        self.admin = Account.objects.create_user(
            email="checkout-admin@serco.eg",
            password="StrongPassword123!",
            first_name="Checkout",
            last_name="Admin",
            role=AccountRole.ADMIN,
            is_staff=True,
            status=AccountStatus.ACTIVE,
        )
        self.customer = Account.objects.create_user(
            email="checkout-buyer@serco.eg",
            password="StrongPassword123!",
            first_name="Checkout",
            last_name="Buyer",
            role=AccountRole.CUSTOMER,
            status=AccountStatus.ACTIVE,
        )
        self.profile = CustomerProfile.objects.create(account=self.customer)

        self.other_customer = Account.objects.create_user(
            email="other-buyer@serco.eg",
            password="StrongPassword123!",
            first_name="Other",
            last_name="Buyer",
            role=AccountRole.CUSTOMER,
            status=AccountStatus.ACTIVE,
        )
        self.other_profile = CustomerProfile.objects.create(account=self.other_customer)

        now = timezone.now()
        self.order = SalesOrder.objects.create(
            order_number="TH-ORD-2026-880001",
            customer=self.profile,
            status=OrderStatus.CONFIRMED,
            payment_status=OrderPaymentStatus.UNPAID,
            currency="USD",
            subtotal=Decimal("1000.00"),
            vat_rate=Decimal("0.1400"),
            vat_amount=Decimal("140.00"),
            shipping_fee=Decimal("0.00"),
            total=Decimal("1140.00"),
            ship_recipient_name="Checkout Buyer",
            ship_phone="+201000000001",
            ship_line1="123 Industrial Rd",
            ship_city="Cairo",
            ship_governorate="Cairo",
            confirmed_at=now,
            stock_committed_at=now,
            confirmed_by=self.admin,
        )
        self.url = f"/api/v1/orders/{self.order.order_number}/payments/stripe/checkout-session/"

    def _make_mock_client(self, session_id="cs_test_001", url="https://checkout.stripe.com/c/pay/cs_test_001"):
        mock_client = MagicMock()
        mock_client.v1.accounts.retrieve_current.return_value = MagicMock(
            id="acct_sandbox_primary",
            livemode=False,
        )
        expires_epoch = int((timezone.now() + timedelta(minutes=30)).timestamp())
        mock_client.v1.checkout.sessions.create.return_value = MagicMock(
            id=session_id,
            url=url,
            expires_at=expires_epoch,
            livemode=False,
        )
        return mock_client

    def test_unauthenticated_and_admin_rejected(self):
        res_anon = self.client.post(self.url, {}, format="json")
        self.assertEqual(res_anon.status_code, 401)

        self.client.force_authenticate(user=self.admin)
        res_admin = self.client.post(self.url, {}, format="json")
        self.assertEqual(res_admin.status_code, 403)

    @patch("apps.billing.services.get_stripe_client")
    def test_other_customer_receives_404_without_leak(self, mock_get_client):
        mock_get_client.return_value = self._make_mock_client()
        self.client.force_authenticate(user=self.other_customer)
        res = self.client.post(self.url, {}, format="json")
        self.assertEqual(res.status_code, 404)
        self.assertEqual(Payment.objects.count(), 0)

    @patch("apps.billing.services.get_stripe_client")
    def test_client_supplied_amount_currency_or_urls_rejected(self, mock_get_client):
        mock_get_client.return_value = self._make_mock_client()
        self.client.force_authenticate(user=self.customer)
        res = self.client.post(
            self.url,
            {"amount": "1.00", "currency": "USD", "success_url": "https://evil.example/"},
            format="json",
        )
        self.assertEqual(res.status_code, 400)
        self.assertEqual(Payment.objects.count(), 0)

    @patch("apps.billing.services.get_stripe_client")
    def test_confirmed_order_creates_checkout_session_and_persists_payment(self, mock_get_client):
        mock_client = self._make_mock_client()
        mock_get_client.return_value = mock_client
        self.client.force_authenticate(user=self.customer)

        res = self.client.post(f"{self.url}?lang=en", {}, format="json")
        self.assertEqual(res.status_code, 201)
        data = res.json()
        self.assertEqual(data["order_number"], self.order.order_number)
        self.assertEqual(data["session_id"], "cs_test_001")
        self.assertEqual(data["checkout_url"], "https://checkout.stripe.com/c/pay/cs_test_001")
        self.assertEqual(data["amount"], "1140.00")
        self.assertEqual(data["currency"], "USD")
        self.assertNotIn("sk_test_", str(data))

        payment = Payment.objects.get(pk=data["payment_id"])
        self.assertEqual(payment.method, PaymentMethod.STRIPE_CHECKOUT)
        self.assertEqual(payment.status, PaymentAttemptStatus.PENDING)
        self.assertEqual(payment.stripe_checkout_session_id, "cs_test_001")
        self.assertIsNotNone(payment.checkout_idempotency_key)

        call_kwargs = mock_client.v1.checkout.sessions.create.call_args.kwargs
        params = call_kwargs["params"]
        self.assertEqual(params["mode"], "payment")
        self.assertEqual(params["client_reference_id"], self.order.order_number)
        self.assertEqual(params["line_items"][0]["price_data"]["currency"], "usd")
        self.assertEqual(params["line_items"][0]["price_data"]["unit_amount"], 114000)
        self.assertEqual(
            params["success_url"],
            f"http://localhost:5173/en/orders/{self.order.order_number}?checkout=success",
        )
        self.assertEqual(
            params["cancel_url"],
            f"http://localhost:5173/en/orders/{self.order.order_number}?checkout=cancelled",
        )
        self.assertEqual(
            call_kwargs["options"]["idempotency_key"],
            payment.checkout_idempotency_key,
        )

    @patch("apps.billing.services.get_stripe_client")
    def test_repeated_request_reuses_unexpired_session_without_duplicate_stripe_call(self, mock_get_client):
        mock_client = self._make_mock_client()
        mock_get_client.return_value = mock_client
        self.client.force_authenticate(user=self.customer)

        res1 = self.client.post(self.url, {}, format="json")
        self.assertEqual(res1.status_code, 201)

        res2 = self.client.post(self.url, {}, format="json")
        self.assertEqual(res2.status_code, 200)
        self.assertEqual(res2.json()["session_id"], res1.json()["session_id"])
        self.assertEqual(Payment.objects.filter(sales_order=self.order).count(), 1)
        self.assertEqual(mock_client.v1.checkout.sessions.create.call_count, 1)

    @patch("apps.billing.services.get_stripe_client")
    def test_ineligible_orders_rejected(self, mock_get_client):
        mock_get_client.return_value = self._make_mock_client()
        self.client.force_authenticate(user=self.customer)

        # Pending review order
        pending_order = SalesOrder.objects.create(
            order_number="TH-ORD-2026-880002",
            customer=self.profile,
            status=OrderStatus.PENDING_REVIEW,
            payment_status=OrderPaymentStatus.UNPAID,
            currency="USD",
            subtotal=Decimal("500.00"),
            vat_rate=Decimal("0.1400"),
            vat_amount=Decimal("70.00"),
            shipping_fee=Decimal("0.00"),
            total=Decimal("570.00"),
            ship_recipient_name="Checkout Buyer",
            ship_phone="+201000000001",
            ship_line1="123 Industrial Rd",
            ship_city="Cairo",
            ship_governorate="Cairo",
        )
        res_pending = self.client.post(
            f"/api/v1/orders/{pending_order.order_number}/payments/stripe/checkout-session/",
            {},
            format="json",
        )
        self.assertEqual(res_pending.status_code, 409)

        # Already paid order
        Payment.objects.create(
            sales_order=self.order,
            method=PaymentMethod.STRIPE_CHECKOUT,
            status=PaymentAttemptStatus.COMPLETED,
            amount=self.order.total,
            currency="USD",
            paid_at=timezone.now(),
        )
        res_paid = self.client.post(self.url, {}, format="json")
        self.assertEqual(res_paid.status_code, 409)

    @patch("apps.billing.services.get_stripe_client")
    def test_transient_timeout_retains_pending_and_blocks_immediate_duplicate(self, mock_get_client):
        mock_client = self._make_mock_client()
        mock_client.v1.checkout.sessions.create.side_effect = TimeoutError("stripe timeout")
        mock_get_client.return_value = mock_client
        self.client.force_authenticate(user=self.customer)

        res1 = self.client.post(self.url, {}, format="json")
        self.assertEqual(res1.status_code, 500)

        payment = Payment.objects.get(sales_order=self.order)
        self.assertEqual(payment.status, PaymentAttemptStatus.PENDING)
        self.assertIsNone(payment.stripe_checkout_session_id)

        # Immediate retry within 30s guard returns 409 without creating a second attempt
        res2 = self.client.post(self.url, {}, format="json")
        self.assertEqual(res2.status_code, 409)
        self.assertEqual(Payment.objects.filter(sales_order=self.order).count(), 1)
        self.assertEqual(mock_client.v1.checkout.sessions.create.call_count, 1)

    @patch("apps.billing.services.get_stripe_client")
    def test_invalid_request_error_marks_failed_and_23h_window_marks_reconciliation_required(
        self, mock_get_client
    ):
        mock_client = self._make_mock_client()
        mock_client.v1.checkout.sessions.create.side_effect = stripe.InvalidRequestError(
            "bad params", param="currency"
        )
        mock_get_client.return_value = mock_client
        self.client.force_authenticate(user=self.customer)

        res = self.client.post(self.url, {}, format="json")
        self.assertEqual(res.status_code, 500)
        failed_payment = Payment.objects.get(sales_order=self.order)
        self.assertEqual(failed_payment.status, PaymentAttemptStatus.FAILED)

        # Ambiguous attempt older than 23h transitions to RECONCILIATION_REQUIRED
        old_time = timezone.now() - timedelta(hours=24)
        stale = Payment.objects.create(
            sales_order=self.order,
            method=PaymentMethod.STRIPE_CHECKOUT,
            status=PaymentAttemptStatus.PENDING,
            amount=self.order.total,
            currency="USD",
            checkout_idempotency_key="chk-stale-24h",
            first_stripe_request_at=old_time,
            last_stripe_attempt_at=old_time,
        )
        res_stale = self.client.post(self.url, {}, format="json")
        self.assertEqual(res_stale.status_code, 409)
        stale.refresh_from_db()
        self.assertEqual(stale.status, PaymentAttemptStatus.RECONCILIATION_REQUIRED)

    @patch("apps.billing.services.get_stripe_client")
    def test_returned_session_livemode_true_none_and_missing_are_rejected_and_quarantined(
        self, mock_get_client
    ):
        self.client.force_authenticate(user=self.customer)
        cases = [
            ("livemode_true", SimpleNamespace(id="cs_live_1", url="https://checkout.stripe.com/live", expires_at=None, livemode=True)),
            ("livemode_none", SimpleNamespace(id="cs_none_1", url="https://checkout.stripe.com/none", expires_at=None, livemode=None)),
            ("livemode_missing", SimpleNamespace(id="cs_miss_1", url="https://checkout.stripe.com/miss", expires_at=None)),
        ]
        for label, bad_session in cases:
            with self.subTest(case=label):
                Payment.objects.filter(sales_order=self.order).delete()
                AuditLog.objects.filter(action="CHECKOUT_SESSION_CREATED").delete()

                mock_client = self._make_mock_client()
                mock_client.v1.checkout.sessions.create.return_value = bad_session
                mock_get_client.return_value = mock_client

                res = self.client.post(self.url, {}, format="json")
                self.assertEqual(res.status_code, 500)
                self.assertNotIn("checkout_url", res.json())

                payment = Payment.objects.get(sales_order=self.order)
                self.assertEqual(payment.status, PaymentAttemptStatus.RECONCILIATION_REQUIRED)
                self.assertTrue(payment.is_quarantined)
                self.assertIsNotNone(payment.quarantined_at)
                self.assertIsNone(payment.stripe_checkout_session_id)
                self.assertIsNone(payment.checkout_url)
                self.assertIsNotNone(payment.checkout_idempotency_key)
                self.assertEqual(AuditLog.objects.filter(action="CHECKOUT_SESSION_CREATED").count(), 0)

                # Subsequent request cannot automatically create a new independent attempt
                res2 = self.client.post(self.url, {}, format="json")
                self.assertEqual(res2.status_code, 409)
                self.assertEqual(Payment.objects.filter(sales_order=self.order).count(), 1)

    @patch("apps.billing.services.get_stripe_client")
    def test_exact_23_hour_boundary_under_at_and_over(self, mock_get_client):
        self.client.force_authenticate(user=self.customer)
        t0 = datetime(2026, 12, 13, 12, 0, 0, tzinfo=dt_timezone.utc)

        # 1. Just under 23h (22h 59m 59s) -> eligible for retry, preserves first_stripe_request_at
        payment = Payment.objects.create(
            sales_order=self.order,
            method=PaymentMethod.STRIPE_CHECKOUT,
            status=PaymentAttemptStatus.PENDING,
            amount=self.order.total,
            currency="USD",
            checkout_idempotency_key="chk-boundary-under",
            first_stripe_request_at=t0,
            last_stripe_attempt_at=t0,
        )
        mock_client = self._make_mock_client(session_id="cs_test_under_23h")
        mock_get_client.return_value = mock_client

        with patch("apps.billing.services.timezone.now", return_value=t0 + timedelta(hours=22, minutes=59, seconds=59)):
            res_under = self.client.post(self.url, {}, format="json")
        self.assertEqual(res_under.status_code, 201)
        payment.refresh_from_db()
        self.assertEqual(payment.first_stripe_request_at, t0)
        self.assertEqual(payment.stripe_checkout_session_id, "cs_test_under_23h")

        # 2. Exactly 23h (23h 00m 00s) -> transitions to RECONCILIATION_REQUIRED without calling Stripe
        Payment.objects.filter(sales_order=self.order).delete()
        exact_payment = Payment.objects.create(
            sales_order=self.order,
            method=PaymentMethod.STRIPE_CHECKOUT,
            status=PaymentAttemptStatus.PENDING,
            amount=self.order.total,
            currency="USD",
            checkout_idempotency_key="chk-boundary-exact",
            first_stripe_request_at=t0,
            last_stripe_attempt_at=t0,
        )
        mock_client_exact = self._make_mock_client()
        mock_get_client.return_value = mock_client_exact

        with patch("apps.billing.services.timezone.now", return_value=t0 + timedelta(hours=23)):
            res_exact = self.client.post(self.url, {}, format="json")
        self.assertEqual(res_exact.status_code, 409)
        exact_payment.refresh_from_db()
        self.assertEqual(exact_payment.status, PaymentAttemptStatus.RECONCILIATION_REQUIRED)
        self.assertEqual(exact_payment.first_stripe_request_at, t0)
        self.assertEqual(mock_client_exact.v1.checkout.sessions.create.call_count, 0)

    @patch("apps.billing.services.get_stripe_client")
    def test_timeout_recovery_after_30s_reuses_same_idempotency_key(self, mock_get_client):
        self.client.force_authenticate(user=self.customer)
        t0 = datetime(2026, 12, 13, 12, 0, 0, tzinfo=dt_timezone.utc)

        mock_client = self._make_mock_client(session_id="cs_test_recovered")
        mock_client.v1.checkout.sessions.create.side_effect = TimeoutError("network timeout")
        mock_get_client.return_value = mock_client

        with patch("apps.billing.services.timezone.now", return_value=t0):
            res1 = self.client.post(self.url, {}, format="json")
        self.assertEqual(res1.status_code, 500)

        payment = Payment.objects.get(sales_order=self.order)
        original_key = payment.checkout_idempotency_key
        self.assertEqual(payment.status, PaymentAttemptStatus.PENDING)
        self.assertEqual(payment.first_stripe_request_at, t0)
        self.assertIsNone(payment.stripe_checkout_session_id)

        # Advance 35s (> 30s guard, < 23h window) and succeed on retry
        mock_client.v1.checkout.sessions.create.side_effect = None
        with patch("apps.billing.services.timezone.now", return_value=t0 + timedelta(seconds=35)):
            res2 = self.client.post(self.url, {}, format="json")
        self.assertEqual(res2.status_code, 201)
        self.assertEqual(Payment.objects.filter(sales_order=self.order).count(), 1)
        payment.refresh_from_db()
        self.assertEqual(payment.checkout_idempotency_key, original_key)
        self.assertEqual(payment.first_stripe_request_at, t0)
        self.assertEqual(payment.stripe_checkout_session_id, "cs_test_recovered")
        # Verify exact same idempotency_key was passed to Stripe on retry
        second_call_kwargs = mock_client.v1.checkout.sessions.create.call_args.kwargs
        self.assertEqual(second_call_kwargs["options"]["idempotency_key"], original_key)

    @patch("apps.billing.services.get_stripe_client")
    def test_tx2_audit_failure_rolls_back_session_and_recovers_on_retry(self, mock_get_client):
        self.client.force_authenticate(user=self.customer)
        t0 = datetime(2026, 12, 13, 12, 0, 0, tzinfo=dt_timezone.utc)

        mock_client = self._make_mock_client(session_id="cs_test_idem_tx2")
        mock_get_client.return_value = mock_client

        with patch("apps.billing.services.timezone.now", return_value=t0), patch(
            "apps.billing.services.record_audit", side_effect=RuntimeError("audit db error")
        ):
            res1 = self.client.post(self.url, {}, format="json")
        self.assertEqual(res1.status_code, 500)

        payment = Payment.objects.get(sales_order=self.order)
        original_key = payment.checkout_idempotency_key
        # Tx 2 rolled back completely: Session fields and audit log are NOT persisted
        self.assertEqual(payment.status, PaymentAttemptStatus.PENDING)
        self.assertIsNone(payment.stripe_checkout_session_id)
        self.assertIsNone(payment.reference)
        self.assertIsNone(payment.checkout_url)
        self.assertIsNone(payment.checkout_expires_at)
        self.assertEqual(AuditLog.objects.filter(action="CHECKOUT_SESSION_CREATED").count(), 0)

        # Retry after 35s with same key recovers and commits both Session + AuditLog atomically
        with patch("apps.billing.services.timezone.now", return_value=t0 + timedelta(seconds=35)):
            res2 = self.client.post(self.url, {}, format="json")
        self.assertEqual(res2.status_code, 201)
        self.assertEqual(Payment.objects.filter(sales_order=self.order).count(), 1)
        payment.refresh_from_db()
        self.assertEqual(payment.checkout_idempotency_key, original_key)
        self.assertEqual(payment.first_stripe_request_at, t0)
        self.assertEqual(payment.stripe_checkout_session_id, "cs_test_idem_tx2")
        self.assertEqual(AuditLog.objects.filter(action="CHECKOUT_SESSION_CREATED").count(), 1)
        self.assertEqual(
            mock_client.v1.checkout.sessions.create.call_args.kwargs["options"]["idempotency_key"],
            original_key,
        )


@override_settings(
    STRIPE_SECRET_KEY="sk_test_concurrency_mock",
    STRIPE_PRIMARY_ACCOUNT_ID="acct_sandbox_primary",
    STRIPE_ALLOW_LIVEMODE=False,
    FRONTEND_BASE_URL="http://localhost:5173",
)
class StripeCheckoutConcurrencyTests(TransactionTestCase):
    """Real PostgreSQL multi-connection concurrency test for Checkout creation."""

    serialized_rollback = True

    def setUp(self):
        self.admin = Account.objects.create_user(
            email="conc-admin@serco.eg",
            password="StrongPassword123!",
            first_name="Conc",
            last_name="Admin",
            role=AccountRole.ADMIN,
            is_staff=True,
            status=AccountStatus.ACTIVE,
        )
        self.customer = Account.objects.create_user(
            email="conc-buyer@serco.eg",
            password="StrongPassword123!",
            first_name="Conc",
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
            payment_status=OrderPaymentStatus.UNPAID,
            currency="USD",
            subtotal=Decimal("1000.00"),
            vat_rate=Decimal("0.1400"),
            vat_amount=Decimal("140.00"),
            shipping_fee=Decimal("0.00"),
            total=Decimal("1140.00"),
            ship_recipient_name="Conc Buyer",
            ship_phone="+201000000099",
            ship_line1="123 Industrial Rd",
            ship_city="Cairo",
            ship_governorate="Cairo",
            confirmed_at=now,
            stock_committed_at=now,
            confirmed_by=self.admin,
        )

    @patch("apps.billing.services.get_stripe_client")
    def test_concurrent_checkout_requests_create_single_active_payment(self, mock_get_client):
        mock_client = MagicMock()
        mock_client.v1.accounts.retrieve_current.return_value = MagicMock(
            id="acct_sandbox_primary",
            livemode=False,
        )
        expires_epoch = int((timezone.now() + timedelta(minutes=30)).timestamp())
        mock_client.v1.checkout.sessions.create.return_value = MagicMock(
            id="cs_test_conc_001",
            url="https://checkout.stripe.com/c/pay/cs_test_conc_001",
            expires_at=expires_epoch,
            livemode=False,
        )
        mock_get_client.return_value = mock_client

        barrier = threading.Barrier(2)
        results = []
        errors = []

        def worker():
            close_old_connections()
            try:
                barrier.wait(timeout=5)
                payment, created = create_stripe_checkout_session(
                    order_number=self.order.order_number,
                    customer_profile=self.profile,
                    actor=self.customer,
                    lang="en",
                )
                results.append((payment.pk, created))
            except Exception as exc:  # noqa: BLE001
                errors.append(exc)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=worker)
        t2 = threading.Thread(target=worker)
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        # Exactly 1 active Stripe Checkout Payment row exists in PostgreSQL
        self.assertEqual(Payment.objects.filter(sales_order=self.order).count(), 1)
        # Either 1 succeeded + 1 hit 409 in-flight guard, or 1 created + 1 reused the same persisted session
        self.assertEqual(len(results) + len(errors), 2)
        self.assertGreaterEqual(len(results), 1)
        self.assertEqual(mock_client.v1.checkout.sessions.create.call_count, 1)
