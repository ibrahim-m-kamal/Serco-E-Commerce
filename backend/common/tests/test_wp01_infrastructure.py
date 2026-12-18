"""
WP-01 Shared API Infrastructure test suite (unit + PostgreSQL 16 integration).

Covers:
1. Shared API error envelope, all 48 registered error codes, field validation
   normalization, bilingual messages, and 500 non-leakage.
2. RequestIDMiddleware (request.request_id + X-Request-ID response header).
3. Localization fallback helpers (?lang=, Accept-Language, store default).
4. Permission classes, closed 18-code catalogue (DENY > ALLOW > Baseline,
   Super Admin non-delegability), PasswordChangeRequired gate, cookie CSRF.
5. Shared audit facade (common.audit.record_audit -> accounts.services.record_audit),
   AuditLog ownership, SUCCESS rollback atomicity, FAILURE post-rollback survival,
   AuditWriteError handling, and secret-key protection.
6. Transactional SMTP mail helper (transaction.on_commit, 1 retry, no rollback
   on failure, no raw token in logs).
7. PostgreSQL DatabaseCache (createcachetable) & DRF throttling (429 + Retry-After).
8. Pagination classes (DefaultPagination + 3 cursor paginators).
"""

from __future__ import annotations

import logging
import uuid
from unittest.mock import patch

import pytest
from django.core import mail
from django.core.cache import cache
from django.core.management import call_command
from django.db import DatabaseError, connection, transaction
from django.test import RequestFactory, override_settings
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import Throttled, ValidationError
from rest_framework.response import Response
from rest_framework.test import APIRequestFactory
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView

from apps.accounts.mail import send_account_link
from apps.accounts.models import (
    Account,
    AccountRole,
    AdminPermission,
    ApprovalStatus,
    AuditLog,
    AuditOutcome,
    AuditTargetType,
    CustomerProfile,
    CustomerType,
    PermissionEffect,
)
from apps.accounts.services import (
    ADMIN_BASELINE_PERMISSIONS,
    ALL_PERMISSION_CODES,
    SUPER_ADMIN_ONLY_PERMISSIONS,
    AuditWriteError,
    effective_permissions,
)
from apps.localization.models import Language
from apps.store_settings.models import StoreSetting
from common.audit import record_audit
from common.exceptions import (
    ERROR_STATUS_MAP,
    ToolHubDomainError,
    toolhub_exception_handler,
)
from common.localization import (
    get_default_language_code,
    resolve_request_language,
    resolve_translation,
)
from common.middleware import RequestIDMiddleware
from common.pagination import (
    AuditLogCursorPagination,
    CatalogCursorPagination,
    DefaultPagination,
    OrderCursorPagination,
)
from common.permissions import (
    HasAdminPermission,
    IsAdmin,
    IsApprovedBusinessCustomer,
    IsCustomer,
    IsSuperAdmin,
    PasswordChangeRequired,
    require_admin_permission,
    validate_cookie_csrf,
)
from common.serializers import StrictModelSerializer, StrictSerializer


# ---------------------------------------------------------------------------
# 1. Error Handling & 48-Code Registry
# ---------------------------------------------------------------------------


