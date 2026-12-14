"""
Durable Database Outbox service for Business Application notifications (WP-F08 R3).

Architecture:
- Outbox rows are persisted inside the same database transaction as the business
  application approval/rejection decision (atomic enqueue).
- Concurrent processors claim due rows with PostgreSQL ``SELECT ... FOR UPDATE SKIP LOCKED``
  and a bounded processing lease so two processors never send the same row simultaneously.
- Bounded retry policy with exponential backoff; permanent failure is observable via
  ``status=FAILED`` and sanitized ``last_error`` (never stores credentials or secrets).
- Delivery semantics: durable at-least-once delivery with strong duplicate prevention.
"""

from __future__ import annotations

import logging
import re
import socket
import uuid
from datetime import datetime, timedelta
from typing import Any

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.mail import send_mail
from django.core.validators import validate_email
from django.db import DatabaseError, InterfaceError, OperationalError, transaction
from django.db.models import DateTimeField, Func, Q
from django.utils import timezone

from apps.accounts.models import (
    Account,
    AuditOutcome,
    AuditTargetType,
    CustomerProfile,
    NotificationEventType,
    NotificationOutbox,
    NotificationOutboxStatus,
)
from apps.store_settings.models import StoreSetting
from common.audit import record_audit

logger = logging.getLogger(__name__)

APPLICATION_TYPE_REGISTRATION = "BUSINESS_REGISTRATION"
APPLICATION_TYPE_UPGRADE = "BUSINESS_UPGRADE"

DEFAULT_MAX_ATTEMPTS = 5
DEFAULT_LEASE_SECONDS = 300
DEFAULT_BATCH_SIZE = 50
RETRY_BACKOFF_SECONDS: tuple[int, ...] = (60, 300, 900, 3600)

_SECRET_PATTERN = re.compile(
    r"(password|passwd|secret|token|apikey|api_key|authorization|smtp_pass)\s*[:=]\s*\S+",
    re.IGNORECASE,
)


def _sanitize_error(exc: Exception) -> str:
    """Return a bounded, secret-free error summary suitable for persistence and logs."""
    raw = f"{type(exc).__name__}: {exc}".strip()
    redacted = _SECRET_PATTERN.sub(r"\1=[REDACTED]", raw)
    return redacted[:495]


def _resolve_notification_language(preferred_language: str | None = None) -> str:
    if preferred_language in ("en", "ar"):
        return preferred_language
    store_lang = StoreSetting.objects.values_list("default_language_id", flat=True).first()
    if store_lang in ("en", "ar"):
        return store_lang
    return "en"


class ClockTimestamp(Func):
    """PostgreSQL ``clock_timestamp()`` — real-time database wall clock evaluated per call."""

    function = "clock_timestamp"
    output_field = DateTimeField()


def _apply_fenced_outbox_update(record: NotificationOutbox, **update_fields: Any) -> int:
    """
    Atomically acquire the row lock on ``record.pk`` FIRST, then execute the
    conditional UPDATE checking ``status=PROCESSING``, exact ``claim_token``,
    and ``lease_expires_at > clock_timestamp()``.

    Acquiring ``SELECT ... FOR UPDATE`` before evaluating ``clock_timestamp()``
    guarantees that any row-lock wait completes before the database wall-clock
    expiration check runs — preventing both ``STATEMENT_TIMESTAMP()`` staleness
    and PostgreSQL's pre-lock scan evaluation when a lock holder commits without
    modifying the row.
    """
    with transaction.atomic():
        locked = (
            NotificationOutbox.objects.select_for_update()
            .filter(pk=record.pk)
            .values_list("pk", flat=True)
            .first()
        )
        if locked is None:
            return 0
        return NotificationOutbox.objects.filter(
            pk=record.pk,
            status=NotificationOutboxStatus.PROCESSING,
            claim_token=record.claim_token,
            lease_expires_at__gt=ClockTimestamp(),
        ).update(**update_fields)


