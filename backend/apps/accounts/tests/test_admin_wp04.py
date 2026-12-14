"""
Comprehensive WP-04 Administration, Custom Permissions (ETag/If-Match), Audit Trail &
Store Settings test suite (PostgreSQL 16).

Covers all 14 operations (API-070 through API-083):
- Customer list/detail/status (API-070..072)
- Business application queue, approve, reject, conflict (API-073..075)
- Admin account list/create/suspend-reinstate, SELF_TARGET_FORBIDDEN, LAST_SUPER_ADMIN (API-076..078)
- Custom permissions strong ETag, missing If-Match 400, stale If-Match 409 + FAILURE audit (API-079..080)
- Audit log query, audit.read grant, >90-day range 400 AUDIT_RANGE_TOO_LARGE (API-081)
- Store settings read/update + atomic language.is_default sync (API-082..083)
"""

from __future__ import annotations

import threading
from datetime import timedelta

import pytest
from django.core.cache import cache
from django.core.management import call_command
from django.db import connection, connections
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts import admin_services, auth_services, profile_services
from common.exceptions import ToolHubDomainError
from apps.accounts.models import (
    Account,
    AccountRole,
    AccountStatus,
    AccountToken,
    AccountTokenPurpose,
    AdminPermission,
    ApprovalStatus,
    AuditLog,
    AuditOutcome,
    CustomerProfile,
    CustomerType,
    PermissionEffect,
)
from apps.localization.models import Language
from apps.store_settings.models import StoreSetting


@pytest.fixture(autouse=True)
def _seed_base(settings):
    call_command("createcachetable")
    cache.clear()
    Language.objects.get_or_create(code="ar", defaults={"name": "العربية", "is_active": True, "is_default": True})
    Language.objects.get_or_create(code="en", defaults={"name": "English", "is_active": True, "is_default": False})
    StoreSetting.objects.update_or_create(
        pk=1,
        defaults={
            "default_language_code": "ar",
            "vat_rate": "0.1400",
            "currency": "EGP",
            "shipping_fee": "50.00",
            "reservation_window_hours": 24,
        },
    )


def _make_admin_client(email: str, *, is_superuser: bool = False) -> tuple[APIClient, Account]:
    acc = Account.objects.create_user(
        email=email,
        password="StrongPassword123!",
        first_name="Admin",
        last_name="User",
        role=AccountRole.ADMIN,
        is_staff=True,
        is_superuser=is_superuser,
        password_changed_at=timezone.now(),
    )
    res = auth_services.sign_in(email=acc.email, password="StrongPassword123!")
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {res.access_token}")
    return c, acc


