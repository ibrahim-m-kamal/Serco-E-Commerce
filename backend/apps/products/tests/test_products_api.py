"""Phase 2 & 3 tests: API-031..034 Products Read, Search (pg_trgm), Create & Update."""
from __future__ import annotations

from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts import auth_services
from apps.accounts.models import Account, AccountRole, AccountStatus, AuditLog
from apps.localization.models import CategoryTranslation, ProductTranslation
from apps.products.models import Category, Product


def _auth_client(account: Account) -> APIClient:
    client = APIClient()
    res = auth_services.sign_in(email=account.email, password="StrongPassword123!")
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.access_token}")
    return client


def _make_admin(email: str = "prodadmin@toolhub.test") -> Account:
    return Account.objects.create_user(
        email=email,
        password="StrongPassword123!",
        role=AccountRole.ADMIN,
        status=AccountStatus.ACTIVE,
        is_staff=True,
        password_changed_at=timezone.now(),
    )


def _make_customer(email: str = "prodcust@toolhub.test") -> Account:
    return Account.objects.create_user(
        email=email,
        password="StrongPassword123!",
        role=AccountRole.CUSTOMER,
        status=AccountStatus.ACTIVE,
        password_changed_at=timezone.now(),
    )


def _seed_category() -> Category:
    cat = Category.objects.create(is_active=True)
    CategoryTranslation.objects.create(category=cat, language_id="ar", name="مفاتيح ربط")
    CategoryTranslation.objects.create(category=cat, language_id="en", name="Wrenches")
    return cat


@pytest.mark.django_db
class TestProductsReadAPI:
    def test_role_based_field_omission_and_visibility(self):
        cat = _seed_category()
        active_prod = Product.objects.create(
            sku="HAZET-600N/10",
            category=cat,
            price=Decimal("1250.50"),
            currency="EGP",
            is_active=True,
        )
        ProductTranslation.objects.create(
            product=active_prod, language_id="ar", name="مفتاح ربط 10 مم", description="وصف تفصيلي"
        )
        ProductTranslation.objects.create(
            product=active_prod, language_id="en", name="Combination Wrench 10mm", description="Full description"
        )
        inactive_prod = Product.objects.create(
            sku="HAZET-999/INACTIVE",
            category=cat,
            price=Decimal("500.00"),
            currency="EGP",
            is_active=False,
        )
        ProductTranslation.objects.create(
            product=inactive_prod, language_id="ar", name="منتج غير نشط"
        )

        guest = APIClient()
        customer = _auth_client(_make_customer())
        admin = _auth_client(_make_admin())

        # Guest list: only active, NO price/currency/available_quantity/is_active keys
        r_guest = guest.get("/api/v1/products/?lang=en")
        assert r_guest.status_code == 200
        rows = r_guest.json()["results"]
        assert len(rows) == 1
        row = rows[0]
        assert row["sku"] == "HAZET-600N/10"
        assert row["name"] == "Combination Wrench 10mm"
        assert row["availability"] == "OUT_OF_STOCK"
        for forbidden in ("price", "currency", "available_quantity", "is_active"):
            assert forbidden not in row

        # Guest detail with slash in SKU: same field omission; inactive -> 404
        r_guest_det = guest.get("/api/v1/products/HAZET-600N/10/?lang=en")
        assert r_guest_det.status_code == 200
        det = r_guest_det.json()
        assert det["description"] == "Full description"
        for forbidden in ("price", "currency", "available_quantity", "is_active", "translations", "created_at", "updated_at"):
            assert forbidden not in det
        assert guest.get("/api/v1/products/HAZET-999/INACTIVE/").status_code == 404

        # Customer detail: gets price/currency/available_quantity, NOT admin fields, inactive -> 404
        r_cust = customer.get("/api/v1/products/HAZET-600N/10/?lang=en")
        assert r_cust.status_code == 200
        cdet = r_cust.json()
        assert cdet["price"] == "1250.50"
        assert cdet["currency"] == "EGP"
        assert cdet["available_quantity"] == 0
        for forbidden in ("is_active", "translations", "created_at", "updated_at"):
            assert forbidden not in cdet
        assert customer.get("/api/v1/products/HAZET-999/INACTIVE/").status_code == 404

        # Admin detail: sees inactive product + admin-only fields
        r_adm = admin.get("/api/v1/products/HAZET-999/INACTIVE/")
        assert r_adm.status_code == 200
        adet = r_adm.json()
        assert adet["is_active"] is False
        assert "translations" in adet and "created_at" in adet and "updated_at" in adet

    def test_search_pg_trgm_filters_and_ordering(self):
        cat = _seed_category()
        p1 = Product.objects.create(sku="HAZET-880/1", category=cat, price=Decimal("300.00"), currency="EGP")
        ProductTranslation.objects.create(product=p1, language_id="ar", name="مفك براغي")
        ProductTranslation.objects.create(product=p1, language_id="en", name="Torque Screwdriver")

        p2 = Product.objects.create(sku="HAZET-880/2", category=cat, price=Decimal("900.00"), currency="EGP")
        ProductTranslation.objects.create(product=p2, language_id="ar", name="طقم لقم")
        ProductTranslation.objects.create(product=p2, language_id="en", name="Socket Set")

        guest = APIClient()

        # Search < 3 chars -> 400 VALIDATION_ERROR
        r_short = guest.get("/api/v1/products/?search=ab")
        assert r_short.status_code == 400
        assert r_short.json()["error"]["code"] == "VALIDATION_ERROR"

        # Arabic search
        r_ar = guest.get("/api/v1/products/?search=براغي")
        assert r_ar.status_code == 200
        assert [r["sku"] for r in r_ar.json()["results"]] == ["HAZET-880/1"]

        # English search
        r_en = guest.get("/api/v1/products/?search=Socket&lang=en")
        assert r_en.status_code == 200
        assert [r["sku"] for r in r_en.json()["results"]] == ["HAZET-880/2"]

        # Ordering by -price
        r_ord = guest.get("/api/v1/products/?ordering=-price")
        assert r_ord.status_code == 200
        assert [r["sku"] for r in r_ord.json()["results"]] == ["HAZET-880/2", "HAZET-880/1"]

        # Invalid ordering -> 400
        assert guest.get("/api/v1/products/?ordering=invalid").status_code == 400