class TestErrorHandling:
    def test_error_status_map_contains_all_48_codes(self):
        # R1-A intentionally removed obsolete AUDIT_RANGE_TOO_LARGE, leaving 47 active codes.
        assert len(ERROR_STATUS_MAP) == 47
        assert "AUDIT_RANGE_TOO_LARGE" not in ERROR_STATUS_MAP
        rf = RequestFactory()
        request = rf.get("/api/v1/test/", HTTP_ACCEPT_LANGUAGE="en")
        setattr(request, "request_id", uuid.uuid4())
        for code, expected_status in ERROR_STATUS_MAP.items():
            resp = toolhub_exception_handler(
                ToolHubDomainError(code),
                {"request": request, "view": None},
            )
            assert resp.status_code == expected_status
            assert resp.data["error"]["code"] == code
            assert isinstance(resp.data["error"]["message"], str) and resp.data["error"]["message"]

    def test_error_localization_query_param_before_view_body_and_invalid_fallback(self):
        rf = RequestFactory()
        # ?lang=ar works even when request.toolhub_lang was not pre-populated
        req_ar = rf.get("/api/v1/admin/orders/?lang=ar")
        resp_ar = toolhub_exception_handler(ToolHubDomainError("PERMISSION_DENIED"), {"request": req_ar, "view": None})
        assert resp_ar.status_code == 403
        assert "صلاحية" in resp_ar.data["error"]["message"]

        # ?lang=en overrides Accept-Language: ar
        req_en = rf.get("/api/v1/admin/orders/?lang=en", HTTP_ACCEPT_LANGUAGE="ar")
        resp_en = toolhub_exception_handler(ToolHubDomainError("PERMISSION_DENIED"), {"request": req_en, "view": None})
        assert resp_en.status_code == 403
        assert "permission" in resp_en.data["error"]["message"].lower()

        # Invalid ?lang=zz falls back safely to Accept-Language
        req_invalid = rf.get("/api/v1/admin/orders/?lang=zz", HTTP_ACCEPT_LANGUAGE="en")
        resp_invalid = toolhub_exception_handler(
            ToolHubDomainError("PERMISSION_DENIED"),
            {"request": req_invalid, "view": None},
        )
        assert resp_invalid.status_code == 403
        assert "permission" in resp_invalid.data["error"]["message"].lower()

    def test_domain_error_envelope_and_omits_empty_details(self):
        rf = RequestFactory()
        request = rf.get("/api/v1/test/")
        setattr(request, "request_id", uuid.uuid4())

        exc = ToolHubDomainError("PAYMENT_ALREADY_RECORDED")
        resp = toolhub_exception_handler(exc, {"request": request, "view": None})

        assert resp.status_code == 409
        assert resp.data["error"]["code"] == "PAYMENT_ALREADY_RECORDED"
        assert "details" not in resp.data["error"]

    def test_domain_error_arabic_message(self):
        rf = RequestFactory()
        request = rf.get("/api/v1/test/", HTTP_ACCEPT_LANGUAGE="ar")
        exc = ToolHubDomainError("PERMISSION_DENIED")
        resp = toolhub_exception_handler(exc, {"request": request, "view": None})

        assert resp.status_code == 403
        assert resp.data["error"]["code"] == "PERMISSION_DENIED"
        assert "صلاحية" in resp.data["error"]["message"]

    def test_validation_error_flattened_to_field_code_message(self):
        rf = RequestFactory()
        request = rf.post("/api/v1/test/")
        exc = ValidationError(
            {
                "email": ["This field is required."],
                "address": {"city": ["Invalid city."]},
            }
        )
        resp = toolhub_exception_handler(exc, {"request": request, "view": None})

        assert resp.status_code == 400
        assert resp.data["error"]["code"] == "VALIDATION_ERROR"
        fields = resp.data["error"]["details"]["field_errors"]
        assert {"field": "email", "code": "invalid", "message": "This field is required."} in fields
        assert {"field": "address.city", "code": "invalid", "message": "Invalid city."} in fields

    def test_unhandled_exception_returns_500_without_leaking_details(self):
        rf = RequestFactory()
        request = rf.get("/api/v1/test/")
        setattr(request, "request_id", uuid.uuid4())

        resp = toolhub_exception_handler(
            RuntimeError("sensitive-db-password-leak"),
            {"request": request, "view": None},
        )
        assert resp.status_code == 500
        assert resp.data["error"]["code"] == "SERVER_ERROR"
        assert "sensitive-db-password-leak" not in str(resp.data)

    def test_throttled_exception_sets_retry_after_header(self):
        rf = RequestFactory()
        request = rf.get("/api/v1/test/")
        resp = toolhub_exception_handler(Throttled(wait=42), {"request": request, "view": None})
        assert resp.status_code == 429
        assert resp.data["error"]["code"] == "THROTTLED"
        assert resp["Retry-After"] == "42"


# ---------------------------------------------------------------------------
# 2. RequestIDMiddleware
# ---------------------------------------------------------------------------


