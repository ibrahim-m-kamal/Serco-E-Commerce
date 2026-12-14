"""
WP-02 Authentication, Session Lifecycle, Password Recovery, Email Change,
and Account Reactivation services.

All business logic, transaction boundaries, row locks, token hashing, and
audit calls live here — views remain thin HTTP/cookie adapters.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from django.conf import settings

from django.contrib.auth.hashers import check_password
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import F
from django.utils import timezone

from apps.accounts.authentication import mint_access_token
from apps.accounts.mail import send_account_link
from apps.accounts.models import (
    Account,
    AccountRole,
    AccountStatus,
    AccountToken,
    AccountTokenPurpose,
    ApprovalStatus,
    AuditLog,
    AuditOutcome,
    AuditTargetType,
    CustomerProfile,
    CustomerType,
    RefreshToken,
    RefreshTokenRevokedReason,
    Session,
    SessionRevokedReason,
)
from apps.localization.models import Language
from common.audit import record_audit
from common.exceptions import ToolHubDomainError
from common.localization import get_default_language_code

SESSION_IDLE_TIMEOUT = timedelta(days=1)
SESSION_ABSOLUTE_LIFETIME = timedelta(days=7)
ACCOUNT_TOKEN_TTL = timedelta(minutes=15)

# Dummy hash used to equalize password-check timing for unknown emails.
_DUMMY_PASSWORD_HASH = (
    "pbkdf2_sha256$1000000$toolhubdummysalt$0000000000000000000000000000000000000000000="
)


@dataclass(frozen=True)
class AuthSessionResult:
    account: Account
    session: Session
    access_token: str
    access_expires_at: datetime
    raw_refresh_token: str


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _generate_raw_token() -> str:
    return secrets.token_urlsafe(32)


def _derive_device_label(user_agent: str | None) -> str | None:
    if not user_agent:
        return None
    ua = user_agent.lower()
    if "edg" in ua:
        browser = "Edge"
    elif "chrome" in ua:
        browser = "Chrome"
    elif "firefox" in ua:
        browser = "Firefox"
    elif "safari" in ua:
        browser = "Safari"
    else:
        browser = "Browser"

    if "windows" in ua:
        os_name = "Windows"
    elif "android" in ua:
        os_name = "Android"
    elif "iphone" in ua or "ipad" in ua:
        os_name = "iOS"
    elif "mac os" in ua or "macintosh" in ua:
        os_name = "macOS"
    elif "linux" in ua:
        os_name = "Linux"
    else:
        os_name = "Device"
    return f"{browser} on {os_name}"


def _validate_password_policy(password: str, account: Account | None = None) -> None:
    try:
        validate_password(password, user=account)
    except DjangoValidationError as exc:
        raise ToolHubDomainError(
            "PASSWORD_POLICY_VIOLATION",
            message="Password does not meet security policy requirements.",
            details={
                "field_errors": [
                    {"field": "password", "code": "password_policy", "message": msg}
                    for msg in exc.messages
                ]
            },
        ) from exc


def _create_session_and_refresh(
    *,
    account: Account,
    now: datetime,
    ip_address: str | None,
    user_agent: str | None,
) -> AuthSessionResult:
    idle_exp = now + SESSION_IDLE_TIMEOUT
    abs_exp = now + SESSION_ABSOLUTE_LIFETIME
    session = Session.objects.create(
        account=account,
        device_label=_derive_device_label(user_agent),
        ip_address=ip_address,
        user_agent=user_agent[:255] if user_agent else None,
        started_at=now,
        last_used_at=now,
        idle_expires_at=idle_exp,
        absolute_expires_at=abs_exp,
    )
    raw_refresh = _generate_raw_token()
    RefreshToken.objects.create(
        session=session,
        token_hash=_hash_token(raw_refresh),
        issued_at=now,
        expires_at=idle_exp,
    )
    access_token, access_expires_at = mint_access_token(account, session)
    return AuthSessionResult(
        account=account,
        session=session,
        access_token=access_token,
        access_expires_at=access_expires_at,
        raw_refresh_token=raw_refresh,
    )


def _revoke_all_account_sessions(
    *,
    account: Account,
    session_reason: str,
    token_reason: str,
    now: datetime,
) -> None:
    live_session_ids = list(
        Session.objects.filter(account=account, revoked_at__isnull=True).values_list("id", flat=True)
    )
    if live_session_ids:
        Session.objects.filter(id__in=live_session_ids).update(
            revoked_at=now,
            revoked_reason=session_reason,
            updated_at=now,
        )
        RefreshToken.objects.filter(
            session_id__in=live_session_ids,
            revoked_at__isnull=True,
        ).update(
            revoked_at=now,
            revoked_reason=token_reason,
            updated_at=now,
        )
    Account.objects.filter(pk=account.pk).update(
        token_version=F("token_version") + 1,
        updated_at=now,
    )
    account.refresh_from_db(fields=["token_version"])


def _issue_account_token(
    *,
    account: Account,
    purpose: str,
    payload: str | None = None,
    requested_by: Account | None = None,
    ip_address: str | None = None,
) -> tuple[AccountToken, str]:
    """Invalidate any earlier live token for (account, purpose) and issue a 15-min token."""
    now = timezone.now()
    AccountToken.objects.filter(
        account=account,
        purpose=purpose,
        consumed_at__isnull=True,
        expires_at__gt=now,
    ).update(consumed_at=now, updated_at=now)

    raw_token = _generate_raw_token()
    token_row = AccountToken.objects.create(
        account=account,
        purpose=purpose,
        token_hash=_hash_token(raw_token),
        payload=payload,
        expires_at=now + ACCOUNT_TOKEN_TTL,
        requested_by=requested_by,
        requested_ip=ip_address,
    )
    return token_row, raw_token


def _resolve_preferred_language(code: str | None) -> Language:
    target_code = code or get_default_language_code()
    lang = Language.objects.filter(code=target_code, is_active=True).first()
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
    return lang


# ---------------------------------------------------------------------------
# API-001: Customer Registration (atomic: account + profile + cart + session)
# ---------------------------------------------------------------------------


def register_customer(
    *,
    email: str,
    password: str,
    first_name: str,
    last_name: str,
    customer_type: str,
    phone: str | None = None,
    company_name: str | None = None,
    tax_registration_number: str | None = None,
    commercial_register_number: str | None = None,
    contact_person_name: str | None = None,
    contact_person_phone: str | None = None,
    contact_person_email: str | None = None,
    preferred_language_code: str | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> AuthSessionResult:
    normalized_email = email.strip().lower()
    _validate_password_policy(password)

    if Account.objects.filter(email__iexact=normalized_email).exists():
        raise ToolHubDomainError("EMAIL_ALREADY_REGISTERED")

    lang = _resolve_preferred_language(preferred_language_code)
    now = timezone.now()

    with transaction.atomic():
        try:
            account = Account.objects.create_user(
                email=normalized_email,
                password=password,
                first_name=first_name,
                last_name=last_name,
                phone=phone or None,
                role=AccountRole.CUSTOMER,
                is_staff=False,
                is_superuser=False,
                status=AccountStatus.ACTIVE,
                password_changed_at=now,
                last_login=now,
            )
        except IntegrityError as exc:
            if Account.objects.filter(email__iexact=normalized_email).exists():
                raise ToolHubDomainError("EMAIL_ALREADY_REGISTERED") from exc
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message="Phone number is already registered.",
            ) from exc

        is_business = customer_type == CustomerType.BUSINESS
        profile = CustomerProfile.objects.create(
            account=account,
            customer_type=customer_type,
            company_name=company_name if is_business else None,
            tax_registration_number=tax_registration_number if is_business else None,
            commercial_register_number=commercial_register_number if is_business else None,
            contact_person_name=contact_person_name if is_business else None,
            contact_person_phone=contact_person_phone if is_business else None,
            contact_person_email=contact_person_email if is_business else None,
            approval_status=(
                ApprovalStatus.PENDING_REVIEW if is_business else ApprovalStatus.NOT_REQUIRED
            ),
            preferred_language=lang,
        )

        # Approved Decision 2 (WP-07): function-local synchronous import of cart.services.ensure_cart
        # inside the same registration transaction.atomic() workflow (no Django Signals).
        from apps.cart.services import ensure_cart

        ensure_cart(profile)

        result = _create_session_and_refresh(
            account=account,
            now=now,
            ip_address=ip_address,
            user_agent=user_agent,
        )

        record_audit(
            action="ACCOUNT_REGISTERED",
            target_type=AuditTargetType.ACCOUNT,
            target_id=account.pk,
            actor_account=account,
            actor_role=AccountRole.CUSTOMER,
            outcome=AuditOutcome.SUCCESS,
            new_values={
                "email": account.email,
                "customer_type": customer_type,
                "approval_status": profile.approval_status,
            },
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        return result


# ---------------------------------------------------------------------------
# API-002: Sign In (password verified BEFORE status check)
# ---------------------------------------------------------------------------


def sign_in(
    *,
    email: str,
    password: str,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> AuthSessionResult:
    normalized_email = email.strip().lower()
    account = Account.objects.filter(email__iexact=normalized_email).first()

    if account is None:
        check_password(password, _DUMMY_PASSWORD_HASH)
        record_audit(
            action="SIGN_IN_FAILED",
            target_type=AuditTargetType.ACCOUNT,
            outcome=AuditOutcome.FAILURE,
            reason="INVALID_CREDENTIALS",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            raise_on_error=False,
        )
        raise ToolHubDomainError("INVALID_CREDENTIALS")

    if not account.check_password(password):
        record_audit(
            action="SIGN_IN_FAILED",
            target_type=AuditTargetType.ACCOUNT,
            target_id=account.pk,
            actor_account=account,
            actor_role=account.role,
            outcome=AuditOutcome.FAILURE,
            reason="INVALID_CREDENTIALS",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            raise_on_error=False,
        )
        raise ToolHubDomainError("INVALID_CREDENTIALS")

    if account.status != AccountStatus.ACTIVE:
        record_audit(
            action="SIGN_IN_FAILED",
            target_type=AuditTargetType.ACCOUNT,
            target_id=account.pk,
            actor_account=account,
            actor_role=account.role,
            outcome=AuditOutcome.FAILURE,
            reason="ACCOUNT_INACTIVE",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            raise_on_error=False,
        )
        raise ToolHubDomainError("ACCOUNT_INACTIVE")

    now = timezone.now()
    with transaction.atomic():
        Account.objects.filter(pk=account.pk).update(last_login=now, updated_at=now)
        account.last_login = now
        result = _create_session_and_refresh(
            account=account,
            now=now,
            ip_address=ip_address,
            user_agent=user_agent,
        )
        record_audit(
            action="SIGN_IN",
            target_type=AuditTargetType.SESSION,
            target_id=result.session.pk,
            actor_account=account,
            actor_role=account.role,
            outcome=AuditOutcome.SUCCESS,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        return result


# ---------------------------------------------------------------------------
# API-003: Refresh Token Rotation & Reuse Detection (BE-01 Concurrency Safe)
# ---------------------------------------------------------------------------

DEFAULT_REFRESH_CONCURRENCY_WINDOW_SECONDS = 5
DEFAULT_REFRESH_CONCURRENCY_MAX_REPLAYS = 3


def _derive_aesgcm_key() -> bytes:
    secret_key = getattr(settings, "SECRET_KEY", None)
    if not secret_key or not isinstance(secret_key, str):
        raise RuntimeError("SECRET_KEY must be configured for refresh-token concurrency encryption.")
    hkdf = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=None,
        info=b"toolhub.refresh.concurrency.aesgcm.v1",
    )
    return hkdf.derive(secret_key.encode("utf-8"))


def _build_token_aad(session_id: int, predecessor_token_id: int) -> bytes:
    return f"toolhub.refresh.v1:{session_id}:{predecessor_token_id}".encode("ascii")


def _encrypt_replacement_token(
    raw_token: str, *, session_id: int, predecessor_token_id: int
) -> str:
    aesgcm = AESGCM(_derive_aesgcm_key())
    nonce = secrets.token_bytes(12)
    aad = _build_token_aad(session_id, predecessor_token_id)
    ciphertext = aesgcm.encrypt(nonce, raw_token.encode("utf-8"), aad)
    return "v2:" + base64.urlsafe_b64encode(nonce + ciphertext).decode("ascii")


def _decrypt_replacement_token(
    blob: str | None, *, session_id: int, predecessor_token_id: int
) -> str | None:
    if not blob or not blob.startswith("v2:"):
        return None
    try:
        raw = base64.urlsafe_b64decode(blob[3:].encode("ascii"))
    except Exception:
        return None
    if len(raw) < 29:  # 12-byte nonce + 16-byte GCM tag + >=1 byte ciphertext
        return None
    nonce = raw[:12]
    ciphertext = raw[12:]
    aad = _build_token_aad(session_id, predecessor_token_id)
    try:
        aesgcm = AESGCM(_derive_aesgcm_key())
        plaintext = aesgcm.decrypt(nonce, ciphertext, aad)
        return plaintext.decode("utf-8")
    except (InvalidTag, ValueError, RuntimeError):
        return None


def _get_concurrency_window() -> timedelta:
    seconds = int(
        getattr(
            settings,
            "REFRESH_CONCURRENCY_WINDOW_SECONDS",
            DEFAULT_REFRESH_CONCURRENCY_WINDOW_SECONDS,
        )
    )
    return timedelta(seconds=max(0, seconds))


def _get_max_concurrency_replays() -> int:
    limit = int(
        getattr(
            settings,
            "REFRESH_CONCURRENCY_MAX_REPLAYS",
            DEFAULT_REFRESH_CONCURRENCY_MAX_REPLAYS,
        )
    )
    return max(0, limit)


def rotate_refresh_token(
    *,
    raw_refresh_token: str | None,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> AuthSessionResult:
    if not raw_refresh_token:
        raise ToolHubDomainError("REFRESH_INVALID")

    token_hash = _hash_token(raw_refresh_token)
    now = timezone.now()

    failure_code: str | None = None
    result: AuthSessionResult | None = None

    with transaction.atomic():
        token_row = (
            RefreshToken.objects.select_for_update()
            .select_related("session", "session__account")
            .filter(token_hash=token_hash)
            .first()
        )
        if token_row is None:
            failure_code = "REFRESH_INVALID"
        else:
            session = Session.objects.select_for_update().get(pk=token_row.session.pk)
            account = session.account

            # Reuse detection vs. narrowly bounded legitimate concurrency coalescing.
            if token_row.revoked_at is not None:
                coalesced = False
                max_replays = _get_max_concurrency_replays()
                if (
                    token_row.revoked_reason == RefreshTokenRevokedReason.ROTATED
                    and token_row.replaced_by_id is not None
                    and token_row.concurrency_replay_count < max_replays
                    and token_row.concurrency_grace_until is not None
                    and now <= token_row.concurrency_grace_until
                    and session.revoked_at is None
                    and session.absolute_expires_at > now
                    and session.idle_expires_at > now
                    and account.status == AccountStatus.ACTIVE
                ):
                    replacement = (
                        RefreshToken.objects.select_for_update()
                        .filter(pk=token_row.replaced_by_id, session=session)
                        .first()
                    )
                    raw_replacement = _decrypt_replacement_token(
                        token_row.replacement_token_encrypted,
                        session_id=session.pk,
                        predecessor_token_id=token_row.pk,
                    )
                    if (
                        replacement is not None
                        and replacement.revoked_at is None
                        and replacement.expires_at > now
                        and raw_replacement is not None
                        and hmac.compare_digest(_hash_token(raw_replacement), replacement.token_hash)
                    ):
                        token_row.concurrency_replay_count += 1
                        update_fields = ["concurrency_replay_count", "updated_at"]
                        if token_row.concurrency_replay_count >= max_replays:
                            token_row.replacement_token_encrypted = None
                            update_fields.append("replacement_token_encrypted")
                        token_row.save(update_fields=update_fields)
                        access_token, access_expires_at = mint_access_token(account, session)
                        result = AuthSessionResult(
                            account=account,
                            session=session,
                            access_token=access_token,
                            access_expires_at=access_expires_at,
                            raw_refresh_token=raw_replacement,
                        )
                        coalesced = True

                if not coalesced:
                    # Genuine replay: revoke THIS session and erase any encrypted replacement blobs.
                    if session.revoked_at is None:
                        session.revoked_at = now
                        session.revoked_reason = SessionRevokedReason.REUSE_DETECTED
                        session.save(update_fields=["revoked_at", "revoked_reason", "updated_at"])
                        RefreshToken.objects.filter(
                            session=session, revoked_at__isnull=True
                        ).update(
                            revoked_at=now,
                            revoked_reason=RefreshTokenRevokedReason.REUSE_DETECTED,
                            replacement_token_encrypted=None,
                            updated_at=now,
                        )
                    RefreshToken.objects.filter(
                        session=session, replacement_token_encrypted__isnull=False
                    ).update(replacement_token_encrypted=None, updated_at=now)
                    failure_code = "REFRESH_INVALID"
            elif session.revoked_at is not None:
                failure_code = "REFRESH_INVALID"
            elif session.absolute_expires_at <= now:
                session.revoked_at = now
                session.revoked_reason = SessionRevokedReason.ABSOLUTE_TIMEOUT
                session.save(update_fields=["revoked_at", "revoked_reason", "updated_at"])
                token_row.revoked_at = now
                token_row.revoked_reason = RefreshTokenRevokedReason.ABSOLUTE_TIMEOUT
                token_row.save(update_fields=["revoked_at", "revoked_reason", "updated_at"])
                failure_code = "REFRESH_INVALID"
            elif session.idle_expires_at <= now or token_row.expires_at <= now:
                session.revoked_at = now
                session.revoked_reason = SessionRevokedReason.IDLE_TIMEOUT
                session.save(update_fields=["revoked_at", "revoked_reason", "updated_at"])
                token_row.revoked_at = now
                token_row.revoked_reason = RefreshTokenRevokedReason.IDLE_TIMEOUT
                token_row.save(update_fields=["revoked_at", "revoked_reason", "updated_at"])
                failure_code = "REFRESH_INVALID"
            elif account.status != AccountStatus.ACTIVE:
                failure_code = "ACCOUNT_INACTIVE"
            else:
                # Advance idle_expires_at by 1 day, capped at absolute_expires_at (NEVER extends absolute!)
                new_idle = min(now + SESSION_IDLE_TIMEOUT, session.absolute_expires_at)
                raw_new = _generate_raw_token()
                new_token = RefreshToken.objects.create(
                    session=session,
                    token_hash=_hash_token(raw_new),
                    issued_at=now,
                    expires_at=new_idle,
                )

                # Opportunistically scrub expired encrypted blobs on this session.
                RefreshToken.objects.filter(
                    session=session,
                    replacement_token_encrypted__isnull=False,
                    concurrency_grace_until__lt=now,
                ).update(replacement_token_encrypted=None, updated_at=now)

                grace_window = _get_concurrency_window()
                token_row.revoked_at = now
                token_row.revoked_reason = RefreshTokenRevokedReason.ROTATED
                token_row.replaced_by = new_token
                if grace_window > timedelta(0) and _get_max_concurrency_replays() > 0:
                    token_row.replacement_token_encrypted = _encrypt_replacement_token(
                        raw_new,
                        session_id=session.pk,
                        predecessor_token_id=token_row.pk,
                    )
                    token_row.concurrency_grace_until = now + grace_window
                    token_row.concurrency_replay_count = 0
                token_row.save(
                    update_fields=[
                        "revoked_at",
                        "revoked_reason",
                        "replaced_by",
                        "replacement_token_encrypted",
                        "concurrency_grace_until",
                        "concurrency_replay_count",
                        "updated_at",
                    ]
                )

                session.last_used_at = now
                session.idle_expires_at = new_idle
                session.save(update_fields=["last_used_at", "idle_expires_at", "updated_at"])

                access_token, access_expires_at = mint_access_token(account, session)
                result = AuthSessionResult(
                    account=account,
                    session=session,
                    access_token=access_token,
                    access_expires_at=access_expires_at,
                    raw_refresh_token=raw_new,
                )

    if failure_code is not None:
        raise ToolHubDomainError(failure_code)
    assert result is not None
    return result


# ---------------------------------------------------------------------------
# API-004, API-005, API-006, API-007: Logout & Session Management
# ---------------------------------------------------------------------------


def revoke_session_by_refresh_token(
    *,
    raw_refresh_token: str | None,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> None:
    if not raw_refresh_token:
        raise ToolHubDomainError("REFRESH_INVALID")

    token_hash = _hash_token(raw_refresh_token)
    now = timezone.now()

    with transaction.atomic():
        token_row = (
            RefreshToken.objects.select_for_update()
            .select_related("session", "session__account")
            .filter(token_hash=token_hash)
            .first()
        )
        if token_row is None:
            raise ToolHubDomainError("REFRESH_INVALID")

        session = Session.objects.select_for_update().get(pk=token_row.session.pk)
        if session.revoked_at is None:
            session.revoked_at = now
            session.revoked_reason = SessionRevokedReason.LOGOUT
            session.save(update_fields=["revoked_at", "revoked_reason", "updated_at"])
            RefreshToken.objects.filter(session=session, revoked_at__isnull=True).update(
                revoked_at=now,
                revoked_reason=RefreshTokenRevokedReason.LOGOUT,
                replacement_token_encrypted=None,
                updated_at=now,
            )
            RefreshToken.objects.filter(
                session=session, replacement_token_encrypted__isnull=False
            ).update(replacement_token_encrypted=None, updated_at=now)
            record_audit(
                action="SIGN_OUT",
                target_type=AuditTargetType.SESSION,
                target_id=session.pk,
                actor_account=session.account,
                actor_role=session.account.role,
                outcome=AuditOutcome.SUCCESS,
                ip_address=ip_address,
                user_agent=user_agent,
                request_id=request_id,
            )


def revoke_all_sessions(
    *,
    account: Account,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> None:
    now = timezone.now()
    with transaction.atomic():
        Account.objects.select_for_update().get(pk=account.pk)
        _revoke_all_account_sessions(
            account=account,
            session_reason=SessionRevokedReason.LOGOUT_ALL,
            token_reason=RefreshTokenRevokedReason.LOGOUT_ALL,
            now=now,
        )
        RefreshToken.objects.filter(
            session__account=account, replacement_token_encrypted__isnull=False
        ).update(replacement_token_encrypted=None, updated_at=now)
        record_audit(
            action="SIGN_OUT_ALL",
            target_type=AuditTargetType.ACCOUNT,
            target_id=account.pk,
            actor_account=account,
            actor_role=account.role,
            outcome=AuditOutcome.SUCCESS,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )


def list_live_sessions(account: Account) -> list[Session]:
    now = timezone.now()
    return list(
        Session.objects.filter(
            account=account,
            revoked_at__isnull=True,
            idle_expires_at__gt=now,
            absolute_expires_at__gt=now,
        ).order_by("-started_at")
    )


def revoke_own_session(
    *,
    account: Account,
    session_id: int,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> None:
    now = timezone.now()
    with transaction.atomic():
        session = (
            Session.objects.select_for_update()
            .filter(pk=session_id, account=account, revoked_at__isnull=True)
            .first()
        )
        if session is None:
            raise ToolHubDomainError("NOT_FOUND", message="Session not found.")

        session.revoked_at = now
        session.revoked_reason = SessionRevokedReason.SESSION_REVOKED
        session.save(update_fields=["revoked_at", "revoked_reason", "updated_at"])
        RefreshToken.objects.filter(session=session, revoked_at__isnull=True).update(
            revoked_at=now,
            revoked_reason=RefreshTokenRevokedReason.SESSION_REVOKED,
            updated_at=now,
        )
        record_audit(
            action="SESSION_REVOKED_BY_OWNER",
            target_type=AuditTargetType.SESSION,
            target_id=session.pk,
            actor_account=account,
            actor_role=account.role,
            outcome=AuditOutcome.SUCCESS,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )


# ---------------------------------------------------------------------------
# API-008, API-009, API-013, API-014: Password Reset & Change
# ---------------------------------------------------------------------------


def request_password_reset(
    *,
    email: str,
    language: str = "en",
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> None:
    normalized_email = email.strip().lower()
    account = Account.objects.filter(email__iexact=normalized_email, status=AccountStatus.ACTIVE).first()
    if account is None:
        return

    with transaction.atomic():
        token_row, raw_token = _issue_account_token(
            account=account,
            purpose=AccountTokenPurpose.PASSWORD_RESET,
            ip_address=ip_address,
        )
        record_audit(
            action="PASSWORD_RESET_REQUESTED",
            target_type=AuditTargetType.ACCOUNT_TOKEN,
            target_id=token_row.pk,
            actor_account=account,
            actor_role=account.role,
            outcome=AuditOutcome.SUCCESS,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        send_account_link(
            purpose=AccountTokenPurpose.PASSWORD_RESET,
            recipient_email=account.email,
            raw_token=raw_token,
            language=language,
        )


def confirm_password_reset(
    *,
    raw_token: str,
    new_password: str,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> None:
    # Validate policy BEFORE consuming the token so a policy failure lets the user retry.
    _validate_password_policy(new_password)

    token_hash = _hash_token(raw_token)
    now = timezone.now()

    with transaction.atomic():
        token_row = (
            AccountToken.objects.select_for_update()
            .select_related("account")
            .filter(
                token_hash=token_hash,
                purpose=AccountTokenPurpose.PASSWORD_RESET,
            )
            .first()
        )
        if token_row is None or token_row.consumed_at is not None or token_row.expires_at <= now:
            raise ToolHubDomainError("TOKEN_INVALID")

        account = Account.objects.select_for_update().get(pk=token_row.account.pk)
        _validate_password_policy(new_password, account=account)

        updated = AccountToken.objects.filter(
            pk=token_row.pk,
            consumed_at__isnull=True,
        ).update(consumed_at=now, updated_at=now)
        if updated != 1:
            raise ToolHubDomainError("TOKEN_INVALID")

        account.set_password(new_password)
        account.password_changed_at = now
        account.save(update_fields=["password", "password_changed_at", "updated_at"])

        _revoke_all_account_sessions(
            account=account,
            session_reason=SessionRevokedReason.PASSWORD_RESET,
            token_reason=RefreshTokenRevokedReason.PASSWORD_RESET,
            now=now,
        )
        record_audit(
            action="PASSWORD_RESET_COMPLETED",
            target_type=AuditTargetType.ACCOUNT,
            target_id=account.pk,
            actor_account=account,
            actor_role=account.role,
            outcome=AuditOutcome.SUCCESS,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )


def change_password(
    *,
    account: Account,
    current_password: str,
    new_password: str,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> None:
    if not account.check_password(current_password):
        raise ToolHubDomainError("INVALID_CREDENTIALS", message="Current password is incorrect.")

    if current_password == new_password:
        raise ToolHubDomainError(
            "PASSWORD_POLICY_VIOLATION",
            message="New password must differ from the current password.",
        )

    _validate_password_policy(new_password, account=account)
    now = timezone.now()

    with transaction.atomic():
        locked = Account.objects.select_for_update().get(pk=account.pk)
        locked.set_password(new_password)
        locked.password_changed_at = now
        locked.save(update_fields=["password", "password_changed_at", "updated_at"])

        _revoke_all_account_sessions(
            account=locked,
            session_reason=SessionRevokedReason.PASSWORD_CHANGED,
            token_reason=RefreshTokenRevokedReason.PASSWORD_CHANGED,
            now=now,
        )
        record_audit(
            action="PASSWORD_CHANGED",
            target_type=AuditTargetType.ACCOUNT,
            target_id=locked.pk,
            actor_account=locked,
            actor_role=locked.role,
            outcome=AuditOutcome.SUCCESS,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )


def admin_trigger_password_reset(
    *,
    caller: Account,
    target_account_id: int,
    language: str = "en",
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> None:
    with transaction.atomic():
        target = (
            Account.objects.select_for_update()
            .filter(pk=target_account_id, role=AccountRole.ADMIN)
            .first()
        )
        if target is None:
            raise ToolHubDomainError("NOT_FOUND", message="Administrator account not found.")

        if target.status == AccountStatus.SUSPENDED:
            raise ToolHubDomainError(
                "ACCOUNT_STATE_CONFLICT",
                message="Cannot reset password for a suspended administrator.",
            )

        _, raw_token = _issue_account_token(
            account=target,
            purpose=AccountTokenPurpose.PASSWORD_RESET,
            requested_by=caller,
            ip_address=ip_address,
        )
        record_audit(
            action="PASSWORD_RESET_BY_ADMIN",
            target_type=AuditTargetType.ACCOUNT,
            target_id=target.pk,
            actor_account=caller,
            actor_role=caller.role,
            outcome=AuditOutcome.SUCCESS,
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        send_account_link(
            purpose=AccountTokenPurpose.PASSWORD_RESET,
            recipient_email=target.email,
            raw_token=raw_token,
            language=language,
        )


# ---------------------------------------------------------------------------
# API-010, API-011: Email Change
# ---------------------------------------------------------------------------


def request_email_change(
    *,
    account: Account,
    current_password: str,
    new_email: str,
    language: str = "en",
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> None:
    if not account.check_password(current_password):
        raise ToolHubDomainError("INVALID_CREDENTIALS", message="Current password is incorrect.")

    normalized_new = new_email.strip().lower()
    if Account.objects.filter(email__iexact=normalized_new).exists():
        raise ToolHubDomainError("EMAIL_ALREADY_REGISTERED")

    with transaction.atomic():
        token_row, raw_token = _issue_account_token(
            account=account,
            purpose=AccountTokenPurpose.EMAIL_CHANGE,
            payload=normalized_new,
            ip_address=ip_address,
        )
        record_audit(
            action="EMAIL_CHANGE_REQUESTED",
            target_type=AuditTargetType.ACCOUNT_TOKEN,
            target_id=token_row.pk,
            actor_account=account,
            actor_role=account.role,
            outcome=AuditOutcome.SUCCESS,
            new_values={"pending_email": normalized_new},
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        send_account_link(
            purpose=AccountTokenPurpose.EMAIL_CHANGE,
            recipient_email=normalized_new,
            raw_token=raw_token,
            language=language,
        )


def confirm_email_change(
    *,
    raw_token: str,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> None:
    token_hash = _hash_token(raw_token)
    now = timezone.now()

    with transaction.atomic():
        token_row = (
            AccountToken.objects.select_for_update()
            .select_related("account")
            .filter(
                token_hash=token_hash,
                purpose=AccountTokenPurpose.EMAIL_CHANGE,
            )
            .first()
        )
        if (
            token_row is None
            or token_row.consumed_at is not None
            or token_row.expires_at <= now
            or not token_row.payload
        ):
            raise ToolHubDomainError("TOKEN_INVALID")

        new_email = token_row.payload.strip().lower()
        account = Account.objects.select_for_update().get(pk=token_row.account.pk)

        if Account.objects.filter(email__iexact=new_email).exclude(pk=account.pk).exists():
            raise ToolHubDomainError("EMAIL_ALREADY_REGISTERED")

        updated = AccountToken.objects.filter(
            pk=token_row.pk,
            consumed_at__isnull=True,
        ).update(consumed_at=now, updated_at=now)
        if updated != 1:
            raise ToolHubDomainError("TOKEN_INVALID")

        old_email = account.email
        account.email = new_email
        account.save(update_fields=["email", "updated_at"])

        _revoke_all_account_sessions(
            account=account,
            session_reason=SessionRevokedReason.EMAIL_CHANGED,
            token_reason=RefreshTokenRevokedReason.EMAIL_CHANGED,
            now=now,
        )
        record_audit(
            action="EMAIL_CHANGED",
            target_type=AuditTargetType.ACCOUNT,
            target_id=account.pk,
            actor_account=account,
            actor_role=account.role,
            outcome=AuditOutcome.SUCCESS,
            previous_values={"email": old_email},
            new_values={"email": new_email},
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )


# ---------------------------------------------------------------------------
# API-015: Voluntary Customer Account Reactivation (two-call flow, no session)
# ---------------------------------------------------------------------------


def reactivate_customer_account(
    *,
    email: str,
    password: str,
    confirm: bool,
    raw_token: str | None = None,
    language: str = "en",
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> dict[str, Any] | Account:
    normalized_email = email.strip().lower()
    account = Account.objects.filter(email__iexact=normalized_email).first()

    if account is None:
        check_password(password, _DUMMY_PASSWORD_HASH)
        raise ToolHubDomainError("INVALID_CREDENTIALS")

    if not account.check_password(password):
        raise ToolHubDomainError("INVALID_CREDENTIALS")

    # Administrators are never allowed to self-reactivate here (audit FAILURE).
    if account.role != AccountRole.CUSTOMER:
        record_audit(
            action="ACCOUNT_REACTIVATED_BY_CUSTOMER",
            target_type=AuditTargetType.ACCOUNT,
            target_id=account.pk,
            actor_account=account,
            actor_role=account.role,
            outcome=AuditOutcome.FAILURE,
            reason="REACTIVATION_NOT_PERMITTED",
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
            raise_on_error=False,
        )
        raise ToolHubDomainError("REACTIVATION_NOT_PERMITTED")

    if account.status != AccountStatus.DEACTIVATED:
        raise ToolHubDomainError("REACTIVATION_NOT_PERMITTED")

    # Check whether closure was voluntary (by the customer) vs administrative.
    closing_audit = (
        AuditLog.objects.filter(
            target_type=AuditTargetType.ACCOUNT,
            target_id=account.pk,
            action="ACCOUNT_DEACTIVATED",
            outcome=AuditOutcome.SUCCESS,
        )
        .order_by("-created_at")
        .first()
    )
    if closing_audit is not None and closing_audit.actor_role == AccountRole.ADMIN:
        raise ToolHubDomainError("REACTIVATION_NOT_PERMITTED")

    if not confirm:
        with transaction.atomic():
            _, issued_token = _issue_account_token(
                account=account,
                purpose=AccountTokenPurpose.REACTIVATION,
                ip_address=ip_address,
            )
            send_account_link(
                purpose=AccountTokenPurpose.REACTIVATION,
                recipient_email=account.email,
                raw_token=issued_token,
                language=language,
            )
        return {
            "closed_at": closing_audit.created_at if closing_audit else None,
            "closure_reason": closing_audit.reason if closing_audit else None,
            "can_reactivate": True,
        }

    # confirm=True: validate and consume single-use REACTIVATION token.
    if not raw_token:
        raise ToolHubDomainError("TOKEN_INVALID")

    token_hash = _hash_token(raw_token)
    now = timezone.now()

    with transaction.atomic():
        token_row = (
            AccountToken.objects.select_for_update()
            .filter(
                account=account,
                token_hash=token_hash,
                purpose=AccountTokenPurpose.REACTIVATION,
            )
            .first()
        )
        if token_row is None or token_row.consumed_at is not None or token_row.expires_at <= now:
            raise ToolHubDomainError("TOKEN_INVALID")

        updated = AccountToken.objects.filter(
            pk=token_row.pk,
            consumed_at__isnull=True,
        ).update(consumed_at=now, updated_at=now)
        if updated != 1:
            raise ToolHubDomainError("TOKEN_INVALID")

        locked = Account.objects.select_for_update().get(pk=account.pk)
        previous_status = locked.status
        locked.status = AccountStatus.ACTIVE
        locked.token_version = locked.token_version + 1
        locked.save(update_fields=["status", "token_version", "updated_at"])

        record_audit(
            action="ACCOUNT_REACTIVATED_BY_CUSTOMER",
            target_type=AuditTargetType.ACCOUNT,
            target_id=locked.pk,
            actor_account=locked,
            actor_role=locked.role,
            outcome=AuditOutcome.SUCCESS,
            previous_values={"status": previous_status},
            new_values={"status": AccountStatus.ACTIVE},
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        return locked


def accept_admin_invitation(
    *,
    raw_token: str,
    new_password: str,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: UUID | str | None = None,
) -> Account:
    """
    Validate and atomically consume a single-use 24h ADMIN_INVITATION token,
    set the invited Admin's password, and transition the account from
    PENDING_INVITATION to ACTIVE. Never auto-logs in or creates a session.
    """
    _validate_password_policy(new_password)
    if not raw_token or not raw_token.strip():
        raise ToolHubDomainError("TOKEN_INVALID")

    token_hash = _hash_token(raw_token.strip())
    now = timezone.now()

    with transaction.atomic():
        token_row = (
            AccountToken.objects.select_for_update()
            .select_related("account")
            .filter(
                token_hash=token_hash,
                purpose=AccountTokenPurpose.ADMIN_INVITATION,
            )
            .first()
        )
        if token_row is None or token_row.consumed_at is not None:
            raise ToolHubDomainError("TOKEN_INVALID")
        if token_row.expires_at <= now:
            raise ToolHubDomainError("TOKEN_EXPIRED")

        locked = Account.objects.select_for_update().get(pk=token_row.account_id)
        if locked.role != AccountRole.ADMIN or locked.status != AccountStatus.PENDING_INVITATION:
            raise ToolHubDomainError(
                "ACCOUNT_STATE_CONFLICT",
                message="Invitation cannot be accepted for this account state.",
            )

        updated = AccountToken.objects.filter(
            pk=token_row.pk,
            consumed_at__isnull=True,
        ).update(consumed_at=now, updated_at=now)
        if updated != 1:
            raise ToolHubDomainError("TOKEN_INVALID")

        previous_status = locked.status
        locked.set_password(new_password)
        locked.status = AccountStatus.ACTIVE
        locked.password_changed_at = now
        locked.token_version = locked.token_version + 1
        locked.save(
            update_fields=[
                "password",
                "status",
                "password_changed_at",
                "token_version",
                "updated_at",
            ]
        )

        record_audit(
            action="ADMIN_INVITATION_ACCEPTED",
            target_type=AuditTargetType.ACCOUNT,
            target_id=locked.pk,
            actor_account=locked,
            actor_role=locked.role,
            outcome=AuditOutcome.SUCCESS,
            previous_values={"status": previous_status},
            new_values={"status": AccountStatus.ACTIVE},
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )
        return locked
