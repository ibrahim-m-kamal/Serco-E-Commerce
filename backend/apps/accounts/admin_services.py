"""
WP-04 Administration, Custom Permissions (ETag/If-Match), Audit Trail & Store Settings services.
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone

from apps.accounts.auth_services import _revoke_all_account_sessions, _validate_password_policy
from apps.accounts.models import (
    Account,
    AccountRole,
    AccountStatus,
    AdminPermission,
    ApprovalStatus,
    AuditLog,
    AuditOutcome,
    AuditTargetType,
    CustomerProfile,
    CustomerType,
    PermissionEffect,
    RefreshTokenRevokedReason,
    SessionRevokedReason,
)
from apps.accounts.services import (
    ADMIN_BASELINE_PERMISSIONS,
    GRANTABLE_PERMISSIONS,
    effective_permissions,
)
from apps.store_settings import selectors as settings_selectors
from apps.store_settings import services as settings_services
from apps.store_settings.models import StoreSetting
from common.audit import record_audit
from common.exceptions import ToolHubDomainError

MAX_AUDIT_QUERY_DAYS = 90


# ---------------------------------------------------------------------------
# API-070..API-072: Customer Administration
# ---------------------------------------------------------------------------


def list_customers(*, status_filter: str | None = None, customer_type: str | None = None, search: str | None = None):
    qs = CustomerProfile.objects.select_related("account", "preferred_language", "reviewed_by").order_by(
        "-account__date_joined"
    )
    if status_filter:
        qs = qs.filter(account__status=status_filter)
    if customer_type:
        qs = qs.filter(customer_type=customer_type)
    if search:
        s = search.strip()
        if s:
            qs = qs.filter(
                Q(account__email__icontains=s)
                | Q(account__first_name__icontains=s)
                | Q(account__last_name__icontains=s)
                | Q(company_name__icontains=s)
            )
    return qs


def get_customer_detail(profile_id: int) -> CustomerProfile:
    profile = (
        CustomerProfile.objects.select_related("account", "preferred_language", "reviewed_by")
        .filter(pk=profile_id)
        .first()
    )
    if profile is None:
        raise ToolHubDomainError("NOT_FOUND", message="Customer not found.")
    return profile


def set_customer_status(
    *,
    caller: Account,
    profile_id: int,
    new_status: str,
    reason: str,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> CustomerProfile:
    now = timezone.now()
    with transaction.atomic():
        profile = (
            CustomerProfile.objects.select_for_update(of=("self",))
            .select_related("account", "preferred_language", "reviewed_by")
            .filter(pk=profile_id)
            .first()
        )
        if profile is None:
            raise ToolHubDomainError("NOT_FOUND", message="Customer not found.")

        target = Account.objects.select_for_update().get(pk=profile.account.pk)
        previous_status = target.status

        if previous_status == new_status:
            raise ToolHubDomainError(
                "ACCOUNT_STATE_CONFLICT",
                message=f"Account is already {new_status}.",
            )

        if new_status == AccountStatus.ACTIVE:
            # Reactivation is Super Admin only and ONLY from SUSPENDED (A-17).
            if not caller.is_superuser:
                raise ToolHubDomainError(
                    "PERMISSION_DENIED",
                    message="Only a Super Admin may reactivate a suspended customer.",
                )
            if previous_status != AccountStatus.SUSPENDED:
                raise ToolHubDomainError(
                    "ACCOUNT_STATE_CONFLICT",
                    message="Only suspended accounts can be reactivated by an administrator.",
                )

        target.status = new_status
        target.save(update_fields=["status", "updated_at"])

        if new_status in (AccountStatus.SUSPENDED, AccountStatus.DEACTIVATED):
            session_reason = (
                SessionRevokedReason.ACCOUNT_SUSPENDED
                if new_status == AccountStatus.SUSPENDED
                else SessionRevokedReason.ACCOUNT_DEACTIVATED
            )
            token_reason = (
                RefreshTokenRevokedReason.ACCOUNT_SUSPENDED
                if new_status == AccountStatus.SUSPENDED
                else RefreshTokenRevokedReason.ACCOUNT_DEACTIVATED
            )
            _revoke_all_account_sessions(
                account=target,
                session_reason=session_reason,
                token_reason=token_reason,
                now=now,
            )

        record_audit(
            action="CUSTOMER_STATUS_CHANGED",
            target_type=AuditTargetType.ACCOUNT,
            target_id=target.pk,
            actor_account=caller,
            actor_role=caller.role,
            outcome=AuditOutcome.SUCCESS,
            reason=reason,
            previous_values={"status": previous_status},
            new_values={"status": new_status},
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        profile.account = target
        return profile


# ---------------------------------------------------------------------------
# API-073..API-075: Business Application Review
# ---------------------------------------------------------------------------


def list_business_applications(*, approval_status: str | None = None):
    qs = (
        CustomerProfile.objects.select_related("account", "reviewed_by")
        .filter(customer_type=CustomerType.BUSINESS)
        .order_by("updated_at")
    )
    if approval_status:
        qs = qs.filter(approval_status=approval_status)
    else:
        qs = qs.filter(approval_status=ApprovalStatus.PENDING_REVIEW)
    return qs


def approve_business_application(
    *,
    caller: Account,
    profile_id: int,
    reason: str | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> CustomerProfile:
    now = timezone.now()
    with transaction.atomic():
        profile = (
            CustomerProfile.objects.select_for_update(of=("self",))
            .select_related("account", "reviewed_by")
            .filter(pk=profile_id)
            .first()
        )
        if profile is None:
            raise ToolHubDomainError("NOT_FOUND", message="Business application not found.")

        if profile.approval_status != ApprovalStatus.PENDING_REVIEW:
            raise ToolHubDomainError(
                "APPLICATION_STATE_CONFLICT",
                message="Only PENDING_REVIEW applications can be approved.",
            )
        if profile.account.status != AccountStatus.ACTIVE:
            raise ToolHubDomainError(
                "APPLICATION_STATE_CONFLICT",
                message="Cannot approve a business application for an inactive account.",
            )

        previous_values = {"approval_status": profile.approval_status}
        profile.approval_status = ApprovalStatus.APPROVED
        profile.reviewed_by = caller
        profile.reviewed_at = now
        profile.rejection_reason = None
        profile.save(
            update_fields=[
                "approval_status",
                "reviewed_by",
                "reviewed_at",
                "rejection_reason",
                "updated_at",
            ]
        )

        record_audit(
            action="BUSINESS_APPLICATION_APPROVED",
            target_type=AuditTargetType.CUSTOMER_PROFILE,
            target_id=profile.pk,
            actor_account=caller,
            actor_role=caller.role,
            outcome=AuditOutcome.SUCCESS,
            reason=reason,
            previous_values=previous_values,
            new_values={"approval_status": ApprovalStatus.APPROVED},
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        return profile


def _is_individual_upgrade(profile: CustomerProfile) -> bool:
    """
    Determine from persisted immutable audit history whether the current
    PENDING_REVIEW business application originated from an INDIVIDUAL account
    upgrading to BUSINESS (A-10, UC-AA-15 A3).
    """
    latest_submission = (
        AuditLog.objects.filter(
            target_type=AuditTargetType.CUSTOMER_PROFILE,
            target_id=profile.pk,
            action="BUSINESS_APPLICATION_SUBMITTED",
            outcome=AuditOutcome.SUCCESS,
        )
        .order_by("-created_at")
        .first()
    )
    if (
        latest_submission is not None
        and isinstance(latest_submission.previous_values, dict)
        and latest_submission.previous_values.get("customer_type") == CustomerType.INDIVIDUAL
    ):
        return True

    reg_audit = (
        AuditLog.objects.filter(
            target_type=AuditTargetType.ACCOUNT,
            target_id=profile.account.pk,
            action="ACCOUNT_REGISTERED",
            outcome=AuditOutcome.SUCCESS,
        )
        .order_by("created_at")
        .first()
    )
    if (
        reg_audit is not None
        and isinstance(reg_audit.new_values, dict)
        and reg_audit.new_values.get("customer_type") == CustomerType.INDIVIDUAL
    ):
        return True
    return False


def reject_business_application(
    *,
    caller: Account,
    profile_id: int,
    reason: str,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> CustomerProfile:
    now = timezone.now()
    with transaction.atomic():
        profile = (
            CustomerProfile.objects.select_for_update(of=("self",))
            .select_related("account", "reviewed_by")
            .filter(pk=profile_id)
            .first()
        )
        if profile is None:
            raise ToolHubDomainError("NOT_FOUND", message="Business application not found.")

        if profile.approval_status != ApprovalStatus.PENDING_REVIEW:
            raise ToolHubDomainError(
                "APPLICATION_STATE_CONFLICT",
                message="Only PENDING_REVIEW applications can be rejected.",
            )

        previous_values = {
            "customer_type": profile.customer_type,
            "approval_status": profile.approval_status,
        }
        is_upgrade = _is_individual_upgrade(profile)

        profile.reviewed_by = caller
        profile.reviewed_at = now
        profile.rejection_reason = reason

        if is_upgrade:
            # Rejected upgrade reverts to INDIVIDUAL + NOT_REQUIRED and clears company fields (A-10).
            profile.customer_type = CustomerType.INDIVIDUAL
            profile.approval_status = ApprovalStatus.NOT_REQUIRED
            profile.company_name = None
            profile.tax_registration_number = None
            profile.commercial_register_number = None
            profile.contact_person_name = None
            profile.contact_person_phone = None
            profile.contact_person_email = None
            profile.save(
                update_fields=[
                    "customer_type",
                    "approval_status",
                    "company_name",
                    "tax_registration_number",
                    "commercial_register_number",
                    "contact_person_name",
                    "contact_person_phone",
                    "contact_person_email",
                    "reviewed_by",
                    "reviewed_at",
                    "rejection_reason",
                    "updated_at",
                ]
            )
        else:
            # Rejected new Business registration keeps BUSINESS + REJECTED and company fields.
            profile.approval_status = ApprovalStatus.REJECTED
            profile.save(
                update_fields=[
                    "approval_status",
                    "reviewed_by",
                    "reviewed_at",
                    "rejection_reason",
                    "updated_at",
                ]
            )

        record_audit(
            action="BUSINESS_APPLICATION_REJECTED",
            target_type=AuditTargetType.CUSTOMER_PROFILE,
            target_id=profile.pk,
            actor_account=caller,
            actor_role=caller.role,
            outcome=AuditOutcome.SUCCESS,
            reason=reason,
            previous_values=previous_values,
            new_values={
                "customer_type": profile.customer_type,
                "approval_status": profile.approval_status,
            },
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        return profile


# ---------------------------------------------------------------------------
# API-076..API-078: Admin Account Governance (Super Admin only)
# ---------------------------------------------------------------------------


def list_admin_accounts(*, status_filter: str | None = None, is_superuser: bool | None = None):
    qs = Account.objects.filter(role=AccountRole.ADMIN).order_by("-date_joined")
    if status_filter:
        qs = qs.filter(status=status_filter)
    if is_superuser is not None:
        qs = qs.filter(is_superuser=is_superuser)
    return qs


def create_admin_account(
    *,
    caller: Account,
    email: str,
    password: str,
    first_name: str,
    last_name: str,
    is_superuser: bool,
    phone: str | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> Account:
    normalized_email = email.strip().lower()
    _validate_password_policy(password)

    if Account.objects.filter(email__iexact=normalized_email).exists():
        raise ToolHubDomainError("EMAIL_ALREADY_REGISTERED")

    with transaction.atomic():
        try:
            admin = Account.objects.create_user(
                email=normalized_email,
                password=password,
                first_name=first_name,
                last_name=last_name,
                phone=phone or None,
                role=AccountRole.ADMIN,
                is_staff=True,
                is_superuser=is_superuser,
                status=AccountStatus.ACTIVE,
                password_changed_at=None,  # Forces first-sign-in password change (A-16, AQ-05)
            )
        except IntegrityError as exc:
            if Account.objects.filter(email__iexact=normalized_email).exists():
                raise ToolHubDomainError("EMAIL_ALREADY_REGISTERED") from exc
            raise ToolHubDomainError("VALIDATION_ERROR", message="Phone number is already registered.") from exc

        record_audit(
            action="ADMIN_ACCOUNT_CREATED",
            target_type=AuditTargetType.ACCOUNT,
            target_id=admin.pk,
            actor_account=caller,
            actor_role=caller.role,
            outcome=AuditOutcome.SUCCESS,
            new_values={"email": admin.email, "is_superuser": admin.is_superuser},
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        return admin


def set_admin_status(
    *,
    caller: Account,
    target_account_id: int,
    new_status: str,
    reason: str,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> Account:
    if new_status not in (AccountStatus.ACTIVE, AccountStatus.SUSPENDED):
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message="Administrator status may only be ACTIVE or SUSPENDED.",
        )
    if caller.pk == target_account_id and new_status == AccountStatus.SUSPENDED:
        raise ToolHubDomainError(
            "SELF_TARGET_FORBIDDEN",
            message="You cannot suspend your own administrator account.",
        )

    now = timezone.now()
    with transaction.atomic():
        # Lock all active Super Admin rows in deterministic PK order BEFORE locking
        # the target row so two concurrent Super Admins suspending each other cannot
        # invert locks or leave zero active Super Admins (F-2).
        active_super_admins: list[Account] = []
        if new_status == AccountStatus.SUSPENDED:
            active_super_admins = list(
                Account.objects.select_for_update()
                .filter(
                    role=AccountRole.ADMIN,
                    is_superuser=True,
                    status=AccountStatus.ACTIVE,
                )
                .order_by("id")
            )

        target = (
            Account.objects.select_for_update()
            .filter(pk=target_account_id, role=AccountRole.ADMIN)
            .first()
        )
        if target is None:
            raise ToolHubDomainError("NOT_FOUND", message="Administrator account not found.")

        if target.status == new_status:
            raise ToolHubDomainError(
                "ACCOUNT_STATE_CONFLICT",
                message=f"Administrator is already {new_status}.",
            )

        if new_status == AccountStatus.SUSPENDED and target.is_superuser:
            other_active_super_admins = [a for a in active_super_admins if a.pk != target.pk]
            if not other_active_super_admins:
                raise ToolHubDomainError(
                    "LAST_SUPER_ADMIN",
                    message="Cannot suspend the last active Super Admin.",
                )

        previous_status = target.status
        target.status = new_status
        target.save(update_fields=["status", "updated_at"])

        if new_status == AccountStatus.SUSPENDED:
            _revoke_all_account_sessions(
                account=target,
                session_reason=SessionRevokedReason.ADMIN_REVOKED,
                token_reason=RefreshTokenRevokedReason.ADMIN_REVOKED,
                now=now,
            )

        record_audit(
            action="ADMIN_STATUS_CHANGED",
            target_type=AuditTargetType.ACCOUNT,
            target_id=target.pk,
            actor_account=caller,
            actor_role=caller.role,
            outcome=AuditOutcome.SUCCESS,
            reason=reason,
            previous_values={"status": previous_status},
            new_values={"status": new_status},
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        return target


# ---------------------------------------------------------------------------
# API-079 & API-080: Custom Admin Permissions + Strong ETag / If-Match
# ---------------------------------------------------------------------------


def compute_permissions_etag(account: Account) -> str:
    """
    Compute deterministic strong ETag (quoted SHA-256, no `W/` prefix)
    from canonical sorted `(permission_code, effect)` pairs.
    """
    rows = sorted(
        AdminPermission.objects.filter(account=account).values_list("permission_code", "effect")
    )
    canonical = json.dumps(rows, separators=(",", ":"), ensure_ascii=True)
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    return f'"{digest}"'


def _build_permissions_payload(account: Account) -> dict[str, list[str]]:
    rows = list(
        AdminPermission.objects.filter(account=account).values_list("permission_code", "effect")
    )
    allow = sorted(code for code, eff in rows if eff == PermissionEffect.ALLOW)
    deny = sorted(code for code, eff in rows if eff == PermissionEffect.DENY)
    return {
        "baseline": sorted(ADMIN_BASELINE_PERMISSIONS),
        "allow": allow,
        "deny": deny,
        "effective": sorted(effective_permissions(account)),
    }


def get_admin_permissions(
    *,
    caller: Account,
    target_account_id: int,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> tuple[dict[str, list[str]], str]:
    target = Account.objects.filter(pk=target_account_id, role=AccountRole.ADMIN).first()
    if target is None:
        raise ToolHubDomainError("NOT_FOUND", message="Administrator account not found.")

    payload = _build_permissions_payload(target)
    etag = compute_permissions_etag(target)

    record_audit(
        action="ADMIN_PERMISSIONS_READ",
        target_type=AuditTargetType.ACCOUNT,
        target_id=target.pk,
        actor_account=caller,
        actor_role=caller.role,
        outcome=AuditOutcome.SUCCESS,
        ip_address=ip_address,
        user_agent=user_agent,
        request_id=request_id,
    )
    return payload, etag


def replace_admin_permissions(
    *,
    caller: Account,
    target_account_id: int,
    if_match: str | None,
    entries: list[dict[str, Any]],
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> tuple[dict[str, list[str]], str]:
    if not if_match or not if_match.strip():
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message="If-Match header is required.",
            details={
                "field_errors": [
                    {
                        "field": "If-Match",
                        "code": "required",
                        "message": "If-Match header is required.",
                    }
                ]
            },
        )

    if caller.pk == target_account_id:
        raise ToolHubDomainError(
            "SELF_GRANT_FORBIDDEN",
            message="You cannot modify your own custom permissions.",
        )

    # Validate all codes against GRANTABLE_PERMISSIONS (rejects unknown & admins.*).
    seen_codes: set[str] = set()
    for item in entries:
        code = item["code"]
        if code not in GRANTABLE_PERMISSIONS:
            raise ToolHubDomainError(
                "PERMISSION_CODE_UNKNOWN",
                message=f"Permission code '{code}' is unknown or cannot be granted.",
            )
        if code in seen_codes:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message=f"Duplicate permission code '{code}' in request.",
            )
        seen_codes.add(code)

    stale_conflict = False
    target_pk: int | None = None
    live_etag: str | None = None
    payload: dict[str, list[str]] | None = None
    new_etag: str | None = None

    with transaction.atomic():
        target = (
            Account.objects.select_for_update()
            .filter(pk=target_account_id, role=AccountRole.ADMIN)
            .first()
        )
        if target is None:
            raise ToolHubDomainError("NOT_FOUND", message="Administrator account not found.")

        target_pk = target.pk
        live_etag = compute_permissions_etag(target)

        if if_match.strip() != live_etag:
            stale_conflict = True
        else:
            previous_rows = sorted(
                AdminPermission.objects.filter(account=target).values_list(
                    "permission_code", "effect"
                )
            )
            AdminPermission.objects.filter(account=target).delete()
            for item in entries:
                AdminPermission.objects.create(
                    account=target,
                    permission_code=item["code"],
                    effect=item["effect"],
                    granted_by=caller,
                    reason=item.get("reason") or None,
                )

            new_rows = sorted(
                AdminPermission.objects.filter(account=target).values_list(
                    "permission_code", "effect"
                )
            )
            payload = _build_permissions_payload(target)
            new_etag = compute_permissions_etag(target)

            record_audit(
                action="ADMIN_PERMISSIONS_REPLACED",
                target_type=AuditTargetType.ACCOUNT,
                target_id=target.pk,
                actor_account=caller,
                actor_role=caller.role,
                outcome=AuditOutcome.SUCCESS,
                previous_values={"permissions": [list(r) for r in previous_rows]},
                new_values={"permissions": [list(r) for r in new_rows]},
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
            )

    if stale_conflict:
        # Post-rollback FAILURE audit in independent transaction (Approved Decision 2 & 3).
        record_audit(
            action="ADMIN_PERMISSIONS_REPLACED",
            target_type=AuditTargetType.ACCOUNT,
            target_id=target_pk,
            actor_account=caller,
            actor_role=caller.role,
            outcome=AuditOutcome.FAILURE,
            reason="STALE_ETAG_CONFLICT",
            previous_values={"expected_etag": live_etag, "provided_if_match": if_match.strip()},
            new_values=None,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            raise_on_error=False,
        )
        raise ToolHubDomainError(
            "ACCOUNT_STATE_CONFLICT",
            message="Permissions were modified by another administrator. Refresh and retry.",
        )

    assert payload is not None and new_etag is not None
    return payload, new_etag


# ---------------------------------------------------------------------------
# API-081: Audit Log Query
# ---------------------------------------------------------------------------


def query_audit_log(
    *,
    caller: Account,
    actor_id: int | None = None,
    action: str | None = None,
    target_type: str | None = None,
    target_id: int | None = None,
    outcome: str | None = None,
    created_after: datetime | None = None,
    created_before: datetime | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
):
    now = timezone.now()
    end = created_before or now
    start = created_after or (end - timedelta(days=MAX_AUDIT_QUERY_DAYS))

    if start > end:
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message="created_after cannot be later than created_before.",
        )

    if (end - start) > timedelta(days=MAX_AUDIT_QUERY_DAYS):
        raise ToolHubDomainError(
            "AUDIT_RANGE_TOO_LARGE",
            message=f"Audit log query range cannot exceed {MAX_AUDIT_QUERY_DAYS} days.",
        )

    qs = AuditLog.objects.select_related("actor_account").filter(
        created_at__gte=start,
        created_at__lte=end,
    )
    if actor_id is not None:
        qs = qs.filter(actor_account_id=actor_id)
    if action:
        qs = qs.filter(action=action)
    if target_type:
        qs = qs.filter(target_type=target_type)
    if target_id is not None:
        qs = qs.filter(target_id=target_id)
    if outcome:
        qs = qs.filter(outcome=outcome)

    record_audit(
        action="AUDIT_LOG_READ",
        target_type=AuditTargetType.ACCOUNT,
        target_id=caller.pk,
        actor_account=caller,
        actor_role=caller.role,
        outcome=AuditOutcome.SUCCESS,
        ip_address=ip_address,
        user_agent=user_agent,
        request_id=request_id,
    )
    return qs


# ---------------------------------------------------------------------------
# API-082 & API-083: Store Settings
# ---------------------------------------------------------------------------


def get_store_settings() -> StoreSetting:
    return settings_selectors.current()


def update_store_settings(
    *,
    caller: Account,
    data: dict[str, Any],
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> StoreSetting:
    flat_fields: dict[str, Any] = {}
    for key in ("vat_rate", "shipping_fee", "currency", "default_language_code", "reservation_window_hours"):
        if key in data:
            flat_fields[key] = data[key]
    if "seller" in data and isinstance(data["seller"], dict):
        seller = data["seller"]
        for s_key, col in (
            ("legal_name", "seller_legal_name"),
            ("address", "seller_address"),
            ("phone", "seller_phone"),
            ("email", "seller_email"),
        ):
            if s_key in seller:
                flat_fields[col] = seller[s_key]

    with transaction.atomic():
        before = settings_selectors.current()
        previous_values: dict[str, Any] = {
            "vat_rate": str(before.vat_rate),
            "shipping_fee": str(before.shipping_fee),
            "currency": before.currency,
            "default_language_code": before.default_language.code,
            "reservation_window_hours": before.reservation_window_hours,
        }
        updated = settings_services.update_settings(**flat_fields)
        updated.refresh_from_db()
        new_values: dict[str, Any] = {
            "vat_rate": str(updated.vat_rate),
            "shipping_fee": str(updated.shipping_fee),
            "currency": updated.currency,
            "default_language_code": updated.default_language.code,
            "reservation_window_hours": updated.reservation_window_hours,
        }
        record_audit(
            action="SETTINGS_CHANGED",
            target_type=AuditTargetType.STORE_SETTING,
            target_id=updated.pk,
            actor_account=caller,
            actor_role=caller.role,
            outcome=AuditOutcome.SUCCESS,
            previous_values=previous_values,
            new_values=new_values,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        return updated
