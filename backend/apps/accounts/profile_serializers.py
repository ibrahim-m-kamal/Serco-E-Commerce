"""
WP-03 Customer Profile, Address Book, and Business Application serializers (DM-20 through DM-25).
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from rest_framework import serializers

from apps.accounts.models import Address, CustomerProfile, CustomerType
from apps.accounts.serializers import serialize_account_summary
from common.exceptions import ToolHubDomainError
from common.serializers import StrictSerializer

# Fields explicitly rejected with 400 FIELD_NOT_WRITABLE on PATCH /api/v1/me/ (AQ-06, D-33).
NON_WRITABLE_PROFILE_FIELDS: frozenset[str] = frozenset(
    {
        "company_name",
        "tax_registration_number",
        "commercial_register_number",
        "customer_type",
        "approval_status",
        "role",
        "is_staff",
        "is_superuser",
    }
)


# ---------------------------------------------------------------------------
# Response Serializers (DM-20, DM-22, DM-25)
# ---------------------------------------------------------------------------


def serialize_address(address: Address) -> dict[str, Any]:
    """Serialize DM-22 Address."""
    return {
        "id": address.pk,
        "label": address.label,
        "recipient_name": address.recipient_name,
        "phone": address.phone,
        "line1": address.line1,
        "line2": address.line2,
        "city": address.city,
        "governorate": address.governorate,
        "postal_code": address.postal_code,
        "country": address.country,
        "is_default": address.is_default,
    }


def serialize_profile(profile: CustomerProfile) -> dict[str, Any]:
    """Serialize DM-20 Profile (deliberately omits reviewed_by_id)."""
    default_addr = Address.objects.filter(customer=profile, is_default=True).first()
    data: dict[str, Any] = {
        "id": profile.pk,
        "account": serialize_account_summary(profile.account),
        "customer_type": profile.customer_type,
        "approval_status": profile.approval_status,
        "reviewed_at": profile.reviewed_at.isoformat() if profile.reviewed_at else None,
        "rejection_reason": profile.rejection_reason,
        "default_address": serialize_address(default_addr) if default_addr else None,
    }
    if profile.customer_type == CustomerType.BUSINESS:
        data.update(
            {
                "company_name": profile.company_name,
                "tax_registration_number": profile.tax_registration_number,
                "commercial_register_number": profile.commercial_register_number,
                "contact_person_name": profile.contact_person_name,
                "contact_person_phone": profile.contact_person_phone,
                "contact_person_email": profile.contact_person_email,
            }
        )
    return data


def serialize_business_application(profile: CustomerProfile) -> dict[str, Any]:
    """Serialize DM-25 BusinessApplication (deliberately omits reviewed_by_id)."""
    company = None
    if profile.customer_type == CustomerType.BUSINESS:
        company = {
            "company_name": profile.company_name,
            "tax_registration_number": profile.tax_registration_number,
            "commercial_register_number": profile.commercial_register_number,
            "contact_person_name": profile.contact_person_name,
            "contact_person_phone": profile.contact_person_phone,
            "contact_person_email": profile.contact_person_email,
        }
    return {
        "customer_type": profile.customer_type,
        "approval_status": profile.approval_status,
        "submitted_at": profile.updated_at.isoformat(),
        "reviewed_at": profile.reviewed_at.isoformat() if profile.reviewed_at else None,
        "rejection_reason": profile.rejection_reason,
        "company": company,
    }


# ---------------------------------------------------------------------------
# Request Serializers (DM-21, API-018, DM-23, DM-24)
# ---------------------------------------------------------------------------


class ProfileUpdateSerializer(StrictSerializer):
    """DM-21 ProfileUpdateRequest. Rejects legal/privilege fields with 400 FIELD_NOT_WRITABLE."""

    first_name = serializers.CharField(max_length=100, required=False)
    last_name = serializers.CharField(max_length=100, required=False)
    phone = serializers.CharField(max_length=20, required=False, allow_null=True, allow_blank=True)
    contact_person_name = serializers.CharField(
        max_length=150, required=False, allow_null=True, allow_blank=True
    )
    contact_person_phone = serializers.CharField(
        max_length=20, required=False, allow_null=True, allow_blank=True
    )
    contact_person_email = serializers.EmailField(
        max_length=254, required=False, allow_null=True, allow_blank=True
    )
    preferred_language_code = serializers.CharField(max_length=10, required=False)

    def to_internal_value(self, data: Any) -> Any:
        if isinstance(data, Mapping):
            forbidden = sorted(str(k) for k in data.keys() if k in NON_WRITABLE_PROFILE_FIELDS)
            if forbidden:
                raise ToolHubDomainError(
                    "FIELD_NOT_WRITABLE",
                    message="One or more fields cannot be modified through this endpoint.",
                    details={
                        "field_errors": [
                            {
                                "field": f,
                                "code": "field_not_writable",
                                "message": "This field is not writable.",
                            }
                            for f in forbidden
                        ]
                    },
                )
        return super().to_internal_value(data)


class CloseAccountSerializer(StrictSerializer):
    """API-018 Close account request."""

    current_password = serializers.CharField(write_only=True, min_length=1, max_length=128)


class AddressWriteSerializer(StrictSerializer):
    """DM-23 AddressWriteRequest (supports both POST create and PATCH partial update)."""

    label = serializers.CharField(max_length=50, required=False, allow_null=True, allow_blank=True)
    recipient_name = serializers.CharField(max_length=150)
    phone = serializers.CharField(max_length=20)
    line1 = serializers.CharField(max_length=200)
    line2 = serializers.CharField(max_length=200, required=False, allow_null=True, allow_blank=True)
    city = serializers.CharField(max_length=100)
    governorate = serializers.CharField(max_length=100)
    postal_code = serializers.CharField(
        max_length=20, required=False, allow_null=True, allow_blank=True
    )
    country = serializers.CharField(max_length=100, required=False, default="Egypt")
    is_default = serializers.BooleanField(required=False, default=False)


class BusinessApplicationSerializer(StrictSerializer):
    """DM-24 BusinessApplicationRequest."""

    company_name = serializers.CharField(max_length=150)
    tax_registration_number = serializers.CharField(max_length=30)
    commercial_register_number = serializers.CharField(max_length=30)
    contact_person_name = serializers.CharField(max_length=150)
    contact_person_phone = serializers.CharField(
        max_length=20, required=False, allow_null=True, allow_blank=True
    )
    contact_person_email = serializers.EmailField(
        max_length=254, required=False, allow_null=True, allow_blank=True
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if not attrs.get("contact_person_phone") and not attrs.get("contact_person_email"):
            raise serializers.ValidationError(
                {
                    "contact_person_phone": [
                        "At least one of contact_person_phone or contact_person_email is required."
                    ]
                }
            )
        return attrs
