"""Dependency-neutral shared audit facade (approved Decision 2, backend-modules.md §2 & §6).

All nine Django apps invoke `common.audit.record_audit(...)`, which delegates
lazily to `accounts.services.record_audit(...)`. `AuditLog` remains owned
strictly by `apps.accounts`.
"""
from __future__ import annotations

from typing import Any


def record_audit(*args: Any, **kwargs: Any):
    """Delegate lazily to `accounts.services.record_audit` without top-level circular imports."""
    from apps.accounts.services import record_audit as _record_audit

    return _record_audit(*args, **kwargs)
