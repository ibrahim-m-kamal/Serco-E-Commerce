"""Centralized Stripe Sandbox client foundation (WP-F05-5 Task 1).

Uses modern `stripe.StripeClient` exclusively (never legacy global `stripe.api_key`).
Strictly enforces Sandbox/Test Mode and primary account verification via
`client.v1.accounts.retrieve_current()` (GET /v1/account).
"""
from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from django.conf import settings
from stripe import StripeClient

from common.exceptions import ToolHubDomainError


class StripeConfigurationError(ToolHubDomainError):
    """Raised when Stripe Sandbox configuration is missing, invalid, or unsafe."""

    def __init__(self, message: str) -> None:
        super().__init__("SERVER_ERROR", message=message)


class StripeAccountVerificationError(ToolHubDomainError):
    """Raised when primary Stripe Sandbox account identity cannot be verified."""

    def __init__(self, message: str) -> None:
        super().__init__("SERVER_ERROR", message=message)


def validate_stripe_secret_key(secret_key: str | None) -> str:
    """Validate that STRIPE_SECRET_KEY is configured and strictly Sandbox/Test Mode."""
    cleaned = (secret_key or "").strip()
    if not cleaned:
        raise StripeConfigurationError("Stripe secret key is not configured.")

    allow_livemode = bool(getattr(settings, "STRIPE_ALLOW_LIVEMODE", False))
    if not allow_livemode:
        if cleaned.startswith("sk_live_") or cleaned.startswith("rk_live_"):
            raise StripeConfigurationError("Live-mode Stripe secret keys are prohibited in Sandbox mode.")
        if not (cleaned.startswith("sk_test_") or cleaned.startswith("rk_test_")):
            raise StripeConfigurationError("Stripe secret key must be a valid Sandbox/Test Mode key.")

    return cleaned


def validate_stripe_publishable_key(publishable_key: str | None) -> str:
    """Validate that STRIPE_PUBLISHABLE_KEY is configured and strictly Sandbox/Test Mode."""
    cleaned = (publishable_key or "").strip()
    if not cleaned:
        raise StripeConfigurationError("Stripe publishable key is not configured.")

    allow_livemode = bool(getattr(settings, "STRIPE_ALLOW_LIVEMODE", False))
    if not allow_livemode:
        if cleaned.startswith("pk_live_"):
            raise StripeConfigurationError("Live-mode Stripe publishable keys are prohibited in Sandbox mode.")
        if not cleaned.startswith("pk_test_"):
            raise StripeConfigurationError("Stripe publishable key must be a valid Sandbox/Test Mode key.")

    return cleaned


def get_stripe_publishable_key() -> str:
    """Return validated Sandbox STRIPE_PUBLISHABLE_KEY or fail closed."""
    return validate_stripe_publishable_key(getattr(settings, "STRIPE_PUBLISHABLE_KEY", ""))


def get_stripe_webhook_secret() -> str:
    """Return configured STRIPE_WEBHOOK_SECRET or fail closed."""
    secret = (getattr(settings, "STRIPE_WEBHOOK_SECRET", "") or "").strip()
    if not secret:
        raise StripeConfigurationError("Stripe webhook signing secret is not configured.")
    return secret


def get_stripe_client() -> StripeClient:
    """Construct a modern StripeClient validated for Sandbox/Test Mode.

    Does not perform any network calls on initialization.
    """
    secret_key = validate_stripe_secret_key(getattr(settings, "STRIPE_SECRET_KEY", ""))
    return StripeClient(secret_key)


def verify_primary_sandbox_account(client: StripeClient | None = None) -> str:
    """Verify primary Sandbox account identity via GET /v1/account (retrieve_current).

    Never uses Connect `retrieve(account_id)`. Fails closed on missing config,
    API failure, or account mismatch. Must be called outside database locks.
    """
    expected_id = (getattr(settings, "STRIPE_PRIMARY_ACCOUNT_ID", "") or "").strip()
    if not expected_id:
        raise StripeConfigurationError("STRIPE_PRIMARY_ACCOUNT_ID is not configured.")

    stripe_client = client if client is not None else get_stripe_client()
    try:
        account: Any = stripe_client.v1.accounts.retrieve_current()
    except Exception as exc:  # noqa: BLE001
        raise StripeAccountVerificationError("Unable to verify primary Stripe Sandbox account.") from exc

    retrieved_id = getattr(account, "id", None)
    if not retrieved_id or retrieved_id != expected_id:
        raise StripeAccountVerificationError("Authenticated Stripe account does not match expected Sandbox account.")

    # Stripe's /v1/account response omits `livemode`; Test Mode is enforced by
    # validate_stripe_secret_key() (sk_test_). Reject explicitly if livemode is True.
    livemode = getattr(account, "livemode", None)
    if livemode is True:
        raise StripeAccountVerificationError("Authenticated Stripe account must be in Sandbox/Test Mode (livemode=False).")

    return str(retrieved_id)


def to_stripe_minor_units(amount: Decimal) -> int:
    """Convert a positive EGP Decimal amount (exponent 2) to integer minor units without float."""
    if not isinstance(amount, Decimal) or amount <= Decimal("0.00"):
        raise ToolHubDomainError("VALIDATION_ERROR", message="Payment amount must be a positive Decimal.")
    minor = (amount * Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    return int(minor)
