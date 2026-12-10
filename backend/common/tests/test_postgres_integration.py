"""PostgreSQL 16-backed integration tests for Phase 1 Foundation (CR-005).

These tests genuinely exercise PostgreSQL 16 (migrations, seeds, CheckConstraints,
named UniqueConstraints, JSONB constraints, ON DELETE RESTRICT, and atomic
default-language synchronization). Run with:
    pytest -m postgres_integration
"""
from datetime import timedelta
from decimal import Decimal

import pytest
from django.core.exceptions import ValidationError
from django.db import IntegrityError
from django.db.models.deletion import RestrictedError
from django.utils import timezone

from apps.accounts.models import (
    Account,
    AccountRole,
    AccountToken,
    AccountTokenPurpose,
    AdminPermission,
    AuditLog,
    AuditOutcome,
    AuditTargetType,
    CustomerProfile,
    PermissionEffect,
    RefreshToken,
    Session,
)
from apps.localization.models import Language
from apps.localization.services import set_language_active
from apps.store_settings.models import StoreSetting
from apps.store_settings.services import update_settings


def _ensure_baseline_rows():
    """Ensure baseline Language and singleton StoreSetting rows exist after transactional flush."""
    Language.objects.get_or_create(
        code="ar",
        defaults={"name": "العربية", "is_default": True, "is_active": True},
    )
    Language.objects.get_or_create(
        code="en",
        defaults={"name": "English", "is_default": False, "is_active": True},
    )
    StoreSetting.objects.get_or_create(
        id=1,
        defaults={
            "vat_rate": Decimal("0.1400"),
            "shipping_fee": Decimal("0.00"),
            "currency": "EGP",
            "default_language_id": "ar",
            "reservation_window_hours": 48,
            "seller_legal_name": "Serco — الشركة المصرية المتحدة للتجارة",
            "seller_address": "Cairo, Egypt",
            "seller_phone": "+200000000000",
            "seller_email": "info@toolhub.local",
        },
    )


@pytest.mark.postgres_integration
@pytest.mark.django_db(transaction=True, serialized_rollback=True)
class TestPhase1PostgresIntegration:
    def test_seed_languages_and_store_setting_present(self):
        # Verifies actual rows created by migrations (no manual setup here).
        ar = Language.objects.get(code="ar")
        en = Language.objects.get(code="en")
        assert ar.is_default is True and ar.is_active is True
        assert en.is_default is False and en.is_active is True

        setting = StoreSetting.objects.get(pk=1)
        assert setting.default_language_id == "ar"
        assert setting.vat_rate == Decimal("0.1400")
        assert setting.currency == "EGP"

    def test_default_language_sync_and_active_guards(self):
        _ensure_baseline_rows()

        # Switching between active languages keeps uq_language_default consistent
        update_settings(default_language_code="en")
        assert StoreSetting.objects.get(pk=1).default_language_id == "en"
        assert Language.objects.get(code="en").is_default is True
        assert Language.objects.get(code="ar").is_default is False

        # Deactivating current default language is rejected
        with pytest.raises(ValidationError):
            set_language_active("en", False)

        # Switching to an inactive language is rejected
        set_language_active("ar", False)
        with pytest.raises(ValidationError):
            update_settings(default_language_code="ar")

    def test_check_constraints_enforced_by_postgresql(self):
        _ensure_baseline_rows()

        # ck_account_role_staff: CUSTOMER with is_staff=True must fail
        with pytest.raises(IntegrityError):
            Account.objects.create(
                email="bad-role@example.com",
                password="pbkdf2_sha256$1$salt$hash",
                role=AccountRole.CUSTOMER,
                is_staff=True,
            )

        # ck_store_setting_vat_rate: vat_rate > 1 must fail
        with pytest.raises(IntegrityError):
            StoreSetting.objects.filter(pk=1).update(vat_rate=Decimal("1.5000"))

    def test_audit_log_jsonb_no_secrets_and_object_constraints(self):
        with pytest.raises(IntegrityError):
            AuditLog.objects.create(
                action="TEST_SECRET_LEAK",
                target_type=AuditTargetType.ACCOUNT,
                outcome=AuditOutcome.SUCCESS,
                new_values={"password": "leaked"},
            )

        with pytest.raises(IntegrityError):
            AuditLog.objects.create(
                action="TEST_NON_OBJECT",
                target_type=AuditTargetType.ACCOUNT,
                outcome=AuditOutcome.SUCCESS,
                new_values=["not", "an", "object"],
            )

    def test_on_delete_restrict_enforced(self):
        _ensure_baseline_rows()

        with pytest.raises(RestrictedError):
            Language.objects.get(code="ar").delete()

        super_admin = Account.objects.create_superuser("sa@example.com", "StrongPass!1")
        admin = Account.objects.create(
            email="adm@example.com",
            password="pbkdf2_sha256$1$salt$hash",
            role=AccountRole.ADMIN,
            is_staff=True,
        )
        AdminPermission.objects.create(
            account=admin,
            permission_code="orders.manage",
            effect=PermissionEffect.ALLOW,
            granted_by=super_admin,
        )
        with pytest.raises(RestrictedError):
            super_admin.delete()

    def test_named_unique_constraints_and_refresh_token_replaced_by(self):
        _ensure_baseline_rows()

        u1 = Account.objects.create_user("dup@example.com", "StrongPass!1")
        with pytest.raises(IntegrityError):
            Account.objects.create_user("dup@example.com", "StrongPass!1")

        CustomerProfile.objects.create(account=u1)
        with pytest.raises(IntegrityError):
            CustomerProfile.objects.create(account=u1)

        now = timezone.now()
        session = Session.objects.create(
            account=u1,
            started_at=now,
            last_used_at=now,
            idle_expires_at=now + timedelta(days=1),
            absolute_expires_at=now + timedelta(days=7),
        )
        h1, h2, h3 = "a" * 64, "b" * 64, "c" * 64
        t3 = RefreshToken.objects.create(session=session, token_hash=h3, issued_at=now, expires_at=now + timedelta(days=1))
        RefreshToken.objects.create(session=session, token_hash=h1, issued_at=now, expires_at=now + timedelta(days=1), replaced_by=t3)
        with pytest.raises(IntegrityError):
            RefreshToken.objects.create(session=session, token_hash=h2, issued_at=now, expires_at=now + timedelta(days=1), replaced_by=t3)

        AccountToken.objects.create(
            account=u1,
            purpose=AccountTokenPurpose.PASSWORD_RESET,
            token_hash=h1,
            expires_at=now + timedelta(minutes=15),
        )
        with pytest.raises(IntegrityError):
            AccountToken.objects.create(
                account=u1,
                purpose=AccountTokenPurpose.PASSWORD_RESET,
                token_hash=h1,
                expires_at=now + timedelta(minutes=15),
            )