@pytest.mark.django_db
class TestProductsWriteAPI:
    def test_create_and_update_product_contract_and_audit(self):
        cat = _seed_category()
        admin = _auth_client(_make_admin())

        # Reject quantity_on_hand (unknown field) -> 400
        r_qty = admin.post(
            "/api/v1/products/",
            {
                "sku": "HAZET-100/1",
                "category_id": cat.pk,
                "price": "250.00",
                "quantity_on_hand": 10,
                "translations": [{"language_code": "ar", "name": "أداة"}],
            },
            format="json",
        )
        assert r_qty.status_code == 400
        assert r_qty.json()["error"]["code"] == "VALIDATION_ERROR"

        # Missing default language when is_active=True -> 409 TRANSLATION_REQUIRED
        r_no_def = admin.post(
            "/api/v1/products/",
            {
                "sku": "HAZET-100/1",
                "category_id": cat.pk,
                "price": "250.00",
                "is_active": True,
                "translations": [{"language_code": "en", "name": "Only EN"}],
            },
            format="json",
        )
        assert r_no_def.status_code == 409
        assert r_no_def.json()["error"]["code"] == "TRANSLATION_REQUIRED"

        # Valid create -> 201 + PRODUCT_CREATED audit + default currency EGP
        r_create = admin.post(
            "/api/v1/products/?lang=en",
            {
                "sku": "HAZET-100/1",
                "category_id": cat.pk,
                "price": "250.00",
                "translations": [
                    {"language_code": "ar", "name": "مفتاح هازت"},
                    {"language_code": "en", "name": "HAZET Key", "description": "Heavy duty"},
                ],
            },
            format="json",
        )
        assert r_create.status_code == 201
        created = r_create.json()
        assert created["sku"] == "HAZET-100/1"
        assert created["currency"] == "EGP"
        assert created["price"] == "250.00"
        assert AuditLog.objects.filter(
            action="PRODUCT_CREATED", target_type="PRODUCT", target_id=str(created["id"]), outcome="SUCCESS"
        ).exists()

        # Duplicate SKU -> 409 SKU_ALREADY_EXISTS
        r_dup = admin.post(
            "/api/v1/products/",
            {
                "sku": "HAZET-100/1",
                "category_id": cat.pk,
                "price": "250.00",
                "translations": [{"language_code": "ar", "name": "مكرر"}],
            },
            format="json",
        )
        assert r_dup.status_code == 409
        assert r_dup.json()["error"]["code"] == "SKU_ALREADY_EXISTS"

        # PATCH immutable sku -> 400 VALIDATION_ERROR
        r_sku = admin.patch("/api/v1/products/HAZET-100/1/", {"sku": "NEW-SKU"}, format="json")
        assert r_sku.status_code == 400
        assert r_sku.json()["error"]["code"] == "VALIDATION_ERROR"

        # Valid PATCH price + translation upsert + PRODUCT_UPDATED audit
        r_upd = admin.patch(
            "/api/v1/products/HAZET-100/1/?lang=en",
            {
                "price": "299.95",
                "translations": [{"language_code": "en", "name": "HAZET Key Pro"}],
            },
            format="json",
        )
        assert r_upd.status_code == 200
        assert r_upd.json()["price"] == "299.95"
        assert r_upd.json()["name"] == "HAZET Key Pro"
        assert AuditLog.objects.filter(
            action="PRODUCT_UPDATED", target_type="PRODUCT", target_id=str(created["id"]), outcome="SUCCESS"
        ).exists()


    def test_inactive_product_filter_permissions_and_query_count_no_n_plus_1(
        self, django_assert_num_queries
    ):
        """F-3: API-031 ?is_active=false -> 403 for guest/customer, 200 for admin; constant queries."""
        cat = _seed_category()
        for i in range(5):
            p = Product.objects.create(
                sku=f"HAZET-N1/{i}", category=cat, price=Decimal("100.00"), currency="EGP", is_active=True
            )
            ProductTranslation.objects.create(product=p, language_id="ar", name=f"منتج {i}")
            ProductTranslation.objects.create(product=p, language_id="en", name=f"Product {i}")
        inactive_p = Product.objects.create(
            sku="HAZET-INACT/0", category=cat, price=Decimal("50.00"), currency="EGP", is_active=False
        )
        ProductTranslation.objects.create(product=inactive_p, language_id="ar", name="مخفي")

        guest = APIClient()
        customer = _auth_client(_make_customer("f3cust@toolhub.test"))
        admin = _auth_client(_make_admin("f3admin@toolhub.test"))

        # ?is_active=false forbidden for guest and customer, allowed for admin
        assert guest.get("/api/v1/products/?is_active=false").status_code == 403
        assert customer.get("/api/v1/products/?is_active=false").status_code == 403
        r_adm = admin.get("/api/v1/products/?is_active=false")
        assert r_adm.status_code == 200
        assert [r["sku"] for r in r_adm.json()["results"]] == ["HAZET-INACT/0"]

        # Constant query count for 5 products (no N+1 on translations, category__translations, or images):
        # 1. store_setting, 2. SELECT product JOIN category (cursor page),
        # 3. prefetch product_translation, 4. prefetch category_translation, 5. prefetch product_image
        with django_assert_num_queries(5):
            r_list = guest.get("/api/v1/products/?lang=en")
        assert r_list.status_code == 200
        assert len(r_list.json()["results"]) == 5

    def test_inactive_category_guards_on_create_and_update(self):
        """F-2: Active products cannot be created in, activated in, or moved to an inactive category."""
        active_cat = _seed_category()
        inactive_cat = Category.objects.create(is_active=False)
        CategoryTranslation.objects.create(category=inactive_cat, language_id="ar", name="مغلق")
        admin = _auth_client(_make_admin("f2guard@toolhub.test"))

        # 1. Create active product in inactive category -> 400
        r1 = admin.post(
            "/api/v1/products/",
            {
                "sku": "HAZET-F2/1",
                "category_id": inactive_cat.pk,
                "price": "100.00",
                "is_active": True,
                "translations": [{"language_code": "ar", "name": "أداة"}],
            },
            format="json",
        )
        assert r1.status_code == 400
        assert r1.json()["error"]["code"] == "VALIDATION_ERROR"

        # Creating an INACTIVE product in an inactive category is allowed
        r_inact = admin.post(
            "/api/v1/products/",
            {
                "sku": "HAZET-F2/2",
                "category_id": inactive_cat.pk,
                "price": "100.00",
                "is_active": False,
                "translations": [{"language_code": "ar", "name": "أداة غير نشطة"}],
            },
            format="json",
        )
        assert r_inact.status_code == 201

        # 2. Activating that product while its category is inactive -> 400
        r2 = admin.patch("/api/v1/products/HAZET-F2/2/", {"is_active": True}, format="json")
        assert r2.status_code == 400
        assert r2.json()["error"]["code"] == "VALIDATION_ERROR"

        # 3. Moving an active product into an inactive category -> 400
        r_act = admin.post(
            "/api/v1/products/",
            {
                "sku": "HAZET-F2/3",
                "category_id": active_cat.pk,
                "price": "100.00",
                "is_active": True,
                "translations": [{"language_code": "ar", "name": "أداة نشطة"}],
            },
            format="json",
        )
        assert r_act.status_code == 201
        r3 = admin.patch(
            "/api/v1/products/HAZET-F2/3/", {"category_id": inactive_cat.pk}, format="json"
        )
        assert r3.status_code == 400
        assert r3.json()["error"]["code"] == "VALIDATION_ERROR"


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
class TestCategoryProductConcurrencyPG:
    def test_concurrent_category_deactivation_vs_active_product_creation_never_violates_invariant(self):
        """F-2: Real 2-connection PG 16 race — cannot leave an active product in an inactive category."""
        import threading
        from django.db import connection, connections
        from apps.localization.models import Language
        from apps.products.services import create_product, update_category
        from common.exceptions import ToolHubDomainError

        assert connection.vendor == "postgresql"
        Language.objects.get_or_create(
            code="ar", defaults={"name": "العربية", "is_default": True, "is_active": True}
        )
        admin = _make_admin("f2race@toolhub.test")
        cat = Category.objects.create(is_active=True)
        CategoryTranslation.objects.create(category=cat, language_id="ar", name="سباق")

        barrier = threading.Barrier(2)
        results: dict[str, str] = {}
        lock = threading.Lock()

        def _deactivate():
            try:
                barrier.wait(timeout=10)
                update_category(actor=admin, category_id=cat.pk, is_active=False)
                with lock:
                    results["deactivate"] = "OK"
            except ToolHubDomainError as exc:
                with lock:
                    results["deactivate"] = exc.error_code
            finally:
                connections.close_all()

        def _create():
            try:
                barrier.wait(timeout=10)
                create_product(
                    actor=admin,
                    sku="HAZET-RACE/1",
                    category_id=cat.pk,
                    price=Decimal("100.00"),
                    currency="EGP",
                    is_active=True,
                    translations=[{"language_code": "ar", "name": "منتج سباق"}],
                )
                with lock:
                    results["create"] = "OK"
            except ToolHubDomainError as exc:
                with lock:
                    results["create"] = exc.error_code
            finally:
                connections.close_all()

        t1 = threading.Thread(target=_deactivate)
        t2 = threading.Thread(target=_create)
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        assert not t1.is_alive() and not t2.is_alive()
        cat.refresh_from_db()
        active_products_exist = Product.objects.filter(category=cat, is_active=True).exists()
        # Core invariant: NEVER an active product inside an inactive category!
        assert not (not cat.is_active and active_products_exist)
        # Exactly one succeeded and the other was cleanly rejected with the expected domain error
        assert (
            (results["deactivate"] == "OK" and results["create"] == "VALIDATION_ERROR")
            or (results["create"] == "OK" and results["deactivate"] == "CATEGORY_IN_USE")
        )


    def test_concurrent_category_deactivation_vs_product_activation_never_violates_invariant(self):
        """F-2: Real 2-connection PG 16 race — update_product(is_active=True) vs update_category(is_active=False)."""
        import threading
        from django.db import connection, connections
        from apps.localization.models import Language
        from apps.products.services import update_category, update_product
        from common.exceptions import ToolHubDomainError

        assert connection.vendor == "postgresql"
        Language.objects.get_or_create(
            code="ar", defaults={"name": "العربية", "is_default": True, "is_active": True}
        )
        admin = _make_admin("f2race_upd@toolhub.test")
        cat = Category.objects.create(is_active=True)
        CategoryTranslation.objects.create(category=cat, language_id="ar", name="سباق تحديث")
        prod = Product.objects.create(
            sku="HAZET-RACE-UPD/1",
            category=cat,
            price=Decimal("200.00"),
            currency="EGP",
            is_active=False,
        )
        ProductTranslation.objects.create(product=prod, language_id="ar", name="منتج غير نشط")

        barrier = threading.Barrier(2)
        results: dict[str, str] = {}
        unexpected: list[BaseException] = []
        lock = threading.Lock()

        def _deactivate():
            try:
                barrier.wait(timeout=10)
                update_category(actor=admin, category_id=cat.pk, is_active=False)
                with lock:
                    results["deactivate"] = "OK"
            except ToolHubDomainError as exc:
                with lock:
                    results["deactivate"] = exc.error_code
            except BaseException as exc:
                with lock:
                    unexpected.append(exc)
            finally:
                connections.close_all()

        def _activate():
            try:
                barrier.wait(timeout=10)
                update_product(actor=admin, sku=prod.sku, is_active=True)
                with lock:
                    results["activate"] = "OK"
            except ToolHubDomainError as exc:
                with lock:
                    results["activate"] = exc.error_code
            except BaseException as exc:
                with lock:
                    unexpected.append(exc)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=_deactivate)
        t2 = threading.Thread(target=_activate)
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        assert not t1.is_alive() and not t2.is_alive()
        assert not unexpected, f"Unexpected thread exceptions: {unexpected!r}"
        assert set(results.keys()) == {"deactivate", "activate"}

        cat.refresh_from_db()
        prod.refresh_from_db()
        # Core invariant: NEVER an active product inside an inactive category!
        assert not (not cat.is_active and prod.is_active)
        assert (
            (results["deactivate"] == "OK" and results["activate"] == "VALIDATION_ERROR")
            or (results["activate"] == "OK" and results["deactivate"] == "CATEGORY_IN_USE")
        )
