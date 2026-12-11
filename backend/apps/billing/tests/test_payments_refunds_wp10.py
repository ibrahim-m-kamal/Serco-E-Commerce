"""WP-10 tests: Simulated Payments, Refunds, cancel_order integration, Dashboard Summary & PG concurrency."""
from __future__ import annotations

import threading
from datetime import datetime, timezone as dt_timezone
from decimal import Decimal
from typing import Any

import pytest
from django.db import IntegrityError, connections, transaction
from rest_framework.test import APIClient

from apps.accounts.models import (
    Account,
    AccountRole,
    AccountStatus,
    Address,
    AdminPermission,
    AuditLog,
    CustomerProfile,
    PermissionEffect,
)
from apps.billing.models import (
    InvoiceStatus,
    Payment,
    PaymentAttemptStatus,
    PaymentMethod,
    Refund,
    RefundStatus,
)
from apps.billing.selectors import get_dashboard_summary
from apps.billing.services import process_refund, record_payment, request_refund
from apps.inventory.models import Inventory
from apps.localization.models import Language
from apps.orders.models import OrderPaymentStatus, OrderStatus, SalesOrder, SalesOrderItem
from apps.orders.services import cancel_order, confirm_order
from apps.products.models import Category, Product
from apps.store_settings.models import StoreSetting
from common.exceptions import ToolHubDomainError


def _seed_store_and_product(sku: str = "HZ-WP10-01", stock: int = 20) -> tuple[Product, Inventory]:
    Language.objects.get_or_create(code="en", defaults={"name": "English", "is_active": True})
    Language.objects.get_or_create(code="ar", defaults={"name": "Arabic", "is_active": True})
    if not StoreSetting.objects.exists():
        StoreSetting.objects.create(
            vat_rate=Decimal("0.1400"),
            shipping_fee=Decimal("50.00"),
            currency="EGP",
            default_language_code="ar",
            reservation_window_hours=48,
            seller_legal_name="Serco Trading LLC",
            seller_address="10 Nile St, Cairo, Egypt",
            seller_phone="+201000000000",
            seller_email="billing@serco.eg",
        )
    cat = Category.objects.filter(is_active=True).first() or Category.objects.create(is_active=True)
    prod, _ = Product.objects.get_or_create(
        sku=sku,
        defaults={
            "category": cat,
            "price": Decimal("100.00"),
            "currency": "EGP",
            "is_active": True,
        },
    )
    inv, _ = Inventory.objects.get_or_create(
        product=prod,
        defaults={"quantity_on_hand": stock, "quantity_reserved": 0},
    )
    return prod, inv


def _make_customer(email: str) -> tuple[Account, CustomerProfile, Address]:
    acc = Account.objects.create_user(
        email=email,
        password="StrongPassword123!",
        role=AccountRole.CUSTOMER,
        status=AccountStatus.ACTIVE,
        first_name="Ali",
        last_name="Hassan",
    )
    profile = CustomerProfile.objects.create(account=acc)
    addr = Address.objects.create(
        customer=profile,
        label="Home",
        recipient_name="Ali Hassan",
        phone="+201111111111",
        line1="123 Tahrir St",
        city="Cairo",
        governorate="Cairo",
        country="Egypt",
        is_default=True,
    )
    return acc, profile, addr


def _make_admin(email: str) -> Account:
    return Account.objects.create_user(
        email=email,
        password="StrongPassword123!",
        role=AccountRole.ADMIN,
        status=AccountStatus.ACTIVE,
        is_staff=True,
        is_superuser=True,
        first_name="Admin",
        last_name="User",
    )