class TestRequestIDMiddleware:
    def test_attaches_request_id_and_response_header(self):
        rf = RequestFactory()
        request = rf.get("/api/v1/health/")

        def get_response(req):
            assert hasattr(req, "request_id")
            assert isinstance(getattr(req, "request_id"), uuid.UUID)
            return Response({"ok": True})

        middleware = RequestIDMiddleware(get_response)
        response = middleware(request)
        assert response["X-Request-ID"] == str(getattr(request, "request_id"))


# ---------------------------------------------------------------------------
# 3. Localization Helpers (PostgreSQL)
# ---------------------------------------------------------------------------


@pytest.mark.django_db
class TestLocalizationHelpers:
    def test_resolve_request_language_precedence(self):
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

        rf = RequestFactory()
        assert get_default_language_code() == "ar"
        assert resolve_request_language(rf.get("/?lang=en", HTTP_ACCEPT_LANGUAGE="ar")) == "en"
        assert resolve_request_language(rf.get("/", HTTP_ACCEPT_LANGUAGE="en-US,en;q=0.9")) == "en"
        assert resolve_request_language(rf.get("/")) == "ar"

    def test_resolve_translation_fallback_chain(self):
        class Row:
            def __init__(self, language_code: str, name: str):
                self.language_code = language_code
                self.name = name

        ar_row = Row("ar", "مفك")
        en_row = Row("en", "Screwdriver")
        de_row = Row("de", "Schraubendreher")

        assert resolve_translation([ar_row, en_row], "en", default_lang="ar") == (en_row, "en")
        assert resolve_translation([ar_row, en_row], "fr", default_lang="ar") == (ar_row, "ar")
        assert resolve_translation([de_row], "en", default_lang="ar") == (de_row, "de")
        assert resolve_translation([], "en", default_lang="ar") == (None, None)


# ---------------------------------------------------------------------------
# 4. Permissions, Closed 18-Code Catalogue, and Cookie CSRF (PostgreSQL)
# ---------------------------------------------------------------------------


