"""Phase 2 & 3 tests: Cart services, live pricing, clear() tx participation, and registration integration."""
from __future__ import annotations

from decimal import Decimal

import pytest
from django.db import transaction

from apps.accounts import auth_services
from apps.accounts.models import Account, CustomerProfile, CustomerType
from apps.cart import services as cart_services
from apps.cart.models import Cart, CartItem
from apps.cart.selectors import build_cart_payload
from apps.inventory.models import Inventory
from apps.localization.models import ProductTranslation
from apps.products.models import Category, Product
from common.exceptions import ToolHubDomainError


def _seed_product(sku: str, price: str = "150.00", stock: int = 10, is_active: bool = True) -> Product:
    cat = Category.objects.create(is_active=True)
    prod = Product.objects.create(
        sku=sku, category=cat, price=Decimal(price), currency="EGP", is_active=is_active
    )
    ProductTranslation.objects.create(product=prod, language_id="ar", name=f"منتج {sku}")
    ProductTranslation.objects.create(product=prod, language_id="en", name=f"Product {sku}")
    Inventory.objects.create(product=prod, quantity_on_hand=stock, quantity_reserved=0)
    return prod


@pytest.mark.django_db
class TestCartServicesAndRegistration:
    def test_registration_creates_cart_atomically_for_individual_and_business(self):
        res_ind = auth_services.register_customer(
            email="ind_cart@toolhub.test",
            password="StrongPassword123!",
            first_name="Ali",
            last_name="Hassan",
            customer_type=CustomerType.INDIVIDUAL,
            phone="+201001112233",
        )
        profile_ind = CustomerProfile.objects.get(account=res_ind.account)
        assert Cart.objects.filter(customer=profile_ind).count() == 1
        # Repeated ensure_cart is idempotent
        c1 = cart_services.ensure_cart(profile_ind)
        c2 = cart_services.ensure_cart(profile_ind)
        assert c1.pk == c2.pk

        res_biz = auth_services.register_customer(
            email="biz_cart@toolhub.test",
            password="StrongPassword123!",
            first_name="Omar",
            last_name="Saeed",
            customer_type=CustomerType.BUSINESS,
            phone="+201001112244",
            company_name="Serco Tools LLC",
            tax_registration_number="123-456-789",
            commercial_register_number="CR-9999",
            contact_person_name="Omar Saeed",
            contact_person_phone="+201001112244",
        )
        profile_biz = CustomerProfile.objects.get(account=res_biz.account)
        assert Cart.objects.filter(customer=profile_biz).count() == 1

    def test_registration_rolls_back_completely_when_cart_creation_fails(self, monkeypatch):
        def _boom(profile):
            raise RuntimeError("simulated cart db failure")

        monkeypatch.setattr("apps.cart.services.ensure_cart", _boom)

        with pytest.raises(RuntimeError, match="simulated cart db failure"):
            auth_services.register_customer(
                email="rollback_cart@toolhub.test",
                password="StrongPassword123!",
                first_name="Fail",
                last_name="User",
                customer_type=CustomerType.INDIVIDUAL,
                phone="+201001112255",
            )

        assert not Account.objects.filter(email="rollback_cart@toolhub.test").exists()
        assert not CustomerProfile.objects.filter(account__email="rollback_cart@toolhub.test").exists()

    def test_add_increment_live_price_and_clear_participates_in_caller_transaction(self):
        res = auth_services.register_customer(
            email="svc_cart@toolhub.test",
            password="StrongPassword123!",
            first_name="Nour",
            last_name="Ali",
            customer_type=CustomerType.INDIVIDUAL,
            phone="+201001112266",
        )
        profile = CustomerProfile.objects.get(account=res.account)
        p1 = _seed_product("HAZET-SVC/1", price="200.00", stock=5)
        p_inact = _seed_product("HAZET-SVC/INACT", price="100.00", stock=5, is_active=False)

        # Inactive product rejected with PRODUCT_INACTIVE
        with pytest.raises(ToolHubDomainError) as exc_info:
            cart_services.add_item(profile=profile, sku=p_inact.sku, quantity=1)
        assert exc_info.value.error_code == "PRODUCT_INACTIVE"

        # Add + increment
        cart_services.add_item(profile=profile, sku=p1.sku, quantity=2)
        cart = cart_services.add_item(profile=profile, sku=p1.sku, quantity=3)
        payload = build_cart_payload(cart, lang="en")
        assert payload["line_count"] == 1
        assert payload["item_count"] == 5
        assert payload["subtotal"] == "1000.00"

        # Price change reflects immediately on read
        p1.price = Decimal("250.50")
        p1.save(update_fields=["price"])
        payload2 = build_cart_payload(cart_services.get_cart(profile), lang="en")
        assert payload2["lines"][0]["unit_price"] == "250.50"
        assert payload2["subtotal"] == "1252.50"

        # clear() participates in caller's transaction: rolling back caller restores items
        with pytest.raises(RuntimeError):
            with transaction.atomic():
                cart_services.clear(profile)
                assert CartItem.objects.filter(cart__customer=profile).count() == 0
                raise RuntimeError("abort checkout")
        assert CartItem.objects.filter(cart__customer=profile).count() == 1

        # Committing clear() empties cart
        with transaction.atomic():
            cart_services.clear(profile)
        assert CartItem.objects.filter(cart__customer=profile).count() == 0