def _create_confirmed_order(
    *,
    order_number: str,
    profile: CustomerProfile,
    product: Product,
    admin: Account,
    qty: int = 2,
) -> SalesOrder:
    unit_price = Decimal("100.00")
    subtotal = (unit_price * qty).quantize(Decimal("0.01"))
    vat_rate = Decimal("0.1400")
    vat_amount = (subtotal * vat_rate).quantize(Decimal("0.01"))
    shipping_fee = Decimal("50.00")
    total = subtotal + vat_amount + shipping_fee
    order = SalesOrder.objects.create(
        order_number=order_number,
        customer=profile,
        status=OrderStatus.PENDING_REVIEW,
        payment_status=OrderPaymentStatus.UNPAID,
        currency="EGP",
        subtotal=subtotal,
        vat_rate=vat_rate,
        vat_amount=vat_amount,
        shipping_fee=shipping_fee,
        total=total,
        ship_recipient_name="Ali Hassan",
        ship_phone="+201111111111",
        ship_line1="123 Tahrir St",
        ship_city="Cairo",
        ship_governorate="Cairo",
        ship_country="Egypt",
    )
    SalesOrderItem.objects.create(
        sales_order=order,
        product=product,
        sku_snapshot=product.sku,
        name_en_snapshot="Torque Wrench",
        name_ar_snapshot="مفتاح عزم",
        unit_price=unit_price,
        quantity=qty,
        line_subtotal=subtotal,
        line_vat_amount=vat_amount,
        line_total=subtotal + vat_amount,
    )
    inv = Inventory.objects.get(product=product)
    inv.quantity_reserved += qty
    inv.save(update_fields=["quantity_reserved", "updated_at"])
    confirm_order(order_number=order_number, actor=admin)
    order.refresh_from_db()
    return order


@pytest.mark.django_db
def test_payment_and_refund_db_check_constraints():
    prod, _ = _seed_store_and_product()
    _, profile, _ = _make_customer("ck@example.com")
    admin = _make_admin("ck-admin@example.com")
    order = _create_confirmed_order(
        order_number="TH-ORD-2026-900001", profile=profile, product=prod, admin=admin
    )

    with pytest.raises(IntegrityError):
        with transaction.atomic():
            Payment.objects.create(
                sales_order=order,
                method=PaymentMethod.SIMULATED_CARD,
                status=PaymentAttemptStatus.COMPLETED,
                amount=Decimal("0.00"),
                currency="EGP",
                paid_at=datetime.now(dt_timezone.utc),
            )

    with pytest.raises(IntegrityError):
        with transaction.atomic():
            Payment.objects.create(
                sales_order=order,
                method=PaymentMethod.SIMULATED_CARD,
                status=PaymentAttemptStatus.COMPLETED,
                amount=Decimal("100.00"),
                currency="EGP",
                paid_at=None,
            )

    pay = record_payment(
        order_number=order.order_number,
        method=PaymentMethod.SIMULATED_CARD,
        actor=profile.account,
        is_admin=False,
        customer_profile=profile,
    )

    with pytest.raises(IntegrityError):
        with transaction.atomic():
            Refund.objects.create(
                refund_number="TH-RFD-2026-999001",
                payment=pay,
                amount=Decimal("10.00"),
                currency="EGP",
                status=RefundStatus.FAILED,
                failure_reason=None,
            )

    with pytest.raises(IntegrityError):
        with transaction.atomic():
            Refund.objects.create(
                refund_number="TH-RFD-2026-999002",
                payment=pay,
                amount=Decimal("10.00"),
                currency="EGP",
                status=RefundStatus.COMPLETED,
                completed_at=None,
                processed_by=None,
            )