@pytest.mark.django_db
class TestPermissionsAndCatalogue:
    def _create_account(self, email: str, role: str, **kwargs) -> Account:
        return Account.objects.create_user(
            email=email,
            password="StrongPassword123!",
            role=role,
            **kwargs,
        )

    def test_effective_permissions_precedence_and_super_admin_boundary(self):
        super_admin = self._create_account("sa@serco.test", AccountRole.ADMIN, is_superuser=True, is_staff=True)
        admin = self._create_account("admin@serco.test", AccountRole.ADMIN, is_staff=True)
        customer = self._create_account("cust@serco.test", AccountRole.CUSTOMER)

        assert effective_permissions(super_admin) == ALL_PERMISSION_CODES
        assert effective_permissions(customer) == frozenset()
        assert effective_permissions(admin) == ADMIN_BASELINE_PERMISSIONS

        # Grant audit.read (allowed extra), deny orders.manage (baseline override),
        # and verify admins.create is NEVER granted even if an ALLOW row existed.
        AdminPermission.objects.create(
            account=admin,
            permission_code="audit.read",
            effect=PermissionEffect.ALLOW,
            granted_by=super_admin,
        )
        AdminPermission.objects.create(
            account=admin,
            permission_code="orders.manage",
            effect=PermissionEffect.DENY,
            granted_by=super_admin,
        )

        eff = effective_permissions(admin)
        assert "audit.read" in eff
        assert "orders.manage" not in eff
        assert SUPER_ADMIN_ONLY_PERMISSIONS.isdisjoint(eff)

    def test_permission_classes_and_must_change_password_gate(self):
        rf = APIRequestFactory()
        admin = self._create_account("a2@serco.test", AccountRole.ADMIN, is_staff=True, password_changed_at=None)
        super_admin = self._create_account("sa2@serco.test", AccountRole.ADMIN, is_superuser=True, is_staff=True)
        customer = self._create_account("c2@serco.test", AccountRole.CUSTOMER)
        CustomerProfile.objects.create(
            account=customer,
            customer_type=CustomerType.BUSINESS,
            approval_status=ApprovalStatus.APPROVED,
            reviewed_by=super_admin,
            reviewed_at=timezone.now(),
            company_name="Biz Co LLC",
            tax_registration_number="123-456-789",
            commercial_register_number="CR-998877",
            contact_person_name="Ahmed Ali",
            contact_person_phone="+201000000001",
        )

        req_cust = rf.get("/")
        req_cust.user = customer
        assert IsCustomer().has_permission(req_cust, None) is True
        assert IsApprovedBusinessCustomer().has_permission(req_cust, None) is True
        assert IsAdmin().has_permission(req_cust, None) is False

        req_admin = rf.get("/")
        req_admin.user = admin
        assert IsAdmin().has_permission(req_admin, None) is True
        assert IsSuperAdmin().has_permission(req_admin, None) is False
        assert require_admin_permission("orders.manage")().has_permission(req_admin, None) is True
        assert require_admin_permission("admins.create")().has_permission(req_admin, None) is False

        # PasswordChangeRequired blocks non-exempt views and allows exempt views
        class NormalView:
            allow_must_change_password = False

        class ExemptView:
            allow_must_change_password = True

        with pytest.raises(ToolHubDomainError) as exc_info:
            PasswordChangeRequired().has_permission(req_admin, NormalView())
        assert exc_info.value.error_code == "PASSWORD_CHANGE_REQUIRED"
        assert PasswordChangeRequired().has_permission(req_admin, ExemptView()) is True

        req_sa = rf.get("/")
        req_sa.user = super_admin
        assert IsSuperAdmin().has_permission(req_sa, None) is True
        assert require_admin_permission("admins.create")().has_permission(req_sa, None) is True

    @override_settings(CSRF_TRUSTED_ORIGINS=["https://toolhub.serco.eg/"])
    def test_cookie_csrf_helper(self):
        rf = RequestFactory()
        valid_req = rf.post(
            "/api/v1/auth/refresh/",
            HTTP_X_REQUESTED_WITH="XMLHttpRequest",
            HTTP_ORIGIN="https://toolhub.serco.eg",
        )
        validate_cookie_csrf(valid_req)

        missing_xhr = rf.post("/api/v1/auth/refresh/", HTTP_ORIGIN="https://toolhub.serco.eg")
        with pytest.raises(ToolHubDomainError) as exc1:
            validate_cookie_csrf(missing_xhr)
        assert exc1.value.error_code == "PERMISSION_DENIED"

        bad_origin = rf.post(
            "/api/v1/auth/refresh/",
            HTTP_X_REQUESTED_WITH="XMLHttpRequest",
            HTTP_ORIGIN="https://evil.example.com",
        )
        with pytest.raises(ToolHubDomainError) as exc2:
            validate_cookie_csrf(bad_origin)
        assert exc2.value.error_code == "PERMISSION_DENIED"


