"""PostgreSQL 16 API tests for API-038, API-039, API-040, API-041."""
from __future__ import annotations

from decimal import Decimal

import pytest
from rest_framework.test import APIClient

from apps.accounts.models import Account, AccountRole, AdminPermission, AuditLog, PermissionEffect
from apps.inventory.services import adjust
from apps.localization.models import Language
from apps.products.services import create_category, create_product
from apps.store_settings.models import StoreSetting


def _ensure_baseline():
    Language.objects.get_or_create(
        code="ar", defaults={"name": "العربية", "is_default": True, "is_active": True}
    )
    Language.objects.get_or_create(
        code="en", defaults={"name": "English", "is_default": False, "is_active": True}
    )
    StoreSetting.objects.get_or_create(
        id=1,
        defaults={
            "vat_rate": Decimal("0.1400"),
            "shipping_fee": Decimal("0.00"),
            "currency": "EGP",
            "default_language_id": "ar",
            "reservation_window_hours": 48,
            "seller_legal_name": "Serco",
            "seller_address": "Cairo",
            "seller_phone": "+200000000000",
            "seller_email": "info@toolhub.local",
        },
    )


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
class TestInventoryAPIs:
    def _setup_actors_and_product(self):
        _ensure_baseline()
        super_admin = Account.objects.create_superuser("sa-inv@example.com", "StrongPass!1")
        admin = Account.objects.create(
            email="adm-inv@example.com",
            role=AccountRole.ADMIN,
            is_staff=True,
            is_superuser=False,
            first_name="Admin",
            last_name="User",
            password_changed_at=super_admin.password_changed_at,
        )
        admin.set_password("StrongPass!1")
        admin.save()
        customer = Account.objects.create_user("cust-inv@example.com", "StrongPass!1")

        cat = create_category(
            actor=super_admin,
            translations=[
                {"language_code": "ar", "name": "مفاتيح"},
                {"language_code": "en", "name": "Wrenches"},
            ],
        )
        product = create_product(
            actor=super_admin,
            sku="HAZET-600N/10",
            category_id=cat.pk,
            price=Decimal("250.00"),
            translations=[
                {"language_code": "ar", "name": "مفتاح ربط"},
                {"language_code": "en", "name": "Combination Wrench"},
            ],
        )
        return super_admin, admin, customer, cat, product

    def test_api_038_039_040_041_happy_paths_and_audit(self):
        super_admin, admin, customer, cat, product = self._setup_actors_and_product()
        client = APIClient()
        client.force_authenticate(user=admin)

        # API-040: Adjust stock +12
        audit_before = AuditLog.objects.count()
        res_adj = client.post(
            f"/api/v1/inventory/{product.sku}/adjustments/",
            {"quantity_delta": 12, "reason": "Initial warehouse count"},
            format="json",
        )
        assert res_adj.status_code == 201
        assert res_adj.data["sku"] == product.sku
        assert res_adj.data["movement_type"] == "ADMIN_ADJUSTMENT"
        assert res_adj.data["quantity_delta"] == 12
        assert res_adj.data["quantity_on_hand_after"] == 12
        assert res_adj.data["order_number"] is None
        assert AuditLog.objects.filter(action="STOCK_ADJUSTED").count() == 1
        assert AuditLog.objects.count() == audit_before + 1

        # API-038: List inventory (ordinary read writes NO audit row)
        res_list = client.get(f"/api/v1/inventory/?low_stock=15&category={cat.pk}", HTTP_ACCEPT_LANGUAGE="en")
        assert res_list.status_code == 200
        assert res_list.data["count"] == 1
        item = res_list.data["results"][0]
        assert item["sku"] == product.sku
        assert item["product_name"] == "Combination Wrench"
        assert item["available_quantity"] == 12
        assert item["is_low_stock"] is True
        assert AuditLog.objects.count() == audit_before + 1

        # API-039: Detail with latest movements (no audit row)
        res_det = client.get(f"/api/v1/inventory/{product.sku}/", HTTP_ACCEPT_LANGUAGE="en")
        assert res_det.status_code == 200
        assert res_det.data["quantity_on_hand"] == 12
        assert len(res_det.data["movements"]) == 1
        assert AuditLog.objects.count() == audit_before + 1

        # API-041: Read-only movements ledger (no audit row)
        res_mov = client.get(f"/api/v1/inventory/movements/?product={product.sku}&movement_type=ADMIN_ADJUSTMENT")
        assert res_mov.status_code == 200
        assert res_mov.data["count"] == 1
        assert AuditLog.objects.count() == audit_before + 1

    def test_permissions_and_validation_errors(self):
        super_admin, admin, customer, _, product = self._setup_actors_and_product()
        client = APIClient()

        # Customer denied on all inventory endpoints
        client.force_authenticate(user=customer)
        assert client.get("/api/v1/inventory/").status_code == 403
        assert client.post(
            f"/api/v1/inventory/{product.sku}/adjustments/",
            {"quantity_delta": 5, "reason": "No"},
            format="json",
        ).status_code == 403

        # Admin with explicit DENY on inventory.adjust is refused 403
        AdminPermission.objects.create(
            account=admin,
            permission_code="inventory.adjust",
            effect=PermissionEffect.DENY,
            granted_by=super_admin,
        )
        client.force_authenticate(user=admin)
        assert client.get("/api/v1/inventory/").status_code == 200
        assert client.post(
            f"/api/v1/inventory/{product.sku}/adjustments/",
            {"quantity_delta": 5, "reason": "Denied"},
            format="json",
        ).status_code == 403

        # Super Admin tests validation errors and 409 INSUFFICIENT_STOCK
        client.force_authenticate(user=super_admin)
        # Zero delta -> 400
        assert client.post(
            f"/api/v1/inventory/{product.sku}/adjustments/",
            {"quantity_delta": 0, "reason": "Zero"},
            format="json",
        ).status_code == 400
        # Empty reason -> 400
        assert client.post(
            f"/api/v1/inventory/{product.sku}/adjustments/",
            {"quantity_delta": 1, "reason": "   "},
            format="json",
        ).status_code == 400
        # Unknown field -> 400
        assert client.post(
            f"/api/v1/inventory/{product.sku}/adjustments/",
            {"quantity_delta": 1, "reason": "Test", "extra": 1},
            format="json",
        ).status_code == 400
        # Negative resulting stock -> 409 INSUFFICIENT_STOCK
        res_neg = client.post(
            f"/api/v1/inventory/{product.sku}/adjustments/",
            {"quantity_delta": -1, "reason": "Below zero"},
            format="json",
        )
        assert res_neg.status_code == 409
        assert res_neg.data["error"]["code"] == "INSUFFICIENT_STOCK"
        # Unknown SKU -> 404
        assert client.get("/api/v1/inventory/NON-EXISTENT/").status_code == 404

    def test_api_041_filters_pagination_and_read_permission_deny(self):
        from datetime import timedelta

        from django.db import transaction
        from django.utils import timezone

        from apps.accounts.models import CustomerProfile
        from apps.inventory.services import reserve
        from apps.orders.models import SalesOrder

        super_admin, admin, _, _, product = self._setup_actors_and_product()
        cust_acc = Account.objects.create_user(
            email="inv_order_cust@serco.test",
            password="StrongPassword123!",
            role=AccountRole.CUSTOMER,
            password_changed_at=timezone.now(),
        )
        cust_prof = CustomerProfile.objects.create(account=cust_acc, preferred_language_id="ar")
        SalesOrder.objects.create(
            id=555,
            order_number="TH-ORD-2026-000555",
            customer=cust_prof,
            currency="EGP",
            subtotal=Decimal("0.00"),
            vat_rate=Decimal("0.1400"),
            vat_amount=Decimal("0.00"),
            shipping_fee=Decimal("0.00"),
            total=Decimal("0.00"),
            ship_recipient_name="Test",
            ship_phone="+201000000000",
            ship_line1="Line 1",
            ship_city="Cairo",
            ship_governorate="Cairo",
        )
        adjust(actor=super_admin, sku=product.sku, quantity_delta=10, reason="Seed 1")
        with transaction.atomic():
            reserve(sales_order_id=555, lines=[(product.pk, 2)], performed_by=super_admin)

        client = APIClient()
        client.force_authenticate(user=super_admin)

        # Filter by order=555 AND by real order_number=TH-ORD-2026-000555
        r_order = client.get("/api/v1/inventory/movements/?order=555")
        assert r_order.status_code == 200
        assert r_order.data["count"] == 1
        assert r_order.data["results"][0]["movement_type"] == "ORDER_RESERVATION"
        assert r_order.data["results"][0]["order_number"] == "TH-ORD-2026-000555"

        r_order_num = client.get("/api/v1/inventory/movements/?order=TH-ORD-2026-000555")
        assert r_order_num.status_code == 200
        assert r_order_num.data["count"] == 1
        assert r_order_num.data["results"][0]["order_number"] == "TH-ORD-2026-000555"

        # Date range filter (valid)
        now = timezone.now()
        past = (now - timedelta(hours=1)).isoformat().replace("+00:00", "Z")
        future = (now + timedelta(hours=1)).isoformat().replace("+00:00", "Z")
        r_range = client.get(f"/api/v1/inventory/movements/?created_after={past}&created_before={future}&page_size=1")
        assert r_range.status_code == 200
        assert r_range.data["count"] == 2
        assert len(r_range.data["results"]) == 1

        # Reversed date range -> 400
        r_rev = client.get(f"/api/v1/inventory/movements/?created_after={future}&created_before={past}")
        assert r_rev.status_code == 400
        assert r_rev.data["error"]["code"] == "VALIDATION_ERROR"

        # Invalid datetime -> 400
        assert client.get("/api/v1/inventory/movements/?created_after=not-a-date").status_code == 400

        # Invalid movement_type -> 400
        assert client.get("/api/v1/inventory/movements/?movement_type=BOGUS").status_code == 400

        # Admin with explicit DENY on inventory.read is refused 403 on API-038, API-039, API-041
        AdminPermission.objects.create(
            account=admin,
            permission_code="inventory.read",
            effect=PermissionEffect.DENY,
            granted_by=super_admin,
        )
        client.force_authenticate(user=admin)
        assert client.get("/api/v1/inventory/").status_code == 403
        assert client.get(f"/api/v1/inventory/{product.sku}/").status_code == 403
        assert client.get("/api/v1/inventory/movements/").status_code == 403