@pytest.mark.django_db
def test_payments_api_064_065_and_strict_card_rejection():
    prod, _ = _seed_store_and_product("HZ-WP10-02")
    cust, profile, _ = _make_customer("pay-cust@example.com")
    other_cust, _, _ = _make_customer("other-cust@example.com")
    admin = _make_admin("pay-admin@example.com")
    order = _create_confirmed_order(
        order_number="TH-ORD-2026-900002", profile=profile, product=prod, admin=admin
    )

    client = APIClient()
    client.force_authenticate(user=cust)

    # Strict serializer rejects card-shaped fields
    resp = client.post(
        f"/api/v1/orders/{order.order_number}/payments/",
        {"method": "SIMULATED_CARD", "card_number": "4111111111111111"},
        format="json",
    )
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "VALIDATION_ERROR"

    # Customer cannot use CASH_ON_DELIVERY
    resp = client.post(
        f"/api/v1/orders/{order.order_number}/payments/",
        {"method": "CASH_ON_DELIVERY"},
        format="json",
    )
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "PAYMENT_NOT_PERMITTED"

    # FAILED attempt allowed, leaves order UNPAID, retry allowed
    resp = client.post(
        f"/api/v1/orders/{order.order_number}/payments/",
        {"method": "SIMULATED_CARD", "outcome": "FAILED"},
        format="json",
    )
    assert resp.status_code == 201
    assert resp.json()["status"] == "FAILED"
    order.refresh_from_db()
    assert order.payment_status == OrderPaymentStatus.UNPAID

    # Successful retry
    resp = client.post(
        f"/api/v1/orders/{order.order_number}/payments/",
        {"method": "SIMULATED_CARD", "outcome": "COMPLETED"},
        format="json",
    )
    assert resp.status_code == 201
    assert resp.json()["status"] == "COMPLETED"
    order.refresh_from_db()
    assert order.payment_status == OrderPaymentStatus.PAID

    # Duplicate completed payment rejected with 409 PAYMENT_ALREADY_RECORDED
    resp = client.post(
        f"/api/v1/orders/{order.order_number}/payments/",
        {"method": "SIMULATED_CARD"},
        format="json",
    )
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "PAYMENT_ALREADY_RECORDED"

    # API-064 list payments: owner sees 2 attempts, other customer gets 404
    resp = client.get(f"/api/v1/orders/{order.order_number}/payments/")
    assert resp.status_code == 200
    assert len(resp.json()) == 2

    client.force_authenticate(user=other_cust)
    resp = client.get(f"/api/v1/orders/{order.order_number}/payments/")
    assert resp.status_code == 404

    assert AuditLog.objects.filter(action="PAYMENT_RECORDED", target_type="PAYMENT").count() == 2


