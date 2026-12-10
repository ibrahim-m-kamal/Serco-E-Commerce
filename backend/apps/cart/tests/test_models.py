"""Phase 1 tests: Cart & CartItem PostgreSQL constraints and schema invariants."""
from __future__ import annotations

from decimal import Decimal

import pytest
from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.accounts.models import Account, AccountRole, AccountStatus, CustomerProfile
from apps.cart.models import Cart, CartItem
from apps.products.models import Category, Product


def _make_profile(email: str = "cartmodel@toolhub.test") -> CustomerProfile:
    acc = Account.objects.create_user(
        email=email,
        password="StrongPassword123!",
        role=AccountRole.CUSTOMER,
        status=AccountStatus.ACTIVE,
        password_changed_at=timezone.now(),
    )
    return CustomerProfile.objects.create(account=acc, preferred_language_id="ar")


def _make_product(sku: str = "HAZET-CART/1") -> Product:
    cat = Category.objects.create(is_active=True)
    return Product.objects.create(
        sku=sku, category=cat, price=Decimal("100.00"), currency="EGP", is_active=True
    )


@pytest.mark.django_db
class TestCartModelsPG:
    def test_schema_contains_no_price_or_session_columns(self):
        cart_cols = {f.name for f in Cart._meta.fields}
        item_cols = {f.name for f in CartItem._meta.fields}
        assert cart_cols == {"id", "customer", "created_at", "updated_at"}
        assert item_cols == {"id", "cart", "product", "quantity", "created_at", "updated_at"}

    def test_unique_cart_per_customer_enforced_by_postgres(self):
        profile = _make_profile("uq_cart@toolhub.test")
        Cart.objects.create(customer=profile)
        with pytest.raises(IntegrityError):
            with transaction.atomic():
                Cart.objects.create(customer=profile)

    def test_unique_cart_product_and_positive_quantity_enforced_by_postgres(self):
        profile = _make_profile("uq_item@toolhub.test")
        cart = Cart.objects.create(customer=profile)
        prod = _make_product("HAZET-CART/2")

        # quantity <= 0 rejected by ck_cart_item_quantity
        for bad_qty in (0, -3):
            with pytest.raises(IntegrityError):
                with transaction.atomic():
                    CartItem.objects.create(cart=cart, product=prod, quantity=bad_qty)

        # duplicate (cart, product) rejected by uq_cart_item_cart_product
        CartItem.objects.create(cart=cart, product=prod, quantity=2)
        with pytest.raises(IntegrityError):
            with transaction.atomic():
                CartItem.objects.create(cart=cart, product=prod, quantity=1)
