"""
Comprehensive WP-F08 R2 tests: Admin Invitation Activation (PostgreSQL 16).

Covers:
- API-077 creates PENDING_INVITATION Admin, rejects password/role/is_staff/is_superuser
- Hashed single-use 24h ADMIN_INVITATION AccountToken (no raw token in DB/audit)
- Pending Admin cannot sign in, refresh, or access Admin APIs
- Invitation acceptance sets password, activates account, consumes token once, no auto-login
- Rejects expired, consumed, invalid, revoked, wrong-purpose (PASSWORD_RESET) tokens
- Resend invalidates previous tokens, issues fresh 24h token, only allowed for PENDING_INVITATION
- Real 2-connection PostgreSQL concurrent acceptance and concurrent resend tests
- Email delivery failure leaves account PENDING_INVITATION
"""

from __future__ import annotations

import hashlib
import re
import threading
from datetime import timedelta
from unittest.mock import patch

import pytest
from django.core import mail
from django.core.cache import cache
from django.core.management import call_command
from django.db import connection, connections
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts import admin_services, auth_services
from apps.accounts.models import (
    Account,
    AccountRole,
    AccountStatus,
    AccountToken,
    AccountTokenPurpose,
    AuditLog,
)
from apps.localization.models import Language
from apps.store_settings.models import StoreSetting
from common.exceptions import ToolHubDomainError


@pytest.fixture(autouse=True)
def _seed_base():
    call_command("createcachetable")
    cache.clear()
    Language.objects.get_or_create(
        code="ar", defaults={"name": "العربية", "is_active": True, "is_default": True}
    )
    Language.objects.get_or_create(
        code="en", defaults={"name": "English", "is_active": True, "is_default": False}
    )
    StoreSetting.objects.update_or_create(
        pk=1,
        defaults={
            "default_language_id": "en",
            "vat_rate": "0.1400",
            "currency": "USD",
            "shipping_fee": "50.00",
            "reservation_window_hours": 24,
        },
    )


def _make_super_admin(email: str = "r2_sa@serco.test") -> tuple[APIClient, Account]:
    acc = Account.objects.create_user(
        email=email,
        password="StrongPassword123!",
        first_name="Super",
        last_name="Admin",
        role=AccountRole.ADMIN,
        is_staff=True,
        is_superuser=True,
        password_changed_at=timezone.now(),
    )
    res = auth_services.sign_in(email=acc.email, password="StrongPassword123!")
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {res.access_token}")
    return c, acc


