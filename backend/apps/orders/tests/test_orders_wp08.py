"""WP-08 Orders Lifecycle, Inventory Integration, Expiry Job, Closure Hook & PG Concurrency Tests."""
from __future__ import annotations

import threading
from datetime import timedelta
from decimal import Decimal

import pytest
from django.core.management import call_command
from django.db import connection, connections
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts import auth_services, profile_services
from apps.accounts.models import (
    Account,
    AccountRole,
    AccountStatus,
    AuditLog,
    CustomerProfile,
    CustomerType,
)
from apps.billing.models import Invoice, InvoiceStatus
from apps.cart import services as cart_services
from apps.inventory.models import Inventory, MovementType, StockMovement
from apps.localization.models import Language, ProductTranslation
from apps.orders import services as order_services
from apps.orders.models import OrderStatus, SalesOrder
from apps.products.models import Category, Product
from common.exceptions import ToolHubDomainError


def _register_customer(email: str, phone: str) -> tuple[APIClient, CustomerProfile]:
    res = auth_services.register_customer(
        email=email,
        password="StrongPassword123!",
        first_name="Order",
        last_name="Buyer",
        customer_type=CustomerType.INDIVIDUAL,
        phone=phone,
    )
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.access_token}")
    return client, CustomerProfile.objects.get(account=res.account)


def _make_admin(email: str = "ord_adm@toolhub.test") -> tuple[APIClient, Account]:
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


def _seed_product(sku: str, price: str = "100.00", stock: int = 10) -> Product:
    cat = Category.objects.create(is_active=True)
    prod = Product.objects.create(
        sku=sku, category=cat, price=Decimal(price), currency="EGP", is_active=True
    )
    ProductTranslation.objects.create(product=prod, language_id="ar", name=f"مفتاح {sku}")
    ProductTranslation.objects.create(product=prod, language_id="en", name=f"Wrench {sku}")
    Inventory.objects.create(product=prod, quantity_on_hand=stock, quantity_reserved=0)
    return prod


DELIVERY_PAYLOAD = {
    "recipient_name": "Ahmed Ali",
    "phone": "+201001234567",
    "line1": "12 Tahrir St",
    "city": "Cairo",
    "governorate": "Cairo",
    "country": "Egypt",
}