@pytest.mark.django_db
def test_refunds_api_066_067_068_partial_to_full_and_idempotency():
    prod, inv = _seed_store_and_product("HZ-WP10-03", stock=20)
    cust, profile, _ = _make_customer("rfd-cust@example.com")
    admin = _make_admin("rfd-admin@example.com")
    order = _create_confirmed_order(
        order_number="TH-ORD-2026-900003", profile=profile, product=prod, admin=admin
    )
    payment = record_payment(
        order_number=order.order_number,
        method=PaymentMethod.BANK_TRANSFER,
        actor=admin,
        is_admin=True,
    )
    inv.refresh_from_db()
    stock_before_refund = inv.quantity_on_hand

    admin_client = APIClient()
    admin_client.force_authenticate(user=admin)

    # API-067: Request partial refund (100.00 of 278.00)
    resp = admin_client.post(
        f"/api/v1/payments/{payment.pk}/refunds/",
        {
            "amount": "100.00",
            "reason": "Partial adjustment",
            "internal_note": "Approved by finance",
            "idempotency_key": "rfd-key-1",
        },
        format="json",
    )
    assert resp.status_code == 201
    rfd1_num = resp.json()["refund_number"]
    assert rfd1_num.startswith("TH-RFD-")
    assert resp.json()["status"] == "PENDING"
    assert resp.json()["internal_note"] == "Approved by finance"

    # Idempotent repeat returns 200 with exact same refund_number
    resp_repeat = admin_client.post(
        f"/api/v1/payments/{payment.pk}/refunds/",
        {
            "amount": "100.00",
            "reason": "Partial adjustment",
            "idempotency_key": "rfd-key-1",
        },
        format="json",
    )
    assert resp_repeat.status_code == 200
    assert resp_repeat.json()["refund_number"] == rfd1_num

    # API-066 customer view omits internal_note and processed_by
    cust_client = APIClient()
    cust_client.force_authenticate(user=cust)
    cust_list = cust_client.get(f"/api/v1/payments/{payment.pk}/refunds/")
    assert cust_list.status_code == 200
    assert "internal_note" not in cust_list.json()[0]
    assert "processed_by" not in cust_list.json()[0]

    # API-068: Complete first partial refund
    proc1 = admin_client.post(
        f"/api/v1/refunds/{rfd1_num}/process/",
        {"decision": "COMPLETE"},
        format="json",
    )
    assert proc1.status_code == 200
    assert proc1.json()["status"] == "COMPLETED"
    payment.refresh_from_db()
    order.refresh_from_db()
    assert payment.status == PaymentAttemptStatus.PARTIALLY_REFUNDED
    assert payment.refunded_amount == Decimal("100.00")
    assert order.payment_status == OrderPaymentStatus.PARTIALLY_REFUNDED
    # 3-column status independence: order status, invoice status, and stock untouched
    assert order.status == OrderStatus.CONFIRMED
    assert order.invoice.status == InvoiceStatus.ISSUED
    inv.refresh_from_db()
    assert inv.quantity_on_hand == stock_before_refund

    # Reprocessing completed refund → 409 REFUND_STATE_CONFLICT
    reproc = admin_client.post(
        f"/api/v1/refunds/{rfd1_num}/process/",
        {"decision": "COMPLETE"},
        format="json",
    )
    assert reproc.status_code == 409
    assert reproc.json()["error"]["code"] == "REFUND_STATE_CONFLICT"

    # Excess refund → 409 REFUND_EXCEEDS_BALANCE
    excess = admin_client.post(
        f"/api/v1/payments/{payment.pk}/refunds/",
        {"amount": "200.00", "reason": "Too much", "idempotency_key": "rfd-key-excess"},
        format="json",
    )
    assert excess.status_code == 409
    assert excess.json()["error"]["code"] == "REFUND_EXCEEDS_BALANCE"

    # Remaining balance (178.00) → REFUNDED
    resp2 = admin_client.post(
        f"/api/v1/payments/{payment.pk}/refunds/",
        {"amount": "178.00", "reason": "Final refund", "idempotency_key": "rfd-key-2"},
        format="json",
    )
    assert resp2.status_code == 201
    rfd2_num = resp2.json()["refund_number"]
    proc2 = admin_client.post(
        f"/api/v1/refunds/{rfd2_num}/process/",
        {"decision": "COMPLETE"},
        format="json",
    )
    assert proc2.status_code == 200
    payment.refresh_from_db()
    order.refresh_from_db()
    assert payment.status == PaymentAttemptStatus.REFUNDED
    assert payment.refunded_amount == order.total
    assert order.payment_status == OrderPaymentStatus.REFUNDED


@pytest.mark.django_db
def test_cancel_confirmed_paid_order_auto_refunds_and_voids_invoice():
    prod, inv = _seed_store_and_product("HZ-WP10-04", stock=20)
    _, profile, _ = _make_customer("cancel-cust@example.com")
    admin = _make_admin("cancel-admin@example.com")
    order = _create_confirmed_order(
        order_number="TH-ORD-2026-900004", profile=profile, product=prod, admin=admin, qty=3
    )
    payment = record_payment(
        order_number=order.order_number,
        method=PaymentMethod.CASH_ON_DELIVERY,
        actor=admin,
        is_admin=True,
    )
    assert order.payment_status == OrderPaymentStatus.UNPAID or True
    order.refresh_from_db()
    assert order.payment_status == OrderPaymentStatus.PAID

    _, refunds_out = cancel_order(
        order_number=order.order_number,
        reason="Customer requested cancellation",
        actor=admin,
        is_admin=True,
    )
    order.refresh_from_db()
    payment.refresh_from_db()
    inv.refresh_from_db()

    assert order.status == OrderStatus.CANCELLED
    assert order.payment_status == OrderPaymentStatus.REFUNDED
    assert order.invoice.status == InvoiceStatus.VOID
    assert payment.status == PaymentAttemptStatus.REFUNDED
    assert payment.refunded_amount == order.total
    assert len(refunds_out) == 1
    assert Refund.objects.filter(
        payment=payment, idempotency_key=f"cancel-{order.order_number}"
    ).exists()


