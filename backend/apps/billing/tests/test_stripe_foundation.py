"""WP-F05-5 Task 1: Backend Foundation tests for Stripe Sandbox client, models & constraints."""
from __future__ import annotations

from decimal import Decimal
import os
import subprocess
import sys
from unittest.mock import MagicMock

from django.db import IntegrityError, transaction
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone

from apps.accounts.models import Account, AccountRole, AccountStatus, CustomerProfile
from apps.billing.models import (
    Payment,
    PaymentAttemptStatus,
    PaymentMethod,
    Refund,
    RefundStatus,
    StripeWebhookEvent,
    StripeWebhookEventStatus,
)
from apps.billing.stripe_client import (
    StripeAccountVerificationError,
    StripeConfigurationError,
    get_stripe_client,
    get_stripe_publishable_key,
    get_stripe_webhook_secret,
    to_stripe_minor_units,
    validate_stripe_publishable_key,
    validate_stripe_secret_key,
    verify_primary_sandbox_account,
)
from apps.orders.models import OrderPaymentStatus, OrderStatus, SalesOrder
from common.exceptions import ToolHubDomainError


class StripeClientFoundationTests(SimpleTestCase):
    """Unit tests for StripeClient configuration, Sandbox safeguards & primary account verification."""

    @override_settings(STRIPE_SECRET_KEY="", STRIPE_ALLOW_LIVEMODE=False)
    def test_missing_secret_key_fails_closed(self):
        with self.assertRaises(StripeConfigurationError):
            get_stripe_client()

    @override_settings(STRIPE_WEBHOOK_SECRET="")
    def test_missing_webhook_secret_fails_closed(self):
        with self.assertRaises(StripeConfigurationError):
            get_stripe_webhook_secret()

    @override_settings(STRIPE_ALLOW_LIVEMODE=False)
    def test_live_secret_key_rejected_in_sandbox_mode(self):
        with self.assertRaises(StripeConfigurationError):
            validate_stripe_secret_key("sk_live_example_rejected")

    @override_settings(STRIPE_SECRET_KEY="sk_test_sandbox_only_mock", STRIPE_ALLOW_LIVEMODE=False)
    def test_valid_sandbox_key_creates_modern_stripe_client(self):
        client = get_stripe_client()
        self.assertTrue(hasattr(client, "v1"))
        self.assertTrue(hasattr(client.v1.accounts, "retrieve_current"))

    @override_settings(STRIPE_PRIMARY_ACCOUNT_ID="acct_sandbox_primary")
    def test_verify_primary_sandbox_account_matches(self):
        mock_client = MagicMock()
        mock_client.v1.accounts.retrieve_current.return_value = MagicMock(
            id="acct_sandbox_primary",
            livemode=False,
        )

        account_id = verify_primary_sandbox_account(client=mock_client)
        self.assertEqual(account_id, "acct_sandbox_primary")
        mock_client.v1.accounts.retrieve_current.assert_called_once_with()

    @override_settings(STRIPE_PRIMARY_ACCOUNT_ID="acct_sandbox_primary")
    def test_verify_primary_sandbox_account_rejects_livemode_true(self):
        mock_client = MagicMock()
        mock_client.v1.accounts.retrieve_current.return_value = MagicMock(
            id="acct_sandbox_primary",
            livemode=True,
        )

        with self.assertRaises(StripeAccountVerificationError):
            verify_primary_sandbox_account(client=mock_client)

    @override_settings(STRIPE_PRIMARY_ACCOUNT_ID="acct_sandbox_primary")
    def test_verify_primary_sandbox_account_accepts_absent_livemode_attribute(self):
        from types import SimpleNamespace

        mock_client = MagicMock()
        mock_client.v1.accounts.retrieve_current.return_value = SimpleNamespace(
            id="acct_sandbox_primary",
            object="account",
        )

        account_id = verify_primary_sandbox_account(client=mock_client)
        self.assertEqual(account_id, "acct_sandbox_primary")

    @override_settings(STRIPE_ALLOW_LIVEMODE=False)
    def test_publishable_key_rejects_live_and_malformed_and_accepts_test(self):
        with self.assertRaises(StripeConfigurationError):
            validate_stripe_publishable_key("pk_live_example_rejected")
        with self.assertRaises(StripeConfigurationError):
            validate_stripe_publishable_key("")
        with self.assertRaises(StripeConfigurationError):
            validate_stripe_publishable_key("invalid_key_format")
        self.assertEqual(
            validate_stripe_publishable_key("pk_test_sandbox_example"),
            "pk_test_sandbox_example",
        )

    @override_settings(STRIPE_PUBLISHABLE_KEY="pk_test_from_settings", STRIPE_ALLOW_LIVEMODE=False)
    def test_get_stripe_publishable_key_uses_validator(self):
        self.assertEqual(get_stripe_publishable_key(), "pk_test_from_settings")

    def test_prod_settings_enforce_sandbox_and_reject_simulated_card_env(self):
        env_ok = os.environ.copy()
        env_ok.pop("ALLOW_SIMULATED_CARD_PAYMENTS", None)
        env_ok.pop("STRIPE_ALLOW_LIVEMODE", None)
        env_ok["DJANGO_SECRET_KEY"] = "test-prod-check-secret"
        proc_ok = subprocess.run(
            [
                sys.executable,
                "-c",
                "import config.settings.prod as p; assert p.STRIPE_ALLOW_LIVEMODE is False; assert p.ALLOW_SIMULATED_CARD_PAYMENTS is False",
            ],
            env=env_ok,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc_ok.returncode, 0, msg=proc_ok.stderr)

        env_bad = env_ok.copy()
        env_bad["ALLOW_SIMULATED_CARD_PAYMENTS"] = "True"
        proc_bad = subprocess.run(
            [sys.executable, "-c", "import config.settings.prod"],
            env=env_bad,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertNotEqual(proc_bad.returncode, 0)
        self.assertIn("ImproperlyConfigured", proc_bad.stderr)

    @override_settings(STRIPE_PRIMARY_ACCOUNT_ID="acct_sandbox_primary")
    def test_verify_primary_sandbox_account_mismatch_fails_closed(self):
        mock_client = MagicMock()
        mock_client.v1.accounts.retrieve_current.return_value = MagicMock(id="acct_other_account")

        with self.assertRaises(StripeAccountVerificationError):
            verify_primary_sandbox_account(client=mock_client)

    @override_settings(STRIPE_PRIMARY_ACCOUNT_ID="")
    def test_verify_primary_sandbox_account_missing_expected_id_fails_closed(self):
        with self.assertRaises(StripeConfigurationError):
            verify_primary_sandbox_account(client=MagicMock())

    @override_settings(STRIPE_PRIMARY_ACCOUNT_ID="acct_sandbox_primary")
    def test_verify_primary_sandbox_account_api_error_fails_closed(self):
        mock_client = MagicMock()
        mock_client.v1.accounts.retrieve_current.side_effect = RuntimeError("network down")

        with self.assertRaises(StripeAccountVerificationError):
            verify_primary_sandbox_account(client=mock_client)

    def test_to_stripe_minor_units_egp_decimal_exactness(self):
        self.assertEqual(to_stripe_minor_units(Decimal("1000.00")), 100000)
        self.assertEqual(to_stripe_minor_units(Decimal("14.55")), 1455)
        with self.assertRaises(ToolHubDomainError):
            to_stripe_minor_units(Decimal("0.00"))
        with self.assertRaises(ToolHubDomainError):
            to_stripe_minor_units(Decimal("-5.00"))


class StripeModelsFoundationTests(TestCase):
    """DB-backed tests for Payment, Refund, and StripeWebhookEvent foundation schema."""

    def setUp(self):
        self.admin_account = Account.objects.create_user(
            email="stripe-foundation-admin@serco.eg",
            password="StrongPassword123!",
            first_name="Stripe",
            last_name="Admin",
            role=AccountRole.ADMIN,
            is_staff=True,
            status=AccountStatus.ACTIVE,
        )
        self.account = Account.objects.create_user(
            email="stripe-foundation@serco.eg",
            password="StrongPassword123!",
            first_name="Stripe",
            last_name="Tester",
            role=AccountRole.CUSTOMER,
            status=AccountStatus.ACTIVE,
        )
        self.profile = CustomerProfile.objects.create(account=self.account)
        now = timezone.now()
        self.order = SalesOrder.objects.create(
            order_number="TH-ORD-2026-990001",
            customer=self.profile,
            status=OrderStatus.CONFIRMED,
            payment_status=OrderPaymentStatus.UNPAID,
            currency="EGP",
            subtotal=Decimal("1000.00"),
            vat_rate=Decimal("0.1400"),
            vat_amount=Decimal("140.00"),
            shipping_fee=Decimal("0.00"),
            total=Decimal("1140.00"),
            ship_recipient_name="Stripe Tester",
            ship_phone="+201000000001",
            ship_line1="123 Industrial Rd",
            ship_city="Cairo",
            ship_governorate="Cairo",
            confirmed_at=now,
            stock_committed_at=now,
            confirmed_by=self.admin_account,
        )

    def test_payment_stripe_fields_and_one_active_checkout_constraint(self):
        now = timezone.now()
        p1 = Payment.objects.create(
            sales_order=self.order,
            method=PaymentMethod.STRIPE_CHECKOUT,
            status=PaymentAttemptStatus.PENDING,
            amount=self.order.total,
            currency="EGP",
            checkout_idempotency_key="chk-test-001",
            stripe_checkout_session_id="cs_test_001",
            first_stripe_request_at=now,
            last_stripe_attempt_at=now,
        )
        self.assertFalse(p1.is_quarantined)

        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                Payment.objects.create(
                    sales_order=self.order,
                    method=PaymentMethod.STRIPE_CHECKOUT,
                    status=PaymentAttemptStatus.RECONCILIATION_REQUIRED,
                    amount=self.order.total,
                    currency="EGP",
                    checkout_idempotency_key="chk-test-002",
                )

    def test_refund_stripe_fields_and_processing_reconciliation_statuses(self):
        now = timezone.now()
        payment = Payment.objects.create(
            sales_order=self.order,
            method=PaymentMethod.STRIPE_CHECKOUT,
            status=PaymentAttemptStatus.COMPLETED,
            amount=self.order.total,
            currency="EGP",
            paid_at=now,
            stripe_payment_intent_id="pi_test_001",
        )
        refund = Refund.objects.create(
            refund_number="TH-RFD-2026-990001",
            payment=payment,
            amount=Decimal("500.00"),
            currency="EGP",
            status=RefundStatus.PROCESSING,
            stripe_refund_id="re_test_001",
            stripe_idempotency_key="rfd-TH-RFD-2026-990001",
            first_stripe_request_at=now,
            last_stripe_attempt_at=now,
        )
        refund.status = RefundStatus.RECONCILIATION_REQUIRED
        refund.save(update_fields=["status"])
        refund.refresh_from_db()
        self.assertEqual(refund.status, RefundStatus.RECONCILIATION_REQUIRED)

    def test_stripe_webhook_event_unique_nullable_payment_and_multiple_incidents(self):
        payment = Payment.objects.create(
            sales_order=self.order,
            method=PaymentMethod.STRIPE_CHECKOUT,
            status=PaymentAttemptStatus.COMPLETED,
            amount=self.order.total,
            currency="EGP",
            paid_at=timezone.now(),
            is_quarantined=True,
            quarantined_at=timezone.now(),
            quarantine_reason="Conflicting refund events",
        )

        # Uncorrelatable quarantined event with payment=NULL
        orphan = StripeWebhookEvent.objects.create(
            stripe_event_id="evt_test_orphan_001",
            event_type="checkout.session.completed",
            status=StripeWebhookEventStatus.QUARANTINED,
            error_message="Missing metadata.payment_id",
            payment=None,
        )
        self.assertIsNone(orphan.payment)

        # Unique stripe_event_id enforced
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                StripeWebhookEvent.objects.create(
                    stripe_event_id="evt_test_orphan_001",
                    event_type="checkout.session.completed",
                    status=StripeWebhookEventStatus.RECEIVED,
                )

        # Multiple independent unresolved incidents on one Payment
        StripeWebhookEvent.objects.create(
            stripe_event_id="evt_test_inc_1",
            event_type="refund.updated",
            status=StripeWebhookEventStatus.QUARANTINED,
            payment=payment,
        )
        StripeWebhookEvent.objects.create(
            stripe_event_id="evt_test_inc_2",
            event_type="refund.updated",
            status=StripeWebhookEventStatus.QUARANTINED,
            payment=payment,
        )
        unresolved = payment.webhook_events.filter(
            status=StripeWebhookEventStatus.QUARANTINED,
            resolved_at__isnull=True,
        )
        self.assertEqual(unresolved.count(), 2)