# ---------------------------------------------------------------------------
# 5. Audit Facade & Transaction Guarantees (PostgreSQL)
# ---------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
class TestAuditFacade:
    def test_success_audit_rolls_back_with_caller_transaction(self):
        initial_count = AuditLog.objects.count()
        with pytest.raises(RuntimeError, match="forced-rollback"):
            with transaction.atomic():
                record_audit(
                    action="ORDER_CONFIRMED",
                    target_type=AuditTargetType.SALES_ORDER,
                    outcome=AuditOutcome.SUCCESS,
                    new_values={"status": "CONFIRMED"},
                )
                assert AuditLog.objects.count() == initial_count + 1
                raise RuntimeError("forced-rollback")

        assert AuditLog.objects.count() == initial_count

    def test_failure_audit_persists_in_independent_transaction_after_rollback(self):
        initial_count = AuditLog.objects.count()
        try:
            with transaction.atomic():
                raise RuntimeError("business-conflict")
        except RuntimeError:
            entry = record_audit(
                action="ADMIN_PERMISSIONS_UPDATED",
                target_type=AuditTargetType.ACCOUNT,
                outcome=AuditOutcome.FAILURE,
                previous_values={"etag": "abc"},
                new_values=None,
                reason="PRECONDITION_FAILED",
            )
            assert entry is not None

        assert AuditLog.objects.count() == initial_count + 1
        latest = AuditLog.objects.latest("created_at")
        assert latest.outcome == AuditOutcome.FAILURE
        assert latest.new_values is None

    def test_failure_audit_rejected_inside_active_atomic_block(self):
        with transaction.atomic():
            with pytest.raises(RuntimeError, match="after the business transaction has rolled back"):
                record_audit(
                    action="ADMIN_PERMISSIONS_UPDATED",
                    target_type=AuditTargetType.ACCOUNT,
                    outcome=AuditOutcome.FAILURE,
                    new_values=None,
                )

    def test_audit_rejects_secret_keys_and_failure_with_new_values(self):
        with pytest.raises(ValueError, match="new_values=None"):
            record_audit(
                action="AUTH_LOGIN",
                target_type=AuditTargetType.ACCOUNT,
                outcome=AuditOutcome.FAILURE,
                new_values={"changed": True},
            )

        with pytest.raises(ValueError, match="forbidden secret key"):
            record_audit(
                action="AUTH_LOGIN",
                target_type=AuditTargetType.ACCOUNT,
                outcome=AuditOutcome.SUCCESS,
                previous_values={"nested": {"raw_token": "secret-value"}},
            )

    def test_audit_write_failure_raises_explicit_error_or_logs(self, caplog):
        with patch.object(AuditLog.objects, "create", side_effect=DatabaseError("db-down")):
            with caplog.at_level(logging.ERROR, logger="apps.accounts.services"):
                with pytest.raises(AuditWriteError):
                    record_audit(
                        action="SETTING_UPDATED",
                        target_type=AuditTargetType.STORE_SETTING,
                        outcome=AuditOutcome.SUCCESS,
                    )
            assert "Failed to persist AuditLog entry" in caplog.text

            result = record_audit(
                action="SETTING_UPDATED",
                target_type=AuditTargetType.STORE_SETTING,
                outcome=AuditOutcome.FAILURE,
                raise_on_error=False,
            )
            assert result is None


# ---------------------------------------------------------------------------
# 6. Transactional SMTP Mail Service (AD-36)
# ---------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
class TestAccountMailService:
    @override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_mail_not_sent_when_transaction_rolls_back(self):
        mail.outbox.clear()
        with pytest.raises(RuntimeError):
            with transaction.atomic():
                send_account_link(
                    purpose="PASSWORD_RESET",
                    recipient_email="user@serco.test",
                    raw_token="secret-reset-token-123",
                    language="en",
                )
                raise RuntimeError("abort")

        assert len(mail.outbox) == 0

    @override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_mail_sent_on_commit_bilingual(self):
        mail.outbox.clear()
        with transaction.atomic():
            send_account_link(
                purpose="EMAIL_CHANGE",
                recipient_email="user@serco.test",
                raw_token="tok-xyz",
                language="ar",
            )
        assert len(mail.outbox) == 1
        assert "تأكيد" in mail.outbox[0].subject
        assert "tok-xyz" in mail.outbox[0].body

    def test_mail_retries_once_and_never_logs_raw_token(self, caplog):
        raw_secret = "ULTRA_SECRET_RAW_TOKEN_999"
        with patch("apps.accounts.mail.send_mail", side_effect=OSError("smtp-timeout")) as mocked:
            with caplog.at_level(logging.WARNING, logger="apps.accounts.mail"):
                with transaction.atomic():
                    send_account_link(
                        purpose="REACTIVATION",
                        recipient_email="user@serco.test",
                        raw_token=raw_secret,
                        language="en",
                    )
            assert mocked.call_count == 2
            assert raw_secret not in caplog.text
            assert "SMTP delivery permanently failed" in caplog.text


