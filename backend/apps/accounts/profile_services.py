"""
WP-03 Customer Profile, Address Book, Business Application, and Account Closure services.

All business logic, row locks, atomic default-address transitions, and audit calls
live here. Views remain thin HTTP adapters.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.accounts.auth_services import _revoke_all_account_sessions
from apps.accounts.models import (
    Account,
    AccountRole,
    AccountStatus,
    Address,
    ApprovalStatus,
    AuditOutcome,
    AuditTargetType,
    CustomerProfile,
    CustomerType,
    RefreshTokenRevokedReason,
    SessionRevokedReason,
)
from apps.localization.models import Language
from common.audit import record_audit
from common.exceptions import ToolHubDomainError


def get_customer_profile(account: Account) -> CustomerProfile:
    """Return the authenticated customer's own CustomerProfile (or 404)."""
    profile = (
        CustomerProfile.objects.select_related("account", "preferred_language")
        .filter(account=account)
        .first()
    )
    if profile is None:
        raise ToolHubDomainError("NOT_FOUND", message="Customer profile not found.")
    return profile


def update_profile(
    *,
    account: Account,
    data: dict[str, Any],
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> CustomerProfile:
    """API-017: Update own contact and personal fields."""
    with transaction.atomic():
        locked_account = Account.objects.select_for_update().get(pk=account.pk)
        profile = (
            CustomerProfile.objects.select_for_update()
            .select_related("preferred_language")
            .filter(account=locked_account)
            .first()
        )
        if profile is None:
            raise ToolHubDomainError("NOT_FOUND", message="Customer profile not found.")

        account_fields: list[str] = []
        profile_fields: list[str] = []
        previous_values: dict[str, Any] = {}
        new_values: dict[str, Any] = {}

        for field in ("first_name", "last_name", "phone"):
            if field in data:
                val = data[field] or None if field == "phone" else data[field]
                old_val = getattr(locked_account, field)
                if old_val != val:
                    previous_values[field] = old_val
                    new_values[field] = val
                    setattr(locked_account, field, val)
                    account_fields.append(field)

        if "preferred_language_code" in data:
            lang_code = data["preferred_language_code"]
            lang = Language.objects.filter(code=lang_code, is_active=True).first()
            if lang is None:
                raise ToolHubDomainError(
                    "VALIDATION_ERROR",
                    message="Unsupported or inactive language code.",
                    details={
                        "field_errors": [
                            {
                                "field": "preferred_language_code",
                                "code": "invalid",
                                "message": "Unsupported or inactive language code.",
                            }
                        ]
                    },
                )
            if profile.preferred_language.code != lang.code:
                previous_values["preferred_language_code"] = profile.preferred_language.code
                new_values["preferred_language_code"] = lang.code
                profile.preferred_language = lang
                profile_fields.append("preferred_language")

        contact_fields = ("contact_person_name", "contact_person_phone", "contact_person_email")
        if any(f in data for f in contact_fields):
            if profile.customer_type != CustomerType.BUSINESS:
                raise ToolHubDomainError(
                    "VALIDATION_ERROR",
                    message="Contact person fields are only valid for business profiles.",
                )
            for field in contact_fields:
                if field in data:
                    val = data[field] or None
                    old_val = getattr(profile, field)
                    if old_val != val:
                        previous_values[field] = old_val
                        new_values[field] = val
                        setattr(profile, field, val)
                        profile_fields.append(field)

            # Enforce ck_customer_profile_contact_reachable before DB write
            if not profile.contact_person_phone and not profile.contact_person_email:
                raise ToolHubDomainError(
                    "VALIDATION_ERROR",
                    message="At least one of contact_person_phone or contact_person_email must remain set.",
                    details={
                        "field_errors": [
                            {
                                "field": "contact_person_phone",
                                "code": "invalid",
                                "message": "At least one contact channel is required.",
                            }
                        ]
                    },
                )

        if account_fields:
            try:
                locked_account.save(update_fields=[*account_fields, "updated_at"])
            except IntegrityError as exc:
                raise ToolHubDomainError(
                    "VALIDATION_ERROR",
                    message="Phone number is already registered.",
                ) from exc

        if profile_fields:
            profile.save(update_fields=[*profile_fields, "updated_at"])

        if new_values:
            record_audit(
                action="PROFILE_UPDATED",
                target_type=AuditTargetType.CUSTOMER_PROFILE,
                target_id=profile.pk,
                actor_account=locked_account,
                actor_role=AccountRole.CUSTOMER,
                outcome=AuditOutcome.SUCCESS,
                previous_values=previous_values,
                new_values=new_values,
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
            )

        profile.account = locked_account
        return profile


def check_closure_obligations(profile: CustomerProfile) -> list[str]:
    """
    Check whether the customer has pending obligations blocking account closure.

    DEFERRED WP-08 INTEGRATION: `apps.orders` and `apps.billing` are introduced
    in WP-08. Until then, only `ModuleNotFoundError` for those apps is skipped;
    once WP-08 lands, this queries `PENDING_REVIEW` orders and unpaid invoices.
    """
    obligations: list[str] = []
    try:
        from apps.orders.selectors import has_pending_review_orders  # type: ignore[import-not-found]
    except ModuleNotFoundError as exc:
        if exc.name not in ("apps.orders", "apps.orders.selectors"):
            raise
        has_pending_review_orders = None
    if has_pending_review_orders is not None and has_pending_review_orders(profile):
        obligations.append("pending_review_orders")

    try:
        from apps.billing.selectors import has_unpaid_invoices  # type: ignore[import-not-found]
    except ModuleNotFoundError as exc:
        if exc.name not in ("apps.billing", "apps.billing.selectors"):
            raise
        has_unpaid_invoices = None
    if has_unpaid_invoices is not None and has_unpaid_invoices(profile):
        obligations.append("unpaid_invoices")

    return obligations


def close_account(
    *,
    account: Account,
    current_password: str,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> None:
    """API-018: Voluntarily close own customer account by deactivation."""
    if not account.check_password(current_password):
        raise ToolHubDomainError("INVALID_CREDENTIALS", message="Current password is incorrect.")

    now = timezone.now()
    with transaction.atomic():
        locked = Account.objects.select_for_update().get(pk=account.pk)
        profile = get_customer_profile(locked)

        obligations = check_closure_obligations(profile)
        if obligations:
            raise ToolHubDomainError(
                "OBLIGATIONS_PENDING",
                message="Account cannot be closed while pending orders or unpaid invoices exist.",
                details={"obligations": obligations},
            )

        previous_status = locked.status
        locked.status = AccountStatus.DEACTIVATED
        locked.save(update_fields=["status", "updated_at"])

        _revoke_all_account_sessions(
            account=locked,
            session_reason=SessionRevokedReason.ACCOUNT_DEACTIVATED,
            token_reason=RefreshTokenRevokedReason.ACCOUNT_DEACTIVATED,
            now=now,
        )
        record_audit(
            action="ACCOUNT_DEACTIVATED",
            target_type=AuditTargetType.ACCOUNT,
            target_id=locked.pk,
            actor_account=locked,
            actor_role=AccountRole.CUSTOMER,
            outcome=AuditOutcome.SUCCESS,
            reason="Voluntary customer closure",
            previous_values={"status": previous_status},
            new_values={"status": AccountStatus.DEACTIVATED},
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )


# ---------------------------------------------------------------------------
# API-019..API-023: Address Book
# ---------------------------------------------------------------------------


def list_addresses(account: Account):
    """API-019: Return own addresses queryset, default first."""
    profile = get_customer_profile(account)
    return Address.objects.filter(customer=profile).order_by("-is_default", "-created_at")


def get_own_address(account: Account, address_id: int) -> Address:
    """API-021: Return one own address (404 for another customer's address)."""
    profile = get_customer_profile(account)
    address = Address.objects.filter(pk=address_id, customer=profile).first()
    if address is None:
        raise ToolHubDomainError("NOT_FOUND", message="Address not found.")
    return address


def create_address(
    *,
    account: Account,
    data: dict[str, Any],
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> Address:
    """API-020: Create address; first address is default automatically; atomic default switch."""
    with transaction.atomic():
        profile = CustomerProfile.objects.select_for_update().filter(account=account).first()
        if profile is None:
            raise ToolHubDomainError("NOT_FOUND", message="Customer profile not found.")

        has_existing = Address.objects.filter(customer=profile).exists()
        is_default = True if not has_existing else bool(data.get("is_default", False))

        if is_default and has_existing:
            Address.objects.filter(customer=profile, is_default=True).update(
                is_default=False, updated_at=timezone.now()
            )

        address = Address.objects.create(
            customer=profile,
            label=data.get("label") or None,
            recipient_name=data["recipient_name"],
            phone=data["phone"],
            line1=data["line1"],
            line2=data.get("line2") or None,
            city=data["city"],
            governorate=data["governorate"],
            postal_code=data.get("postal_code") or None,
            country=data.get("country") or "Egypt",
            is_default=is_default,
        )
        record_audit(
            action="ADDRESS_CREATED",
            target_type=AuditTargetType.CUSTOMER_PROFILE,
            target_id=profile.pk,
            actor_account=account,
            actor_role=AccountRole.CUSTOMER,
            outcome=AuditOutcome.SUCCESS,
            new_values={"city": address.city, "is_default": address.is_default},
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        return address


def update_address(
    *,
    account: Account,
    address_id: int,
    data: dict[str, Any],
) -> Address:
    """API-022: Update own address; atomic default switch if is_default=True."""
    with transaction.atomic():
        profile = CustomerProfile.objects.select_for_update().filter(account=account).first()
        if profile is None:
            raise ToolHubDomainError("NOT_FOUND", message="Customer profile not found.")

        address = Address.objects.select_for_update().filter(pk=address_id, customer=profile).first()
        if address is None:
            raise ToolHubDomainError("NOT_FOUND", message="Address not found.")

        if data.get("is_default") is True and not address.is_default:
            Address.objects.filter(customer=profile, is_default=True).exclude(pk=address.pk).update(
                is_default=False, updated_at=timezone.now()
            )

        updatable = (
            "label",
            "recipient_name",
            "phone",
            "line1",
            "line2",
            "city",
            "governorate",
            "postal_code",
            "country",
            "is_default",
        )
        changed: list[str] = []
        for field in updatable:
            if field in data:
                val = data[field]
                if field in ("label", "line2", "postal_code") and val == "":
                    val = None
                setattr(address, field, val)
                changed.append(field)

        if changed:
            address.save(update_fields=[*changed, "updated_at"])
        return address


def delete_address(*, account: Account, address_id: int) -> None:
    """API-023: Delete own address; if default, promote another address if one exists."""
    with transaction.atomic():
        profile = CustomerProfile.objects.select_for_update().filter(account=account).first()
        if profile is None:
            raise ToolHubDomainError("NOT_FOUND", message="Customer profile not found.")

        address = Address.objects.select_for_update().filter(pk=address_id, customer=profile).first()
        if address is None:
            raise ToolHubDomainError("NOT_FOUND", message="Address not found.")

        was_default = address.is_default
        address.delete()

        if was_default:
            replacement = (
                Address.objects.select_for_update()
                .filter(customer=profile)
                .order_by("-created_at")
                .first()
            )
            if replacement is not None:
                replacement.is_default = True
                replacement.save(update_fields=["is_default", "updated_at"])


# ---------------------------------------------------------------------------
# API-024 & API-025: Business Application Lifecycle
# ---------------------------------------------------------------------------


def submit_business_application(
    *,
    account: Account,
    data: dict[str, Any],
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> CustomerProfile:
    """API-024: Submit individual upgrade or resubmit rejected business application."""
    with transaction.atomic():
        profile = (
            CustomerProfile.objects.select_for_update()
            .select_related("account", "preferred_language")
            .filter(account=account)
            .first()
        )
        if profile is None:
            raise ToolHubDomainError("NOT_FOUND", message="Customer profile not found.")

        if profile.approval_status == ApprovalStatus.PENDING_REVIEW:
            raise ToolHubDomainError(
                "DUPLICATE_PENDING_REQUEST",
                message="A business application is already pending review.",
            )
        if profile.approval_status == ApprovalStatus.APPROVED:
            raise ToolHubDomainError(
                "APPLICATION_STATE_CONFLICT",
                message="Business account is already approved.",
            )

        previous_values = {
            "customer_type": profile.customer_type,
            "approval_status": profile.approval_status,
        }

        profile.customer_type = CustomerType.BUSINESS
        profile.company_name = data["company_name"]
        profile.tax_registration_number = data["tax_registration_number"]
        profile.commercial_register_number = data["commercial_register_number"]
        profile.contact_person_name = data["contact_person_name"]
        profile.contact_person_phone = data.get("contact_person_phone") or None
        profile.contact_person_email = data.get("contact_person_email") or None
        profile.approval_status = ApprovalStatus.PENDING_REVIEW
        profile.reviewed_by = None
        profile.reviewed_at = None
        profile.rejection_reason = None
        profile.save(
            update_fields=[
                "customer_type",
                "company_name",
                "tax_registration_number",
                "commercial_register_number",
                "contact_person_name",
                "contact_person_phone",
                "contact_person_email",
                "approval_status",
                "reviewed_by",
                "reviewed_at",
                "rejection_reason",
                "updated_at",
            ]
        )

        record_audit(
            action="BUSINESS_APPLICATION_SUBMITTED",
            target_type=AuditTargetType.CUSTOMER_PROFILE,
            target_id=profile.pk,
            actor_account=account,
            actor_role=AccountRole.CUSTOMER,
            outcome=AuditOutcome.SUCCESS,
            previous_values=previous_values,
            new_values={
                "customer_type": profile.customer_type,
                "approval_status": profile.approval_status,
                "company_name": profile.company_name,
            },
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        return profile
