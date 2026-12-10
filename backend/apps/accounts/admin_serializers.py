"""
WP-04 Administration & Store Settings serializers (DM-67 through DM-79).
"""

from __future__ import annotations

from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from rest_framework import serializers

from apps.accounts.models import (
    Account,
    AccountStatus,
    AdminPermission,
    AuditLog,
    CustomerProfile,
    CustomerType,
    PermissionEffect,
)
from apps.store_settings.models import StoreSetting
from common.exceptions import ToolHubDomainError
from common.serializers import StrictSerializer


# ---------------------------------------------------------------------------
# Response Serializers (DM-67, DM-68, DM-70, DM-72, DM-77, DM-78)
# ---------------------------------------------------------------------------


def _company_dict(profile: CustomerProfile) -> dict[str, Any] | None:
    if profile.customer_type != CustomerType.BUSINESS:
        return None
    return {
        "company_name": profile.company_name,
        "tax_registration_number": profile.tax_registration_number,
        "commercial_register_number": profile.commercial_register_number,
        "contact_person_name": profile.contact_person_name,
        "contact_person_phone": profile.contact_person_phone,
        "contact_person_email": profile.contact_person_email,
    }


def serialize_customer_admin_summary(profile: CustomerProfile) -> dict[str, Any]:
    """DM-67 CustomerAdminSummary (id = customer_profile.id; no account_id exposed)."""
    acc = profile.account
    return {
        "id": profile.pk,
        "email": acc.email,
        "first_name": acc.first_name,
        "last_name": acc.last_name,
        "phone": acc.phone,
        "status": acc.status,
        "customer_type": profile.customer_type,
        "approval_status": profile.approval_status,
        "order_count": 0,
        "date_joined": acc.date_joined.isoformat(),
    }


def serialize_customer_admin_detail(profile: CustomerProfile) -> dict[str, Any]:
    """DM-68 CustomerAdminDetail."""
    data = serialize_customer_admin_summary(profile)
    reviewer = profile.reviewed_by
    data.update(
        {
            "company": _company_dict(profile),
            "addresses_count": profile.addresses.count(),
            "recent_orders": [],
            "recent_quotations": [],
            "reviewed_by": (
                {"id": reviewer.pk, "name": f"{reviewer.first_name} {reviewer.last_name}".strip()}
                if reviewer
                else None
            ),
            "reviewed_at": profile.reviewed_at.isoformat() if profile.reviewed_at else None,
            "rejection_reason": profile.rejection_reason,
        }
    )
    return data


def serialize_business_application_queue_item(profile: CustomerProfile) -> dict[str, Any]:
    """DM-70 BusinessApplicationQueueItem."""
    acc = profile.account
    return {
        "id": profile.pk,
        "customer": {
            "id": profile.pk,
            "email": acc.email,
            "first_name": acc.first_name,
            "last_name": acc.last_name,
        },
        "company": _company_dict(profile),
        "customer_type": profile.customer_type,
        "approval_status": profile.approval_status,
        "submitted_at": profile.updated_at.isoformat(),
    }


def serialize_admin_account(account: Account) -> dict[str, Any]:
    """DM-72 AdminAccount."""
    rows = list(
        AdminPermission.objects.filter(account=account).values_list("permission_code", "effect")
    )
    return {
        "id": account.pk,
        "email": account.email,
        "first_name": account.first_name,
        "last_name": account.last_name,
        "phone": account.phone,
        "is_superuser": account.is_superuser,
        "status": account.status,
        "date_joined": account.date_joined.isoformat(),
        "last_login": account.last_login.isoformat() if account.last_login else None,
        "permission_summary": {
            "allow": sorted(code for code, eff in rows if eff == PermissionEffect.ALLOW),
            "deny": sorted(code for code, eff in rows if eff == PermissionEffect.DENY),
        },
    }


def serialize_audit_record(entry: AuditLog) -> dict[str, Any]:
    """DM-77 AuditRecord."""
    actor = entry.actor_account
    return {
        "id": entry.pk,
        "actor": (
            {
                "id": actor.pk,
                "email": actor.email,
                "name": f"{actor.first_name} {actor.last_name}".strip(),
            }
            if actor
            else None
        ),
        "actor_role": entry.actor_role,
        "action": entry.action,
        "target_type": entry.target_type,
        "target_id": entry.target_id,
        "target_label": entry.target_label,
        "outcome": entry.outcome,
        "reason": entry.reason,
        "previous_values": entry.previous_values,
        "new_values": entry.new_values,
        "ip_address": entry.ip_address,
        "created_at": entry.created_at.isoformat(),
    }