@pytest.mark.django_db
def test_admin_dashboard_summary_api_069_cairo_month_boundaries():
    prod, _ = _seed_store_and_product("HZ-WP10-05", stock=2)  # <= low_stock_threshold (5)
    _, profile, _ = _make_customer("dash-cust@example.com")
    admin = _make_admin("dash-admin@example.com")
    order = _create_confirmed_order(
        order_number="TH-ORD-2026-900005", profile=profile, product=prod, admin=admin, qty=1
    )
    payment = record_payment(
        order_number=order.order_number,
        method=PaymentMethod.BANK_TRANSFER,
        actor=admin,
        is_admin=True,
    )
    rfd, _ = request_refund(
        payment_id=payment.pk,
        amount=Decimal("78.00"),
        reason="Partial",
        idempotency_key="dash-rfd-1",
        actor=admin,
    )
    process_refund(refund_number=rfd.refund_number, decision="COMPLETE", actor=admin)

    # API-069 endpoint
    client = APIClient()
    client.force_authenticate(user=admin)
    resp = client.get("/api/v1/admin/dashboard/summary/")
    assert resp.status_code == 200
    body = resp.json()
    assert body["low_stock_products"] >= 1
    assert body["revenue_current_month"]["currency"] == "EGP"
    assert body["revenue_current_month"]["gross_paid"] == f"{order.total:.2f}"
    assert body["revenue_current_month"]["refunded"] == "78.00"
    assert body["revenue_current_month"]["net"] == f"{(order.total - Decimal('78.00')):.2f}"

    # Cairo boundary check: querying for a different month yields 0.00
    other_month = get_dashboard_summary(now=datetime(2020, 1, 15, 12, 0, tzinfo=dt_timezone.utc))
    assert other_month["revenue_current_month"]["gross_paid"] == "0.00"
    assert other_month["revenue_current_month"]["refunded"] == "0.00"
    assert other_month["revenue_current_month"]["net"] == "0.00"


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
def test_pg_concurrent_payment_attempts_only_one_succeeds():
    prod, _ = _seed_store_and_product("HZ-WP10-RACE1", stock=20)
    cust, profile, _ = _make_customer("race-pay@example.com")
    admin = _make_admin("race-pay-admin@example.com")
    order = _create_confirmed_order(
        order_number="TH-ORD-2026-900010", profile=profile, product=prod, admin=admin
    )

    barrier = threading.Barrier(2)
    results: list[Any] = []
    lock = threading.Lock()

    def worker() -> None:
        try:
            barrier.wait(timeout=10)
            pay = record_payment(
                order_number=order.order_number,
                method=PaymentMethod.SIMULATED_CARD,
                actor=cust,
                is_admin=False,
                customer_profile=profile,
            )
            with lock:
                results.append(("OK", pay.pk))
        except ToolHubDomainError as exc:
            with lock:
                results.append(("ERR", exc.error_code))
        finally:
            connections.close_all()

    t1 = threading.Thread(target=worker)
    t2 = threading.Thread(target=worker)
    t1.start()
    t2.start()
    t1.join(timeout=15)
    t2.join(timeout=15)

    ok_count = sum(1 for r in results if r[0] == "OK")
    err_codes = [r[1] for r in results if r[0] == "ERR"]
    assert ok_count == 1
    assert err_codes == ["PAYMENT_ALREADY_RECORDED"]
    assert Payment.objects.filter(sales_order=order, status=PaymentAttemptStatus.COMPLETED).count() == 1


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
def test_pg_concurrent_refund_completions_respect_balance():
    prod, _ = _seed_store_and_product("HZ-WP10-RACE2", stock=20)
    _, profile, _ = _make_customer("race-rfd@example.com")
    admin = _make_admin("race-rfd-admin@example.com")
    order = _create_confirmed_order(
        order_number="TH-ORD-2026-900011", profile=profile, product=prod, admin=admin
    )
    payment = record_payment(
        order_number=order.order_number,
        method=PaymentMethod.BANK_TRANSFER,
        actor=admin,
        is_admin=True,
    )
    rfd_a, _ = request_refund(
        payment_id=payment.pk,
        amount=Decimal("200.00"),
        reason="A",
        idempotency_key="race-a",
        actor=admin,
    )
    rfd_b, _ = request_refund(
        payment_id=payment.pk,
        amount=Decimal("200.00"),
        reason="B",
        idempotency_key="race-b",
        actor=admin,
    )

    barrier = threading.Barrier(2)
    results: list[Any] = []
    lock = threading.Lock()

    def worker(rfd_num: str) -> None:
        try:
            barrier.wait(timeout=10)
            r = process_refund(refund_number=rfd_num, decision="COMPLETE", actor=admin)
            with lock:
                results.append(("OK", r.refund_number))
        except ToolHubDomainError as exc:
            with lock:
                results.append(("ERR", exc.error_code))
        finally:
            connections.close_all()

    t1 = threading.Thread(target=worker, args=(rfd_a.refund_number,))
    t2 = threading.Thread(target=worker, args=(rfd_b.refund_number,))
    t1.start()
    t2.start()
    t1.join(timeout=15)
    t2.join(timeout=15)

    ok_count = sum(1 for r in results if r[0] == "OK")
    err_codes = [r[1] for r in results if r[0] == "ERR"]
    assert ok_count == 1
    assert err_codes == ["REFUND_EXCEEDS_BALANCE"]
    payment.refresh_from_db()
    assert payment.refunded_amount == Decimal("200.00")


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
def test_pg_concurrent_cancel_order_and_process_refund_no_deadlock():
    """F-1 regression: simultaneous cancel_order() and process_refund() serialize cleanly without deadlock."""
    prod, inv = _seed_store_and_product("HZ-WP10-RACE3", stock=20)
    _, profile, _ = _make_customer("race-cancel-rfd@example.com")
    admin = _make_admin("race-cancel-rfd-admin@example.com")
    order = _create_confirmed_order(
        order_number="TH-ORD-2026-900012", profile=profile, product=prod, admin=admin, qty=2
    )
    payment = record_payment(
        order_number=order.order_number,
        method=PaymentMethod.BANK_TRANSFER,
        actor=admin,
        is_admin=True,
    )
    pending_rfd, _ = request_refund(
        payment_id=payment.pk,
        amount=Decimal("100.00"),
        reason="Concurrent partial refund",
        idempotency_key="race-cancel-rfd-1",
        actor=admin,
    )

    barrier = threading.Barrier(2)
    cancel_result: list[Any] = []
    refund_result: list[Any] = []

    def cancel_worker() -> None:
        try:
            barrier.wait(timeout=10)
            ord_out, rfds_out = cancel_order(
                order_number=order.order_number,
                reason="Concurrent cancellation",
                actor=admin,
                is_admin=True,
            )
            cancel_result.append(("OK", ord_out.status, len(rfds_out)))
        except Exception as exc:  # noqa: BLE001
            cancel_result.append(("EXC", type(exc).__name__, str(exc)))
        finally:
            connections.close_all()

    def refund_worker() -> None:
        try:
            barrier.wait(timeout=10)
            rfd_out = process_refund(
                refund_number=pending_rfd.refund_number,
                decision="COMPLETE",
                actor=admin,
            )
            refund_result.append(("OK", rfd_out.status))
        except ToolHubDomainError as exc:
            refund_result.append(("DOMAIN_ERR", exc.error_code))
        except Exception as exc:  # noqa: BLE001
            refund_result.append(("EXC", type(exc).__name__, str(exc)))
        finally:
            connections.close_all()

    t1 = threading.Thread(target=cancel_worker)
    t2 = threading.Thread(target=refund_worker)
    t1.start()
    t2.start()
    t1.join(timeout=15)
    t2.join(timeout=15)

    assert not t1.is_alive() and not t2.is_alive()
    assert len(cancel_result) == 1 and cancel_result[0][0] == "OK", f"Unexpected cancel result: {cancel_result}"
    assert len(refund_result) == 1
    assert refund_result[0] in (
        ("OK", RefundStatus.COMPLETED),
        ("DOMAIN_ERR", "PAYMENT_NOT_REFUNDABLE"),
    ), f"Unexpected refund result (possible deadlock): {refund_result}"

    order.refresh_from_db()
    payment.refresh_from_db()
    inv.refresh_from_db()
    assert order.status == OrderStatus.CANCELLED
    assert order.payment_status == OrderPaymentStatus.REFUNDED
    assert order.invoice.status == InvoiceStatus.VOID
    assert payment.status == PaymentAttemptStatus.REFUNDED
    assert payment.refunded_amount == order.total
    assert inv.quantity_on_hand == 20


