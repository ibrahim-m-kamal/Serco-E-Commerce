"""
Comprehensive WP-03 Customer Profile, Address Book & Business Application tests (PostgreSQL 16).

Covers all 10 operations (API-016 through API-025):
- Profile read/update, FIELD_NOT_WRITABLE rejection, contact reachability, reviewed_by_id omission
- Account closure (wrong password 401, pending obligations 409, clean deactivation 204 + session revoke)
- Address CRUD, auto-default, atomic default switch, delete-default promotion, cross-customer 404 IDOR
- Business application upgrade, duplicate pending 409, rejected resubmission, approved conflict 409
- Actor boundaries (Guest 401, Admin 403)
"""

from __future__ import annotations

from unittest.mock import patch

import pytest
from django.core.cache import cache
from django.core.management import call_command
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts import auth_services
from apps.accounts.models import (
    Account,
    AccountRole,
    AccountStatus,
    Address,
    ApprovalStatus,
    AuditLog,
    AuditOutcome,
    CustomerProfile,
    CustomerType,
)
from apps.localization.models import Language
from apps.store_settings.models import StoreSetting


@pytest.fixture(autouse=True)
def _seed_languages(db):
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


def _auth_customer_client(email: str, customer_type: str = CustomerType.INDIVIDUAL) -> tuple[APIClient, Account]:
    kwargs: dict = {}
    if customer_type == CustomerType.BUSINESS:
        kwargs = {
            "company_name": "Nile Tools Co",
            "tax_registration_number": "111-222-333",
            "commercial_register_number": "CR-1010",
            "contact_person_name": "Tarek",
            "contact_person_phone": "+201000000055",
        }
    res = auth_services.register_customer(
        email=email,
        password="StrongPassword123!",
        first_name="Mona",
        last_name="Saeed",
        customer_type=customer_type,
        **kwargs,
    )
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.access_token}")
    return client, res.account