def _compute_retry_delay_seconds(attempt_count: int) -> int:
    idx = min(max(attempt_count - 1, 0), len(RETRY_BACKOFF_SECONDS) - 1)
    return RETRY_BACKOFF_SECONDS[idx]


def _record_delivery_audit(**kwargs: Any) -> None:
    """
    Record a delivery-observability audit event without allowing a non-fatal audit
    error to revert an already-committed Outbox state or abort subsequent records
    in a batch. Fatal database connection errors (OperationalError / InterfaceError)
    still propagate so infrastructure outages are not masked.
    """
    try:
        record_audit(**kwargs, raise_on_error=False)
    except (OperationalError, InterfaceError):
        raise
    except Exception as exc:  # noqa: BLE001 — non-fatal audit errors must not abort batch
        logger.error(
            "Delivery audit write failed for action=%s target_id=%s: %s",
            kwargs.get("action"),
            kwargs.get("target_id"),
            type(exc).__name__,
        )


def enqueue_business_application_notification(
    *,
    profile: CustomerProfile,
    event_type: str,
    is_upgrade: bool,
    company_name: str | None,
    rejection_reason: str | None,
    reviewed_at: datetime,
    actor: Account | None = None,
    language: str | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: uuid.UUID | str | None = None,
) -> NotificationOutbox:
    """
    Atomically enqueue a Business Application decision notification inside the caller's
    active database transaction.

    The immutable payload captures customer-facing fields (including ``company_name``
    before upgrade rejection clears it) and never includes internal ``admin_notes`` or IDs.
    """
    if event_type not in NotificationEventType.values:
        raise ValueError(f"Unsupported notification event_type: {event_type!r}")

    app_type = APPLICATION_TYPE_UPGRADE if is_upgrade else APPLICATION_TYPE_REGISTRATION
    dedupe_key = f"{event_type}:profile:{profile.pk}:reviewed:{reviewed_at.isoformat()}"
    resolved_lang = _resolve_notification_language(language)

    payload: dict[str, Any] = {
        "application_type": app_type,
        "company_name": (company_name or "").strip(),
        "customer_first_name": (profile.account.first_name or "").strip(),
    }
    if event_type == NotificationEventType.BUSINESS_APPLICATION_REJECTED and rejection_reason:
        payload["rejection_reason"] = rejection_reason.strip()

    record, created = NotificationOutbox.objects.get_or_create(
        dedupe_key=dedupe_key,
        defaults={
            "event_type": event_type,
            "target_type": AuditTargetType.CUSTOMER_PROFILE,
            "target_id": profile.pk,
            "recipient_email": profile.account.email.strip().lower(),
            "language": resolved_lang,
            "payload": payload,
            "status": NotificationOutboxStatus.PENDING,
            "attempt_count": 0,
            "max_attempts": DEFAULT_MAX_ATTEMPTS,
            "next_attempt_at": reviewed_at,
        },
    )

    if created:
        record_audit(
            action="NOTIFICATION_OUTBOX_QUEUED",
            target_type=AuditTargetType.CUSTOMER_PROFILE,
            target_id=profile.pk,
            actor_account=actor,
            actor_role=actor.role if actor is not None else "SYSTEM",
            outcome=AuditOutcome.SUCCESS,
            new_values={
                "event_type": event_type,
                "application_type": app_type,
                "language": resolved_lang,
                "outbox_status": NotificationOutboxStatus.PENDING,
            },
            ip_address=ip_address,
            user_agent=user_agent,
            request_id=request_id,
        )

    return record


