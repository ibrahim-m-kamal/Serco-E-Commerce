"""
Transactional SMTP mail helper for account-token links (AD-36).

Supports the three approved account-token purposes:
- ``PASSWORD_RESET``
- ``EMAIL_CHANGE``
- ``REACTIVATION``

Security & transaction guarantees:
- Dispatches via ``transaction.on_commit(...)`` so emails are never sent if
  the caller's database transaction rolls back.
- Retries once on SMTP/transport failure; if the retry also fails, logs the
  failure without rolling back the caller's committed transaction.
- Never logs raw tokens or full tokenized URLs.
"""

from __future__ import annotations

import logging
from urllib.parse import urlencode

from django.conf import settings
from django.core.mail import send_mail
from django.db import transaction

logger = logging.getLogger(__name__)

ALLOWED_TOKEN_PURPOSES: frozenset[str] = frozenset(
    {
        "PASSWORD_RESET",
        "EMAIL_CHANGE",
        "REACTIVATION",
        "ADMIN_INVITATION",
    }
)

_PURPOSE_PATHS: dict[str, str] = {
    "PASSWORD_RESET": "/reset-password",
    "EMAIL_CHANGE": "/confirm-email-change",
    "REACTIVATION": "/reactivate-account",
    "ADMIN_INVITATION": "/accept-admin-invitation",
}

_TEMPLATES: dict[str, dict[str, tuple[str, str]]] = {
    "PASSWORD_RESET": {
        "en": (
            "ToolHub — Reset Your Password",
            "Use the following link to reset your password (valid for 15 minutes):\n\n{url}\n",
        ),
        "ar": (
            "ToolHub — إعادة تعيين كلمة المرور",
            "استخدم الرابط التالي لإعادة تعيين كلمة المرور (صالح لمدة 15 دقيقة):\n\n{url}\n",
        ),
    },
    "EMAIL_CHANGE": {
        "en": (
            "ToolHub — Confirm Your New Email Address",
            "Use the following link to confirm your email change (valid for 15 minutes):\n\n{url}\n",
        ),
        "ar": (
            "ToolHub — تأكيد عنوان البريد الإلكتروني الجديد",
            "استخدم الرابط التالي لتأكيد تغيير بريدك الإلكتروني (صالح لمدة 15 دقيقة):\n\n{url}\n",
        ),
    },
    "REACTIVATION": {
        "en": (
            "ToolHub — Reactivate Your Account",
            "Use the following link to reactivate your account (valid for 15 minutes):\n\n{url}\n",
        ),
        "ar": (
            "ToolHub — إعادة تفعيل حسابك",
            "استخدم الرابط التالي لإعادة تفعيل حسابك (صالح لمدة 15 دقيقة):\n\n{url}\n",
        ),
    },
    "ADMIN_INVITATION": {
        "en": (
            "ToolHub — You Have Been Invited as an Administrator",
            "You have been invited to join ToolHub as an administrator.\n\n"
            "Use the following link to choose your own password and activate your account "
            "(valid for 24 hours):\n\n{url}\n",
        ),
        "ar": (
            "ToolHub — تمت دعوتك للانضمام كمسؤول",
            "تمت دعوتك للانضمام إلى ToolHub كمسؤول.\n\n"
            "استخدم الرابط التالي لاختيار كلمة المرور الخاصة بك وتفعيل حسابك "
            "(صالح لمدة 24 ساعة):\n\n{url}\n",
        ),
    },
}


def send_account_link(
    *,
    purpose: str,
    recipient_email: str,
    raw_token: str,
    language: str = "en",
    frontend_base_url: str | None = None,
) -> None:
    """
    Schedule delivery of a bilingual account-action link via ``transaction.on_commit``.
    """
    if purpose not in ALLOWED_TOKEN_PURPOSES:
        raise ValueError(f"Unsupported account token purpose: {purpose!r}")

    lang = language if language in ("en", "ar") else "en"
    base_url = (
        frontend_base_url
        or getattr(settings, "FRONTEND_BASE_URL", "http://localhost:5173")
    ).rstrip("/")
    path_prefix = f"/{lang}" if purpose == "ADMIN_INVITATION" else ""
    link_url = f"{base_url}{path_prefix}{_PURPOSE_PATHS[purpose]}?{urlencode({'token': raw_token})}"

    subject, body_template = _TEMPLATES[purpose][lang]
    body = body_template.format(url=link_url)
    from_email = getattr(settings, "DEFAULT_FROM_EMAIL", "no-reply@toolhub.local")

    def _dispatch() -> None:
        last_exc: Exception | None = None
        for attempt in (1, 2):
            try:
                send_mail(
                    subject=subject,
                    message=body,
                    from_email=from_email,
                    recipient_list=[recipient_email],
                    fail_silently=False,
                )
                return
            except Exception as exc:  # noqa: BLE001 — SMTP/network failures must not crash post-commit
                last_exc = exc
                logger.warning(
                    "SMTP delivery attempt %d failed for purpose=%s recipient=%s: %s",
                    attempt,
                    purpose,
                    recipient_email,
                    type(exc).__name__,
                )
        logger.error(
            "SMTP delivery permanently failed after 2 attempts for purpose=%s recipient=%s: %s",
            purpose,
            recipient_email,
            type(last_exc).__name__ if last_exc else "UnknownError",
        )

    transaction.on_commit(_dispatch)
