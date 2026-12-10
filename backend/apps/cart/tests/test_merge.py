"""Phase 5 tests: API-046 Guest-Cart Merge and PostgreSQL 16 Concurrency Hardening."""
from __future__ import annotations

import threading
from decimal import Decimal

import pytest
from django.db import connection, connections
from rest_framework.test import APIClient

from apps.accounts import auth_services
from apps.accounts.models import CustomerProfile, CustomerType
from apps.cart import services as cart_services
from apps.cart.models import CartItem
from apps.inventory.models import Inventory, StockMovement
from apps.localization.models import Language, ProductTranslation
from apps.products.models import Category, Product


def _register_and_client(email: str):
    res = auth_services.register_customer(
        email=email,
        password="StrongPassword123!",
        first_name="Merge",
        last_name="User",
        customer_type=CustomerType.INDIVIDUAL,
        phone="+201005554433",
    )
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.access_token}")
    return client, CustomerProfile.objects.get(account=res.account)


def _seed_product(sku: str, price: str, stock: int, is_active: bool = True) -> Product:
    cat = Category.objects.create(is_active=True)
    prod = Product.objects.create(
        sku=sku, category=cat, price=Decimal(price), currency="EGP", is_active=is_active
    )
    ProductTranslation.objects.create(product=prod, language_id="ar", name=f"منتج {sku}")
    ProductTranslation.objects.create(product=prod, language_id="en", name=f"Item {sku}")
    Inventory.objects.create(product=prod, quantity_on_hand=stock, quantity_reserved=0)
    return prod