def render_business_application_email(record: NotificationOutbox) -> tuple[str, str]:
    """
    Render bilingual (EN/AR) subject and plain-text body for a Business Application
    notification record. Never includes internal admin_notes or internal IDs.
    """
    lang = record.language if record.language in ("en", "ar") else "en"
    payload = record.payload if isinstance(record.payload, dict) else {}
    app_type = payload.get("application_type", APPLICATION_TYPE_REGISTRATION)
    company_name = str(payload.get("company_name") or "").strip()
    first_name = str(payload.get("customer_first_name") or "").strip()
    rejection_reason = str(payload.get("rejection_reason") or "").strip()

    is_upgrade = app_type == APPLICATION_TYPE_UPGRADE

    if record.event_type == NotificationEventType.BUSINESS_APPLICATION_APPROVED:
        if lang == "ar":
            greeting = f"مرحباً {first_name}،" if first_name else "مرحباً،"
            if is_upgrade:
                subject = "ToolHub — تمت الموافقة على طلب ترقية حسابك إلى حساب أعمال"
                company_line = f"الشركة: {company_name}\n" if company_name else ""
                body = (
                    f"{greeting}\n\n"
                    "يسعدنا إبلاغك بأنه تمت الموافقة على طلب ترقية حسابك الفردي إلى حساب أعمال على ToolHub.\n"
                    f"{company_line}"
                    "يمكنك الآن الاستفادة من جميع مزايا حسابات الأعمال.\n\n"
                    "فريق ToolHub\n"
                )
            else:
                subject = "ToolHub — تمت الموافقة على طلب تسجيل حساب الأعمال"
                company_line = f"الشركة: {company_name}\n" if company_name else ""
                body = (
                    f"{greeting}\n\n"
                    "يسعدنا إبلاغك بأنه تمت الموافقة على طلب تسجيل حساب الأعمال الخاص بك على ToolHub.\n"
                    f"{company_line}"
                    "يمكنك الآن تسجيل الدخول والاستفادة من جميع مزايا حسابات الأعمال.\n\n"
                    "فريق ToolHub\n"
                )
            return subject, body

        greeting = f"Hello {first_name}," if first_name else "Hello,"
        if is_upgrade:
            subject = "ToolHub — Your Business Account Upgrade Was Approved"
            company_line = f"Company: {company_name}\n" if company_name else ""
            body = (
                f"{greeting}\n\n"
                "We are pleased to inform you that your request to upgrade your individual account "
                "to a ToolHub Business account has been approved.\n"
                f"{company_line}"
                "You now have full access to Business account features.\n\n"
                "ToolHub Team\n"
            )
        else:
            subject = "ToolHub — Your Business Registration Was Approved"
            company_line = f"Company: {company_name}\n" if company_name else ""
            body = (
                f"{greeting}\n\n"
                "We are pleased to inform you that your ToolHub Business registration application "
                "has been approved.\n"
                f"{company_line}"
                "You can now sign in and enjoy full access to Business account features.\n\n"
                "ToolHub Team\n"
            )
        return subject, body

    # BUSINESS_APPLICATION_REJECTED
    if lang == "ar":
        greeting = f"مرحباً {first_name}،" if first_name else "مرحباً،"
        company_line = f"الشركة: {company_name}\n" if company_name else ""
        reason_line = f"سبب الرفض: {rejection_reason}\n" if rejection_reason else ""
        if is_upgrade:
            subject = "ToolHub — تحديث بشأن طلب ترقية حسابك إلى حساب أعمال"
            body = (
                f"{greeting}\n\n"
                "نأسف لإبلاغك بأنه لم تتم الموافقة على طلب ترقية حسابك الفردي إلى حساب أعمال.\n"
                f"{company_line}"
                f"{reason_line}"
                "سيبقى حسابك الفردي نشطاً ويمكنك الاستمرار في استخدامه كالمعتاد.\n\n"
                "فريق ToolHub\n"
            )
        else:
            subject = "ToolHub — تحديث بشأن طلب تسجيل حساب الأعمال"
            body = (
                f"{greeting}\n\n"
                "نأسف لإبلاغك بأنه لم تتم الموافقة على طلب تسجيل حساب الأعمال الخاص بك على ToolHub.\n"
                f"{company_line}"
                f"{reason_line}"
                "يرجى مراجعة التفاصيل أعلاه والتواصل معنا في حال وجود أي استفسار.\n\n"
                "فريق ToolHub\n"
            )
        return subject, body

    greeting = f"Hello {first_name}," if first_name else "Hello,"
    company_line = f"Company: {company_name}\n" if company_name else ""
    reason_line = f"Reason: {rejection_reason}\n" if rejection_reason else ""
    if is_upgrade:
        subject = "ToolHub — Update on Your Business Account Upgrade Request"
        body = (
            f"{greeting}\n\n"
            "We regret to inform you that your request to upgrade your individual account "
            "to a ToolHub Business account was not approved.\n"
            f"{company_line}"
            f"{reason_line}"
            "Your individual account remains active and unaffected.\n\n"
            "ToolHub Team\n"
        )
    else:
        subject = "ToolHub — Update on Your Business Registration Application"
        body = (
            f"{greeting}\n\n"
            "We regret to inform you that your ToolHub Business registration application "
            "was not approved.\n"
            f"{company_line}"
            f"{reason_line}"
            "Please review the details above and contact support if you have any questions.\n\n"
            "ToolHub Team\n"
        )
    return subject, body


