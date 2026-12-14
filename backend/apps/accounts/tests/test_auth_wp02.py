"""
Comprehensive WP-02 Authentication & Session Management test suite (PostgreSQL 16).

Covers all 15 operations (API-001 through API-015):
- Registration (individual, business, duplicate, policy, unknown fields, atomic rollback)
- Login (valid, invalid, no enumeration, inactive, cookie flags)
- Refresh rotation, reuse detection, idle/absolute deadlines, logout, logout-all
- Session list & single-session revocation (cross-user 404)
- Identity probe (/auth/me/) & first-sign-in must_change_password gate
- Password reset (self-service, policy retry without consuming token, Super Admin-assisted)
- Password change, Email change (two-step), Account reactivation (two-step, no session)
"""

from __future__ import annotations

import re
import sys
import threading
import types
from datetime import timedelta
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

import pytest
from django.core import mail
from django.core.cache import cache
from django.core.management import call_command
from django.db import connection, connections
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts import admin_services, auth_services
from common.exceptions import ToolHubDomainError

from apps.accounts.models import (
    Account,
    AccountRole,
    AccountStatus,
    AccountToken,
    AccountTokenPurpose,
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
from apps.store_settings.models import StoreSetting

CSRF_HEADERS = {
    "HTTP_X_REQUESTED_WITH": "XMLHttpRequest",
    "HTTP_ORIGIN": "https://toolhub.serco.eg",
}


def _extract_token_from_mail(index: int = -1) -> str:
    body = str(mail.outbox[index].body)
    match = re.search(r"https?://[^\s]+", body)
    assert match is not None, f"No URL found in email body: {body}"
    parsed = urlparse(match.group(0))
    return parse_qs(parsed.query)["token"][0]


@pytest.fixture(autouse=True)
def _seed_and_cache(settings):
    settings.CSRF_TRUSTED_ORIGINS = ["https://toolhub.serco.eg"]
    settings.EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
    call_command("createcachetable")
    cache.clear()
    Language.objects.get_or_create(code="ar", defaults={"name": "العربية", "is_active": True})
    Language.objects.get_or_create(code="en", defaults={"name": "English", "is_active": True})
    StoreSetting.objects.update_or_create(
        pk=1,
        defaults={
            "default_language_code": "ar",
            "vat_rate": "0.1400",
            "currency_code": "EGP",
            "shipping_fee": "50.00",
            "store_name": "Serco ToolHub",
        },
    )


@pytest.mark.django_db
class TestWP02AuthAndSessions:
    def _client(self) -> APIClient:
        return APIClient()

    def _register_payload(self, email: str = "cust@serco.test", **overrides) -> dict:
        payload = {
            "email": email,
            "password": "StrongPassword123!",
            "first_name": "Omar",
            "last_name": "Hassan",
            "customer_type": CustomerType.INDIVIDUAL,
        }
        payload.update(overrides)
        return payload

    # --- API-001: Registration ---

    def test_register_individual_and_business_and_reject_unknown_fields(self):
        client = self._client()

        # Privilege escalation / unknown field rejected globally
        bad_resp = client.post(
            "/api/v1/auth/register/",
            self._register_payload("esc@serco.test", role="ADMIN"),
            format="json",
            **CSRF_HEADERS,
        )
        assert bad_resp.status_code == 400
        assert bad_resp.data["error"]["code"] == "VALIDATION_ERROR"

        # Valid individual registration
        resp = client.post(
            "/api/v1/auth/register/",
            self._register_payload("ind@serco.test"),
            format="json",
            **CSRF_HEADERS,
        )
        assert resp.status_code == 201
        assert "access" in resp.data
        assert "refresh" not in resp.data
        assert resp.data["account"]["role"] == "CUSTOMER"
        assert resp.data["account"]["must_change_password"] is False
        assert "th_refresh" in resp.cookies
        assert resp.cookies["th_refresh"]["httponly"] is True
        assert resp.cookies["th_refresh"]["path"] == "/api/v1/auth/"
        assert AuditLog.objects.filter(action="ACCOUNT_REGISTERED", outcome=AuditOutcome.SUCCESS).exists()

        # Duplicate email -> 409 EMAIL_ALREADY_REGISTERED
        dup_resp = client.post(
            "/api/v1/auth/register/",
            self._register_payload("IND@serco.test"),
            format="json",
            **CSRF_HEADERS,
        )
        assert dup_resp.status_code == 409
        assert dup_resp.data["error"]["code"] == "EMAIL_ALREADY_REGISTERED"

        # 4th register call hits 3/hour throttle -> 429 THROTTLED; clear cache then test business reg
        throttled = client.post(
            "/api/v1/auth/register/",
            self._register_payload("throttled@serco.test"),
            format="json",
            **CSRF_HEADERS,
        )
        assert throttled.status_code == 429
        assert throttled.data["error"]["code"] == "THROTTLED"

        cache.clear()
        # Valid business registration -> PENDING_REVIEW
        biz_resp = client.post(
            "/api/v1/auth/register/",
            self._register_payload(
                "biz@serco.test",
                customer_type=CustomerType.BUSINESS,
                company_name="Delta Tools LLC",
                tax_registration_number="123-456-789",
                commercial_register_number="CR-5555",
                contact_person_name="Karim",
                contact_person_phone="+201000000010",
            ),
            format="json",
            **CSRF_HEADERS,
        )
        assert biz_resp.status_code == 201
        assert biz_resp.data["account"]["customer_type"] == "BUSINESS"
        assert biz_resp.data["account"]["approval_status"] == "PENDING_REVIEW"

    def test_register_rolls_back_atomically_when_cart_creation_fails(self):
        # Inject a failing stub for apps.cart.services.ensure_cart
        fake_cart_pkg = types.ModuleType("apps.cart")
        fake_cart_services = types.ModuleType("apps.cart.services")

        def _failing_ensure_cart(profile):
            raise RuntimeError("cart-db-failure")

        setattr(fake_cart_services, "ensure_cart", _failing_ensure_cart)
        sys.modules["apps.cart"] = fake_cart_pkg
        sys.modules["apps.cart.services"] = fake_cart_services
        try:
            client = self._client()
            resp = client.post(
                "/api/v1/auth/register/",
                self._register_payload("rollback@serco.test"),
                format="json",
                **CSRF_HEADERS,
            )
            assert resp.status_code == 500
            assert not Account.objects.filter(email="rollback@serco.test").exists()
            assert CustomerProfile.objects.filter(account__email="rollback@serco.test").count() == 0
        finally:
            sys.modules.pop("apps.cart.services", None)
            sys.modules.pop("apps.cart", None)

    # --- API-002: Login (tested in TestWP02FailureAuditEndpoints with transaction=True) ---

    # --- API-003, API-004, API-005, API-006, API-007: Refresh, Reuse & Sessions ---

    def test_refresh_rotation_reuse_detection_and_session_management(self):
        client1 = self._client()
        client2 = self._client()
        user = Account.objects.create_user(
            email="multi@serco.test",
            password="StrongPassword123!",
            role=AccountRole.CUSTOMER,
            password_changed_at=timezone.now(),
        )

        # Open two sessions on two devices
        login1 = client1.post(
            "/api/v1/auth/login/",
            {"email": user.email, "password": "StrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        login2 = client2.post(
            "/api/v1/auth/login/",
            {"email": user.email, "password": "StrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        assert login1.status_code == 200 and login2.status_code == 200
        old_refresh_1 = login1.cookies["th_refresh"].value
        abs_exp_1 = login1.data["absolute_expires_at"]

        # Valid refresh rotates token and does NOT extend absolute_expires_at
        ref1 = client1.post("/api/v1/auth/refresh/", **CSRF_HEADERS)
        assert ref1.status_code == 200
        assert ref1.data["absolute_expires_at"] == abs_exp_1
        new_access_1 = ref1.data["access"]

        # List live sessions (API-006): 2 live sessions, current marked is_current=True
        client1.credentials(HTTP_AUTHORIZATION=f"Bearer {new_access_1}")
        sessions_resp = client1.get("/api/v1/auth/sessions/")
        assert sessions_resp.status_code == 200
        assert len(sessions_resp.data) == 2
        assert sum(1 for s in sessions_resp.data if s["is_current"]) == 1
        assert "user_agent" not in sessions_resp.data[0]

        # Expire the BE-01 concurrency grace window for old_refresh_1 deterministically.
        RefreshToken.objects.filter(
            token_hash=auth_services._hash_token(old_refresh_1)
        ).update(concurrency_grace_until=timezone.now() - timedelta(seconds=1))

        # Replay old_refresh_1 -> REUSE_DETECTED revokes session 1 ONLY; session 2 stays live!
        # Also verifies F-3: th_refresh cookie is cleared on 401 REFRESH_INVALID.
        client1.cookies["th_refresh"] = old_refresh_1
        reuse_resp = client1.post("/api/v1/auth/refresh/", **CSRF_HEADERS)
        assert reuse_resp.status_code == 401
        assert reuse_resp.data["error"]["code"] == "REFRESH_INVALID"
        assert "th_refresh" in reuse_resp.cookies
        assert reuse_resp.cookies["th_refresh"].value == ""
        assert reuse_resp.cookies["th_refresh"]["path"] == "/api/v1/auth/"
        assert Session.objects.filter(account=user, revoked_reason=SessionRevokedReason.REUSE_DETECTED).count() == 1

        # Session 2 still works!
        client2.credentials(HTTP_AUTHORIZATION=f"Bearer {login2.data['access']}")
        me2 = client2.get("/api/v1/auth/me/")
        assert me2.status_code == 200

        # Logout-all (API-005) revokes session 2 and immediately invalidates its access token
        logout_all = client2.post("/api/v1/auth/logout-all/")
        assert logout_all.status_code == 204
        me2_after = client2.get("/api/v1/auth/me/")
        assert me2_after.status_code == 401
        assert me2_after.data["error"]["code"] == "SESSION_INVALID"

    def test_delete_other_users_session_returns_404(self):
        u1 = Account.objects.create_user(
            email="u1@serco.test", password="StrongPassword123!", role=AccountRole.CUSTOMER, password_changed_at=timezone.now()
        )
        u2 = Account.objects.create_user(
            email="u2@serco.test", password="StrongPassword123!", role=AccountRole.CUSTOMER, password_changed_at=timezone.now()
        )
        c1, c2 = self._client(), self._client()
        l1 = c1.post("/api/v1/auth/login/", {"email": u1.email, "password": "StrongPassword123!"}, format="json", **CSRF_HEADERS)
        l2 = c2.post("/api/v1/auth/login/", {"email": u2.email, "password": "StrongPassword123!"}, format="json", **CSRF_HEADERS)
        c1.credentials(HTTP_AUTHORIZATION=f"Bearer {l1.data['access']}")
        c2.credentials(HTTP_AUTHORIZATION=f"Bearer {l2.data['access']}")

        u2_session_id = c2.get("/api/v1/auth/sessions/").data[0]["id"]
        assert c1.delete(f"/api/v1/auth/sessions/{u2_session_id}/").status_code == 404
        assert c2.delete(f"/api/v1/auth/sessions/{u2_session_id}/").status_code == 204

    # --- API-012 & API-013: First-Sign-In must_change_password Gate ---

    def test_must_change_password_gate_and_password_change(self):
        admin = Account.objects.create_user(
            email="newadmin@serco.test",
            password="TempPassword123!",
            role=AccountRole.ADMIN,
            is_staff=True,
            password_changed_at=None,
        )
        c = self._client()
        login = c.post(
            "/api/v1/auth/login/",
            {"email": admin.email, "password": "TempPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        assert login.status_code == 200
        assert login.data["account"]["must_change_password"] is True
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {login.data['access']}")

        # Exempt: /auth/me/ succeeds
        assert c.get("/api/v1/auth/me/").status_code == 200
        # Non-exempt: /auth/sessions/ blocked with 403 PASSWORD_CHANGE_REQUIRED
        blocked = c.get("/api/v1/auth/sessions/")
        assert blocked.status_code == 403
        assert blocked.data["error"]["code"] == "PASSWORD_CHANGE_REQUIRED"

        # Exempt: /auth/password/change/ succeeds and revokes all sessions
        chg = c.post(
            "/api/v1/auth/password/change/",
            {"current_password": "TempPassword123!", "new_password": "NewStrongPassword456!"},
            format="json",
        )
        assert chg.status_code == 204
        admin.refresh_from_db()
        assert admin.must_change_password is False
        assert c.get("/api/v1/auth/me/").status_code == 401

    # --- API-008, API-009, API-014: Password Reset ---

    def test_password_reset_self_service_and_super_admin_assisted(
        self, django_capture_on_commit_callbacks
    ):
        mail.outbox.clear()
        super_admin = Account.objects.create_user(
            email="sa@serco.test",
            password="StrongPassword123!",
            role=AccountRole.ADMIN,
            is_staff=True,
            is_superuser=True,
            password_changed_at=timezone.now(),
        )
        target_admin = Account.objects.create_user(
            email="ops@serco.test",
            password="OldPassword123!",
            role=AccountRole.ADMIN,
            is_staff=True,
            password_changed_at=timezone.now(),
        )
        c = self._client()

        # Unknown email still returns 202
        assert c.post("/api/v1/auth/password/reset/", {"email": "nope@serco.test"}, format="json").status_code == 202
        assert len(mail.outbox) == 0

        # Super Admin triggers reset for target_admin (API-014)
        sa_login = c.post(
            "/api/v1/auth/login/",
            {"email": super_admin.email, "password": "StrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {sa_login.data['access']}")
        with django_capture_on_commit_callbacks(execute=True):
            r_admin = c.post(f"/api/v1/auth/admin/{target_admin.pk}/password-reset/")
        assert r_admin.status_code == 202
        assert len(mail.outbox) == 1
        token = _extract_token_from_mail()

        # Verify PASSWORD_RESET_BY_ADMIN AuditLog entry without token/password leakage
        reset_audit = (
            AuditLog.objects.filter(
                action="PASSWORD_RESET_BY_ADMIN",
                target_id=target_admin.pk,
            )
            .order_by("-created_at")
            .first()
        )
        assert reset_audit is not None
        assert reset_audit.actor_account == super_admin
        assert reset_audit.outcome == AuditOutcome.SUCCESS
        assert token not in str(reset_audit.new_values or "")
        assert token not in str(reset_audit.previous_values or "")

        # Weak password does NOT consume token
        weak = c.post(
            "/api/v1/auth/password/reset/confirm/",
            {"token": token, "new_password": "123"},
            format="json",
        )
        assert weak.status_code == 400
        assert weak.data["error"]["code"] == "PASSWORD_POLICY_VIOLATION"

        # Strong password consumes token
        ok = c.post(
            "/api/v1/auth/password/reset/confirm/",
            {"token": token, "new_password": "BrandNewPassword789!"},
            format="json",
        )
        assert ok.status_code == 204

        # Replay of consumed token -> 400 TOKEN_INVALID
        replay = c.post(
            "/api/v1/auth/password/reset/confirm/",
            {"token": token, "new_password": "AnotherPassword789!"},
            format="json",
        )
        assert replay.status_code == 400
        assert replay.data["error"]["code"] == "TOKEN_INVALID"

    # --- API-010 & API-011: Email Change ---

    def test_email_change_two_step_flow(self, django_capture_on_commit_callbacks):
        mail.outbox.clear()
        user = Account.objects.create_user(
            email="old@serco.test",
            password="StrongPassword123!",
            role=AccountRole.CUSTOMER,
            password_changed_at=timezone.now(),
        )
        c = self._client()
        login = c.post(
            "/api/v1/auth/login/",
            {"email": user.email, "password": "StrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {login.data['access']}")

        with django_capture_on_commit_callbacks(execute=True):
            req = c.post(
                "/api/v1/auth/email/change/",
                {"new_email": "new@serco.test", "current_password": "StrongPassword123!"},
                format="json",
            )
        assert req.status_code == 202
        assert len(mail.outbox) == 1
        assert mail.outbox[0].to == ["new@serco.test"]
        token = _extract_token_from_mail()

        # Email not changed yet
        user.refresh_from_db()
        assert user.email == "old@serco.test"

        # Confirm changes email and revokes sessions
        conf = c.post("/api/v1/auth/email/change/confirm/", {"token": token}, format="json")
        assert conf.status_code == 204
        user.refresh_from_db()
        assert user.email == "new@serco.test"
        assert c.get("/api/v1/auth/me/").status_code == 401

@pytest.mark.django_db(transaction=True, serialized_rollback=True)
class TestWP02FailureAuditEndpoints:
    """Endpoints that persist post-rollback FAILURE audit rows outside atomic()."""

    def test_login_password_before_status_and_no_enumeration(self):
        client = APIClient()
        suspended = Account.objects.create_user(
            email="susp@serco.test",
            password="StrongPassword123!",
            role=AccountRole.CUSTOMER,
            status=AccountStatus.SUSPENDED,
            password_changed_at=timezone.now(),
        )

        # Wrong password on missing email
        r_missing = client.post(
            "/api/v1/auth/login/",
            {"email": "nobody@serco.test", "password": "WrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        # Wrong password on suspended account -> MUST be identical 401 INVALID_CREDENTIALS
        r_wrong = client.post(
            "/api/v1/auth/login/",
            {"email": suspended.email, "password": "WrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        assert r_missing.status_code == 401
        assert r_wrong.status_code == 401
        assert r_missing.data["error"]["code"] == "INVALID_CREDENTIALS"
        assert r_wrong.data["error"]["code"] == "INVALID_CREDENTIALS"

        # Correct password on suspended account -> 403 ACCOUNT_INACTIVE
        r_inactive = client.post(
            "/api/v1/auth/login/",
            {"email": suspended.email, "password": "StrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        assert r_inactive.status_code == 403
        assert r_inactive.data["error"]["code"] == "ACCOUNT_INACTIVE"

    def test_reactivate_voluntary_customer_and_refuse_admin(self):
        mail.outbox.clear()
        cust = Account.objects.create_user(
            email="closed@serco.test",
            password="StrongPassword123!",
            role=AccountRole.CUSTOMER,
            status=AccountStatus.DEACTIVATED,
            password_changed_at=timezone.now(),
        )
        admin = Account.objects.create_user(
            email="closedadmin@serco.test",
            password="StrongPassword123!",
            role=AccountRole.ADMIN,
            is_staff=True,
            status=AccountStatus.DEACTIVATED,
            password_changed_at=timezone.now(),
        )
        c = APIClient()

        # Admin refused with 403 + FAILURE audit
        r_admin = c.post(
            "/api/v1/auth/reactivate/",
            {"email": admin.email, "password": "StrongPassword123!", "confirm": False},
            format="json",
        )
        assert r_admin.status_code == 403
        assert r_admin.data["error"]["code"] == "REACTIVATION_NOT_PERMITTED"
        assert AuditLog.objects.filter(
            action="ACCOUNT_REACTIVATED_BY_CUSTOMER",
            target_id=admin.pk,
            outcome=AuditOutcome.FAILURE,
        ).exists()

        # Step 1: confirm=False returns preview and sends REACTIVATION token
        prev = c.post(
            "/api/v1/auth/reactivate/",
            {"email": cust.email, "password": "StrongPassword123!", "confirm": False},
            format="json",
        )
        assert prev.status_code == 200
        assert prev.data["can_reactivate"] is True
        assert "th_refresh" not in prev.cookies
        token = _extract_token_from_mail()

        # Step 2: confirm=True with token reactivates account and opens NO session
        done = c.post(
            "/api/v1/auth/reactivate/",
            {"email": cust.email, "password": "StrongPassword123!", "confirm": True, "token": token},
            format="json",
        )
        assert done.status_code == 200
        assert done.data["status"] == "ACTIVE"
        assert "th_refresh" not in done.cookies
        assert Session.objects.filter(account=cust).count() == 0

    # --- F-2: Idle timeout, Absolute timeout, Expired AccountToken, Suspended Admin ---

    def test_idle_and_absolute_session_timeouts_persist_revocation_and_clear_cookie(self):
        user = Account.objects.create_user(
            email="timeouts@serco.test",
            password="StrongPassword123!",
            role=AccountRole.CUSTOMER,
            password_changed_at=timezone.now(),
        )
        c1, c2 = APIClient(), APIClient()
        l1 = c1.post(
            "/api/v1/auth/login/",
            {"email": user.email, "password": "StrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        l2 = c2.post(
            "/api/v1/auth/login/",
            {"email": user.email, "password": "StrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        assert l1.status_code == 200 and l2.status_code == 200
        sessions = list(Session.objects.filter(account=user).order_by("id"))
        s_idle, s_abs = sessions[0], sessions[1]

        past = timezone.now() - timedelta(minutes=5)
        Session.objects.filter(pk=s_idle.pk).update(
            last_used_at=past - timedelta(days=1),
            idle_expires_at=past,
        )
        Session.objects.filter(pk=s_abs.pk).update(
            started_at=past - timedelta(days=7),
            last_used_at=past - timedelta(hours=1),
            idle_expires_at=past,
            absolute_expires_at=past,
        )

        r_idle = c1.post("/api/v1/auth/refresh/", **CSRF_HEADERS)
        assert r_idle.status_code == 401
        assert r_idle.data["error"]["code"] == "REFRESH_INVALID"
        assert r_idle.cookies["th_refresh"].value == ""
        assert r_idle.cookies["th_refresh"]["path"] == "/api/v1/auth/"
        s_idle.refresh_from_db()
        assert s_idle.revoked_reason == SessionRevokedReason.IDLE_TIMEOUT

        r_abs = c2.post("/api/v1/auth/refresh/", **CSRF_HEADERS)
        assert r_abs.status_code == 401
        assert r_abs.data["error"]["code"] == "REFRESH_INVALID"
        assert r_abs.cookies["th_refresh"].value == ""
        s_abs.refresh_from_db()
        assert s_abs.revoked_reason == SessionRevokedReason.ABSOLUTE_TIMEOUT

    def test_idle_timeout_exact_boundary_equals_now(self):
        user = Account.objects.create_user(
            email="idle-boundary@serco.test",
            password="StrongPassword123!",
            role=AccountRole.CUSTOMER,
            password_changed_at=timezone.now(),
        )
        client = APIClient()
        login_resp = client.post(
            "/api/v1/auth/login/",
            {"email": user.email, "password": "StrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        assert login_resp.status_code == 200
        session = Session.objects.get(account=user)
        token_row = RefreshToken.objects.get(session=session)
        exact_now = session.idle_expires_at
        assert session.absolute_expires_at > exact_now

        with patch.object(auth_services.timezone, "now", return_value=exact_now):
            resp = client.post("/api/v1/auth/refresh/", **CSRF_HEADERS)

        assert resp.status_code == 401
        assert resp.data["error"]["code"] == "REFRESH_INVALID"
        assert resp.cookies["th_refresh"].value == ""
        assert resp.cookies["th_refresh"]["path"] == "/api/v1/auth/"
        session.refresh_from_db()
        token_row.refresh_from_db()
        assert session.revoked_at == exact_now
        assert session.revoked_reason == SessionRevokedReason.IDLE_TIMEOUT
        assert token_row.revoked_at == exact_now
        assert token_row.revoked_reason == RefreshTokenRevokedReason.IDLE_TIMEOUT

    def test_absolute_timeout_exact_boundary_equals_now(self):
        user = Account.objects.create_user(
            email="abs-boundary@serco.test",
            password="StrongPassword123!",
            role=AccountRole.CUSTOMER,
            password_changed_at=timezone.now(),
        )
        client = APIClient()
        login_resp = client.post(
            "/api/v1/auth/login/",
            {"email": user.email, "password": "StrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        assert login_resp.status_code == 200
        session = Session.objects.get(account=user)
        token_row = RefreshToken.objects.get(session=session)
        exact_now = session.absolute_expires_at
        # Keep idle_expires_at == absolute_expires_at and satisfy ck_session_idle_window.
        Session.objects.filter(pk=session.pk).update(
            last_used_at=exact_now - timedelta(hours=1),
            idle_expires_at=exact_now,
        )
        RefreshToken.objects.filter(pk=token_row.pk).update(expires_at=exact_now)

        with patch.object(auth_services.timezone, "now", return_value=exact_now):
            resp = client.post("/api/v1/auth/refresh/", **CSRF_HEADERS)

        assert resp.status_code == 401
        assert resp.data["error"]["code"] == "REFRESH_INVALID"
        assert resp.cookies["th_refresh"].value == ""
        assert resp.cookies["th_refresh"]["path"] == "/api/v1/auth/"
        session.refresh_from_db()
        token_row.refresh_from_db()
        assert session.revoked_at == exact_now
        assert session.revoked_reason == SessionRevokedReason.ABSOLUTE_TIMEOUT
        assert token_row.revoked_at == exact_now
        assert token_row.revoked_reason == RefreshTokenRevokedReason.ABSOLUTE_TIMEOUT

    def test_suspended_admin_blocked_across_all_auth_and_recovery_paths(self):
        super_admin = Account.objects.create_superuser(
            email="super-be02@serco.test",
            password="StrongPassword123!",
        )
        admin = Account.objects.create_user(
            email="admin-be02@serco.test",
            password="StrongPassword123!",
            role=AccountRole.ADMIN,
            status=AccountStatus.ACTIVE,
            is_staff=True,
            password_changed_at=timezone.now(),
        )

        # 1. Admin logs in while active and obtains access token + th_refresh cookie.
        admin_client = APIClient()
        login_ok = admin_client.post(
            "/api/v1/auth/login/",
            {"email": admin.email, "password": "StrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        assert login_ok.status_code == 200
        pre_suspension_access = login_ok.data["access"]
        session = Session.objects.get(account=admin)
        token_row = RefreshToken.objects.get(session=session)

        # 2. Super Admin suspends the Admin using the real admin suspension service.
        admin_services.set_admin_status(
            caller=super_admin,
            target_account_id=admin.pk,
            new_status=AccountStatus.SUSPENDED,
            reason="BE-02 security suspension test",
        )
        admin.refresh_from_db()
        session.refresh_from_db()
        token_row.refresh_from_db()
        assert admin.status == AccountStatus.SUSPENDED
        assert session.revoked_at is not None
        assert session.revoked_reason == SessionRevokedReason.ADMIN_REVOKED
        assert token_row.revoked_at is not None
        assert token_row.revoked_reason == RefreshTokenRevokedReason.ADMIN_REVOKED

        # Path 1: Suspended Admin cannot log in (403 ACCOUNT_INACTIVE).
        fresh_client = APIClient()
        login_denied = fresh_client.post(
            "/api/v1/auth/login/",
            {"email": admin.email, "password": "StrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        assert login_denied.status_code == 403
        assert login_denied.data["error"]["code"] == "ACCOUNT_INACTIVE"

        # Path 2: Pre-suspension access token is rejected on protected endpoint.
        admin_client.credentials(HTTP_AUTHORIZATION=f"Bearer {pre_suspension_access}")
        me_denied = admin_client.get("/api/v1/auth/me/")
        assert me_denied.status_code == 403
        assert me_denied.data["error"]["code"] == "ACCOUNT_INACTIVE"

        # Path 3: Pre-suspension refresh cookie is rejected and th_refresh is cleared.
        admin_client.credentials()
        refresh_denied = admin_client.post("/api/v1/auth/refresh/", **CSRF_HEADERS)
        assert refresh_denied.status_code == 401
        assert refresh_denied.data["error"]["code"] == "REFRESH_INVALID"
        assert refresh_denied.cookies["th_refresh"].value == ""
        assert refresh_denied.cookies["th_refresh"]["path"] == "/api/v1/auth/"

        # Path 4: API-014 Super Admin-assisted password reset rejected with 409 ACCOUNT_STATE_CONFLICT.
        super_client = APIClient()
        super_login = super_client.post(
            "/api/v1/auth/login/",
            {"email": super_admin.email, "password": "StrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        assert super_login.status_code == 200
        super_client.credentials(HTTP_AUTHORIZATION=f"Bearer {super_login.data['access']}")
        reset_denied = super_client.post(f"/api/v1/auth/admin/{admin.pk}/password-reset/")
        assert reset_denied.status_code == 409
        assert reset_denied.data["error"]["code"] == "ACCOUNT_STATE_CONFLICT"

        # Path 5: API-015 customer self-service reactivation cannot bypass Admin suspension.
        reactivate_denied = fresh_client.post(
            "/api/v1/auth/reactivate/",
            {"email": admin.email, "password": "StrongPassword123!", "confirm": False},
            format="json",
        )
        assert reactivate_denied.status_code in (403, 409)
        admin.refresh_from_db()
        assert admin.status == AccountStatus.SUSPENDED

    def test_refresh_clears_cookie_on_missing_invalid_and_inactive_account(self):
        # A. Missing refresh cookie -> 401 REFRESH_INVALID + th_refresh cleared.
        client_missing = APIClient()
        resp_missing = client_missing.post("/api/v1/auth/refresh/", **CSRF_HEADERS)
        assert resp_missing.status_code == 401
        assert resp_missing.data["error"]["code"] == "REFRESH_INVALID"
        assert "message" in resp_missing.data["error"]
        assert "th_refresh" in resp_missing.cookies
        assert resp_missing.cookies["th_refresh"].value == ""
        assert resp_missing.cookies["th_refresh"]["path"] == "/api/v1/auth/"
        assert resp_missing.cookies["th_refresh"]["samesite"] == "Lax"

        # B. Unknown/invalid refresh token -> 401 REFRESH_INVALID + th_refresh cleared.
        client_invalid = APIClient()
        client_invalid.cookies["th_refresh"] = "unknown-invalid-refresh-token-value"
        resp_invalid = client_invalid.post("/api/v1/auth/refresh/", **CSRF_HEADERS)
        assert resp_invalid.status_code == 401
        assert resp_invalid.data["error"]["code"] == "REFRESH_INVALID"
        assert "th_refresh" in resp_invalid.cookies
        assert resp_invalid.cookies["th_refresh"].value == ""
        assert resp_invalid.cookies["th_refresh"]["path"] == "/api/v1/auth/"
        assert resp_invalid.cookies["th_refresh"]["samesite"] == "Lax"

        # C. Inactive account with unrevoked session -> 403 ACCOUNT_INACTIVE + th_refresh cleared.
        user = Account.objects.create_user(
            email="inactive-refresh-be03@serco.test",
            password="StrongPassword123!",
            role=AccountRole.CUSTOMER,
            status=AccountStatus.ACTIVE,
            password_changed_at=timezone.now(),
        )
        client_inactive = APIClient()
        login_resp = client_inactive.post(
            "/api/v1/auth/login/",
            {"email": user.email, "password": "StrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        assert login_resp.status_code == 200
        # Mark account SUSPENDED directly while leaving the session/token unrevoked so
        # rotate_refresh_token reaches the ACCOUNT_INACTIVE branch.
        Account.objects.filter(pk=user.pk).update(status=AccountStatus.SUSPENDED)

        resp_inactive = client_inactive.post("/api/v1/auth/refresh/", **CSRF_HEADERS)
        assert resp_inactive.status_code == 403
        assert resp_inactive.data["error"]["code"] == "ACCOUNT_INACTIVE"
        assert "message" in resp_inactive.data["error"]
        assert "th_refresh" in resp_inactive.cookies
        assert resp_inactive.cookies["th_refresh"].value == ""
        assert resp_inactive.cookies["th_refresh"]["path"] == "/api/v1/auth/"
        assert resp_inactive.cookies["th_refresh"]["samesite"] == "Lax"
        user.refresh_from_db()
        assert user.status == AccountStatus.SUSPENDED

    def test_expired_account_token_rejected_and_suspended_admin_reset_409(self):
        mail.outbox.clear()
        super_admin = Account.objects.create_user(
            email="sa_exp@serco.test",
            password="StrongPassword123!",
            role=AccountRole.ADMIN,
            is_staff=True,
            is_superuser=True,
            password_changed_at=timezone.now(),
        )
        suspended_admin = Account.objects.create_user(
            email="susp_admin@serco.test",
            password="StrongPassword123!",
            role=AccountRole.ADMIN,
            is_staff=True,
            status=AccountStatus.SUSPENDED,
            password_changed_at=timezone.now(),
        )
        customer = Account.objects.create_user(
            email="exp_cust@serco.test",
            password="StrongPassword123!",
            role=AccountRole.CUSTOMER,
            password_changed_at=timezone.now(),
        )
        c = APIClient()

        # Expired PASSWORD_RESET token -> 400 TOKEN_INVALID, password unchanged
        auth_services.request_password_reset(email=customer.email)
        raw_token = _extract_token_from_mail()
        past = timezone.now() - timedelta(minutes=20)
        AccountToken.objects.filter(account=customer).update(
            created_at=past - timedelta(minutes=15),
            expires_at=past,
        )
        r_exp = c.post(
            "/api/v1/auth/password/reset/confirm/",
            {"token": raw_token, "new_password": "BrandNewPassword999!"},
            format="json",
        )
        assert r_exp.status_code == 400
        assert r_exp.data["error"]["code"] == "TOKEN_INVALID"
        customer.refresh_from_db()
        assert customer.check_password("StrongPassword123!") is True
        assert AccountToken.objects.filter(account=customer, consumed_at__isnull=False).count() == 0

        # API-014 on SUSPENDED admin -> 409 ACCOUNT_STATE_CONFLICT, no token/email
        mail.outbox.clear()
        sa_login = c.post(
            "/api/v1/auth/login/",
            {"email": super_admin.email, "password": "StrongPassword123!"},
            format="json",
            **CSRF_HEADERS,
        )
        c.credentials(HTTP_AUTHORIZATION=f"Bearer {sa_login.data['access']}")
        r_susp = c.post(f"/api/v1/auth/admin/{suspended_admin.pk}/password-reset/")
        assert r_susp.status_code == 409
        assert r_susp.data["error"]["code"] == "ACCOUNT_STATE_CONFLICT"
        assert len(mail.outbox) == 0
        assert not AccountToken.objects.filter(account=suspended_admin).exists()

    # --- F-1: Real PostgreSQL 16 Multi-Connection Concurrency Tests ---

    def test_concurrent_refresh_rotation_postgresql_two_connections(self):
        assert connection.vendor == "postgresql"
        user = Account.objects.create_user(
            email="race_ref@serco.test",
            password="StrongPassword123!",
            role=AccountRole.CUSTOMER,
            password_changed_at=timezone.now(),
        )
        res1 = auth_services.sign_in(email=user.email, password="StrongPassword123!")
        res2 = auth_services.sign_in(email=user.email, password="StrongPassword123!")
        orig_abs_exp = res1.session.absolute_expires_at

        barrier = threading.Barrier(2)
        outcomes: list[str] = []
        returned_tokens: list[str] = []
        lock = threading.Lock()

        def _worker():
            try:
                barrier.wait(timeout=10)
                rotated = auth_services.rotate_refresh_token(
                    raw_refresh_token=res1.raw_refresh_token
                )
                with lock:
                    outcomes.append("OK")
                    returned_tokens.append(rotated.raw_refresh_token)
            except ToolHubDomainError as exc:
                with lock:
                    outcomes.append(exc.error_code)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=_worker)
        t2 = threading.Thread(target=_worker)
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        assert outcomes == ["OK", "OK"]
        assert len(returned_tokens) == 2
        assert returned_tokens[0] == returned_tokens[1]
        assert returned_tokens[0] != res1.raw_refresh_token

        res1.session.refresh_from_db()
        res2.session.refresh_from_db()
        assert res1.session.revoked_at is None
        assert res1.session.revoked_reason is None
        assert res1.session.absolute_expires_at == orig_abs_exp
        assert res2.session.revoked_at is None
        assert RefreshToken.objects.filter(session=res1.session, revoked_at__isnull=True).count() == 1

        old_row = RefreshToken.objects.get(
            token_hash=auth_services._hash_token(res1.raw_refresh_token)
        )
        assert old_row.concurrency_replay_count == 1
        assert old_row.replacement_token_encrypted is not None

    def test_concurrent_refresh_cannot_revive_idle_or_absolute_expired_session_postgresql(self):
        assert connection.vendor == "postgresql"
        past = timezone.now() - timedelta(minutes=5)

        for label, expected_reason in (
            ("idle", SessionRevokedReason.IDLE_TIMEOUT),
            ("absolute", SessionRevokedReason.ABSOLUTE_TIMEOUT),
        ):
            user = Account.objects.create_user(
                email=f"race-exp-{label}@serco.test",
                password="StrongPassword123!",
                role=AccountRole.CUSTOMER,
                password_changed_at=timezone.now(),
            )
            setup_client = APIClient()
            login_resp = setup_client.post(
                "/api/v1/auth/login/",
                {"email": user.email, "password": "StrongPassword123!"},
                format="json",
                **CSRF_HEADERS,
            )
            assert login_resp.status_code == 200
            raw_refresh = login_resp.cookies["th_refresh"].value
            session = Session.objects.get(account=user)
            token_row = RefreshToken.objects.get(session=session)

            if label == "idle":
                Session.objects.filter(pk=session.pk).update(
                    last_used_at=past - timedelta(days=1),
                    idle_expires_at=past,
                )
            else:
                Session.objects.filter(pk=session.pk).update(
                    started_at=past - timedelta(days=7),
                    last_used_at=past - timedelta(hours=1),
                    idle_expires_at=past,
                    absolute_expires_at=past,
                )

            barrier = threading.Barrier(2)
            responses = []
            worker_errors = []
            lock = threading.Lock()

            def _worker(raw_cookie=raw_refresh, b=barrier, res_list=responses, err_list=worker_errors, lk=lock):
                try:
                    c = APIClient()
                    c.cookies["th_refresh"] = raw_cookie
                    b.wait(timeout=10)
                    resp = c.post("/api/v1/auth/refresh/", **CSRF_HEADERS)
                    with lk:
                        res_list.append(resp)
                except Exception as exc:  # noqa: BLE001
                    with lk:
                        err_list.append(exc)
                finally:
                    connections.close_all()

            t1 = threading.Thread(target=_worker)
            t2 = threading.Thread(target=_worker)
            t1.start()
            t2.start()
            t1.join(timeout=15)
            t2.join(timeout=15)

            assert worker_errors == [], f"{label} worker errors: {worker_errors}"
            assert len(responses) == 2
            for resp in responses:
                assert resp.status_code == 401
                assert resp.data["error"]["code"] == "REFRESH_INVALID"
                assert resp.cookies["th_refresh"].value == ""
                assert resp.cookies["th_refresh"]["path"] == "/api/v1/auth/"

            session.refresh_from_db()
            token_row.refresh_from_db()
            assert session.revoked_at is not None
            assert session.revoked_reason == expected_reason
            assert token_row.revoked_at is not None
            assert RefreshToken.objects.filter(session=session).count() == 1

    def test_concurrent_account_token_consumption_postgresql_two_connections(self):
        assert connection.vendor == "postgresql"
        mail.outbox.clear()
        user = Account.objects.create_user(
            email="race_tok@serco.test",
            password="StrongPassword123!",
            role=AccountRole.CUSTOMER,
            password_changed_at=timezone.now(),
        )
        auth_services.request_password_reset(email=user.email)
        raw_token = _extract_token_from_mail()

        barrier = threading.Barrier(2)
        outcomes: list[str] = []
        lock = threading.Lock()

        def _worker(new_pwd: str):
            try:
                barrier.wait(timeout=10)
                auth_services.confirm_password_reset(raw_token=raw_token, new_password=new_pwd)
                with lock:
                    outcomes.append("OK")
            except ToolHubDomainError as exc:
                with lock:
                    outcomes.append(exc.error_code)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=_worker, args=("ConcurrentPwdA123!",))
        t2 = threading.Thread(target=_worker, args=("ConcurrentPwdB456!",))
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        assert sorted(outcomes) == ["OK", "TOKEN_INVALID"]
        assert AccountToken.objects.filter(account=user, consumed_at__isnull=False).count() == 1
        assert (
            AuditLog.objects.filter(
                action="PASSWORD_RESET_COMPLETED",
                target_id=user.pk,
                outcome=AuditOutcome.SUCCESS,
            ).count()
            == 1
        )
