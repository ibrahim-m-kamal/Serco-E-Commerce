"""
Shared accounts services: effective permission resolution and audit logging.

``AuditLog`` is owned by ``apps.accounts``. Other apps MUST invoke
``common.audit.record_audit(...)`` which delegates lazily here so no
top-level circular imports occur.
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import UUID

from django.db import DatabaseError, transaction

from apps.accounts.models import (
    Account,
    AccountRole,
    AdminPermission,
    AuditLog,
    AuditOutcome,
    PermissionEffect,
)

logger = logging.getLogger(__name__)

# Closed 18-code Admin permission catalogue (API Auth Spec §7.1).
ADMIN_BASELINE_PERMISSIONS: frozenset[str] = frozenset(
    {
        "customers.read",
        "customers.deactivate",
        "customers.business.review",
        "customers.legal.review",
        "orders.manage",
        "inventory.adjust",
        "settings.manage",
        "dashboard.read",
        "catalog.manage",
        "quotations.manage",
        "inventory.read",
        "invoices.read",
        "refunds.process",
    }
)

GRANTABLE_EXTRA_PERMISSIONS: frozenset[str] = frozenset(
    {
        "audit.read",
    }
)

SUPER_ADMIN_ONLY_PERMISSIONS: frozenset[str] = frozenset(
    {
        "admins.create",
        "admins.permissions",
        "admins.suspend",
        "admins.reset",
    }
)

GRANTABLE_PERMISSIONS: frozenset[str] = ADMIN_BASELINE_PERMISSIONS | GRANTABLE_EXTRA_PERMISSIONS
ALL_PERMISSION_CODES: frozenset[str] = GRANTABLE_PERMISSIONS | SUPER_ADMIN_ONLY_PERMISSIONS

# Forbidden secret keys mirroring DB check constraint ``ck_audit_log_no_secrets``.
FORBIDDEN_AUDIT_KEYS: frozenset[str] = frozenset(
    {
        "password",
        "password_hash",
        "token",
        "token_hash",
        "raw_token",
        "secret",
        "api_key",
    }
)


class AuditWriteError(RuntimeError):
    """Raised when persisting an AuditLog record fails."""


def effective_permissions(account: Account | None) -> frozenset[str]:
    """
    Compute the effective permission set for an account.

    Rules:
    - Inactive or non-ADMIN accounts have no admin permissions.
    - Super Admins (``is_superuser=True``) hold all 18 codes.
    - Ordinary Admins start with the 13 baseline codes; explicit ``ALLOW`` rows
      may add grantable codes (e.g. ``audit.read``) but NEVER ``admins.*``;
      explicit ``DENY`` rows always override both baseline and ``ALLOW``.
    """
    if account is None or not getattr(account, "is_active", False):
        return frozenset()
    if getattr(account, "role", None) != AccountRole.ADMIN:
        return frozenset()
    if getattr(account, "is_superuser", False):
        return ALL_PERMISSION_CODES

    rows = AdminPermission.objects.filter(account=account).values_list("permission_code", "effect")
    allowed: set[str] = set()
    denied: set[str] = set()
    for code, effect in rows:
        if effect == PermissionEffect.DENY:
            denied.add(code)
        elif effect == PermissionEffect.ALLOW and code in GRANTABLE_PERMISSIONS:
            allowed.add(code)

    effective = (set(ADMIN_BASELINE_PERMISSIONS) | allowed) - denied
    return frozenset(effective & GRANTABLE_PERMISSIONS)


def _contains_forbidden_keys(payload: Any) -> str | None:
    """Recursively check JSON payloads for forbidden secret key names."""
    if isinstance(payload, dict):
        for key, value in payload.items():
            if isinstance(key, str) and key.lower() in FORBIDDEN_AUDIT_KEYS:
                return key
            nested = _contains_forbidden_keys(value)
            if nested is not None:
                return nested
    elif isinstance(payload, list):
        for item in payload:
            nested = _contains_forbidden_keys(item)
            if nested is not None:
                return nested
    return None


def record_audit(
    *,
    action: str,
    target_type: str,
    outcome: str = AuditOutcome.SUCCESS,
    actor_account: Account | None = None,
    actor_role: str | None = None,
    target_id: int | None = None,
    target_label: str | None = None,
    reason: str | None = None,
    previous_values: dict[str, Any] | None = None,
    new_values: dict[str, Any] | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
    raise_on_error: bool = True,
) -> AuditLog | None:
    """
    Persist an immutable ``AuditLog`` entry.

    Transaction rules (approved Decision 2):
    - ``SUCCESS`` records are written inside the caller's active database
      transaction so the business write and its audit entry commit or roll back
      atomically.
    - ``FAILURE`` records that must survive rollback MUST be called *after* the
      business transaction has rolled back; this function wraps ``FAILURE``
      writes in an independent ``transaction.atomic()`` block and enforces
      ``new_values=None`` (per ``ck_audit_log_failure_changed_nothing``).
    - If persistence fails, the error is logged explicitly. When
      ``raise_on_error=True`` (default), ``AuditWriteError`` is raised so the
      caller never silently assumes the audit record was persisted.
    """
    if outcome == AuditOutcome.FAILURE:
        if new_values is not None:
            raise ValueError("FAILURE audit records must have new_values=None.")
        if transaction.get_connection().in_atomic_block:
            raise RuntimeError(
                "FAILURE audit records must be written after the business transaction "
                "has rolled back, not inside an active atomic() block."
            )

    for field_name, payload in (
        ("previous_values", previous_values),
        ("new_values", new_values),
    ):
        forbidden = _contains_forbidden_keys(payload)
        if forbidden is not None:
            raise ValueError(
                f"Audit payload '{field_name}' contains forbidden secret key '{forbidden}'."
            )

    resolved_role = actor_role
    if resolved_role is None:
        if actor_account is not None:
            resolved_role = actor_account.role
        else:
            resolved_role = "SYSTEM"

    create_kwargs: dict[str, Any] = {
        "actor_account": actor_account,
        "actor_role": resolved_role,
        "action": action,
        "target_type": target_type,
        "target_id": target_id,
        "target_label": target_label,
        "outcome": outcome,
        "reason": reason,
        "previous_values": previous_values,
        "new_values": new_values,
        "ip_address": ip_address,
        "user_agent": user_agent[:255] if user_agent else None,
        "request_id": request_id,
    }

    try:
        if outcome == AuditOutcome.FAILURE:
            with transaction.atomic():
                return AuditLog.objects.create(**create_kwargs)
        return AuditLog.objects.create(**create_kwargs)
    except DatabaseError as exc:
        logger.error(
            "Failed to persist AuditLog entry (action=%s, target_type=%s, outcome=%s, request_id=%s): %s",
            action,
            target_type,
            outcome,
            request_id,
            exc,
        )
        if raise_on_error:
            raise AuditWriteError(f"Failed to persist audit log for action '{action}'.") from exc
        return None
