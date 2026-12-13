"""WP-F05-5 Task 4.6: Root-cause USD currency policy & historical EGP compatibility tests."""
from __future__ import annotations

from datetime import timedelta
from decimal import Decimal

from django.db import transaction
from django.test import TestCase
from django.utils import timezone

from apps.accounts.models import Account, AccountRole, AccountStatus, CustomerProfile, CustomerType
from apps.cart.models import Cart, CartItem
from apps.inventory.models import Inventory
from apps.orders.models import SalesOrder
from apps.orders.services import place_order, place_order_from_quotation
from apps.products.models import Category, Product
from apps.products.services import create_product, update_product
from apps.quotations.models import Quotation, QuotationItem, QuotationStatus
from apps.quotations.services import create_rfq
from apps.store_settings.models import StoreSetting
from common.exceptions import ToolHubDomainError


class USDCurrencyPolicyTests(TestCase):
    """Prove USD is enforced on all new creations while historical EGP records stay intact."""

    def setUp(self) -> None:
        self.admin = Account.objects.create_user(
            email="usd-admin@serco.eg",
            password="StrongPassword123!",
            first_name="USD",
            last_name="Admin",
            role=AccountRole.ADMIN,
            is_staff=True,
            is_superuser=True,
            status=AccountStatus.ACTIVE,
        )
        self.customer = Account.objects.create_user(
            email="usd-buyer@serco.eg",
            password="StrongPassword123!",
            first_name="USD",
            last_name="Buyer",
            role=AccountRole.CUSTOMER,
            status=AccountStatus.ACTIVE,
        )
        self.profile = CustomerProfile.objects.create(
            account=self.customer,
            customer_type=CustomerType.BUSINESS,
            company_name="USD Test Corp",
            tax_registration_number="123-456-789",
            commercial_register_number="CR-12345",
            contact_person_name="USD Contact",
            contact_person_phone="+201000000001",
            contact_person_email="contact@usdcorp.eg",
            approval_status="APPROVED",
            reviewed_at=timezone.now(),
            reviewed_by=self.admin,
        )
        self.category = Category.objects.create(is_active=True)

        # Create one USD product and one historical EGP product
        self.usd_product = Product.objects.create(
            category=self.category,
            sku="USD-DRILL-001",
            price=Decimal("100.00"),
            currency="USD",
            is_active=True,
        )
        Inventory.objects.create(product=self.usd_product, quantity_on_hand=10, quantity_reserved=0)

        self.egp_product = Product.objects.create(
            category=self.category,
            sku="EGP-LEGACY-001",
            price=Decimal("500.00"),
            currency="EGP",
            is_active=True,
        )
        Inventory.objects.create(product=self.egp_product, quantity_on_hand=10, quantity_reserved=0)

    def test_store_setting_migration_sets_usd(self) -> None:
        setting = StoreSetting.objects.first()
        assert setting is not None
        self.assertEqual(setting.currency, "USD")

    def test_product_creation_enforces_usd_and_preserves_legacy_egp_on_update(self) -> None:
        # Even if StoreSetting is stale EGP, new product defaults to USD
        StoreSetting.objects.all().update(currency="EGP")
        created = create_product(
            actor=self.admin,
            category_id=self.category.pk,
            sku="USD-NEW-001",
            price=Decimal("45.00"),
            translations=[{"language_code": "en", "name": "New Drill"}, {"language_code": "ar", "name": "شنيور جديد"}],
        )
        self.assertEqual(created.currency, "USD")

        # Client-supplied EGP on new product is rejected
        with self.assertRaises(ToolHubDomainError) as ctx:
            create_product(
                actor=self.admin,
                category_id=self.category.pk,
                sku="EGP-NEW-BAD",
                price=Decimal("45.00"),
                currency="EGP",
                translations=[{"language_code": "en", "name": "Bad"}, {"language_code": "ar", "name": "خطأ"}],
            )
        self.assertEqual(ctx.exception.error_code, "VALIDATION_ERROR")

        # Existing EGP product cannot be silently relabeled to USD
        with self.assertRaises(ToolHubDomainError) as ctx_upd:
            update_product(
                actor=self.admin,
                sku=self.egp_product.sku,
                currency="USD",
            )
        self.assertEqual(ctx_upd.exception.error_code, "VALIDATION_ERROR")
        self.egp_product.refresh_from_db()
        self.assertEqual(self.egp_product.currency, "EGP")
        self.assertEqual(self.egp_product.price, Decimal("500.00"))

    def test_cart_checkout_enforces_usd_and_rejects_egp_and_mixed_carts_atomically(self) -> None:
        StoreSetting.objects.all().update(currency="EGP")
        cart = Cart.objects.create(customer=self.profile)
        shipping = {
            "recipient_name": "USD Buyer",
            "phone": "+201000000001",
            "line1": "123 St",
            "city": "Cairo",
            "governorate": "Cairo",
        }

        # Mixed USD + EGP cart rejected atomically with zero Order or stock mutation
        CartItem.objects.create(cart=cart, product=self.usd_product, quantity=1)
        CartItem.objects.create(cart=cart, product=self.egp_product, quantity=1)
        with self.assertRaises(ToolHubDomainError) as ctx_mix:
            place_order(
                profile=self.profile,
                delivery=shipping,
            )
        self.assertEqual(ctx_mix.exception.error_code, "VALIDATION_ERROR")
        self.assertEqual(SalesOrder.objects.count(), 0)
        self.assertEqual(Inventory.objects.get(product=self.usd_product).quantity_reserved, 0)
        self.assertEqual(Inventory.objects.get(product=self.egp_product).quantity_reserved, 0)

        # Pure USD cart succeeds with currency=USD even when StoreSetting is stale EGP
        CartItem.objects.filter(cart=cart, product=self.egp_product).delete()
        order = place_order(
            profile=self.profile,
            delivery=shipping,
        )
        self.assertEqual(order.currency, "USD")

    def test_quotation_enforces_usd_and_rejects_egp_products(self) -> None:
        StoreSetting.objects.all().update(currency="EGP")

        # EGP product line rejected
        with self.assertRaises(ToolHubDomainError) as ctx_q:
            create_rfq(
                profile=self.profile,
                lines=[{"sku": self.egp_product.sku, "requested_quantity": 2}],
            )
        self.assertEqual(ctx_q.exception.error_code, "VALIDATION_ERROR")
        self.assertEqual(Quotation.objects.count(), 0)

        # USD product line creates USD quotation despite stale EGP StoreSetting
        q = create_rfq(
            profile=self.profile,
            lines=[{"sku": self.usd_product.sku, "requested_quantity": 2}],
        )
        self.assertEqual(q.currency, "USD")

    def test_quotation_conversion_preserves_usd_and_legacy_egp_without_reinterpretation(self) -> None:
        now = timezone.now()

        # 1. New USD Quotation -> USD SalesOrder
        q_usd = Quotation.objects.create(
            quotation_number="TH-QUO-2026-990001",
            customer=self.profile,
            status=QuotationStatus.QUOTED,
            currency="USD",
            quoted_subtotal=Decimal("190.00"),
            vat_rate=Decimal("0.0000"),
            quoted_vat_amount=Decimal("0.00"),
            quoted_total=Decimal("190.00"),
            submitted_at=now,
            responded_at=now,
            responded_by=self.admin,
            valid_until=(now + timedelta(days=7)).date(),
        )
        QuotationItem.objects.create(
            quotation=q_usd,
            product=self.usd_product,
            sku_snapshot=self.usd_product.sku,
            name_en_snapshot="USD Drill",
            name_ar_snapshot="شنيور",
            requested_quantity=2,
            quoted_unit_price=Decimal("95.00"),
        )
        with transaction.atomic():
            order_usd = place_order_from_quotation(
                quotation=q_usd,
                actor=self.customer,
            )
        self.assertEqual(order_usd.currency, "USD")
        self.assertEqual(order_usd.subtotal, Decimal("190.00"))

        # 2. Historical EGP Quotation -> EGP SalesOrder (never silently reinterpreted as USD)
        q_egp = Quotation.objects.create(
            quotation_number="TH-QUO-2026-990002",
            customer=self.profile,
            status=QuotationStatus.QUOTED,
            currency="EGP",
            quoted_subtotal=Decimal("500.00"),
            vat_rate=Decimal("0.0000"),
            quoted_vat_amount=Decimal("0.00"),
            quoted_total=Decimal("500.00"),
            submitted_at=now,
            responded_at=now,
            responded_by=self.admin,
            valid_until=(now + timedelta(days=7)).date(),
        )
        QuotationItem.objects.create(
            quotation=q_egp,
            product=self.egp_product,
            sku_snapshot=self.egp_product.sku,
            name_en_snapshot="Legacy EGP Item",
            name_ar_snapshot="منتج قديم",
            requested_quantity=1,
            quoted_unit_price=Decimal("500.00"),
        )
        with transaction.atomic():
            order_egp = place_order_from_quotation(
                quotation=q_egp,
                actor=self.customer,
            )
        self.assertEqual(order_egp.currency, "EGP")
        self.assertEqual(order_egp.subtotal, Decimal("500.00"))