def serialize_store_settings(setting: StoreSetting) -> dict[str, Any]:
    """DM-78 StoreSettings."""
    return {
        "vat_rate": f"{setting.vat_rate:.4f}",
        "shipping_fee": f"{setting.shipping_fee:.2f}",
        "currency": setting.currency,
        "default_language_code": setting.default_language.code,
        "reservation_window_hours": setting.reservation_window_hours,
        "seller": {
            "legal_name": setting.seller_legal_name,
            "address": setting.seller_address,
            "phone": setting.seller_phone,
            "email": setting.seller_email,
        },
    }


# ---------------------------------------------------------------------------
# Request Serializers (DM-69, DM-71, DM-73, DM-74, DM-76, DM-79)
# ---------------------------------------------------------------------------


class CustomerStatusRequestSerializer(StrictSerializer):
    """DM-69 CustomerStatusRequest."""

    status = serializers.ChoiceField(choices=AccountStatus.choices)
    reason = serializers.CharField(min_length=1, max_length=500)


class ApplicationApproveRequestSerializer(StrictSerializer):
    """DM-71 ApplicationDecisionRequest (approve: reason optional)."""

    reason = serializers.CharField(max_length=500, required=False, allow_null=True, allow_blank=True)


class ApplicationRejectRequestSerializer(StrictSerializer):
    """DM-71 ApplicationDecisionRequest (reject: reason required)."""

    reason = serializers.CharField(min_length=1, max_length=500)


class AdminAccountCreateSerializer(StrictSerializer):
    """DM-73 AdminAccountCreateRequest (role/is_staff -> 400 FIELD_NOT_WRITABLE)."""

    email = serializers.EmailField(max_length=254)
    first_name = serializers.CharField(max_length=100)
    last_name = serializers.CharField(max_length=100)
    phone = serializers.CharField(max_length=20, required=False, allow_null=True, allow_blank=True)
    password = serializers.CharField(write_only=True, min_length=1, max_length=128)
    is_superuser = serializers.BooleanField(default=False)

    def to_internal_value(self, data: Any) -> Any:
        if isinstance(data, Mapping):
            forbidden = sorted(str(k) for k in data.keys() if k in ("role", "is_staff"))
            if forbidden:
                raise ToolHubDomainError(
                    "FIELD_NOT_WRITABLE",
                    message="role and is_staff cannot be set directly.",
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


class AdminStatusRequestSerializer(StrictSerializer):
    """DM-74 AdminStatusRequest."""

    status = serializers.ChoiceField(choices=[AccountStatus.ACTIVE, AccountStatus.SUSPENDED])
    reason = serializers.CharField(min_length=1, max_length=500)


class PermissionEntrySerializer(StrictSerializer):
    code = serializers.CharField(max_length=60)
    effect = serializers.ChoiceField(choices=PermissionEffect.choices)
    reason = serializers.CharField(max_length=500, required=False, allow_null=True, allow_blank=True)


class PermissionsReplaceRequestSerializer(StrictSerializer):
    """DM-76 PermissionsReplaceRequest."""

    permissions = PermissionEntrySerializer(many=True)


class SellerUpdateSerializer(StrictSerializer):
    legal_name = serializers.CharField(max_length=200, required=False)
    address = serializers.CharField(max_length=300, required=False)
    phone = serializers.CharField(max_length=30, required=False)
    email = serializers.EmailField(max_length=254, required=False)


class StoreSettingsUpdateSerializer(StrictSerializer):
    """DM-79 StoreSettingsUpdateRequest."""

    vat_rate = serializers.DecimalField(
        max_digits=5, decimal_places=4, min_value=Decimal("0.0000"), max_value=Decimal("1.0000"), required=False
    )
    shipping_fee = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal("0.00"), required=False
    )
    currency = serializers.CharField(min_length=3, max_length=3, required=False)
    default_language_code = serializers.CharField(max_length=10, required=False)
    reservation_window_hours = serializers.IntegerField(min_value=1, max_value=720, required=False)
    seller = SellerUpdateSerializer(required=False)
