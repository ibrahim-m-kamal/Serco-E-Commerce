"""
WP-02 Authentication & Session serializers (DM-08 through DM-19).

All request serializers inherit from ``common.serializers.StrictSerializer``
so unknown fields (such as ``role``, ``is_staff``, ``is_superuser``) are
rejected globally with ``400 VALIDATION_ERROR``.
"""

from __future__ import annotations

from typing import Any

from rest_framework import serializers

from apps.accounts.models import Account, CustomerType, Session
from common.serializers import StrictSerializer


# ---------------------------------------------------------------------------
# Response Serializers (DM-10, DM-11, DM-12, DM-14)
# ---------------------------------------------------------------------------


def serialize_account_summary(account: Account) -> dict[str, Any]:
    """Serialize DM-11 AccountSummary."""
    profile = account.customer_profiles.select_related("preferred_language").first()
    return {
        "id": account.pk,
        "email": account.email,
        "first_name": account.first_name,
        "last_name": account.last_name,
        "phone": account.phone,
        "role": account.role,
        "is_superuser": account.is_superuser,
        "status": account.status,
        "customer_type": profile.customer_type if profile else None,
        "approval_status": profile.approval_status if profile else None,
        "preferred_language_code": profile.preferred_language.code if profile else None,
        "must_change_password": account.must_change_password,
        "date_joined": account.date_joined.isoformat(),
        "last_login": account.last_login.isoformat() if account.last_login else None,
    }


def serialize_token_pair(
    *,
    access_token: str,
    access_expires_at,
    session: Session,
) -> dict[str, Any]:
    """Serialize DM-10 TokenPair (never includes raw refresh token)."""
    return {
        "access": access_token,
        "access_expires_at": access_expires_at.isoformat(),
        "idle_expires_at": session.idle_expires_at.isoformat(),
        "absolute_expires_at": session.absolute_expires_at.isoformat(),
    }


def serialize_session(session: Session, *, current_session_id: int | None = None) -> dict[str, Any]:
    """Serialize DM-12 Session (never includes raw user_agent)."""
    return {
        "id": session.pk,
        "device_label": session.device_label,
        "started_at": session.started_at.isoformat(),
        "last_used_at": session.last_used_at.isoformat(),
        "ip_address": session.ip_address,
        "idle_expires_at": session.idle_expires_at.isoformat(),
        "absolute_expires_at": session.absolute_expires_at.isoformat(),
        "is_current": session.pk == current_session_id,
    }


# ---------------------------------------------------------------------------
# Request Serializers (DM-08, DM-09, DM-13, DM-15..DM-19)
# ---------------------------------------------------------------------------


class RegisterRequestSerializer(StrictSerializer):
    """DM-08 RegisterRequest."""

    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(write_only=True, min_length=1, max_length=128)
    first_name = serializers.CharField(max_length=100)
    last_name = serializers.CharField(max_length=100)
    phone = serializers.CharField(max_length=20, required=False, allow_null=True, allow_blank=True)
    customer_type = serializers.ChoiceField(choices=CustomerType.choices)
    company_name = serializers.CharField(max_length=150, required=False, allow_null=True, allow_blank=True)
    tax_registration_number = serializers.CharField(
        max_length=30, required=False, allow_null=True, allow_blank=True
    )
    commercial_register_number = serializers.CharField(
        max_length=30, required=False, allow_null=True, allow_blank=True
    )
    contact_person_name = serializers.CharField(
        max_length=150, required=False, allow_null=True, allow_blank=True
    )
    contact_person_phone = serializers.CharField(
        max_length=20, required=False, allow_null=True, allow_blank=True
    )
    contact_person_email = serializers.EmailField(
        max_length=254, required=False, allow_null=True, allow_blank=True
    )
    preferred_language_code = serializers.CharField(
        max_length=10, required=False, allow_null=True, allow_blank=True
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        ctype = attrs["customer_type"]
        business_required = (
            "company_name",
            "tax_registration_number",
            "commercial_register_number",
            "contact_person_name",
        )
        all_business_fields = business_required + ("contact_person_phone", "contact_person_email")

        errors: dict[str, list[str]] = {}
        if ctype == CustomerType.BUSINESS:
            for field in business_required:
                if not attrs.get(field):
                    errors[field] = ["This field is required for business accounts."]
            if not attrs.get("contact_person_phone") and not attrs.get("contact_person_email"):
                errors["contact_person_phone"] = [
                    "At least one of contact_person_phone or contact_person_email is required."
                ]
        else:
            for field in all_business_fields:
                if attrs.get(field):
                    errors[field] = ["This field is forbidden for individual accounts."]

        if errors:
            raise serializers.ValidationError(errors)
        return attrs


class LoginRequestSerializer(StrictSerializer):
    """DM-09 LoginRequest (email + password only)."""

    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(write_only=True, min_length=1, max_length=128)


class PasswordResetRequestSerializer(StrictSerializer):
    """DM-15 PasswordResetRequest."""

    email = serializers.EmailField(max_length=254)


class PasswordResetConfirmSerializer(StrictSerializer):
    """DM-16 PasswordResetConfirmRequest."""

    token = serializers.CharField(write_only=True, min_length=1, max_length=256)
    new_password = serializers.CharField(write_only=True, min_length=1, max_length=128)


class PasswordChangeSerializer(StrictSerializer):
    """DM-17 PasswordChangeRequest."""

    current_password = serializers.CharField(write_only=True, min_length=1, max_length=128)
    new_password = serializers.CharField(write_only=True, min_length=1, max_length=128)


class EmailChangeRequestSerializer(StrictSerializer):
    """DM-18 EmailChangeRequest."""

    new_email = serializers.EmailField(max_length=254)
    current_password = serializers.CharField(write_only=True, min_length=1, max_length=128)


class TokenConfirmSerializer(StrictSerializer):
    """DM-19 TokenConfirmRequest."""

    token = serializers.CharField(write_only=True, min_length=1, max_length=256)


class ReactivationRequestSerializer(StrictSerializer):
    """DM-13 ReactivationRequest."""

    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(write_only=True, min_length=1, max_length=128)
    confirm = serializers.BooleanField()
    token = serializers.CharField(
        write_only=True, required=False, allow_null=True, allow_blank=True, max_length=256
    )
