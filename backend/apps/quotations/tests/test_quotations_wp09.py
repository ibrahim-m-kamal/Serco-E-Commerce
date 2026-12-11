"""WP-09 Quotations / RFQ Lifecycle, Business Gating, Expiry Job & PG 16 Concurrency Tests."""
from __future__ import annotations

import threading
from datetime import timedelta
from decimal import Decimal

import pytest
from django.core.management import call_command
from django.db import connection, connections
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts import auth_services
from apps.accounts.models import (
    Account,
    AccountRole,
    AccountStatus,
    ApprovalStatus,
    AuditLog,
    CustomerProfile,
    CustomerType,
)
from apps.inventory.models import Inventory, MovementType, StockMovement
from apps.localization.models import Language, ProductTranslation
from apps.orders.models import OrderStatus, SalesOrder
from apps.products.models import Category, Product
from apps.quotations import services as rfq_services
from apps.quotations.models import Quotation, QuotationStatus
from common.exceptions import ToolHubDomainError


def _make_business_customer(
    email: str, phone: str, *, approved: bool = True
) -> tuple[APIClient, CustomerProfile]:
    res = auth_services.register_customer(
        email=email,
        password="StrongPassword123!",
        first_name="Biz",
        last_name="Buyer",
        customer_type=CustomerType.BUSINESS,
        phone=phone,
        company_name="Serco Bulk LLC",
        tax_registration_number="999-888-777",
        commercial_register_number="CR-7777",
        contact_person_name="Biz Buyer",
        contact_person_phone=phone,
    )
    profile = CustomerProfile.objects.get(account=res.account)
    if approved:
        reviewer, _ = Account.objects.get_or_create(
            email="rfq_reviewer@toolhub.test",
            defaults={
                "role": AccountRole.ADMIN,
                "status": AccountStatus.ACTIVE,
                "is_staff": True,
                "password_changed_at": timezone.now(),
            },
        )
        profile.approval_status = ApprovalStatus.APPROVED
        profile.reviewed_by = reviewer
        profile.reviewed_at = timezone.now()
        profile.save(update_fields=["approval_status", "reviewed_by", "reviewed_at"])
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.access_token}")
    return client, profile


def _make_individual_customer(email: str, phone: str) -> APIClient:
    res = auth_services.register_customer(
        email=email,
        password="StrongPassword123!",
        first_name="Ind",
        last_name="Buyer",
        customer_type=CustomerType.INDIVIDUAL,
        phone=phone,
    )
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.access_token}")
    return client


def _make_admin(email: str) -> tuple[APIClient, Account]:
    acc = Account.objects.create_user(
        email=email,
        password="StrongPassword123!",
        role=AccountRole.ADMIN,
        status=AccountStatus.ACTIVE,
        is_staff=True,
        password_changed_at=timezone.now(),
    )
    res = auth_services.sign_in(email=acc.email, password="StrongPassword123!")
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.access_token}")
    return client, acc


def _seed_product(sku: str, price: str = "500.00", stock: int = 20) -> Product:
    cat = Category.objects.create(is_active=True)
    prod = Product.objects.create(
        sku=sku, category=cat, price=Decimal(price), currency="EGP", is_active=True
    )
    ProductTranslation.objects.create(product=prod, language_id="ar", name=f"مفتاح {sku}")
    ProductTranslation.objects.create(product=prod, language_id="en", name=f"Wrench {sku}")
    Inventory.objects.create(product=prod, quantity_on_hand=stock, quantity_reserved=0)
    return prod


