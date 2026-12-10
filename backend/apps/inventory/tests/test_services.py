"""PostgreSQL 16 tests for inventory constraints, services, WP05 hook, and concurrency."""
from __future__ import annotations

import threading
from decimal import Decimal
from unittest.mock import patch

import pytest
from django.db import IntegrityError, connections, transaction

from apps.accounts.models import Account, AccountRole, AuditLog
from apps.inventory.models import Inventory, MovementType, StockMovement
from apps.inventory.services import adjust, commit, release, reserve, restore
from apps.localization.models import Language
from apps.products.models import Category, Product
from apps.products.services import create_category, create_product
from apps.store_settings.models import StoreSetting
from common.exceptions import ToolHubDomainError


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


def _make_admin(email="inv-admin@example.com") -> Account:
    return Account.objects.create_superuser(email=email, password="StrongPassword!1")


def _make_product_with_stock(admin: Account, sku: str, qty: int = 0) -> Product:
    cat = create_category(
        actor=admin,
        translations=[
            {"language_code": "ar", "name": f"تصنيف {sku}"},
            {"language_code": "en", "name": f"Category {sku}"},
        ],
    )
    product = create_product(
        actor=admin,
        sku=sku,
        category_id=cat.pk,
        price=Decimal("100.00"),
        translations=[
            {"language_code": "ar", "name": f"منتج {sku}"},
            {"language_code": "en", "name": f"Product {sku}"},
        ],
    )
    if qty > 0:
        adjust(actor=admin, sku=sku, quantity_delta=qty, reason="Initial stock")
    return product


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
class TestInventoryConstraintsAndServices:
    def test_wp05_create_product_opens_inventory_atomically_and_rolls_back_on_failure(self):
        _ensure_baseline()
        admin = _make_admin()
        product = _make_product_with_stock(admin, "HAZET-100/1", qty=0)
        inv = Inventory.objects.get(product=product)
        assert inv.quantity_on_hand == 0
        assert inv.quantity_reserved == 0
        assert inv.available_quantity == 0

        # If open_stock_position fails, Product and translations roll back atomically
        cat = Category.objects.first()
        assert cat is not None
        with patch("apps.inventory.services.open_stock_position", side_effect=RuntimeError("boom")):
            with pytest.raises(RuntimeError):
                create_product(
                    actor=admin,
                    sku="HAZET-ROLLBACK",
                    category_id=cat.pk,
                    price=Decimal("50.00"),
                    translations=[{"language_code": "ar", "name": "فشل"}],
                )
        assert not Product.objects.filter(sku="HAZET-ROLLBACK").exists()

    def test_inventory_and_movement_check_constraints(self):
        _ensure_baseline()
        admin = _make_admin()
        product = _make_product_with_stock(admin, "HAZET-CK-1", qty=5)

        # Negative on_hand rejected by ck_inventory_quantity_non_negative
        with pytest.raises(IntegrityError):
            Inventory.objects.filter(product=product).update(quantity_on_hand=-1)

        # Reserved > on_hand rejected by ck_inventory_reserved_within_stock
        with pytest.raises(IntegrityError):
            Inventory.objects.filter(product=product).update(quantity_reserved=6)

        # ADMIN_ADJUSTMENT without reason rejected by ck_stock_movement_reason
        with pytest.raises(IntegrityError):
            StockMovement.objects.create(
                product=product,
                sales_order_id=None,
                movement_type=MovementType.ADMIN_ADJUSTMENT,
                quantity_delta=1,
                reserved_delta=0,
                quantity_on_hand_after=6,
                quantity_reserved_after=0,
                reason=None,
            )

        # ORDER_RESERVATION without sales_order_id rejected by ck_stock_movement_order_link
        with pytest.raises(IntegrityError):
            StockMovement.objects.create(
                product=product,
                sales_order_id=None,
                movement_type=MovementType.ORDER_RESERVATION,
                quantity_delta=0,
                reserved_delta=1,
                quantity_on_hand_after=5,
                quantity_reserved_after=1,
            )

        # Wrong direction rejected by ck_stock_movement_direction
        with pytest.raises(IntegrityError):
            StockMovement.objects.create(
                product=product,
                sales_order_id=10,
                movement_type=MovementType.ORDER_RESERVATION,
                quantity_delta=-1,
                reserved_delta=1,
                quantity_on_hand_after=4,
                quantity_reserved_after=1,
            )

    def _ensure_orders(self, *order_ids: int) -> None:
        from django.utils import timezone
        from apps.accounts.models import CustomerProfile
        from apps.orders.models import SalesOrder

        cust_acc, _ = Account.objects.get_or_create(
            email="inv_svc_cust@serco.test",
            defaults={
                "role": AccountRole.CUSTOMER,
                "password_changed_at": timezone.now(),
            },
        )
        cust_prof, _ = CustomerProfile.objects.get_or_create(
            account=cust_acc,
            defaults={"preferred_language_id": "ar"},
        )
        for oid in order_ids:
            SalesOrder.objects.get_or_create(
                id=oid,
                defaults={
                    "order_number": f"TH-ORD-2026-{oid:06d}",
                    "customer": cust_prof,
                    "currency": "EGP",
                    "subtotal": Decimal("0.00"),
                    "vat_rate": Decimal("0.1400"),
                    "vat_amount": Decimal("0.00"),
                    "shipping_fee": Decimal("0.00"),
                    "total": Decimal("0.00"),
                    "ship_recipient_name": "Test",
                    "ship_phone": "+201000000000",
                    "ship_line1": "Line 1",
                    "ship_city": "Cairo",
                    "ship_governorate": "Cairo",
                },
            )

    def test_reserve_commit_release_restore_and_partial_unique_idempotency(self):
        _ensure_baseline()
        self._ensure_orders(101, 102)
        admin = _make_admin()
        product = _make_product_with_stock(admin, "HAZET-FLOW-1", qty=10)

        # Reserve 4 for order 101
        with transaction.atomic():
            m_res = reserve(sales_order_id=101, lines=[(product.pk, 4)], performed_by=admin)
        assert len(m_res) == 1
        assert m_res[0].quantity_on_hand_after == 10
        assert m_res[0].quantity_reserved_after == 4

        # Duplicate reserve for same (order, product) rejected by uq_stock_movement_order_reservation
        with pytest.raises(IntegrityError):
            with transaction.atomic():
                reserve(sales_order_id=101, lines=[(product.pk, 1)], performed_by=admin)

        # Commit 4 for order 101
        with transaction.atomic():
            m_com = commit(sales_order_id=101, lines=[(product.pk, 4)], performed_by=admin)
        assert m_com[0].quantity_on_hand_after == 6
        assert m_com[0].quantity_reserved_after == 0

        # Duplicate commit rejected by uq_stock_movement_order_confirmation
        with pytest.raises(IntegrityError):
            with transaction.atomic():
                StockMovement.objects.create(
                    product=product,
                    sales_order_id=101,
                    movement_type=MovementType.ORDER_CONFIRMATION,
                    quantity_delta=-1,
                    reserved_delta=0,
                    quantity_on_hand_after=5,
                    quantity_reserved_after=0,
                )

        # Restore 4 on cancellation of order 101
        with transaction.atomic():
            m_rst = restore(sales_order_id=101, lines=[(product.pk, 4)], performed_by=admin, reason="Cancelled")
        assert m_rst[0].quantity_on_hand_after == 10
        assert m_rst[0].quantity_reserved_after == 0

        # Duplicate restore rejected by uq_stock_movement_order_cancellation
        with pytest.raises(IntegrityError):
            with transaction.atomic():
                restore(sales_order_id=101, lines=[(product.pk, 4)], performed_by=admin)

        # Reserve 3 for order 102 and release
        with transaction.atomic():
            reserve(sales_order_id=102, lines=[(product.pk, 3)], performed_by=admin)
        with transaction.atomic():
            m_rel = release(sales_order_id=102, lines=[(product.pk, 3)], performed_by=admin, reason="Expired")
        assert m_rel[0].quantity_reserved_after == 0

        # Duplicate release rejected by uq_stock_movement_order_release
        with pytest.raises(IntegrityError):
            with transaction.atomic():
                StockMovement.objects.create(
                    product=product,
                    sales_order_id=102,
                    movement_type=MovementType.ORDER_RESERVATION_RELEASE,
                    quantity_delta=0,
                    reserved_delta=-1,
                    quantity_on_hand_after=10,
                    quantity_reserved_after=0,
                )

    def test_adjust_insufficient_stock_and_audit(self):
        _ensure_baseline()
        admin = _make_admin()
        product = _make_product_with_stock(admin, "HAZET-ADJ-1", qty=5)
        before_audit = AuditLog.objects.filter(action="STOCK_ADJUSTED").count()

        # Negative adjustment below zero raises INSUFFICIENT_STOCK, never clamps
        with pytest.raises(ToolHubDomainError) as exc_info:
            adjust(actor=admin, sku=product.sku, quantity_delta=-6, reason="Too much")
        assert exc_info.value.error_code == "INSUFFICIENT_STOCK"
        assert Inventory.objects.get(product=product).quantity_on_hand == 5
        assert AuditLog.objects.filter(action="STOCK_ADJUSTED").count() == before_audit

        # Valid negative adjustment succeeds and writes STOCK_ADJUSTED audit
        m = adjust(actor=admin, sku=product.sku, quantity_delta=-2, reason="Damaged")
        assert m.quantity_on_hand_after == 3
        assert AuditLog.objects.filter(action="STOCK_ADJUSTED").count() == before_audit + 1

    def test_concurrent_reservations_prevent_overselling(self):
        _ensure_baseline()
        self._ensure_orders(9001, 9002)
        admin = _make_admin()
        product = _make_product_with_stock(admin, "HAZET-CONC-1", qty=5)

        barrier = threading.Barrier(2)
        results: list[str] = []

        def worker(order_id: int):
            try:
                barrier.wait(timeout=5)
                with transaction.atomic():
                    reserve(sales_order_id=order_id, lines=[(product.pk, 4)])
                results.append("OK")
            except ToolHubDomainError as exc:
                results.append(exc.error_code)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=worker, args=(9001,))
        t2 = threading.Thread(target=worker, args=(9002,))
        t1.start()
        t2.start()
        t1.join(timeout=10)
        t2.join(timeout=10)

        assert sorted(results) == ["INSUFFICIENT_STOCK", "OK"]
        assert not t1.is_alive() and not t2.is_alive()
        inv = Inventory.objects.get(product=product)
        assert inv.quantity_on_hand == 5
        assert inv.quantity_reserved == 4
        assert inv.available_quantity == 1

    def test_strict_validation_empty_bool_float_and_multi_product_rollback(self):
        _ensure_baseline()
        self._ensure_orders(7003)
        admin = _make_admin()
        p1 = _make_product_with_stock(admin, "HAZET-VAL-1", qty=10)
        p2 = _make_product_with_stock(admin, "HAZET-VAL-2", qty=2)

        # Empty lines rejected
        with pytest.raises(ToolHubDomainError) as exc:
            reserve(sales_order_id=7001, lines=[])
        assert exc.value.error_code == "VALIDATION_ERROR"

        # Boolean and float quantities rejected in reserve & adjust
        for bad_qty in (True, False, 1.5):
            with pytest.raises(ToolHubDomainError) as exc:
                reserve(sales_order_id=7002, lines=[(p1.pk, bad_qty)])  # type: ignore[arg-type]
            assert exc.value.error_code == "VALIDATION_ERROR"
            with pytest.raises(ToolHubDomainError) as exc:
                adjust(actor=admin, sku=p1.sku, quantity_delta=bad_qty, reason="Bad type")  # type: ignore[arg-type]
            assert exc.value.error_code == "VALIDATION_ERROR"

        # Multi-product rollback: p1 has 10, p2 has 2; requesting 5 of each rolls back p1 too
        with pytest.raises(ToolHubDomainError) as exc:
            with transaction.atomic():
                reserve(sales_order_id=7003, lines=[(p2.pk, 5), (p1.pk, 5)])
        assert exc.value.error_code == "INSUFFICIENT_STOCK"
        assert Inventory.objects.get(product=p1).quantity_reserved == 0
        assert Inventory.objects.get(product=p2).quantity_reserved == 0

    def test_adjust_audit_failure_rolls_back_inventory_and_movement(self):
        _ensure_baseline()
        admin = _make_admin()
        product = _make_product_with_stock(admin, "HAZET-AUD-RB", qty=5)
        before_movements = StockMovement.objects.filter(product=product).count()

        with patch("apps.inventory.services.record_audit", side_effect=RuntimeError("audit failed")):
            with pytest.raises(RuntimeError):
                adjust(actor=admin, sku=product.sku, quantity_delta=3, reason="Should rollback")

        assert Inventory.objects.get(product=product).quantity_on_hand == 5
        assert StockMovement.objects.filter(product=product).count() == before_movements

    def test_stock_movement_append_only_orm_trigger_and_admin_readonly(self):
        from django.contrib.admin.sites import AdminSite
        from django.db import DatabaseError
        from django.test import RequestFactory

        from apps.inventory.admin import InventoryAdmin, StockMovementAdmin

        _ensure_baseline()
        admin_user = _make_admin()
        product = _make_product_with_stock(admin_user, "HAZET-APPEND-1", qty=4)
        movement = StockMovement.objects.filter(product=product).first()
        assert movement is not None

        # ORM save() update & delete() blocked
        with pytest.raises(ValueError):
            movement.reason = "Tampered"
            movement.save()
        with pytest.raises(ValueError):
            movement.delete()

        # PostgreSQL trigger blocks raw queryset UPDATE & DELETE
        with pytest.raises(DatabaseError):
            StockMovement.objects.filter(pk=movement.pk).update(reason="Tampered SQL")
        with pytest.raises(DatabaseError):
            StockMovement.objects.filter(pk=movement.pk).delete()

        # Django Admin is strictly read-only for both Inventory and StockMovement
        rf = RequestFactory()
        req = rf.get("/django-admin/")
        req.user = admin_user
        site = AdminSite()
        inv_admin = InventoryAdmin(Inventory, site)
        mov_admin = StockMovementAdmin(StockMovement, site)
        assert not inv_admin.has_add_permission(req)
        assert not inv_admin.has_change_permission(req)
        assert not inv_admin.has_delete_permission(req)
        assert not mov_admin.has_add_permission(req)
        assert not mov_admin.has_change_permission(req)
        assert not mov_admin.has_delete_permission(req)