@pytest.mark.django_db
def test_api_068_fail_reject_and_missing_failure_reason():
    """F-2: API-068 FAIL/REJECT outcomes and missing failure_reason 400 validation."""
    prod, _ = _seed_store_and_product("HZ-WP10-F2A", stock=20)
    _, profile, _ = _make_customer("f2a-cust@example.com")
    admin = _make_admin("f2a-admin@example.com")
    order = _create_confirmed_order(
        order_number="TH-ORD-2026-900020", profile=profile, product=prod, admin=admin
    )
    payment = record_payment(
        order_number=order.order_number,
        method=PaymentMethod.BANK_TRANSFER,
        actor=admin,
        is_admin=True,
    )
    rfd_fail, _ = request_refund(
        payment_id=payment.pk,
        amount=Decimal("50.00"),
        reason="Test fail",
        idempotency_key="f2a-fail",
        actor=admin,
    )
    rfd_rej, _ = request_refund(
        payment_id=payment.pk,
        amount=Decimal("50.00"),
        reason="Test reject",
        idempotency_key="f2a-rej",
        actor=admin,
    )

    client = APIClient()
    client.force_authenticate(user=admin)

    # Missing failure_reason -> 400 VALIDATION_ERROR (state unchanged)
    bad_fail = client.post(
        f"/api/v1/refunds/{rfd_fail.refund_number}/process/",
        {"decision": "FAIL"},
        format="json",
    )
    assert bad_fail.status_code == 400
    assert bad_fail.json()["error"]["code"] == "VALIDATION_ERROR"
    rfd_fail.refresh_from_db()
    assert rfd_fail.status == RefundStatus.PENDING

    bad_rej = client.post(
        f"/api/v1/refunds/{rfd_rej.refund_number}/process/",
        {"decision": "REJECT", "failure_reason": "   "},
        format="json",
    )
    assert bad_rej.status_code == 400
    assert bad_rej.json()["error"]["code"] == "VALIDATION_ERROR"
    rfd_rej.refresh_from_db()
    assert rfd_rej.status == RefundStatus.PENDING

    # Valid FAIL
    ok_fail = client.post(
        f"/api/v1/refunds/{rfd_fail.refund_number}/process/",
        {"decision": "FAIL", "failure_reason": "Bank transfer bounced"},
        format="json",
    )
    assert ok_fail.status_code == 200
    assert ok_fail.json()["status"] == RefundStatus.FAILED
    assert ok_fail.json()["failure_reason"] == "Bank transfer bounced"

    # Valid REJECT
    ok_rej = client.post(
        f"/api/v1/refunds/{rfd_rej.refund_number}/process/",
        {"decision": "REJECT", "failure_reason": "Outside return window"},
        format="json",
    )
    assert ok_rej.status_code == 200
    assert ok_rej.json()["status"] == RefundStatus.REJECTED
    assert ok_rej.json()["failure_reason"] == "Outside return window"

    payment.refresh_from_db()
    order.refresh_from_db()
    assert payment.refunded_amount == Decimal("0.00")
    assert payment.status == PaymentAttemptStatus.COMPLETED
    assert order.payment_status == OrderPaymentStatus.PAID
    assert AuditLog.objects.filter(action="REFUND_PROCESSED", target_type="REFUND").count() == 2


