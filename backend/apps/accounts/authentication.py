"""
Hybrid JWT + per-device server-side Session authentication (WP-02).

Per docs/api/api-authentication-authorization.md §2–§3:
- Access JWT carries `sub` (account id), `sid` (session id), `ver` (token_version),
  `iat`, and `exp` (15 minutes). It NEVER carries role or permissions.
- Every authenticated request validates:
  1. HS256 signature and `exp` (`TOKEN_EXPIRED` vs `AUTHENTICATION_REQUIRED`).
  2. `account.status == ACTIVE` (`403 ACCOUNT_INACTIVE`) and `token_version` match.
  3. `session` exists, belongs to `account`, is not revoked, and has not passed
     either `idle_expires_at` or `absolute_expires_at` (`401 SESSION_INVALID`).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone as dt_timezone
from typing import Any

import jwt
from django.conf import settings
from django.utils import timezone
from rest_framework.authentication import BaseAuthentication

from apps.accounts.models import Account, AccountStatus, Session
from common.exceptions import ToolHubDomainError


def _get_jwt_signing_key() -> str:
    key = getattr(settings, "JWT_SIGNING_KEY", "") or settings.SECRET_KEY
    return str(key)


def mint_access_token(account: Account, session: Session) -> tuple[str, datetime]:
    """Mint a 15-minute HS256 access JWT carrying only `sub`, `sid`, `ver`, `iat`, `exp`."""
    now = timezone.now()
    lifetime_minutes = int(getattr(settings, "JWT_ACCESS_TOKEN_LIFETIME_MINUTES", 15))
    expires_at = now + timedelta(minutes=lifetime_minutes)
    payload: dict[str, Any] = {
        "sub": str(account.pk),
        "sid": str(session.pk),
        "ver": account.token_version,
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
    }
    token = jwt.encode(payload, _get_jwt_signing_key(), algorithm="HS256")
    return token, expires_at


class ToolHubJWTAuthentication(BaseAuthentication):
    """DRF authentication class enforcing the 4 server-side JWT + Session checks."""

    keyword = "Bearer"

    def authenticate_header(self, request) -> str:
        return self.keyword

    def authenticate(self, request) -> tuple[Account, Session] | None:
        auth_header = request.headers.get("Authorization", "")
        if not auth_header:
            return None

        parts = auth_header.split()
        if len(parts) != 2 or parts[0] != self.keyword:
            raise ToolHubDomainError(
                "AUTHENTICATION_REQUIRED",
                message="Invalid Authorization header format.",
            )

        raw_token = parts[1]
        try:
            payload = jwt.decode(
                raw_token,
                _get_jwt_signing_key(),
                algorithms=["HS256"],
                options={"require": ["sub", "sid", "ver", "exp", "iat"]},
            )
        except jwt.ExpiredSignatureError as exc:
            raise ToolHubDomainError(
                "TOKEN_EXPIRED",
                message="Access token has expired.",
            ) from exc
        except jwt.InvalidTokenError as exc:
            raise ToolHubDomainError(
                "AUTHENTICATION_REQUIRED",
                message="Invalid access token.",
            ) from exc

        try:
            account_id = int(payload["sub"])
            session_id = int(payload["sid"])
            token_version = int(payload["ver"])
        except (TypeError, ValueError, KeyError) as exc:
            raise ToolHubDomainError(
                "AUTHENTICATION_REQUIRED",
                message="Malformed access token claims.",
            ) from exc

        account = Account.objects.filter(pk=account_id).first()
        if account is None:
            raise ToolHubDomainError(
                "SESSION_INVALID",
                message="Session is no longer valid.",
            )

        if account.status != AccountStatus.ACTIVE:
            raise ToolHubDomainError(
                "ACCOUNT_INACTIVE",
                message="Account is not active.",
            )

        if account.token_version != token_version:
            raise ToolHubDomainError(
                "SESSION_INVALID",
                message="Session has been invalidated.",
            )

        now = timezone.now()
        session = Session.objects.filter(pk=session_id, account=account).first()
        if (
            session is None
            or session.revoked_at is not None
            or session.idle_expires_at <= now
            or session.absolute_expires_at <= now
        ):
            raise ToolHubDomainError(
                "SESSION_INVALID",
                message="Session is invalid or has expired.",
            )

        setattr(request, "current_session", session)
        return account, session