def claim_due_notifications(
    *,
    batch_size: int = DEFAULT_BATCH_SIZE,
    worker_id: str | None = None,
    lease_seconds: int = DEFAULT_LEASE_SECONDS,
    now: datetime | None = None,
) -> list[NotificationOutbox]:
    """
    Atomically claim up to ``batch_size`` due PENDING or lease-expired PROCESSING rows
    using ``SELECT ... FOR UPDATE SKIP LOCKED``.
    """
    ts = now or timezone.now()
    worker = worker_id or f"{socket.gethostname()}:{uuid.uuid4().hex[:8]}"
    lease_until = ts + timedelta(seconds=lease_seconds)

    with transaction.atomic():
        eligible = list(
            NotificationOutbox.objects.select_for_update(skip_locked=True)
            .filter(
                Q(status=NotificationOutboxStatus.PENDING, next_attempt_at__lte=ts)
                | Q(status=NotificationOutboxStatus.PROCESSING, lease_expires_at__lte=ts)
            )
            .order_by("next_attempt_at", "id")[:batch_size]
        )
        if not eligible:
            return []

        for row in eligible:
            token = uuid.uuid4()
            NotificationOutbox.objects.filter(pk=row.pk).update(
                status=NotificationOutboxStatus.PROCESSING,
                lease_expires_at=lease_until,
                claimed_by=worker,
                claim_token=token,
                updated_at=ts,
            )
            row.status = NotificationOutboxStatus.PROCESSING
            row.lease_expires_at = lease_until
            row.claimed_by = worker
            row.claim_token = token
        return eligible