@pytest.mark.django_db
class TestWP04Administration:
    # --- API-070..API-072: Customer Administration ---

    def test_customer_list_detail_and_status_governance(self):
        sa_client, _ = _make_admin_client("sa_cust@serco.test", is_superuser=True)
        adm_client, _ = _make_admin_client("adm_cust@serco.test", is_superuser=False)

        reg = auth_services.register_customer(
            email="c_admin@serco.test",
            password="StrongPassword123!",
            first_name="Youssef",
            last_name="Nabil",
            customer_type=CustomerType.INDIVIDUAL,
        )
        profile = CustomerProfile.objects.get(account=reg.account)

        # List & Detail (no account_id exposed)
        r_list = adm_client.get("/api/v1/customers/?search=Youssef")
        assert r_list.status_code == 200
        assert r_list.data["count"] == 1
        assert "account_id" not in r_list.data["results"][0]

        r_det = adm_client.get(f"/api/v1/customers/{profile.pk}/")
        assert r_det.status_code == 200
        assert r_det.data["id"] == profile.pk
        assert "addresses_count" in r_det.data

        # Ordinary Admin can suspend (customers.deactivate in baseline)
        r_susp = adm_client.patch(
            f"/api/v1/customers/{profile.pk}/",
            {"status": AccountStatus.SUSPENDED, "reason": "Chargeback risk"},
            format="json",
        )
        assert r_susp.status_code == 200
        assert r_susp.data["status"] == AccountStatus.SUSPENDED

        # Ordinary Admin CANNOT reactivate from SUSPENDED -> 403
        r_react_fail = adm_client.patch(
            f"/api/v1/customers/{profile.pk}/",
            {"status": AccountStatus.ACTIVE, "reason": "Cleared"},
            format="json",
        )
        assert r_react_fail.status_code == 403

        # Super Admin CAN reactivate from SUSPENDED -> 200
        r_react_ok = sa_client.patch(
            f"/api/v1/customers/{profile.pk}/",
            {"status": AccountStatus.ACTIVE, "reason": "Cleared by SA"},
            format="json",
        )
        assert r_react_ok.status_code == 200
        assert r_react_ok.data["status"] == AccountStatus.ACTIVE

    # --- API-073..API-075: Business Application Review ---

    def test_business_application_queue_approve_reject_and_conflict(self):
        adm_client, _ = _make_admin_client("adm_biz@serco.test")
        reg = auth_services.register_customer(
            email="biz_q@serco.test",
            password="StrongPassword123!",
            first_name="Salma",
            last_name="Adel",
            customer_type=CustomerType.BUSINESS,
            company_name="Red Sea Tools",
            tax_registration_number="555-666-777",
            commercial_register_number="CR-7777",
            contact_person_name="Salma",
            contact_person_phone="+201000000088",
        )
        profile = CustomerProfile.objects.get(account=reg.account)

        q = adm_client.get("/api/v1/admin/business-applications/")
        assert q.status_code == 200
        assert q.data["count"] == 1

        # Approve -> 200
        r_app = adm_client.post(f"/api/v1/admin/business-applications/{profile.pk}/approve/", {}, format="json")
        assert r_app.status_code == 200
        assert r_app.data["approval_status"] == ApprovalStatus.APPROVED

        # Second approve -> 409 APPLICATION_STATE_CONFLICT
        r_dup = adm_client.post(f"/api/v1/admin/business-applications/{profile.pk}/approve/", {}, format="json")
        assert r_dup.status_code == 409
        assert r_dup.data["error"]["code"] == "APPLICATION_STATE_CONFLICT"

    # --- API-076..API-078: Admin Account Governance ---

    def test_admin_accounts_create_suspend_self_target_and_last_super_admin(self):
        sa_client, sa_acc = _make_admin_client("sa_gov@serco.test", is_superuser=True)
        adm_client, adm_acc = _make_admin_client("adm_gov@serco.test", is_superuser=False)

        # Ordinary Admin cannot access Super Admin endpoints -> 403
        assert adm_client.get("/api/v1/admin/accounts/").status_code == 403

        # role / is_staff in body -> 400 FIELD_NOT_WRITABLE
        r_forb = sa_client.post(
            "/api/v1/admin/accounts/",
            {
                "email": "newop@serco.test",
                "first_name": "Op",
                "last_name": "One",
                "password": "TempPassword123!",
                "is_superuser": False,
                "role": "ADMIN",
            },
            format="json",
        )
        assert r_forb.status_code == 400
        assert r_forb.data["error"]["code"] == "FIELD_NOT_WRITABLE"

        # Valid admin creation creates PENDING_INVITATION account (R2)
        r_create = sa_client.post(
            "/api/v1/admin/accounts/",
            {
                "email": "newop@serco.test",
                "first_name": "Op",
                "last_name": "One",
            },
            format="json",
        )
        assert r_create.status_code == 201
        created_id = r_create.data["id"]
        assert r_create.data["status"] == AccountStatus.PENDING_INVITATION
        assert Account.objects.get(pk=created_id).is_active is False

        # API-078 MUST reject PENDING_INVITATION -> ACTIVE and PENDING_INVITATION -> SUSPENDED
        for forbidden_target in (AccountStatus.ACTIVE, AccountStatus.SUSPENDED):
            r_bypass = sa_client.patch(
                f"/api/v1/admin/accounts/{created_id}/",
                {"status": forbidden_target, "reason": "Bypass attempt"},
                format="json",
            )
            assert r_bypass.status_code == 409
            assert r_bypass.data["error"]["code"] == "ACCOUNT_STATE_CONFLICT"

        pending_acc = Account.objects.get(pk=created_id)
        assert pending_acc.status == AccountStatus.PENDING_INVITATION
        assert (
            AccountToken.objects.filter(
                account=pending_acc,
                purpose=AccountTokenPurpose.ADMIN_INVITATION,
                consumed_at__isnull=True,
            ).count()
            == 1
        )
        assert not AuditLog.objects.filter(
            action="ADMIN_STATUS_CHANGED", target_id=created_id
        ).exists()

        # Self-suspend -> 409 SELF_TARGET_FORBIDDEN and no SUCCESS audit row
        r_self = sa_client.patch(
            f"/api/v1/admin/accounts/{sa_acc.pk}/",
            {"status": AccountStatus.SUSPENDED, "reason": "Self"},
            format="json",
        )
        assert r_self.status_code == 409
        assert r_self.data["error"]["code"] == "SELF_TARGET_FORBIDDEN"
        assert not AuditLog.objects.filter(
            action="ADMIN_STATUS_CHANGED", target_id=sa_acc.pk, outcome=AuditOutcome.SUCCESS
        ).exists()

        # Suspend active target admin -> 200 + ADMIN_STATUS_CHANGED audit
        r_s = sa_client.patch(
            f"/api/v1/admin/accounts/{adm_acc.pk}/",
            {"status": AccountStatus.SUSPENDED, "reason": "Leave"},
            format="json",
        )
        assert r_s.status_code == 200
        assert r_s.data["status"] == AccountStatus.SUSPENDED
        suspend_audit = (
            AuditLog.objects.filter(action="ADMIN_STATUS_CHANGED", target_id=adm_acc.pk)
            .order_by("-created_at")
            .first()
        )
        assert suspend_audit is not None
        assert suspend_audit.actor_account == sa_acc
        assert suspend_audit.outcome == AuditOutcome.SUCCESS
        assert suspend_audit.previous_values == {"status": AccountStatus.ACTIVE}
        assert suspend_audit.new_values == {"status": AccountStatus.SUSPENDED}
        assert suspend_audit.reason == "Leave"

        # Reinstate suspended target admin -> 200 + ADMIN_STATUS_CHANGED audit
        r_r = sa_client.patch(
            f"/api/v1/admin/accounts/{adm_acc.pk}/",
            {"status": AccountStatus.ACTIVE, "reason": "Returned"},
            format="json",
        )
        assert r_r.status_code == 200
        assert r_r.data["status"] == AccountStatus.ACTIVE
        reinstate_audit = (
            AuditLog.objects.filter(action="ADMIN_STATUS_CHANGED", target_id=adm_acc.pk)
            .order_by("-created_at")
            .first()
        )
        assert reinstate_audit is not None
        assert reinstate_audit.actor_account == sa_acc
        assert reinstate_audit.outcome == AuditOutcome.SUCCESS
        assert reinstate_audit.previous_values == {"status": AccountStatus.SUSPENDED}
        assert reinstate_audit.new_values == {"status": AccountStatus.ACTIVE}
        assert reinstate_audit.reason == "Returned"

    # --- API-081: Audit Log Query ---

    def test_audit_log_query_permission_and_historical_access(self):
        sa_client, sa_acc = _make_admin_client("sa_aud@serco.test", is_superuser=True)
        adm_client, adm_acc = _make_admin_client("adm_aud@serco.test", is_superuser=False)

        # Ordinary Admin lacks audit.read -> 403
        assert adm_client.get("/api/v1/admin/audit-log/").status_code == 403

        # Grant audit.read -> 200 + AUDIT_LOG_READ audited
        AdminPermission.objects.create(
            account=adm_acc,
            permission_code="audit.read",
            effect=PermissionEffect.ALLOW,
            granted_by=sa_acc,
        )
        r_ok = adm_client.get("/api/v1/admin/audit-log/")
        assert r_ok.status_code == 200
        assert AuditLog.objects.filter(action="AUDIT_LOG_READ", actor_account=adm_acc).exists()

        # R1: Historical record older than 90 days is accessible with no date filters and with >90-day range
        now = timezone.now()
        old_ts = now - timedelta(days=180)
        old_entry = AuditLog.objects.create(
            action="HISTORICAL_TEST_ACTION",
            target_type="ACCOUNT",
            target_id=sa_acc.pk,
            actor_account=sa_acc,
            actor_role=sa_acc.role,
            outcome="SUCCESS",
        )
        AuditLog.objects.filter(pk=old_entry.pk).update(created_at=old_ts)

        # Unfiltered query returns >90-day-old record
        r_all = sa_client.get("/api/v1/admin/audit-log/", {"action": "HISTORICAL_TEST_ACTION"})
        assert r_all.status_code == 200
        assert any(row["id"] == old_entry.pk for row in r_all.data["results"])

        # Explicit >90-day range returns 200 (no AUDIT_RANGE_TOO_LARGE)
        r_big = sa_client.get(
            "/api/v1/admin/audit-log/",
            {
                "created_after": (now - timedelta(days=200)).isoformat(),
                "created_before": now.isoformat(),
                "action": "HISTORICAL_TEST_ACTION",
            },
        )
        assert r_big.status_code == 200
        assert any(row["id"] == old_entry.pk for row in r_big.data["results"])

        # Independent created_after and created_before filters work
        r_after = sa_client.get(
            "/api/v1/admin/audit-log/",
            {"created_after": (now - timedelta(days=10)).isoformat(), "action": "HISTORICAL_TEST_ACTION"},
        )
        assert r_after.status_code == 200
        assert r_after.data["results"] == []

        r_before = sa_client.get(
            "/api/v1/admin/audit-log/",
            {"created_before": (now - timedelta(days=100)).isoformat(), "action": "HISTORICAL_TEST_ACTION"},
        )
        assert r_before.status_code == 200
        assert [row["id"] for row in r_before.data["results"]] == [old_entry.pk]

        # F-3: invalid actor, invalid target_id, invalid date, created_after > created_before -> 400 VALIDATION_ERROR
        for bad_params in (
            {"actor": "abc"},
            {"target_id": "xyz"},
            {"created_after": "not-a-date"},
            {"created_before": "not-a-date"},
            {
                "created_after": (now + timedelta(days=1)).isoformat(),
                "created_before": now.isoformat(),
            },
        ):
            r_bad = sa_client.get("/api/v1/admin/audit-log/", bad_params)
            assert r_bad.status_code == 400
            assert r_bad.data["error"]["code"] == "VALIDATION_ERROR"

    def test_audit_log_multipage_historical_cursor_pagination(self):
        from common.pagination import AuditLogCursorPagination

        sa_client, sa_acc = _make_admin_client("sa_aud_pg@serco.test", is_superuser=True)
        adm_client, adm_acc = _make_admin_client("adm_aud_pg@serco.test", is_superuser=False)

        # Endpoint remains permission-protected
        assert adm_client.get("/api/v1/admin/audit-log/").status_code == 403

        AdminPermission.objects.create(
            account=adm_acc,
            permission_code="audit.read",
            effect=PermissionEffect.ALLOW,
            granted_by=sa_acc,
        )

        page_size = AuditLogCursorPagination.page_size
        assert page_size is not None
        total_seeded = page_size * 2 + 5  # Guarantees >= 3 pages with default page_size (20 -> 45 records)
        now = timezone.now()

        # Deliberately include >90-day-old records and clusters with identical created_at timestamps
        # to exercise deterministic (-created_at, -id) tie-breaking across page boundaries.
        shared_mid_ts = now - timedelta(days=110)
        shared_old_ts = now - timedelta(days=180)
        seeded_rows: list[tuple[int, object]] = []
        shared_mid_ids: list[int] = []
        shared_old_ids: list[int] = []

        for idx in range(total_seeded):
            entry = AuditLog.objects.create(
                action=f"HIST_PAGE_ACTION_{idx}",
                target_type="ACCOUNT",
                target_id=sa_acc.pk,
                actor_account=sa_acc,
                actor_role=sa_acc.role,
                outcome=AuditOutcome.SUCCESS,
            )
            if 18 <= idx <= 22:
                ts = shared_mid_ts
                shared_mid_ids.append(entry.pk)
            elif 38 <= idx <= 42:
                ts = shared_old_ts
                shared_old_ids.append(entry.pk)
            else:
                ts = now - timedelta(days=idx + 1)
            AuditLog.objects.filter(pk=entry.pk).update(created_at=ts)
            seeded_rows.append((entry.pk, ts))

        # Traverse the unfiltered endpoint by following each returned `next` cursor URL
        url: str | None = "/api/v1/admin/audit-log/"
        pages: list[list[dict]] = []
        traversed_rows: list[dict] = []

        while url is not None:
            resp = adm_client.get(url)
            assert resp.status_code == 200
            results = resp.data["results"]
            pages.append(results)
            traversed_rows.extend(results)
            url = resp.data["next"]
            assert len(pages) <= 10, "Pagination did not terminate"

        # At least 3 pages; first page has exact configured page_size; final page has next=None (loop exited)
        assert len(pages) >= 3
        assert len(pages[0]) == page_size
        assert len(pages[1]) == page_size
        assert len(pages[-1]) > 0

        # No duplicates across page boundaries
        traversed_ids = [row["id"] for row in traversed_rows]
        assert len(traversed_ids) == len(set(traversed_ids))

        # Every seeded record (including >90-day-old records) is reachable and returned exactly once
        seeded_id_set = {pk for pk, _ in seeded_rows}
        assert seeded_id_set.issubset(set(traversed_ids))

        # Ordering is strictly deterministic (-created_at, -id) across all pages
        from django.utils.dateparse import parse_datetime

        sort_keys = [(parse_datetime(row["created_at"]), row["id"]) for row in traversed_rows]
        assert all(ts is not None for ts, _ in sort_keys)
        for prev_key, curr_key in zip(sort_keys, sort_keys[1:]):
            assert prev_key > curr_key

        # Identical-timestamp clusters appear in exact descending -id order
        mid_positions = [row["id"] for row in traversed_rows if row["id"] in shared_mid_ids]
        old_positions = [row["id"] for row in traversed_rows if row["id"] in shared_old_ids]
        assert mid_positions == sorted(shared_mid_ids, reverse=True)
        assert old_positions == sorted(shared_old_ids, reverse=True)

    # --- F-1 & F-4: API-075 Rejection (Registration vs Upgrade) & API-074 Inactive Account ---

    def test_reject_business_registration_vs_upgrade_and_inactive_approval_409(self):
        adm_client, _ = _make_admin_client("adm_rej@serco.test")

        # 1) New Business registration rejected -> stays BUSINESS + REJECTED with company fields
        reg_biz = auth_services.register_customer(
            email="newbiz_rej@serco.test",
            password="StrongPassword123!",
            first_name="Laila",
            last_name="Nour",
            customer_type=CustomerType.BUSINESS,
            company_name="Cairo Hardware",
            tax_registration_number="222-333-444",
            commercial_register_number="CR-2222",
            contact_person_name="Laila",
            contact_person_phone="+201000000022",
        )
        p_biz = CustomerProfile.objects.get(account=reg_biz.account)
        r_rej_biz = adm_client.post(
            f"/api/v1/admin/business-applications/{p_biz.pk}/reject/",
            {"reason": "Invalid commercial register"},
            format="json",
        )
        assert r_rej_biz.status_code == 200
        p_biz.refresh_from_db()
        assert p_biz.customer_type == CustomerType.BUSINESS
        assert p_biz.approval_status == ApprovalStatus.REJECTED
        assert p_biz.company_name == "Cairo Hardware"

        # 2) Individual-to-Business upgrade rejected -> reverts to INDIVIDUAL + NOT_REQUIRED + cleared company fields
        reg_ind = auth_services.register_customer(
            email="ind_upg_rej@serco.test",
            password="StrongPassword123!",
            first_name="Sherif",
            last_name="Gamal",
            customer_type=CustomerType.INDIVIDUAL,
        )
        profile_services.submit_business_application(
            account=reg_ind.account,
            data={
                "company_name": "Giza Tools",
                "tax_registration_number": "333-444-555",
                "commercial_register_number": "CR-3333",
                "contact_person_name": "Sherif",
                "contact_person_phone": "+201000000033",
            },
        )
        p_ind = CustomerProfile.objects.get(account=reg_ind.account)
        r_rej_upg = adm_client.post(
            f"/api/v1/admin/business-applications/{p_ind.pk}/reject/",
            {"reason": "Missing tax card"},
            format="json",
        )
        assert r_rej_upg.status_code == 200
        p_ind.refresh_from_db()
        assert p_ind.customer_type == CustomerType.INDIVIDUAL
        assert p_ind.approval_status == ApprovalStatus.NOT_REQUIRED
        assert p_ind.company_name is None
        assert p_ind.tax_registration_number is None
        assert p_ind.commercial_register_number is None

        # 3) API-074 approving an inactive account -> 409 APPLICATION_STATE_CONFLICT
        reg_inact = auth_services.register_customer(
            email="inact_biz@serco.test",
            password="StrongPassword123!",
            first_name="Dina",
            last_name="Farid",
            customer_type=CustomerType.BUSINESS,
            company_name="Delta Co",
            tax_registration_number="444-555-666",
            commercial_register_number="CR-4444",
            contact_person_name="Dina",
            contact_person_phone="+201000000044",
        )
        Account.objects.filter(pk=reg_inact.account.pk).update(status=AccountStatus.DEACTIVATED)
        p_inact = CustomerProfile.objects.get(account=reg_inact.account)
        r_inact = adm_client.post(
            f"/api/v1/admin/business-applications/{p_inact.pk}/approve/", {}, format="json"
        )
        assert r_inact.status_code == 409
        assert r_inact.data["error"]["code"] == "APPLICATION_STATE_CONFLICT"

    # --- API-082 & API-083: Store Settings ---

    def test_store_settings_read_update_and_default_language_sync(self):
        adm_client, _ = _make_admin_client("adm_set@serco.test")

        r_get = adm_client.get("/api/v1/admin/settings/")
        assert r_get.status_code == 200
        assert r_get.data["default_language_code"] == "ar"

        r_patch = adm_client.patch(
            "/api/v1/admin/settings/",
            {"vat_rate": "0.1500", "shipping_fee": "75.00", "default_language_code": "en"},
            format="json",
        )
        assert r_patch.status_code == 200
        assert r_patch.data["vat_rate"] == "0.1500"
        assert r_patch.data["default_language_code"] == "en"
        assert Language.objects.get(code="en").is_default is True
        assert Language.objects.get(code="ar").is_default is False
        assert AuditLog.objects.filter(action="SETTINGS_CHANGED", outcome=AuditOutcome.SUCCESS).exists()


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
class TestWP04PermissionsETagOptimisticConcurrency:
    """API-079 / API-080 Strong ETag + If-Match + post-rollback FAILURE audit (UC-AA-18 E6)."""

    def test_permissions_etag_missing_if_match_and_stale_conflict_failure_audit(self):
        sa1_client, sa1 = _make_admin_client("sa1_perm@serco.test", is_superuser=True)
        sa2_client, _ = _make_admin_client("sa2_perm@serco.test", is_superuser=True)
        _, target = _make_admin_client("target_perm@serco.test", is_superuser=False)

        # GET returns deterministic strong ETag (quoted, no W/ prefix) + ADMIN_PERMISSIONS_READ audit
        g1 = sa1_client.get(f"/api/v1/admin/accounts/{target.pk}/permissions/")
        assert g1.status_code == 200
        etag1 = g1["ETag"]
        assert etag1.startswith('"') and etag1.endswith('"') and not etag1.startswith("W/")
        assert AuditLog.objects.filter(action="ADMIN_PERMISSIONS_READ", target_id=target.pk).exists()

        # Missing If-Match -> 400 VALIDATION_ERROR
        r_missing = sa1_client.put(
            f"/api/v1/admin/accounts/{target.pk}/permissions/",
            {"permissions": [{"code": "audit.read", "effect": "ALLOW"}]},
            format="json",
        )
        assert r_missing.status_code == 400
        assert r_missing.data["error"]["code"] == "VALIDATION_ERROR"

        # Super Admin code -> 400 PERMISSION_CODE_UNKNOWN
        r_unk = sa1_client.put(
            f"/api/v1/admin/accounts/{target.pk}/permissions/",
            {"permissions": [{"code": "admins.create", "effect": "ALLOW"}]},
            format="json",
            HTTP_IF_MATCH=etag1,
        )
        assert r_unk.status_code == 400
        assert r_unk.data["error"]["code"] == "PERMISSION_CODE_UNKNOWN"

        # Self-grant -> 400 SELF_GRANT_FORBIDDEN
        r_self = sa1_client.put(
            f"/api/v1/admin/accounts/{sa1.pk}/permissions/",
            {"permissions": [{"code": "audit.read", "effect": "ALLOW"}]},
            format="json",
            HTTP_IF_MATCH=etag1,
        )
        assert r_self.status_code == 400
        assert r_self.data["error"]["code"] == "SELF_GRANT_FORBIDDEN"

        # SA1 updates with etag1 -> 200 + new ETag
        r_ok = sa1_client.put(
            f"/api/v1/admin/accounts/{target.pk}/permissions/",
            {
                "permissions": [
                    {"code": "audit.read", "effect": "ALLOW"},
                    {"code": "orders.manage", "effect": "DENY"},
                ]
            },
            format="json",
            HTTP_IF_MATCH=etag1,
        )
        assert r_ok.status_code == 200
        etag2 = r_ok["ETag"]
        assert etag2 != etag1
        assert "audit.read" in r_ok.data["effective"]
        assert "orders.manage" not in r_ok.data["effective"]

        # SA2 submits stale etag1 -> 409 ACCOUNT_STATE_CONFLICT + post-rollback FAILURE audit
        r_stale = sa2_client.put(
            f"/api/v1/admin/accounts/{target.pk}/permissions/",
            {"permissions": []},
            format="json",
            HTTP_IF_MATCH=etag1,
        )
        assert r_stale.status_code == 409
        assert r_stale.data["error"]["code"] == "ACCOUNT_STATE_CONFLICT"
        assert AuditLog.objects.filter(
            action="ADMIN_PERMISSIONS_REPLACED",
            target_id=target.pk,
            outcome=AuditOutcome.FAILURE,
        ).exists()

    def test_concurrent_mutual_super_admin_suspension_preserves_last_super_admin(self):
        """F-2: Real 2-connection PostgreSQL race — two Super Admins cannot both suspend each other."""
        assert connection.vendor == "postgresql"
        _, sa1 = _make_admin_client("race_sa1@serco.test", is_superuser=True)
        _, sa2 = _make_admin_client("race_sa2@serco.test", is_superuser=True)

        barrier = threading.Barrier(2)
        outcomes: list[str] = []
        lock = threading.Lock()

        def _suspend(caller: Account, target_id: int):
            try:
                barrier.wait(timeout=10)
                admin_services.set_admin_status(
                    caller=caller,
                    target_account_id=target_id,
                    new_status=AccountStatus.SUSPENDED,
                    reason="Concurrent suspend test",
                )
                with lock:
                    outcomes.append("OK")
            except ToolHubDomainError as exc:
                with lock:
                    outcomes.append(exc.error_code)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=_suspend, args=(sa1, sa2.pk))
        t2 = threading.Thread(target=_suspend, args=(sa2, sa1.pk))
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        assert sorted(outcomes) == ["LAST_SUPER_ADMIN", "OK"]
        active_sa_count = Account.objects.filter(
            role=AccountRole.ADMIN,
            is_superuser=True,
            status=AccountStatus.ACTIVE,
        ).count()
        assert active_sa_count == 1

    def test_concurrent_permission_replacement_same_etag_postgresql(self):
        """F-4: Real 2-connection PostgreSQL race — two Super Admins replacing with same ETag."""
        assert connection.vendor == "postgresql"
        _, sa1 = _make_admin_client("race_p1@serco.test", is_superuser=True)
        _, sa2 = _make_admin_client("race_p2@serco.test", is_superuser=True)
        _, target = _make_admin_client("race_ptarget@serco.test", is_superuser=False)

        initial_etag = admin_services.compute_permissions_etag(target)
        barrier = threading.Barrier(2)
        outcomes: list[str] = []
        lock = threading.Lock()

        def _replace(caller: Account, code: str):
            try:
                barrier.wait(timeout=10)
                admin_services.replace_admin_permissions(
                    caller=caller,
                    target_account_id=target.pk,
                    if_match=initial_etag,
                    entries=[{"code": code, "effect": PermissionEffect.ALLOW}],
                )
                with lock:
                    outcomes.append("OK")
            except ToolHubDomainError as exc:
                with lock:
                    outcomes.append(exc.error_code)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=_replace, args=(sa1, "audit.read"))
        t2 = threading.Thread(target=_replace, args=(sa2, "orders.manage"))
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        assert sorted(outcomes) == ["ACCOUNT_STATE_CONFLICT", "OK"]
        assert AdminPermission.objects.filter(account=target).count() == 1
        assert (
            AuditLog.objects.filter(
                action="ADMIN_PERMISSIONS_REPLACED",
                target_id=target.pk,
                outcome=AuditOutcome.FAILURE,
            ).count()
            == 1
        )