@pytest.mark.django_db
class TestWP03ProfileAddressesAndBusiness:
    # --- Actor boundaries ---

    def test_guest_401_and_admin_403_on_customer_me_endpoints(self):
        guest = APIClient()
        assert guest.get("/api/v1/me/").status_code == 401

        admin = Account.objects.create_user(
            email="adm_me@serco.test",
            password="StrongPassword123!",
            role=AccountRole.ADMIN,
            is_staff=True,
            password_changed_at=timezone.now(),
        )
        res = auth_services.sign_in(email=admin.email, password="StrongPassword123!")
        admin_client = APIClient()
        admin_client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.access_token}")
        assert admin_client.get("/api/v1/me/").status_code == 403

    # --- API-016 & API-017: Profile Read & Update ---

    def test_profile_read_update_field_not_writable_and_contact_reachability(self):
        client, account = _auth_customer_client("biz_me@serco.test", CustomerType.BUSINESS)

        r_get = client.get("/api/v1/me/")
        assert r_get.status_code == 200
        assert r_get.data["customer_type"] == "BUSINESS"
        assert "reviewed_by_id" not in r_get.data
        assert "reviewed_by" not in r_get.data

        # Legal & privilege fields rejected with 400 FIELD_NOT_WRITABLE
        for forbidden_payload in (
            {"company_name": "Hacked LLC"},
            {"role": "ADMIN"},
            {"approval_status": "APPROVED"},
            {"is_superuser": True},
        ):
            r_forb = client.patch("/api/v1/me/", forbidden_payload, format="json")
            assert r_forb.status_code == 400
            assert r_forb.data["error"]["code"] == "FIELD_NOT_WRITABLE"

        # Removing both contact channels -> 400 VALIDATION_ERROR
        r_unreach = client.patch(
            "/api/v1/me/",
            {"contact_person_phone": "", "contact_person_email": ""},
            format="json",
        )
        assert r_unreach.status_code == 400
        assert r_unreach.data["error"]["code"] == "VALIDATION_ERROR"

        # Valid update
        r_ok = client.patch(
            "/api/v1/me/",
            {"first_name": "Nadia", "preferred_language_code": "en"},
            format="json",
        )
        assert r_ok.status_code == 200
        assert r_ok.data["account"]["first_name"] == "Nadia"
        assert r_ok.data["account"]["preferred_language_code"] == "en"
        assert AuditLog.objects.filter(
            action="PROFILE_UPDATED", actor_account=account, outcome=AuditOutcome.SUCCESS
        ).exists()

    # --- API-018: Account Closure ---

    def test_close_account_wrong_password_obligations_and_success(self):
        client, account = _auth_customer_client("close_me@serco.test")

        # Wrong password -> 401 INVALID_CREDENTIALS
        r_bad = client.post("/api/v1/me/close/", {"current_password": "WrongPassword!"}, format="json")
        assert r_bad.status_code == 401
        assert r_bad.data["error"]["code"] == "INVALID_CREDENTIALS"

        # Pending obligations -> 409 OBLIGATIONS_PENDING
        with patch(
            "apps.accounts.profile_services.check_closure_obligations",
            return_value=["pending_review_orders"],
        ):
            r_obl = client.post(
                "/api/v1/me/close/", {"current_password": "StrongPassword123!"}, format="json"
            )
        assert r_obl.status_code == 409
        assert r_obl.data["error"]["code"] == "OBLIGATIONS_PENDING"

        # Clean closure -> 204, DEACTIVATED, sessions revoked
        r_ok = client.post(
            "/api/v1/me/close/", {"current_password": "StrongPassword123!"}, format="json"
        )
        assert r_ok.status_code == 204
        account.refresh_from_db()
        assert account.status == AccountStatus.DEACTIVATED
        assert client.get("/api/v1/me/").status_code == 403  # ACCOUNT_INACTIVE
        assert AuditLog.objects.filter(
            action="ACCOUNT_DEACTIVATED", target_id=account.pk, outcome=AuditOutcome.SUCCESS
        ).exists()

    # --- API-019..API-023: Address Book CRUD, Atomic Default Switch & IDOR ---

    def test_address_crud_atomic_default_switch_and_cross_customer_404(self):
        c1, _ = _auth_customer_client("addr1@serco.test")
        c2, _ = _auth_customer_client("addr2@serco.test")

        addr_payload = {
            "label": "Office",
            "recipient_name": "Mona Saeed",
            "phone": "+201000000099",
            "line1": "12 Tahrir St",
            "city": "Cairo",
            "governorate": "Cairo",
        }

        # customer_id rejected as unknown field
        r_bad = c1.post("/api/v1/me/addresses/", {**addr_payload, "customer_id": 999}, format="json")
        assert r_bad.status_code == 400
        assert r_bad.data["error"]["code"] == "VALIDATION_ERROR"

        # First address auto-becomes default
        a1 = c1.post("/api/v1/me/addresses/", addr_payload, format="json")
        assert a1.status_code == 201
        assert a1.data["is_default"] is True
        a1_id = a1.data["id"]

        # Second address with is_default=True atomically switches default
        a2 = c1.post(
            "/api/v1/me/addresses/",
            {**addr_payload, "label": "Warehouse", "is_default": True},
            format="json",
        )
        assert a2.status_code == 201
        assert a2.data["is_default"] is True
        a2_id = a2.data["id"]

        # List returns default first
        lst = c1.get("/api/v1/me/addresses/")
        assert lst.status_code == 200
        assert lst.data["count"] == 2
        assert lst.data["results"][0]["id"] == a2_id
        assert lst.data["results"][0]["is_default"] is True
        assert lst.data["results"][1]["is_default"] is False

        # Cross-customer IDOR -> 404 on GET, PATCH, DELETE
        assert c2.get(f"/api/v1/me/addresses/{a1_id}/").status_code == 404
        assert c2.patch(f"/api/v1/me/addresses/{a1_id}/", {"city": "Giza"}, format="json").status_code == 404
        assert c2.delete(f"/api/v1/me/addresses/{a1_id}/").status_code == 404

        # Patch own address
        p = c1.patch(f"/api/v1/me/addresses/{a1_id}/", {"city": "Alexandria"}, format="json")
        assert p.status_code == 200
        assert p.data["city"] == "Alexandria"

        # Deleting default promotes remaining address
        d = c1.delete(f"/api/v1/me/addresses/{a2_id}/")
        assert d.status_code == 204
        remaining = Address.objects.get(pk=a1_id)
        assert remaining.is_default is True

    # --- API-024 & API-025: Business Application Lifecycle ---

    def test_business_application_upgrade_duplicate_resubmit_and_approved_conflict(self):
        client, account = _auth_customer_client("upgrade@serco.test", CustomerType.INDIVIDUAL)
        admin = Account.objects.create_user(
            email="rev_adm@serco.test",
            password="StrongPassword123!",
            role=AccountRole.ADMIN,
            is_staff=True,
            password_changed_at=timezone.now(),
        )
        app_payload = {
            "company_name": "Apex Industrial",
            "tax_registration_number": "999-888-777",
            "commercial_register_number": "CR-4444",
            "contact_person_name": "Hani",
            "contact_person_phone": "+201000000077",
        }

        # Submit upgrade: INDIVIDUAL -> BUSINESS + PENDING_REVIEW
        r1 = client.post("/api/v1/me/business-application/", app_payload, format="json")
        assert r1.status_code == 201
        assert r1.data["customer_type"] == "BUSINESS"
        assert r1.data["approval_status"] == "PENDING_REVIEW"
        assert "reviewed_by_id" not in r1.data

        # Duplicate pending -> 409 DUPLICATE_PENDING_REQUEST
        r_dup = client.post("/api/v1/me/business-application/", app_payload, format="json")
        assert r_dup.status_code == 409
        assert r_dup.data["error"]["code"] == "DUPLICATE_PENDING_REQUEST"

        # Simulate rejection, read GET (shows rejection_reason, omits reviewer), then resubmit
        CustomerProfile.objects.filter(account=account).update(
            approval_status=ApprovalStatus.REJECTED,
            reviewed_by=admin,
            reviewed_at=timezone.now(),
            rejection_reason="Tax number unclear",
        )
        r_get = client.get("/api/v1/me/business-application/")
        assert r_get.status_code == 200
        assert r_get.data["approval_status"] == "REJECTED"
        assert r_get.data["rejection_reason"] == "Tax number unclear"
        assert "reviewed_by_id" not in r_get.data

        r_resub = client.post(
            "/api/v1/me/business-application/",
            {**app_payload, "tax_registration_number": "999-888-000"},
            format="json",
        )
        assert r_resub.status_code == 201
        assert r_resub.data["approval_status"] == "PENDING_REVIEW"
        assert r_resub.data["rejection_reason"] is None
        assert r_resub.data["reviewed_at"] is None

        # Simulate approval -> resubmission returns 409 APPLICATION_STATE_CONFLICT
        CustomerProfile.objects.filter(account=account).update(
            approval_status=ApprovalStatus.APPROVED,
            reviewed_by=admin,
            reviewed_at=timezone.now(),
        )
        r_conf = client.post("/api/v1/me/business-application/", app_payload, format="json")
        assert r_conf.status_code == 409
        assert r_conf.data["error"]["code"] == "APPLICATION_STATE_CONFLICT"