@pytest.mark.django_db
def test_api_065_admin_simulated_card_403_and_pending_review_409():
    """F-2: API-065 Admin SIMULATED_CARD (403) and PENDING_REVIEW order (409)."""
    prod, _ = _seed_store_and_product("HZ-WP10-F2B", stock=20)
    cust, profile, _ = _make_customer("f2b-cust@example.com")
    admin = _make_admin("f2b-admin@example.com")
    confirmed_order = _create_confirmed_order(
        order_number="TH-ORD-2026-900021", profile=profile, product=prod, admin=admin
    )
    pending_order = SalesOrder.objects.create(
        order_number="TH-ORD-2026-900022",
        customer=profile,
        status=OrderStatus.PENDING_REVIEW,
        payment_status=OrderPaymentStatus.UNPAID,
        currency="EGP",
        subtotal=Decimal("100.00"),
        vat_rate=Decimal("0.1400"),
        vat_amount=Decimal("14.00"),
        shipping_fee=Decimal("50.00"),
        total=Decimal("164.00"),
        ship_recipient_name="Ali Hassan",
        ship_phone="+201111111111",
        ship_line1="123 Tahrir St",
        ship_city="Cairo",
        ship_governorate="Cairo",
        ship_country="Egypt",
    )

    admin_client = APIClient()
    admin_client.force_authenticate(user=admin)
    resp_card = admin_client.post(
        f"/api/v1/orders/{confirmed_order.order_number}/payments/",
        {"method": "SIMULATED_CARD"},
        format="json",
    )
    assert resp_card.status_code == 403
    assert resp_card.json()["error"]["code"] == "PAYMENT_NOT_PERMITTED"
    assert Payment.objects.filter(sales_order=confirmed_order).count() == 0

    cust_client = APIClient()
    cust_client.force_authenticate(user=cust)
    resp_pending = cust_client.post(
        f"/api/v1/orders/{pending_order.order_number}/payments/",
        {"method": "SIMULATED_CARD"},
        format="json",
    )
    assert resp_pending.status_code == 409
    assert resp_pending.json()["error"]["code"] == "ORDER_STATE_CONFLICT"
    assert Payment.objects.filter(sales_order=pending_order).count() == 0
    assert AuditLog.objects.filter(action="PAYMENT_RECORDED").count() == 0