@pytest.mark.django_db
class TestQuotationsLifecycleWP09:
    def test_business_eligibility_gating_and_full_rfq_to_order_conversion(self):
        ind_client = _make_individual_customer("rfq_ind@toolhub.test", "+201044440001")
        pending_client, _ = _make_business_customer("rfq_pend@toolhub.test", "+201044440002", approved=False)
        biz_client, _ = _make_business_customer("rfq_biz@toolhub.test", "+201044440003", approved=True)
        adm_client, _ = _make_admin("rfq_adm@toolhub.test")
        prod = _seed_product("HAZET-RFQ/1", price="500.00", stock=20)

        req_body = {"lines": [{"sku": prod.sku, "requested_quantity": 10}], "customer_note": "Bulk order"}

        # Individual & Pending Business -> 403 BUSINESS_NOT_APPROVED
        for denied_client in (ind_client, pending_client):
            r_den = denied_client.post("/api/v1/quotations/", req_body, format="json")
            assert r_den.status_code == 403
            assert r_den.json()["error"]["code"] == "BUSINESS_NOT_APPROVED"

        before_movements = StockMovement.objects.count()

        # Approved Business submits RFQ -> 201 SUBMITTED, zero inventory touched
        r_sub = biz_client.post("/api/v1/quotations/?lang=en", req_body, format="json")
        assert r_sub.status_code == 201
        rfq_num = r_sub.json()["quotation_number"]
        assert rfq_num.startswith("TH-RFQ-")
        assert r_sub.json()["status"] == "SUBMITTED"
        assert StockMovement.objects.count() == before_movements

        # Admin responds with custom bulk price 400.00 (below catalog 500.00) -> 200 QUOTED, zero inventory touched
        valid_until = (timezone.localdate() + timedelta(days=7)).isoformat()
        r_resp = adm_client.post(
            f"/api/v1/quotations/{rfq_num}/respond/",
            {
                "lines": [{"sku": prod.sku, "quoted_unit_price": "400.00"}],
                "valid_until": valid_until,
                "admin_note": "Special bulk discount",
            },
            format="json",
        )
        assert r_resp.status_code == 200
        assert r_resp.json()["status"] == "QUOTED"
        assert r_resp.json()["quoted_subtotal"] == "4000.00"
        assert r_resp.json()["quoted_vat_amount"] == "560.00"  # 14%
        assert r_resp.json()["quoted_total"] == "4560.00"
        assert StockMovement.objects.count() == before_movements

        # Customer detail omits admin_note and responded_by (AQ-11)
        r_cust_det = biz_client.get(f"/api/v1/quotations/{rfq_num}/")
        assert r_cust_det.status_code == 200
        assert "admin_note" not in r_cust_det.json()
        assert "responded_by" not in r_cust_det.json()

        # Customer converts QUOTED RFQ -> 201 PENDING_REVIEW SalesOrder preserving quoted price & reserving stock
        r_conv = biz_client.post(f"/api/v1/quotations/{rfq_num}/convert/")
        assert r_conv.status_code == 201
        ord_data = r_conv.json()["order"]
        assert ord_data["status"] == OrderStatus.PENDING_REVIEW
        assert ord_data["subtotal"] == "4000.00"
        assert ord_data["total"] == "4560.00"

        inv = Inventory.objects.get(product=prod)
        assert inv.quantity_reserved == 10
        assert StockMovement.objects.filter(
            sales_order__order_number=ord_data["order_number"],
            movement_type=MovementType.ORDER_RESERVATION,
        ).exists()
        assert Quotation.objects.get(quotation_number=rfq_num).status == QuotationStatus.CONVERTED
        assert AuditLog.objects.filter(action="QUOTATION_SUBMITTED").exists()
        assert AuditLog.objects.filter(action="QUOTATION_RESPONDED").exists()
        assert AuditLog.objects.filter(action="QUOTATION_CONVERTED").exists()

    def test_lazy_expiry_cancel_reject_and_expire_lapsed_command(self):
        biz_client, _ = _make_business_customer("rfq_exp@toolhub.test", "+201044440004", approved=True)
        adm_client, _ = _make_admin("rfq_adm2@toolhub.test")
        prod = _seed_product("HAZET-RFQ/2", price="100.00", stock=10)

        # 1. Lazy expiry on convert when valid_until < today
        rfq1 = biz_client.post(
            "/api/v1/quotations/", {"lines": [{"sku": prod.sku, "requested_quantity": 2}]}, format="json"
        ).json()["quotation_number"]
        adm_client.post(
            f"/api/v1/quotations/{rfq1}/respond/",
            {
                "lines": [{"sku": prod.sku, "quoted_unit_price": "90.00"}],
                "valid_until": timezone.localdate().isoformat(),
            },
            format="json",
        )
        Quotation.objects.filter(quotation_number=rfq1).update(
            valid_until=timezone.localdate() - timedelta(days=1)
        )
        r_exp = biz_client.post(f"/api/v1/quotations/{rfq1}/convert/")
        assert r_exp.status_code == 409
        assert r_exp.json()["error"]["code"] == "QUOTATION_EXPIRED"
        assert Quotation.objects.get(quotation_number=rfq1).status == QuotationStatus.EXPIRED

        # 2. expire_lapsed management command
        rfq2 = biz_client.post(
            "/api/v1/quotations/", {"lines": [{"sku": prod.sku, "requested_quantity": 2}]}, format="json"
        ).json()["quotation_number"]
        adm_client.post(
            f"/api/v1/quotations/{rfq2}/respond/",
            {
                "lines": [{"sku": prod.sku, "quoted_unit_price": "90.00"}],
                "valid_until": timezone.localdate().isoformat(),
            },
            format="json",
        )
        Quotation.objects.filter(quotation_number=rfq2).update(
            valid_until=timezone.localdate() - timedelta(days=2)
        )
        call_command("expire_lapsed")
        assert Quotation.objects.get(quotation_number=rfq2).status == QuotationStatus.EXPIRED

        # 3. Cancel & Reject
        rfq3 = biz_client.post(
            "/api/v1/quotations/", {"lines": [{"sku": prod.sku, "requested_quantity": 1}]}, format="json"
        ).json()["quotation_number"]
        assert biz_client.post(
            f"/api/v1/quotations/{rfq3}/cancel/", {"reason": "no longer needed"}, format="json"
        ).status_code == 200
        assert Quotation.objects.get(quotation_number=rfq3).status == QuotationStatus.CANCELLED

        rfq4 = biz_client.post(
            "/api/v1/quotations/", {"lines": [{"sku": prod.sku, "requested_quantity": 1}]}, format="json"
        ).json()["quotation_number"]
        assert adm_client.post(
            f"/api/v1/quotations/{rfq4}/reject/", {"reason": "out of territory"}, format="json"
        ).status_code == 200
        assert Quotation.objects.get(quotation_number=rfq4).status == QuotationStatus.REJECTED

    def test_migration_package_discovery_ownership_pagination_and_insufficient_stock_rollback(self):
        import importlib
        from django.db.migrations.loader import MigrationLoader

        # 1. Quotations migration package and graph discovery
        mod = importlib.import_module("apps.quotations.migrations")
        assert mod.__file__ is not None
        loader = MigrationLoader(connection=None, load=False)
        loader.load_disk()
        assert ("quotations", "0001_initial") in loader.disk_migrations
        assert ("quotations", "0002_quotation_number_sequence") in loader.disk_migrations
        assert ("orders", "0003_salesorder_quotation_fk") in loader.disk_migrations

        # 2. Cross-customer 404, DM-03 cursor vs DM-04 admin pagination, and convert rollback on insufficient stock
        biz1, _ = _make_business_customer("rfq_own1@toolhub.test", "+201044440011", approved=True)
        biz2, _ = _make_business_customer("rfq_own2@toolhub.test", "+201044440012", approved=True)
        adm, _ = _make_admin("rfq_adm_own@toolhub.test")
        prod = _seed_product("HAZET-RFQ/LOW", price="100.00", stock=2)

        rfq_num = biz1.post(
            "/api/v1/quotations/", {"lines": [{"sku": prod.sku, "requested_quantity": 5}]}, format="json"
        ).json()["quotation_number"]

        # Customer list uses DM-03 cursor pagination (no 'count'); Admin list uses DM-04 ('count' present)
        r_cust_list = biz1.get("/api/v1/quotations/")
        assert r_cust_list.status_code == 200
        assert "count" not in r_cust_list.json()
        r_adm_list = adm.get("/api/v1/quotations/")
        assert r_adm_list.status_code == 200
        assert "count" in r_adm_list.json()

        # Cross-customer access -> 404
        assert biz2.get(f"/api/v1/quotations/{rfq_num}/").status_code == 404
        assert biz2.post(f"/api/v1/quotations/{rfq_num}/convert/").status_code == 404
        assert biz2.post(
            f"/api/v1/quotations/{rfq_num}/cancel/", {"reason": "x"}, format="json"
        ).status_code == 404

        # Respond with valid quote, then convert with insufficient stock (5 > 2) -> 409 + full rollback
        adm.post(
            f"/api/v1/quotations/{rfq_num}/respond/",
            {
                "lines": [{"sku": prod.sku, "quoted_unit_price": "80.00"}],
                "valid_until": (timezone.localdate() + timedelta(days=3)).isoformat(),
            },
            format="json",
        )
        r_short = biz1.post(f"/api/v1/quotations/{rfq_num}/convert/")
        assert r_short.status_code == 409
        assert r_short.json()["error"]["code"] == "INSUFFICIENT_STOCK"
        assert Quotation.objects.get(quotation_number=rfq_num).status == QuotationStatus.QUOTED
        assert not SalesOrder.objects.filter(quotation__quotation_number=rfq_num).exists()


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
class TestQuotationsConcurrencyPG:
    def test_concurrent_respond_and_concurrent_convert_allow_only_one(self):
        assert connection.vendor == "postgresql"
        Language.objects.get_or_create(
            code="ar", defaults={"name": "العربية", "is_default": True, "is_active": True}
        )
        _, profile = _make_business_customer("rfq_conc@toolhub.test", "+201055550001", approved=True)
        _, adm1 = _make_admin("rfq_cadm1@toolhub.test")
        _, adm2 = _make_admin("rfq_cadm2@toolhub.test")
        prod = _seed_product("HAZET-RFQ-CONC/1", price="200.00", stock=10)

        rfq = rfq_services.create_rfq(
            profile=profile, lines=[{"sku": prod.sku, "requested_quantity": 3}]
        )
        valid_until = timezone.localdate() + timedelta(days=5)

        # 1. Two admins race to respond -> 1 OK, 1 QUOTATION_STATE_CONFLICT
        b1 = threading.Barrier(2)
        resp_res: list[str] = []
        lock = threading.Lock()

        def _respond(adm):
            try:
                b1.wait(timeout=10)
                rfq_services.respond(
                    quotation_number=rfq.quotation_number,
                    actor=adm,
                    lines=[{"sku": prod.sku, "quoted_unit_price": Decimal("180.00")}],
                    valid_until=valid_until,
                )
                with lock:
                    resp_res.append("OK")
            except ToolHubDomainError as exc:
                with lock:
                    resp_res.append(exc.error_code)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=_respond, args=(adm1,))
        t2 = threading.Thread(target=_respond, args=(adm2,))
        t1.start(); t2.start(); t1.join(timeout=15); t2.join(timeout=15)
        assert sorted(resp_res) == ["OK", "QUOTATION_STATE_CONFLICT"]

        # 2. Two concurrent convert calls -> 1 OK, 1 QUOTATION_STATE_CONFLICT, exactly 1 SalesOrder
        b2 = threading.Barrier(2)
        conv_res: list[str] = []

        def _convert():
            try:
                b2.wait(timeout=10)
                rfq_services.convert(quotation_number=rfq.quotation_number, profile=profile)
                with lock:
                    conv_res.append("OK")
            except ToolHubDomainError as exc:
                with lock:
                    conv_res.append(exc.error_code)
            finally:
                connections.close_all()

        t3 = threading.Thread(target=_convert)
        t4 = threading.Thread(target=_convert)
        t3.start(); t4.start(); t3.join(timeout=15); t4.join(timeout=15)
        assert sorted(conv_res) == ["OK", "QUOTATION_STATE_CONFLICT"]
        assert SalesOrder.objects.filter(quotation=rfq).count() == 1