def deliver_notification(
    record: NotificationOutbox,
    *,
    now: datetime | None = None,
) -> str:
    """
    Attempt to deliver a claimed Outbox record and persist its outcome using
    fenced claim-token ownership validation.

    Returns one of: ``"sent"``, ``"retried"``, ``"failed"``, ``"stale"``.
    """
    if record.claim_token is None:
        logger.warning(
            "Stale or unclaimed NotificationOutbox id=%s skipped (missing claim_token).",
            record.pk,
        )
        return "stale"

    ts = now or timezone.now()
    from_email = getattr(settings, "DEFAULT_FROM_EMAIL", "no-reply@toolhub.local")

    try:
        validate_email(record.recipient_email)
        subject, body = render_business_application_email(record)
        send_mail(
            subject=subject,
            message=body,
            from_email=from_email,
            recipient_list=[record.recipient_email],
            fail_silently=False,
        )
    except (ValidationError, Exception) as exc:  # noqa: BLE001 — record delivery failure durably
        safe_err = _sanitize_error(exc)
        next_attempts = record.attempt_count + 1
        exhausted = next_attempts >= record.max_attempts

        if exhausted:
            updated = _apply_fenced_outbox_update(
                record,
                status=NotificationOutboxStatus.FAILED,
                attempt_count=next_attempts,
                lease_expires_at=None,
                claimed_by=None,
                claim_token=None,
                last_error=safe_err,
                updated_at=ts,
            )
            if updated != 1:
                logger.warning(
                    "Stale claim lost ownership for NotificationOutbox id=%s during failure handling.",
                    record.pk,
                )
                return "stale"
            _record_delivery_audit(
                action="NOTIFICATION_DELIVERY_FAILED",
                target_type=record.target_type,
                target_id=record.target_id,
                actor_role="SYSTEM",
                outcome=AuditOutcome.FAILURE,
                reason=f"{record.event_type} permanently failed after {next_attempts} attempts ({type(exc).__name__})",
            )
            logger.error(
                "NotificationOutbox id=%s permanently failed after %d attempts: %s",
                record.pk,
                next_attempts,
                type(exc).__name__,
            )
            return "failed"

        delay = _compute_retry_delay_seconds(next_attempts)
        next_at = ts + timedelta(seconds=delay)
        updated = _apply_fenced_outbox_update(
            record,
            status=NotificationOutboxStatus.PENDING,
            attempt_count=next_attempts,
            next_attempt_at=next_at,
            lease_expires_at=None,
            claimed_by=None,
            claim_token=None,
            last_error=safe_err,
            updated_at=ts,
        )
        if updated != 1:
            logger.warning(
                "Stale claim lost ownership for NotificationOutbox id=%s during retry scheduling.",
                record.pk,
            )
            return "stale"
        _record_delivery_audit(
            action="NOTIFICATION_DELIVERY_RETRY_SCHEDULED",
            target_type=record.target_type,
            target_id=record.target_id,
            actor_role="SYSTEM",
            outcome=AuditOutcome.FAILURE,
            reason=f"{record.event_type} attempt {next_attempts} failed ({type(exc).__name__}); retry at {next_at.isoformat()}",
        )
        logger.warning(
            "NotificationOutbox id=%s attempt %d failed (%s); retry scheduled in %ds",
            record.pk,
            next_attempts,
            type(exc).__name__,
            delay,
        )
        return "retried"

    next_attempts = record.attempt_count + 1
    updated = _apply_fenced_outbox_update(
        record,
        status=NotificationOutboxStatus.SENT,
        attempt_count=next_attempts,
        sent_at=ts,
        lease_expires_at=None,
        claimed_by=None,
        claim_token=None,
        last_error=None,
        updated_at=ts,
    )
    if updated != 1:
        logger.warning(
            "Stale claim lost ownership for NotificationOutbox id=%s during SENT update.",
            record.pk,
        )
        return "stale"
    _record_delivery_audit(
        action="NOTIFICATION_DELIVERY_SENT",
        target_type=record.target_type,
        target_id=record.target_id,
        actor_role="SYSTEM",
        outcome=AuditOutcome.SUCCESS,
        new_values={
            "event_type": record.event_type,
            "attempt_count": next_attempts,
            "outbox_status": NotificationOutboxStatus.SENT,
        },
    )
    return "sent"


def process_outbox_batch(
    *,
    batch_size: int = DEFAULT_BATCH_SIZE,
    worker_id: str | None = None,
    lease_seconds: int = DEFAULT_LEASE_SECONDS,
    now: datetime | None = None,
) -> dict[str, int]:
    """Claim and process a batch of due Outbox notifications."""
    claimed = claim_due_notifications(
        batch_size=batch_size,
        worker_id=worker_id,
        lease_seconds=lease_seconds,
        now=now,
    )
    summary = {"claimed": len(claimed), "sent": 0, "retried": 0, "failed": 0, "stale": 0}
    for record in claimed:
        outcome = deliver_notification(record, now=now)
        summary[outcome] += 1
    return summary