@pytest.mark.django_db
class TestGuestCartMergeAPI:
    def test_merge_duplicates_capping_drops_empty_noop_and_zero_inventory_mutation(self):
        client, profile = _register_and_client("merge_full@toolhub.test")
        p_ok = _seed_product("HAZET-M/OK", "100.00", stock=5)
        p_cap = _seed_product("HAZET-M/CAP", "50.00", stock=4)
        p_oos = _seed_product("HAZET-M/OOS", "75.00", stock=0)
        p_inact = _seed_product("HAZET-M/INACT", "80.00", stock=10, is_active=False)

        # Pre-existing cart has 2 units of p_cap
        cart_services.add_item(profile=profile, sku=p_cap.sku, quantity=2)

        before_movements = StockMovement.objects.count()

        # Submit duplicates for p_ok (1 + 2 = 3 <= 5), p_cap (existing 2 + 5 = 7 -> capped to 4),
        # p_oos (dropped OUT_OF_STOCK), p_inact (dropped PRODUCT_INACTIVE), unknown id 999999 (dropped)
        resp = client.post(
            "/api/v1/cart/merge/?lang=en",
            {
                "items": [
                    {"product_id": p_ok.pk, "quantity": 1},
                    {"product_id": p_ok.pk, "quantity": 2},
                    {"product_id": p_cap.pk, "quantity": 5},
                    {"product_id": p_oos.pk, "quantity": 1},
                    {"product_id": p_inact.pk, "quantity": 1},
                    {"product_id": 999999, "quantity": 1},
                ]
            },
            format="json",
        )
        assert resp.status_code == 200
        body = resp.json()

        # Cart has p_ok (qty 3) and p_cap (qty 4) -> subtotal 3*100 + 4*50 = 500.00
        assert body["cart"]["line_count"] == 2
        assert body["cart"]["item_count"] == 7
        assert body["cart"]["subtotal"] == "500.00"

        # Capped report
        assert body["capped"] == [
            {"sku": "HAZET-M/CAP", "requested_quantity": 7, "merged_quantity": 4}
        ]

        # Dropped report (approved DM-45 Option A: {product_id, sku, reason})
        assert body["dropped"] == [
            {"product_id": p_oos.pk, "sku": "HAZET-M/OOS", "reason": "OUT_OF_STOCK"},
            {"product_id": p_inact.pk, "sku": "HAZET-M/INACT", "reason": "PRODUCT_INACTIVE"},
            {"product_id": 999999, "sku": None, "reason": "PRODUCT_NOT_FOUND"},
        ]

        # Zero inventory mutations
        assert StockMovement.objects.count() == before_movements

        # Empty merge is a harmless no-op with [] arrays (never null)
        r_empty = client.post("/api/v1/cart/merge/", {"items": []}, format="json")
        assert r_empty.status_code == 200
        assert r_empty.json()["dropped"] == []
        assert r_empty.json()["capped"] == []
        assert r_empty.json()["cart"]["item_count"] == 7

    def test_merge_rolls_back_atomically_on_mid_merge_failure(self, monkeypatch):
        _, profile = _register_and_client("merge_rb@toolhub.test")
        p1 = _seed_product("HAZET-MRB/1", "100.00", stock=5)
        p2 = _seed_product("HAZET-MRB/2", "100.00", stock=5)

        orig_create = CartItem.objects.create
        calls = {"n": 0}

        def _fail_second(*args, **kwargs):
            calls["n"] += 1
            if calls["n"] == 2:
                raise RuntimeError("simulated mid-merge failure")
            return orig_create(*args, **kwargs)

        monkeypatch.setattr(CartItem.objects, "create", _fail_second)

        with pytest.raises(RuntimeError, match="simulated mid-merge failure"):
            cart_services.merge_guest_cart(
                profile=profile,
                items=[
                    {"product_id": p1.pk, "quantity": 1},
                    {"product_id": p2.pk, "quantity": 1},
                ],
            )

        # Neither line was persisted (complete atomic rollback)
        assert CartItem.objects.filter(cart__customer=profile).count() == 0

    def test_repeated_non_empty_merge_is_additive_and_not_http_idempotent(self):
        """Demonstrate actual replay behavior under stateless DM-44 (no idempotency key)."""
        client, _ = _register_and_client("merge_replay@toolhub.test")
        prod = _seed_product("HAZET-RPL/1", "100.00", stock=10)
        before_movements = StockMovement.objects.count()

        # 1. First non-empty merge succeeds -> quantity = 2
        r1 = client.post(
            "/api/v1/cart/merge/",
            {"items": [{"product_id": prod.pk, "quantity": 2}]},
            format="json",
        )
        assert r1.status_code == 200
        assert r1.json()["cart"]["item_count"] == 2

        # 2. Replaying the exact same non-empty payload adds quantities again -> quantity = 4
        # (Stateless DM-44 cannot distinguish a network retry from a second legitimate merge.)
        r2 = client.post(
            "/api/v1/cart/merge/",
            {"items": [{"product_id": prod.pk, "quantity": 2}]},
            format="json",
        )
        assert r2.status_code == 200
        assert r2.json()["cart"]["item_count"] == 4

        # 3. Neither merge mutates inventory
        assert StockMovement.objects.count() == before_movements

        # 4. Empty merge (after browser clears localStorage per UC-AA-24 A3) is a harmless no-op
        r3 = client.post("/api/v1/cart/merge/", {"items": []}, format="json")
        assert r3.status_code == 200
        assert r3.json()["cart"]["item_count"] == 4
        assert r3.json()["dropped"] == []
        assert r3.json()["capped"] == []


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
class TestCartConcurrencyPG:
    def test_concurrent_add_item_same_sku_no_lost_updates(self):
        assert connection.vendor == "postgresql"
        Language.objects.get_or_create(
            code="ar", defaults={"name": "العربية", "is_default": True, "is_active": True}
        )
        _, profile = _register_and_client("conc_add@toolhub.test")
        prod = _seed_product("HAZET-CONC/1", "100.00", stock=50)

        barrier = threading.Barrier(2)
        errors: list[BaseException] = []

        def _worker():
            try:
                barrier.wait(timeout=10)
                cart_services.add_item(profile=profile, sku=prod.sku, quantity=3)
            except BaseException as exc:
                errors.append(exc)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=_worker)
        t2 = threading.Thread(target=_worker)
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        assert not errors, f"Unexpected thread errors: {errors!r}"
        items = list(CartItem.objects.filter(cart__customer=profile, product=prod))
        assert len(items) == 1
        assert items[0].quantity == 6  # 3 + 3, zero lost updates

    def test_concurrent_merge_respects_available_stock_cap_and_uniqueness(self):
        assert connection.vendor == "postgresql"
        Language.objects.get_or_create(
            code="ar", defaults={"name": "العربية", "is_default": True, "is_active": True}
        )
        _, profile = _register_and_client("conc_merge@toolhub.test")
        prod = _seed_product("HAZET-CONC/2", "100.00", stock=5)

        barrier = threading.Barrier(2)
        errors: list[BaseException] = []

        def _worker():
            try:
                barrier.wait(timeout=10)
                cart_services.merge_guest_cart(
                    profile=profile, items=[{"product_id": prod.pk, "quantity": 4}]
                )
            except BaseException as exc:
                errors.append(exc)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=_worker)
        t2 = threading.Thread(target=_worker)
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        assert not errors, f"Unexpected thread errors: {errors!r}"
        items = list(CartItem.objects.filter(cart__customer=profile, product=prod))
        assert len(items) == 1
        assert items[0].quantity == 5  # Capped at available_quantity=5