# ---------------------------------------------------------------------------
# 7. PostgreSQL DatabaseCache & DRF Throttling (AD-40)
# ---------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
class TestDatabaseCacheAndThrottling:
    def test_postgresql_database_cache_and_throttle_429(self):
        assert connection.vendor == "postgresql"
        call_command("createcachetable")
        cache.clear()

        cache.set("wp01_smoke_key", "ok", timeout=60)
        # Close current PostgreSQL connection to verify persistence across a fresh connection
        connection.close()
        assert cache.get("wp01_smoke_key") == "ok"

        class StrictTestThrottle(SimpleRateThrottle):
            scope = "wp01_test"
            rate = "1/min"

            def get_cache_key(self, request, view):
                return "throttle_wp01_test_client"

        class ThrottledView(APIView):
            throttle_classes = [StrictTestThrottle]

            def get(self, request):
                return Response({"ok": True})

        rf = APIRequestFactory()
        view = ThrottledView.as_view()

        resp1 = view(rf.get("/api/v1/throttled/"))
        assert resp1.status_code == 200

        resp2 = view(rf.get("/api/v1/throttled/"))
        assert resp2.status_code == 429
        assert resp2.data["error"]["code"] == "THROTTLED"
        assert "Retry-After" in resp2


# ---------------------------------------------------------------------------
# 8. Pagination Classes
# ---------------------------------------------------------------------------


class TestPaginationClasses:
    def test_pagination_configurations(self):
        assert DefaultPagination.page_size == 20
        assert DefaultPagination.max_page_size == 100
        assert CatalogCursorPagination.ordering == "id"
        assert OrderCursorPagination.ordering == ("-placed_at", "-id")
        assert AuditLogCursorPagination.ordering == ("-created_at", "-id")


# ---------------------------------------------------------------------------
# 9. Strict Serializer Primitives (F-1)
# ---------------------------------------------------------------------------


class TestStrictSerializers:
    class SampleInputSerializer(StrictSerializer):
        name = serializers.CharField(max_length=50)
        quantity = serializers.IntegerField(min_value=1)

    class SampleLanguageModelSerializer(StrictModelSerializer):
        class Meta:
            model = Language
            fields = ["code", "name", "is_active"]

    def test_valid_input_passes(self):
        s = self.SampleInputSerializer(data={"name": "Wrench", "quantity": 2})
        assert s.is_valid(), s.errors
        assert s.validated_data == {"name": "Wrench", "quantity": 2}

    def test_single_and_multiple_unknown_fields_rejected_with_standard_envelope(self):
        rf = RequestFactory()
        request = rf.post("/api/v1/test/", HTTP_ACCEPT_LANGUAGE="en")

        s = self.SampleInputSerializer(
            data={"name": "Wrench", "quantity": 2, "role": "ADMIN", "extra": 1}
        )
        with pytest.raises(ValidationError) as exc_info:
            s.is_valid(raise_exception=True)

        resp = toolhub_exception_handler(exc_info.value, {"request": request, "view": None})
        assert resp.status_code == 400
        assert resp.data["error"]["code"] == "VALIDATION_ERROR"
        field_errors = resp.data["error"]["details"]["field_errors"]
        assert {"field": "extra", "code": "unknown_field", "message": "Unknown field."} in field_errors
        assert {"field": "role", "code": "unknown_field", "message": "Unknown field."} in field_errors

    def test_partial_update_allows_known_subset_and_rejects_unknown(self):
        s_ok = self.SampleInputSerializer(data={"name": "Updated"}, partial=True)
        assert s_ok.is_valid(), s_ok.errors
        assert s_ok.validated_data == {"name": "Updated"}

        s_bad = self.SampleInputSerializer(data={"name": "Updated", "bogus": True}, partial=True)
        assert not s_bad.is_valid()
        assert "bogus" in s_bad.errors

    def test_strict_model_serializer_rejects_unknown_fields(self):
        s = self.SampleLanguageModelSerializer(
            data={"code": "fr", "name": "French", "is_active": True, "injected": 1}
        )
        assert not s.is_valid()
        assert "injected" in s.errors

    def test_non_mapping_input_handled_safely(self):
        for bad_payload in (["a", "b"], "not-a-dict", 123):
            s = self.SampleInputSerializer(data=bad_payload)
            assert not s.is_valid()
