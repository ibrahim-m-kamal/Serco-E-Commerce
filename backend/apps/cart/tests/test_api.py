"""Phase 4 tests: API-042 through API-045 (Permissions, Ownership, Strictness, Persistence)."""
from __future__ import annotations

from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts import auth_services
from apps.accounts.models import Account, AccountRole, AccountStatus, CustomerType
from apps.inventory.models import Inventory
from apps.localization.models import ProductTranslation
from apps.products.models import Category, Product


def _register_and_client(email: str, phone: str) -> tuple[APIClient, Account]:
    res = auth_services.register_customer(
        email=email,
        password="StrongPassword123!",
        first_name="Cust",
        last_name="User",
        customer_type=CustomerType.INDIVIDUAL,
        phone=phone,
    )
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.access_token}")
    return client, res.account


def _admin_client(email: str = "cart_adm@toolhub.test", *, is_superuser: bool = False) -> APIClient:
    acc = Account.objects.create_user(
        email=email,
        password="StrongPassword123!",
        role=AccountRole.ADMIN,
        status=AccountStatus.ACTIVE,
        is_staff=True,
        is_superuser=is_superuser,
        password_changed_at=timezone.now(),
    )
    res = auth_services.sign_in(email=acc.email, password="StrongPassword123!")
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.access_token}")
    return client


def _seed_product(sku: str, price: str = "120.00", stock: int = 8) -> Product:
    cat = Category.objects.create(is_active=True)
    prod = Product.objects.create(
        sku=sku, category=cat, price=Decimal(price), currency="EGP", is_active=True
    )
    ProductTranslation.objects.create(product=prod, language_id="ar", name=f"أداة {sku}")
    ProductTranslation.objects.create(product=prod, language_id="en", name=f"Tool {sku}")
    Inventory.objects.create(product=prod, quantity_on_hand=stock, quantity_reserved=0)
    return prod


@pytest.mark.django_db
class TestCartAPI:
    def test_permissions_guest_401_and_admin_403(self):
        guest = APIClient()
        admin = _admin_client("cart_adm@toolhub.test", is_superuser=False)
        super_admin = _admin_client("cart_sa@toolhub.test", is_superuser=True)

        for method, url, body in [
            ("get", "/api/v1/cart/", None),
            ("post", "/api/v1/cart/items/", {"sku": "X", "quantity": 1}),
            ("post", "/api/v1/cart/merge/", {"items": []}),
        ]:
            assert getattr(guest, method)(url, body, format="json").status_code == 401
            assert getattr(admin, method)(url, body, format="json").status_code == 403
            assert getattr(super_admin, method)(url, body, format="json").status_code == 403

    def test_full_cart_crud_strict_fields_ownership_and_session_persistence(self):
        c1, acc1 = _register_and_client("c1_api@toolhub.test", "+201009998871")
        c2, _ = _register_and_client("c2_api@toolhub.test", "+201009998872")
        p1 = _seed_product("HAZET-API/1", price="100.00", stock=10)

        # Reject unknown/client-supplied price field and invalid quantities (0, -1, True)
        assert c1.post(
            "/api/v1/cart/items/", {"sku": p1.sku, "quantity": 1, "unit_price": "1.00"}, format="json"
        ).status_code == 400
        for bad_qty in (0, -2, True):
            assert c1.post(
                "/api/v1/cart/items/", {"sku": p1.sku, "quantity": bad_qty}, format="json"
            ).status_code == 400

        # API-043: POST add -> 201 DM-40
        r_add = c1.post("/api/v1/cart/items/?lang=en", {"sku": p1.sku, "quantity": 2}, format="json")
        assert r_add.status_code == 201
        body = r_add.json()
        assert body["line_count"] == 1
        assert body["item_count"] == 2
        assert body["subtotal"] == "200.00"
        assert body["currency"] == "EGP"
        line_id = body["lines"][0]["id"]
        assert body["lines"][0]["name"] == f"Tool {p1.sku}"
        assert body["lines"][0]["is_available"] is True

        # Cross-customer PATCH/DELETE -> 404 NOT_FOUND
        assert c2.patch(f"/api/v1/cart/items/{line_id}/", {"quantity": 5}, format="json").status_code == 404
        assert c2.delete(f"/api/v1/cart/items/{line_id}/").status_code == 404

        # API-044: PATCH update -> 200 DM-40
        r_upd = c1.patch(f"/api/v1/cart/items/{line_id}/", {"quantity": 4}, format="json")
        assert r_upd.status_code == 200
        assert r_upd.json()["item_count"] == 4
        assert r_upd.json()["subtotal"] == "400.00"

        # Cart persists across a brand new sign-in session (D-59)
        login2 = auth_services.sign_in(email=acc1.email, password="StrongPassword123!")
        c1_device2 = APIClient()
        c1_device2.credentials(HTTP_AUTHORIZATION=f"Bearer {login2.access_token}")
        r_get = c1_device2.get("/api/v1/cart/")
        assert r_get.status_code == 200
        assert r_get.json()["item_count"] == 4

        # Deactivating product keeps line visible with is_available=False, blocks PATCH with 409
        p1.is_active = False
        p1.save(update_fields=["is_active"])
        r_inact_get = c1.get("/api/v1/cart/")
        assert r_inact_get.status_code == 200
        assert r_inact_get.json()["lines"][0]["is_available"] is False
        r_inact_patch = c1.patch(f"/api/v1/cart/items/{line_id}/", {"quantity": 2}, format="json")
        assert r_inact_patch.status_code == 409
        assert r_inact_patch.json()["error"]["code"] == "PRODUCT_INACTIVE"

        # API-045: DELETE returns 200 (AQ-08, NOT 204) with full recomputed empty DM-40
        r_del = c1.delete(f"/api/v1/cart/items/{line_id}/")
        assert r_del.status_code == 200
        del_body = r_del.json()
        assert del_body["lines"] == []
        assert del_body["line_count"] == 0
        assert del_body["item_count"] == 0
        assert del_body["subtotal"] == "0.00"


    def test_get_cart_query_count_no_n_plus_1(self, django_assert_num_queries):
        """GET /api/v1/cart/ must prefetch items, products, inventory, and translations (no N+1)."""
        client, _ = _register_and_client("n1_cart@toolhub.test", "+201009998879")
        for i in range(5):
            p = _seed_product(f"HAZET-CART-N1/{i}", price="100.00", stock=10)
            assert client.post(
                "/api/v1/cart/items/", {"sku": p.sku, "quantity": 1}, format="json"
            ).status_code == 201

        # Constant 8 queries independent of the 5 cart lines (zero N+1):
        # 1. Account, 2. Session, 3. CustomerProfile, 4. ensure_cart,
        # 5. Cart, 6. items+product+inventory, 7. product__translations, 8. StoreSetting
        with django_assert_num_queries(8):
            resp = client.get("/api/v1/cart/?lang=en")
        assert resp.status_code == 200
        assert resp.json()["line_count"] == 5