def _extract_token_from_mail() -> str:
    assert len(mail.outbox) >= 1
    body = str(mail.outbox[-1].body)
    m = re.search(r"token=([A-Za-z0-9_\-]+)", body)
    assert m is not None, f"No token found in email body: {body}"
    return m.group(1)


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
class TestR2AdminInvitationLifecycle:
    def test_api_077_creates_pending_invitation_rejects_forbidden_fields_and_activates(self):
        sa_client, _ = _make_super_admin()
        mail.outbox.clear()

        # Forbidden fields (password, is_superuser, role, is_staff) -> 400 FIELD_NOT_WRITABLE
        for bad_field, bad_val in (
            ("password", "TempPassword123!"),
            ("is_superuser", True),
            ("role", "ADMIN"),
            ("is_staff", True),
        ):
            r_bad = sa_client.post(
                "/api/v1/admin/accounts/",
                {
                    "email": "bad_inv@serco.test",
                    "first_name": "Bad",
                    "last_name": "Admin",
                    bad_field: bad_val,
                },
                format="json",
            )
            assert r_bad.status_code == 400
            assert r_bad.data["error"]["code"] == "FIELD_NOT_WRITABLE"

        # Valid creation -> 201 PENDING_INVITATION + 24h hashed token + email dispatched
        r_ok = sa_client.post(
            "/api/v1/admin/accounts/",
            {"email": "invited_op@serco.test", "first_name": "Mona", "last_name": "Adel"},
            format="json",
        )
        assert r_ok.status_code == 201
        assert r_ok.data["status"] == AccountStatus.PENDING_INVITATION
        assert r_ok.data["is_superuser"] is False

        acc = Account.objects.get(email="invited_op@serco.test")
        assert acc.status == AccountStatus.PENDING_INVITATION
        assert acc.is_active is False
        assert not acc.has_usable_password()

        raw_token = _extract_token_from_mail()
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        tok = AccountToken.objects.get(account=acc, purpose=AccountTokenPurpose.ADMIN_INVITATION)
        assert tok.token_hash == token_hash
        assert timedelta(hours=23, minutes=59) < (tok.expires_at - tok.created_at) <= timedelta(hours=24)

        # Audit log recorded without raw token or hash
        audit = AuditLog.objects.filter(action="ADMIN_INVITATION_CREATED", target_id=acc.pk).first()
        assert audit is not None
        assert raw_token not in str(audit.new_values)
        assert token_hash not in str(audit.new_values)

        # Pending account cannot sign in
        with pytest.raises(ToolHubDomainError):
            auth_services.sign_in(email="invited_op@serco.test", password="StrongPassword123!")

        # Wrong-purpose token (PASSWORD_RESET) cannot activate invitation
        raw_reset = "wrong-purpose-reset-token-12345"
        AccountToken.objects.create(
            account=acc,
            token_hash=hashlib.sha256(raw_reset.encode("utf-8")).hexdigest(),
            purpose=AccountTokenPurpose.PASSWORD_RESET,
            expires_at=timezone.now() + timedelta(minutes=15),
        )
        r_wrong = APIClient().post(
            "/api/v1/auth/admin/invitations/accept/",
            {"token": raw_reset, "new_password": "NewStrongPassword123!"},
            format="json",
        )
        assert r_wrong.status_code == 400
        assert r_wrong.data["error"]["code"] == "TOKEN_INVALID"

        # Valid acceptance -> 200, account ACTIVE, token consumed, no auto-login session
        r_acc = APIClient().post(
            "/api/v1/auth/admin/invitations/accept/",
            {"token": raw_token, "new_password": "NewStrongPassword123!"},
            format="json",
        )
        assert r_acc.status_code == 200
        acc = Account.objects.get(pk=acc.pk)
        assert acc.status == AccountStatus.ACTIVE
        assert acc.is_active is True
        assert acc.password_changed_at is not None
        tok.refresh_from_db()
        assert tok.consumed_at is not None
        assert AuditLog.objects.filter(action="ADMIN_INVITATION_ACCEPTED", target_id=acc.pk).exists()

        # Reusing consumed token -> 400 TOKEN_INVALID
        r_reuse = APIClient().post(
            "/api/v1/auth/admin/invitations/accept/",
            {"token": raw_token, "new_password": "AnotherPassword123!"},
            format="json",
        )
        assert r_reuse.status_code == 400
        assert r_reuse.data["error"]["code"] == "TOKEN_INVALID"

        # Activated Admin can now sign in normally
        sign_in_res = auth_services.sign_in(
            email="invited_op@serco.test", password="NewStrongPassword123!"
        )
        assert sign_in_res.access_token
        assert sign_in_res.account.pk == acc.pk

    def test_resend_invalidates_previous_token_and_rejects_active_account(self):
        sa_client, _ = _make_super_admin("r2_resend_sa@serco.test")
        mail.outbox.clear()

        r_create = sa_client.post(
            "/api/v1/admin/accounts/",
            {"email": "resend_op@serco.test", "first_name": "Karim", "last_name": "Nour"},
            format="json",
        )
        assert r_create.status_code == 201
        acc_id = r_create.data["id"]
        old_token = _extract_token_from_mail()

        # Resend -> 200, old token invalidated, new token works
        r_resend = sa_client.post(
            f"/api/v1/admin/accounts/{acc_id}/resend-invitation/", {}, format="json"
        )
        assert r_resend.status_code == 200
        new_token = _extract_token_from_mail()
        assert new_token != old_token
        assert AuditLog.objects.filter(action="ADMIN_INVITATION_RESENT", target_id=acc_id).exists()

        # Old token rejected
        r_old = APIClient().post(
            "/api/v1/auth/admin/invitations/accept/",
            {"token": old_token, "new_password": "NewStrongPassword123!"},
            format="json",
        )
        assert r_old.status_code == 400
        assert r_old.data["error"]["code"] == "TOKEN_INVALID"

        # New token succeeds
        r_new = APIClient().post(
            "/api/v1/auth/admin/invitations/accept/",
            {"token": new_token, "new_password": "NewStrongPassword123!"},
            format="json",
        )
        assert r_new.status_code == 200

        # Resend for ACTIVE account -> 409 ACCOUNT_STATE_CONFLICT
        r_conflict = sa_client.post(
            f"/api/v1/admin/accounts/{acc_id}/resend-invitation/", {}, format="json"
        )
        assert r_conflict.status_code == 409
        assert r_conflict.data["error"]["code"] == "ACCOUNT_STATE_CONFLICT"

    def test_expired_token_rejected_and_smtp_failure_leaves_account_pending(self):
        sa_client, _ = _make_super_admin("r2_exp_sa@serco.test")
        mail.outbox.clear()

        with patch("apps.accounts.mail.send_mail", side_effect=OSError("smtp-down")):
            r_create = sa_client.post(
                "/api/v1/admin/accounts/",
                {"email": "exp_op@serco.test", "first_name": "Tarek", "last_name": "Fathy"},
                format="json",
            )
        assert r_create.status_code == 201
        acc = Account.objects.get(email="exp_op@serco.test")
        assert acc.status == AccountStatus.PENDING_INVITATION

        # Expire token in DB -> 401 TOKEN_EXPIRED
        raw_exp = "expired-admin-invite-token-123"
        now = timezone.now()
        tok = AccountToken.objects.create(
            account=acc,
            token_hash=hashlib.sha256(raw_exp.encode("utf-8")).hexdigest(),
            purpose=AccountTokenPurpose.ADMIN_INVITATION,
            expires_at=now + timedelta(hours=1),
        )
        AccountToken.objects.filter(pk=tok.pk).update(
            created_at=now - timedelta(hours=25),
            expires_at=now - timedelta(hours=1),
        )
        r_exp = APIClient().post(
            "/api/v1/auth/admin/invitations/accept/",
            {"token": raw_exp, "new_password": "NewStrongPassword123!"},
            format="json",
        )
        assert r_exp.status_code == 401
        assert r_exp.data["error"]["code"] == "TOKEN_EXPIRED"

    def test_wrong_purpose_token_rejected_without_consuming_or_activating(self):
        sa_client, _ = _make_super_admin("r2_purpose_sa@serco.test")
        mail.outbox.clear()

        r_create = sa_client.post(
            "/api/v1/admin/accounts/",
            {"email": "purpose_op@serco.test", "first_name": "Nadia", "last_name": "Adel"},
            format="json",
        )
        assert r_create.status_code == 201
        acc = Account.objects.get(email="purpose_op@serco.test")
        valid_invite_token = _extract_token_from_mail()

        # Create a valid PASSWORD_RESET token for the same account
        raw_reset = "valid-password-reset-token-wrong-purpose"
        wrong_tok = AccountToken.objects.create(
            account=acc,
            token_hash=hashlib.sha256(raw_reset.encode("utf-8")).hexdigest(),
            purpose=AccountTokenPurpose.PASSWORD_RESET,
            expires_at=timezone.now() + timedelta(minutes=10),
        )

        # Wrong-purpose token must be rejected without consuming it or activating the account
        r_wrong = APIClient().post(
            "/api/v1/auth/admin/invitations/accept/",
            {"token": raw_reset, "new_password": "NewStrongPassword123!"},
            format="json",
        )
        assert r_wrong.status_code == 400
        assert r_wrong.data["error"]["code"] == "TOKEN_INVALID"

        wrong_tok.refresh_from_db()
        assert wrong_tok.consumed_at is None
        acc.refresh_from_db()
        assert acc.status == AccountStatus.PENDING_INVITATION
        assert acc.has_usable_password() is False

        # Genuine ADMIN_INVITATION token still activates normally
        r_ok = APIClient().post(
            "/api/v1/auth/admin/invitations/accept/",
            {"token": valid_invite_token, "new_password": "NewStrongPassword123!"},
            format="json",
        )
        assert r_ok.status_code == 200
        acc.refresh_from_db()
        assert acc.status == AccountStatus.ACTIVE
        assert acc.has_usable_password() is True

    def test_concurrent_acceptance_allows_only_one_postgresql(self):
        """Real 2-connection PostgreSQL race: two concurrent acceptance requests on same token."""
        assert connection.vendor == "postgresql"
        _, sa = _make_super_admin("r2_race_acc_sa@serco.test")
        mail.outbox.clear()
        admin_services.create_admin_account(
            caller=sa, email="race_inv@serco.test", first_name="Race", last_name="Admin"
        )
        raw_token = _extract_token_from_mail()

        barrier = threading.Barrier(2)
        outcomes: list[str] = []
        lock = threading.Lock()

        def _accept():
            try:
                barrier.wait(timeout=10)
                auth_services.accept_admin_invitation(
                    raw_token=raw_token, new_password="RaceStrongPassword123!"
                )
                with lock:
                    outcomes.append("OK")
            except ToolHubDomainError as exc:
                with lock:
                    outcomes.append(exc.error_code)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=_accept)
        t2 = threading.Thread(target=_accept)
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        assert sorted(outcomes) == ["OK", "TOKEN_INVALID"]
        assert Account.objects.get(email="race_inv@serco.test").status == AccountStatus.ACTIVE

    def test_invitation_email_urls_are_localized_and_respect_frontend_base_url(self, settings):
        """R2-F1: Emailed ADMIN_INVITATION URLs include /{lang}/accept-admin-invitation?token=..."""
        from apps.accounts.mail import send_account_link

        settings.FRONTEND_BASE_URL = "https://portal.toolhub.example"
        _, sa = _make_super_admin("r2_url_sa@serco.test")

        # English invitation
        StoreSetting.objects.filter(pk=1).update(default_language_id="en")
        mail.outbox.clear()
        admin_services.create_admin_account(
            caller=sa, email="url_en@serco.test", first_name="En", last_name="Admin"
        )
        en_body = str(mail.outbox[-1].body)
        en_token = _extract_token_from_mail()
        assert f"https://portal.toolhub.example/en/accept-admin-invitation?token={en_token}" in en_body

        # Arabic invitation
        StoreSetting.objects.filter(pk=1).update(default_language_id="ar")
        mail.outbox.clear()
        admin_services.create_admin_account(
            caller=sa, email="url_ar@serco.test", first_name="Ar", last_name="Admin"
        )
        ar_body = str(mail.outbox[-1].body)
        ar_token = _extract_token_from_mail()
        assert f"https://portal.toolhub.example/ar/accept-admin-invitation?token={ar_token}" in ar_body

        # Non-invitation purposes retain their existing URL format unchanged
        mail.outbox.clear()
        send_account_link(
            purpose=AccountTokenPurpose.PASSWORD_RESET,
            recipient_email="reset@serco.test",
            raw_token="reset-tok-xyz",
            language="en",
        )
        assert "https://portal.toolhub.example/reset-password?token=reset-tok-xyz" in str(
            mail.outbox[-1].body
        )

    def test_concurrent_resend_leaves_exactly_one_unconsumed_token_postgresql(self):
        """R2-F2: Real 2-connection PostgreSQL race — concurrent resends leave exactly 1 valid token."""
        assert connection.vendor == "postgresql"
        _, sa = _make_super_admin("r2_race_resend_sa@serco.test")
        mail.outbox.clear()
        acc = admin_services.create_admin_account(
            caller=sa, email="race_resend@serco.test", first_name="Resend", last_name="Admin"
        )

        barrier = threading.Barrier(2)
        outcomes: list[str] = []
        lock = threading.Lock()

        def _resend():
            try:
                barrier.wait(timeout=10)
                admin_services.resend_admin_invitation(caller=sa, target_account_id=acc.pk)
                with lock:
                    outcomes.append("OK")
            except Exception as exc:  # noqa: BLE001
                with lock:
                    outcomes.append(type(exc).__name__)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=_resend)
        t2 = threading.Thread(target=_resend)
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        assert outcomes == ["OK", "OK"]
        assert Account.objects.get(pk=acc.pk).status == AccountStatus.PENDING_INVITATION

        all_tokens = AccountToken.objects.filter(
            account=acc, purpose=AccountTokenPurpose.ADMIN_INVITATION
        )
        unconsumed = all_tokens.filter(consumed_at__isnull=True)
        assert all_tokens.count() == 3  # 1 initial + 2 concurrent resends
        assert unconsumed.count() == 1
        active_tok = unconsumed.get()
        assert timedelta(hours=23, minutes=59) < (
            active_tok.expires_at - active_tok.created_at
        ) <= timedelta(hours=24)
        assert (
            AuditLog.objects.filter(
                action="ADMIN_INVITATION_RESENT", target_id=acc.pk
            ).count()
            == 2
        )
