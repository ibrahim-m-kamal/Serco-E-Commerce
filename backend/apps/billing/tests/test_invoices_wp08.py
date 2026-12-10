"""WP-08 Billing & AD-24 On-Demand Bilingual Invoice PDF Tests."""
from __future__ import annotations

from decimal import Decimal

import pytest
from django.db import transaction
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts import auth_services
from apps.accounts.models import Account, AccountRole, AccountStatus, CustomerProfile, CustomerType
from apps.billing.models import Invoice
from apps.billing.pdf_renderer import AMIRI_BOLD, AMIRI_REGULAR, FONTS_DIR, LRI, PDI, isolate_ltr, render_invoice_pdf
from apps.cart import services as cart_services
from apps.inventory.models import Inventory
from apps.localization.models import Language, ProductTranslation
from apps.orders import services as order_services
from apps.products.models import Category, Product


def _setup_confirmed_invoice():
    Language.objects.get_or_create(
        code="ar", defaults={"name": "العربية", "is_default": True, "is_active": True}
    )
    Language.objects.get_or_create(
        code="en", defaults={"name": "English", "is_default": False, "is_active": True}
    )
    res = auth_services.register_customer(
        email="inv_buyer@toolhub.test",
        password="StrongPassword123!",
        first_name="Inv",
        last_name="Buyer",
        customer_type=CustomerType.INDIVIDUAL,
        phone="+201033330001",
    )
    cust_client = APIClient()
    cust_client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.access_token}")
    profile = CustomerProfile.objects.get(account=res.account)

    adm = Account.objects.create_user(
        email="inv_adm@toolhub.test",
        password="StrongPassword123!",
        role=AccountRole.ADMIN,
        status=AccountStatus.ACTIVE,
        is_staff=True,
        password_changed_at=timezone.now(),
    )
    adm_res = auth_services.sign_in(email=adm.email, password="StrongPassword123!")
    adm_client = APIClient()
    adm_client.credentials(HTTP_AUTHORIZATION=f"Bearer {adm_res.access_token}")

    cat = Category.objects.create(is_active=True)
    prod = Product.objects.create(
        sku="HAZET-600N/10", category=cat, price=Decimal("150.00"), currency="EGP", is_active=True
    )
    ProductTranslation.objects.create(product=prod, language_id="ar", name="مفتاح ربط هازت 10 مم")
    ProductTranslation.objects.create(product=prod, language_id="en", name="HAZET Combination Wrench 10mm")
    Inventory.objects.create(product=prod, quantity_on_hand=10, quantity_reserved=0)

    cart_services.add_item(profile=profile, sku=prod.sku, quantity=2)
    order = order_services.place_order(
        profile=profile,
        delivery={
            "recipient_name": "أحمد علي",
            "phone": "+201033330001",
            "line1": "15 شارع التحرير",
            "city": "القاهرة",
            "governorate": "القاهرة",
            "country": "Egypt",
        },
    )
    _, invoice = order_services.confirm_order(order_number=order.order_number, actor=adm)
    return cust_client, adm_client, invoice


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
class TestInvoicesAndAD24PDF:
    def test_bundled_amiri_fonts_and_ofl_license_exist(self):
        assert AMIRI_REGULAR.is_file()
        assert AMIRI_BOLD.is_file()
        assert (FONTS_DIR / "OFL.txt").is_file()
        assert isolate_ltr("TH-INV-2026-000001") == f"{LRI}TH-INV-2026-000001{PDI}"

    def test_invoice_apis_and_bilingual_pdf_rendering_outside_tx(self):
        cust_client, adm_client, invoice = _setup_confirmed_invoice()
        inv_num = invoice.invoice_number

        # API-061 list & API-062 detail
        r_list = cust_client.get("/api/v1/invoices/")
        assert r_list.status_code == 200
        assert [r["invoice_number"] for r in r_list.json()["results"]] == [inv_num]

        r_det = cust_client.get(f"/api/v1/invoices/{inv_num}/?lang=en")
        assert r_det.status_code == 200
        assert r_det.json()["total"] == "342.00"
        assert r_det.json()["lines"][0]["name"] == "HAZET Combination Wrench 10mm"

        # API-063 Arabic & English PDFs
        for lang in ("ar", "en"):
            r_pdf = cust_client.get(f"/api/v1/invoices/{inv_num}/pdf/?lang={lang}")
            assert r_pdf.status_code == 200
            assert r_pdf["Content-Type"] == "application/pdf"
            assert r_pdf["Content-Language"] == lang
            assert r_pdf.content.startswith(b"%PDF-")
            assert len(r_pdf.content) > 2000

        # Admin can also read
        assert adm_client.get(f"/api/v1/invoices/{inv_num}/").status_code == 200

        # AD-24 enforcement: rendering inside transaction.atomic() is refused
        loaded = Invoice.objects.select_related("sales_order").prefetch_related("items").get(pk=invoice.pk)
        with pytest.raises(RuntimeError, match="AD-24 violation"):
            with transaction.atomic():
                render_invoice_pdf(loaded, lang="ar")
