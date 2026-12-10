"""
Shared DRF permission classes and cookie-CSRF helper for ToolHub.

All permission checks enforce the approved actor model and closed 18-code
Admin permission catalogue without introducing top-level circular imports.
"""

from __future__ import annotations

from urllib.parse import urlparse

from django.conf import settings
from rest_framework.permissions import BasePermission

from common.exceptions import ToolHubDomainError


class IsActiveAccount(BasePermission):
    """Allow only authenticated, active accounts."""

    def has_permission(self, request, view) -> bool:
        user = getattr(request, "user", None)
        return bool(user and user.is_authenticated and getattr(user, "is_active", False))


class IsCustomer(IsActiveAccount):
    """Allow only active Customer accounts."""

    def has_permission(self, request, view) -> bool:
        if not super().has_permission(request, view):
            return False
        return getattr(request.user, "role", None) == "CUSTOMER"


class IsApprovedBusinessCustomer(IsCustomer):
    """Allow only active Customer accounts with an APPROVED Business profile."""

    def has_permission(self, request, view) -> bool:
        if not super().has_permission(request, view):
            return False
        profiles = getattr(request.user, "customer_profiles", None)
        if profiles is None:
            return False
        return profiles.filter(
            customer_type="BUSINESS",
            approval_status="APPROVED",
        ).exists()


class IsAdmin(IsActiveAccount):
    """Allow only active Admin (including Super Admin) accounts."""

    def has_permission(self, request, view) -> bool:
        if not super().has_permission(request, view):
            return False
        return getattr(request.user, "role", None) == "ADMIN"


class IsSuperAdmin(IsAdmin):
    """Allow only active Super Admin accounts."""

    def has_permission(self, request, view) -> bool:
        if not super().has_permission(request, view):
            return False
        return bool(getattr(request.user, "is_superuser", False))


class PasswordChangeRequired(BasePermission):
    """
    Block authenticated users with ``must_change_password=True`` on all
    endpoints except those explicitly exempt via ``view.allow_must_change_password = True``
    (logout, refresh, change-password, and current-user profile).
    """

    def has_permission(self, request, view) -> bool:
        user = getattr(request, "user", None)
        if not user or not user.is_authenticated:
            return True
        if getattr(view, "allow_must_change_password", False):
            return True
        if getattr(user, "must_change_password", False):
            raise ToolHubDomainError(
                "PASSWORD_CHANGE_REQUIRED",
                message="You must change your password before accessing this resource.",
            )
        return True


class HasAdminPermission(IsAdmin):
    """
    Verify that an active Admin holds the required permission code from the
    closed 18-code catalogue (``DENY > ALLOW > Baseline``; Super Admin holds all).

    Usage:
        - Subclass with ``required_permission = "orders.manage"``
        - Or use ``require_admin_permission("orders.manage")``
        - Or set ``required_permission`` on the view class.
    """

    required_permission: str | None = None

    def has_permission(self, request, view) -> bool:
        if not super().has_permission(request, view):
            return False
        code = self.required_permission or getattr(view, "required_permission", None)
        if not code:
            return False
        # Lazy import keeps common/ dependency-neutral at module import time.
        from apps.accounts.services import effective_permissions

        return code in effective_permissions(request.user)


def require_admin_permission(code: str) -> type[HasAdminPermission]:
    """Return a ``HasAdminPermission`` subclass bound to a specific permission code."""
    return type(
        f"HasAdminPermission_{code.replace('.', '_')}",
        (HasAdminPermission,),
        {"required_permission": code},
    )


def validate_cookie_csrf(request) -> None:
    """
    Enforce defense-in-depth CSRF checks for cookie-authenticated endpoints
    (``POST /api/v1/auth/refresh/`` and ``POST /api/v1/auth/logout/``):

    1. Require ``X-Requested-With: XMLHttpRequest``.
    2. Require ``Origin`` (or ``Referer`` fallback) to match an allowed origin
       in ``settings.CSRF_TRUSTED_ORIGINS`` (or ``settings.CORS_ALLOWED_ORIGINS``).
    """
    if request.headers.get("X-Requested-With") != "XMLHttpRequest":
        raise ToolHubDomainError(
            "PERMISSION_DENIED",
            message="Missing or invalid X-Requested-With header.",
        )

    origin = request.headers.get("Origin")
    if not origin:
        referer = request.headers.get("Referer")
        if referer:
            parsed = urlparse(referer)
            if parsed.scheme and parsed.netloc:
                origin = f"{parsed.scheme}://{parsed.netloc}"

    if not origin:
        raise ToolHubDomainError(
            "PERMISSION_DENIED",
            message="Missing Origin or Referer header.",
        )

    trusted: set[str] = {
        item.rstrip("/") for item in getattr(settings, "CSRF_TRUSTED_ORIGINS", [])
    }
    trusted.update(
        item.rstrip("/") for item in getattr(settings, "CORS_ALLOWED_ORIGINS", [])
    )

    if origin.rstrip("/") not in trusted:
        raise ToolHubDomainError(
            "PERMISSION_DENIED",
            message="Request origin is not trusted.",
        )