@pytest.mark.django_db
class TestOrdersLifecycleWP08:
    def test_checkout_confirm_deliver_and_snapshot_immutability(self):
        c1, p1_profile = _register_customer("ord1@toolhub.test", "+201011110001")
        c2, _ = _register_customer("ord2@toolhub.test", "+201011110002")
        admin_client, _ = _make_admin("ord_adm1@toolhub.test")
        prod = _seed_product("HAZET-ORD/1", price="200.00", stock=5)

        # Empty cart -> 409 CART_EMPTY
        r_empty = c1.post("/api/v1/orders/", {"delivery": DELIVERY_PAYLOAD}, format="json")
        assert r_empty.status_code == 409
        assert r_empty.json()["error"]["code"] == "CART_EMPTY"

        # Add 2 units to cart and checkout
        cart_services.add_item(profile=p1_profile, sku=prod.sku, quantity=2)
        r_place = c1.post("/api/v1/orders/?lang=en", {"delivery": DELIVERY_PAYLOAD}, format="json")
        assert r_place.status_code == 201
        order_data = r_place.json()
        order_num = order_data["order_number"]
        assert order_num.startswith("TH-ORD-")
        assert order_data["status"] == "PENDING_REVIEW"
        assert order_data["subtotal"] == "400.00"
        assert order_data["vat_amount"] == "56.00"  # 14%
        assert order_data["shipping_fee"] == "0.00"
        assert order_data["total"] == "456.00"
        # AQ-11: internal fields omitted for customer
        for hidden in ("admin_note", "confirmed_by", "cancelled_by", "stock_committed_at"):
            assert hidden not in order_data

        # Stock reserved (on_hand still 5, reserved=2) and cart cleared
        inv = Inventory.objects.get(product=prod)
        assert inv.quantity_on_hand == 5
        assert inv.quantity_reserved == 2
        assert StockMovement.objects.filter(
            sales_order__order_number=order_num, movement_type=MovementType.ORDER_RESERVATION
        ).exists()

        # WP-03 closure obligation hook detects PENDING_REVIEW order
        assert "pending_review_orders" in profile_services.check_closure_obligations(p1_profile)

        # Cross-customer detail -> 404
        assert c2.get(f"/api/v1/orders/{order_num}/").status_code == 404

        # Mutate product price -> order snapshot must NOT change
        prod.price = Decimal("999.00")
        prod.save(update_fields=["price"])
        assert c1.get(f"/api/v1/orders/{order_num}/").json()["subtotal"] == "400.00"

        # Admin confirms order -> commits stock + issues invoice in same tx
        r_conf = admin_client.post(f"/api/v1/orders/{order_num}/confirm/")
        assert r_conf.status_code == 200
        conf_body = r_conf.json()
        assert conf_body["order"]["status"] == "CONFIRMED"
        assert conf_body["invoice"] is not None
        assert conf_body["invoice"]["invoice_number"].startswith("TH-INV-")
        assert conf_body["invoice"]["total"] == "456.00"

        inv.refresh_from_db()
        assert inv.quantity_on_hand == 3
        assert inv.quantity_reserved == 0

        # WP-03 closure hook now detects unpaid invoice
        assert "unpaid_invoices" in profile_services.check_closure_obligations(p1_profile)

        # Repeat confirm -> 409 ORDER_STATE_CONFLICT
        assert admin_client.post(f"/api/v1/orders/{order_num}/confirm/").status_code == 409

        # Deliver -> 200 DELIVERED, then cancel DELIVERED -> 409 INVALID_TRANSITION
        r_deliv = admin_client.post(f"/api/v1/orders/{order_num}/deliver/")
        assert r_deliv.status_code == 200
        assert r_deliv.json()["order"]["status"] == "DELIVERED"

        r_cancel_deliv = admin_client.post(
            f"/api/v1/orders/{order_num}/cancel/", {"reason": "too late"}, format="json"
        )
        assert r_cancel_deliv.status_code == 409
        assert r_cancel_deliv.json()["error"]["code"] == "INVALID_TRANSITION"

        assert AuditLog.objects.filter(action="ORDER_PLACED").exists()
        assert AuditLog.objects.filter(action="ORDER_CONFIRMED").exists()
        assert AuditLog.objects.filter(action="INVOICE_ISSUED").exists()
        assert AuditLog.objects.filter(action="ORDER_DELIVERED").exists()

    def test_cancel_confirmed_restores_stock_and_voids_invoice_and_expire_command(self):
        c1, p1_profile = _register_customer("ord3@toolhub.test", "+201011110003")
        admin_client, _ = _make_admin("ord_adm2@toolhub.test")
        prod = _seed_product("HAZET-ORD/2", price="100.00", stock=5)

        cart_services.add_item(profile=p1_profile, sku=prod.sku, quantity=2)
        order_num = c1.post("/api/v1/orders/", {"delivery": DELIVERY_PAYLOAD}, format="json").json()["order_number"]
        admin_client.post(f"/api/v1/orders/{order_num}/confirm/")

        # Customer cannot cancel CONFIRMED -> 403
        assert c1.post(f"/api/v1/orders/{order_num}/cancel/", {"reason": "changed mind"}, format="json").status_code == 403

        # Admin cancels CONFIRMED -> restores stock (on_hand back to 5) & voids invoice (amounts untouched)
        r_canc = admin_client.post(
            f"/api/v1/orders/{order_num}/cancel/", {"reason": "customer request"}, format="json"
        )
        assert r_canc.status_code == 200
        assert r_canc.json()["order"]["status"] == "CANCELLED"
        inv = Inventory.objects.get(product=prod)
        assert inv.quantity_on_hand == 5
        assert inv.quantity_reserved == 0
        invoice = Invoice.objects.get(sales_order__order_number=order_num)
        assert invoice.status == InvoiceStatus.VOID
        assert invoice.total == Decimal("228.00")

        # Reservation expiry management command cancels lapsed PENDING_REVIEW order
        cart_services.add_item(profile=p1_profile, sku=prod.sku, quantity=1)
        exp_num = c1.post("/api/v1/orders/", {"delivery": DELIVERY_PAYLOAD}, format="json").json()["order_number"]
        SalesOrder.objects.filter(order_number=exp_num).update(
            placed_at=timezone.now() - timedelta(hours=30),
            reservation_expires_at=timezone.now() - timedelta(hours=1),
        )
        call_command("expire_reservations")
        exp_order = SalesOrder.objects.get(order_number=exp_num)
        assert exp_order.status == OrderStatus.CANCELLED
        assert exp_order.cancellation_reason == "reservation expired"
        inv.refresh_from_db()
        assert inv.quantity_reserved == 0

    def test_confirm_order_rolls_back_stock_commit_if_invoice_issuance_fails(self, monkeypatch):
        c1, p1_profile = _register_customer("ord_rb@toolhub.test", "+201011110009")
        _, adm = _make_admin("ord_adm_rb@toolhub.test")
        prod = _seed_product("HAZET-ORD-RB/1", price="100.00", stock=5)

        cart_services.add_item(profile=p1_profile, sku=prod.sku, quantity=2)
        order_num = c1.post("/api/v1/orders/", {"delivery": DELIVERY_PAYLOAD}, format="json").json()[
            "order_number"
        ]

        def _fail_invoice(*args, **kwargs):
            raise RuntimeError("simulated invoice issuance failure")

        monkeypatch.setattr(order_services, "issue_invoice", _fail_invoice)

        with pytest.raises(RuntimeError, match="simulated invoice issuance failure"):
            order_services.confirm_order(order_number=order_num, actor=adm)

        # Stock commit & order status must be completely rolled back
        inv = Inventory.objects.get(product=prod)
        assert inv.quantity_on_hand == 5
        assert inv.quantity_reserved == 2
        order = SalesOrder.objects.get(order_number=order_num)
        assert order.status == OrderStatus.PENDING_REVIEW
        assert order.stock_committed_at is None
        assert not StockMovement.objects.filter(
            sales_order=order, movement_type=MovementType.ORDER_CONFIRMATION
        ).exists()


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
class TestOrdersConcurrencyPG:
    def test_concurrent_confirm_allows_only_one_and_concurrent_checkout_last_unit(self):
        assert connection.vendor == "postgresql"
        Language.objects.get_or_create(
            code="ar", defaults={"name": "العربية", "is_default": True, "is_active": True}
        )
        _, p1 = _register_customer("conc_ord1@toolhub.test", "+201022220001")
        _, p2 = _register_customer("conc_ord2@toolhub.test", "+201022220002")
        _, adm1 = _make_admin("conc_adm1@toolhub.test")
        _, adm2 = _make_admin("conc_adm2@toolhub.test")
        prod = _seed_product("HAZET-CONC-ORD/1", price="100.00", stock=1)

        # 1. Two customers race to buy the last 1 unit -> 1 OK, 1 INSUFFICIENT_STOCK
        cart_services.add_item(profile=p1, sku=prod.sku, quantity=1)
        cart_services.add_item(profile=p2, sku=prod.sku, quantity=1)

        b1 = threading.Barrier(2)
        checkout_res: list[str] = []
        created_nums: list[str] = []
        lock = threading.Lock()

        def _checkout(prof):
            try:
                b1.wait(timeout=10)
                o = order_services.place_order(profile=prof, delivery=DELIVERY_PAYLOAD)
                with lock:
                    checkout_res.append("OK")
                    created_nums.append(o.order_number)
            except ToolHubDomainError as exc:
                with lock:
                    checkout_res.append(exc.error_code)
            finally:
                connections.close_all()

        t1 = threading.Thread(target=_checkout, args=(p1,))
        t2 = threading.Thread(target=_checkout, args=(p2,))
        t1.start(); t2.start(); t1.join(timeout=15); t2.join(timeout=15)
        assert sorted(checkout_res) == ["INSUFFICIENT_STOCK", "OK"]

        # 2. Two admins race to confirm the winning order -> 1 OK, 1 ORDER_STATE_CONFLICT
        target_num = created_nums[0]
        b2 = threading.Barrier(2)
        confirm_res: list[str] = []

        def _confirm(adm):
            try:
                b2.wait(timeout=10)
                order_services.confirm_order(order_number=target_num, actor=adm)
                with lock:
                    confirm_res.append("OK")
            except ToolHubDomainError as exc:
                with lock:
                    confirm_res.append(exc.error_code)
            finally:
                connections.close_all()

        t3 = threading.Thread(target=_confirm, args=(adm1,))
        t4 = threading.Thread(target=_confirm, args=(adm2,))
        t3.start(); t4.start(); t3.join(timeout=15); t4.join(timeout=15)
        assert sorted(confirm_res) == ["OK", "ORDER_STATE_CONFLICT"]
        assert Invoice.objects.filter(sales_order__order_number=target_num).count() == 1