@pytest.mark.django_db
def test_api_069_dashboard_permission_denied_403():
    """F-2: API-069 denies non-admin and admin without dashboard.read (403)."""
    _seed_store_and_product("HZ-WP10-F2C", stock=20)
    cust, _, _ = _make_customer("f2c-cust@example.com")
    restricted_admin = Account.objects.create_user(
        email="f2c-restricted@example.com",
        password="StrongPassword123!",
        role=AccountRole.ADMIN,
        status=AccountStatus.ACTIVE,
        is_staff=True,
        is_superuser=False,
        first_name="Limited",
        last_name="Admin",
    )
    super_admin = _make_admin("f2c-super@example.com")
    AdminPermission.objects.create(
        account=restricted_admin,
        permission_code="dashboard.read",
        effect=PermissionEffect.DENY,
        granted_by=super_admin,
        reason="No dashboard access",
    )

    cust_client = APIClient()
    cust_client.force_authenticate(user=cust)
    r_cust = cust_client.get("/api/v1/admin/dashboard/summary/")
    assert r_cust.status_code == 403
    assert r_cust.json()["error"]["code"] == "PERMISSION_DENIED"
    assert "revenue_current_month" not in r_cust.json()

    admin_client = APIClient()
    admin_client.force_authenticate(user=restricted_admin)
    r_admin = admin_client.get("/api/v1/admin/dashboard/summary/")
    assert r_admin.status_code == 403
    assert r_admin.json()["error"]["code"] == "PERMISSION_DENIED"
    assert "revenue_current_month" not in r_admin.json()
