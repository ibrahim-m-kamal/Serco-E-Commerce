"""Orders lifecycle services: checkout, confirm, reject, cancel, deliver, expire_reservations."""
from __future__ import annotations

from datetime import timedelta
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from django.db import connection, transaction
from django.utils import timezone

from apps.accounts.models import Address
from apps.billing.models import Invoice
from apps.billing.services import issue_invoice, refund_remaining, void_invoice
from apps.cart.models import Cart, CartItem
from apps.cart.services import clear as clear_cart
from apps.inventory import services as inventory_services
from apps.orders.models import OrderPaymentStatus, OrderStatus, SalesOrder, SalesOrderItem
from apps.orders.selectors import get_order_by_number
from apps.store_settings.selectors import current as get_current_settings
from common.audit import record_audit
from common.currency import DEFAULT_CURRENCY, ensure_products_usd
from common.exceptions import ToolHubDomainError
from common.middleware import get_client_ip

TWO_PLACES = Decimal("0.01")


def _q2(val: Decimal) -> Decimal:
    return val.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def _audit_meta(request: Any) -> dict[str, Any]:
    if request is None:
        return {}
    return {
        "ip_address": get_client_ip(request),
        "user_agent": str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        "request_id": getattr(request, "request_id", None),
    }


def _next_order_number(now: Any) -> str:
    with connection.cursor() as cursor:
        cursor.execute("SELECT nextval('sales_order_number_seq')")
        row = cursor.fetchone()
    seq = int(row[0]) if row else 1
    return f"TH-ORD-{now.year}-{seq:06d}"


def _resolve_shipping_snapshot(
    *,
    profile: Any,
    address_id: int | None,
    delivery: dict[str, Any] | None,
) -> dict[str, Any]:
    if address_id is not None and delivery is not None:
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message="Provide either 'address_id' or 'delivery', not both.",
        )
    if address_id is None and delivery is None:
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message="Either 'address_id' or 'delivery' is required.",
        )

    if address_id is not None:
        addr = Address.objects.filter(pk=address_id, customer=profile).first()
        if addr is None:
            raise ToolHubDomainError("ADDRESS_NOT_FOUND", message="Shipping address not found.")
        return {
            "ship_recipient_name": addr.recipient_name,
            "ship_phone": addr.phone,
            "ship_line1": addr.line1,
            "ship_line2": addr.line2,
            "ship_city": addr.city,
            "ship_governorate": addr.governorate,
            "ship_postal_code": addr.postal_code,
            "ship_country": addr.country,
        }

    assert delivery is not None
    return {
        "ship_recipient_name": delivery["recipient_name"],
        "ship_phone": delivery["phone"],
        "ship_line1": delivery["line1"],
        "ship_line2": delivery.get("line2"),
        "ship_city": delivery["city"],
        "ship_governorate": delivery["governorate"],
        "ship_postal_code": delivery.get("postal_code"),
        "ship_country": delivery.get("country") or "Egypt",
    }


def _extract_product_names(product: Any) -> tuple[str, str]:
    by_lang = {t.language_id: t.name for t in product.translations.all()}
    name_en = by_lang.get("en") or by_lang.get("ar") or product.sku
    name_ar = by_lang.get("ar") or name_en
    return name_en, name_ar


def place_order(
    *,
    profile: Any,
    address_id: int | None = None,
    delivery: dict[str, Any] | None = None,
    customer_note: str | None = None,
    request: Any = None,
) -> SalesOrder:
    """API-047: Checkout from customer's cart, reserving stock and clearing cart atomically."""
    ship = _resolve_shipping_snapshot(profile=profile, address_id=address_id, delivery=delivery)

    with transaction.atomic():
        cart = Cart.objects.select_for_update().filter(customer=profile).first()
        if cart is None:
            raise ToolHubDomainError("CART_EMPTY", message="Your shopping cart is empty.")

        cart_items = list(
            CartItem.objects.select_for_update()
            .select_related("product")
            .prefetch_related("product__translations")
            .filter(cart=cart)
            .order_by("product_id")
        )
        if not cart_items:
            raise ToolHubDomainError("CART_EMPTY", message="Your shopping cart is empty.")

        store = get_current_settings()
        vat_rate = Decimal(store.vat_rate)
        shipping_fee = _q2(Decimal(store.shipping_fee))
        ensure_products_usd((ci.product for ci in cart_items), context="order checkout")
        currency = DEFAULT_CURRENCY

        now = timezone.now()
        reservation_expires_at = now + timedelta(hours=store.reservation_window_hours)

        computed_lines: list[dict[str, Any]] = []
        subtotal = Decimal("0.00")
        vat_amount = Decimal("0.00")
        reserve_lines: list[tuple[int, int]] = []

        for ci in cart_items:
            product = ci.product
            if not product.is_active:
                raise ToolHubDomainError(
                    "PRODUCT_INACTIVE",
                    message=f"Product '{product.sku}' is inactive and cannot be ordered.",
                )
            unit_price = _q2(Decimal(product.price))
            line_sub = _q2(unit_price * ci.quantity)
            line_vat = _q2(line_sub * vat_rate)
            line_tot = _q2(line_sub + line_vat)
            name_en, name_ar = _extract_product_names(product)

            subtotal += line_sub
            vat_amount += line_vat
            reserve_lines.append((product.pk, ci.quantity))
            computed_lines.append(
                {
                    "product": product,
                    "sku_snapshot": product.sku,
                    "name_en_snapshot": name_en,
                    "name_ar_snapshot": name_ar,
                    "unit_price": unit_price,
                    "quantity": ci.quantity,
                    "line_subtotal": line_sub,
                    "line_vat_amount": line_vat,
                    "line_total": line_tot,
                }
            )

        subtotal = _q2(subtotal)
        vat_amount = _q2(vat_amount)
        total = _q2(subtotal + vat_amount + shipping_fee)

        order = SalesOrder.objects.create(
            order_number=_next_order_number(now),
            customer=profile,
            status=OrderStatus.PENDING_REVIEW,
            payment_status=OrderPaymentStatus.UNPAID,
            currency=currency,
            subtotal=subtotal,
            vat_rate=vat_rate,
            vat_amount=vat_amount,
            shipping_fee=shipping_fee,
            total=total,
            customer_note=customer_note,
            placed_at=now,
            reservation_expires_at=reservation_expires_at,
            **ship,
        )

        for line in computed_lines:
            SalesOrderItem.objects.create(sales_order=order, **line)

        inventory_services.reserve(
            sales_order_id=order.pk,
            lines=reserve_lines,
            performed_by=profile.account,
        )

        clear_cart(profile)

        record_audit(
            action="ORDER_PLACED",
            target_type="SALES_ORDER",
            target_id=str(order.pk),
            actor_account=profile.account,
            outcome="SUCCESS",
            previous_values=None,
            new_values={
                "order_number": order.order_number,
                "status": order.status,
                "total": str(order.total),
                "currency": order.currency,
            },
            **_audit_meta(request),
        )

    loaded = get_order_by_number(order_number=order.order_number)
    assert loaded is not None
    return loaded


def confirm_order(
    *,
    order_number: str,
    actor: Any,
    request: Any = None,
) -> tuple[SalesOrder, Invoice]:
    """API-050: Confirm PENDING_REVIEW order, commit stock, and issue invoice in one tx."""
    with transaction.atomic():
        order = (
            SalesOrder.objects.select_for_update()
            .select_related("customer", "customer__account")
            .filter(order_number=order_number)
            .first()
        )
        if order is None:
            raise ToolHubDomainError("NOT_FOUND", message="Order not found.")

        if order.status != OrderStatus.PENDING_REVIEW or order.stock_committed_at is not None:
            raise ToolHubDomainError(
                "ORDER_STATE_CONFLICT",
                message="Only pending orders that have not committed stock can be confirmed.",
            )

        now = timezone.now()
        if order.reservation_expires_at is not None and now > order.reservation_expires_at:
            raise ToolHubDomainError(
                "RESERVATION_EXPIRED",
                message="The stock reservation for this order has expired.",
            )

        lines = [
            (item.product_id, item.quantity)
            for item in order.items.all().order_by("product_id")
        ]
        inventory_services.commit(
            sales_order_id=order.pk,
            lines=lines,
            performed_by=actor,
        )

        previous_status = order.status
        order.status = OrderStatus.CONFIRMED
        order.confirmed_at = now
        order.stock_committed_at = now
        order.confirmed_by = actor
        order.save(
            update_fields=[
                "status",
                "confirmed_at",
                "stock_committed_at",
                "confirmed_by",
                "updated_at",
            ]
        )

        invoice = issue_invoice(order, actor=actor, request=request)

        record_audit(
            action="ORDER_CONFIRMED",
            target_type="SALES_ORDER",
            target_id=str(order.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values={"status": previous_status},
            new_values={
                "status": order.status,
                "order_number": order.order_number,
                "invoice_number": invoice.invoice_number,
            },
            **_audit_meta(request),
        )

    loaded = get_order_by_number(order_number=order.order_number)
    assert loaded is not None
    return loaded, invoice


def reject_order(
    *,
    order_number: str,
    actor: Any,
    reason: str,
    request: Any = None,
) -> SalesOrder:
    """API-051: Reject PENDING_REVIEW order and release its stock reservation."""
    with transaction.atomic():
        order = (
            SalesOrder.objects.select_for_update()
            .filter(order_number=order_number)
            .first()
        )
        if order is None:
            raise ToolHubDomainError("NOT_FOUND", message="Order not found.")

        if order.status != OrderStatus.PENDING_REVIEW:
            raise ToolHubDomainError(
                "ORDER_STATE_CONFLICT",
                message="Only pending orders can be rejected.",
            )

        lines = [
            (item.product_id, item.quantity)
            for item in order.items.all().order_by("product_id")
        ]
        inventory_services.release(
            sales_order_id=order.pk,
            lines=lines,
            performed_by=actor,
        )

        previous_status = order.status
        order.status = OrderStatus.REJECTED
        order.rejected_at = timezone.now()
        order.save(update_fields=["status", "rejected_at", "updated_at"])

        record_audit(
            action="ORDER_REJECTED",
            target_type="SALES_ORDER",
            target_id=str(order.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values={"status": previous_status},
            new_values={
                "status": order.status,
                "order_number": order.order_number,
                "reason": reason,
            },
            **_audit_meta(request),
        )

    loaded = get_order_by_number(order_number=order.order_number)
    assert loaded is not None
    return loaded


def cancel_order(
    *,
    order_number: str,
    actor: Any,
    reason: str,
    is_admin: bool,
    customer_profile: Any = None,
    request: Any = None,
) -> tuple[SalesOrder, list[dict[str, Any]]]:
    """API-052: Cancel PENDING_REVIEW (owner/admin) or CONFIRMED (admin only) order."""
    with transaction.atomic():
        qs = SalesOrder.objects.select_for_update().filter(order_number=order_number)
        if not is_admin:
            qs = qs.filter(customer=customer_profile)
        order = qs.first()
        if order is None:
            raise ToolHubDomainError("NOT_FOUND", message="Order not found.")

        if order.status == OrderStatus.DELIVERED:
            raise ToolHubDomainError(
                "INVALID_TRANSITION",
                message="Delivered orders cannot be cancelled.",
            )
        if order.status not in (OrderStatus.PENDING_REVIEW, OrderStatus.CONFIRMED):
            raise ToolHubDomainError(
                "ORDER_STATE_CONFLICT",
                message="Order cannot be cancelled from its current status.",
            )
        if order.status == OrderStatus.CONFIRMED and not is_admin:
            raise ToolHubDomainError(
                "PERMISSION_DENIED",
                message="Only an administrator can cancel a confirmed order.",
            )

        lines = [
            (item.product_id, item.quantity)
            for item in order.items.all().order_by("product_id")
        ]
        refunds: list[dict[str, Any]] = []
        previous_status = order.status

        if order.status == OrderStatus.PENDING_REVIEW:
            inventory_services.release(
                sales_order_id=order.pk,
                lines=lines,
                performed_by=actor,
            )
        else:
            inventory_services.restore(
                sales_order_id=order.pk,
                lines=lines,
                performed_by=actor,
            )
            void_invoice(order, actor=actor, request=request)
            refunds = refund_remaining(order, actor=actor, request=request)

        order.status = OrderStatus.CANCELLED
        order.cancelled_at = timezone.now()
        order.cancelled_by = actor
        order.cancellation_reason = reason
        order.save(
            update_fields=[
                "status",
                "cancelled_at",
                "cancelled_by",
                "cancellation_reason",
                "updated_at",
            ]
        )

        record_audit(
            action="ORDER_CANCELLED",
            target_type="SALES_ORDER",
            target_id=str(order.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values={"status": previous_status},
            new_values={
                "status": order.status,
                "order_number": order.order_number,
                "reason": reason,
            },
            **_audit_meta(request),
        )

    loaded = get_order_by_number(order_number=order.order_number)
    assert loaded is not None
    return loaded, refunds


def mark_delivered(
    *,
    order_number: str,
    actor: Any,
    request: Any = None,
) -> SalesOrder:
    """API-053: Mark a CONFIRMED order as DELIVERED."""
    with transaction.atomic():
        order = (
            SalesOrder.objects.select_for_update()
            .filter(order_number=order_number)
            .first()
        )
        if order is None:
            raise ToolHubDomainError("NOT_FOUND", message="Order not found.")

        if order.status != OrderStatus.CONFIRMED:
            raise ToolHubDomainError(
                "ORDER_STATE_CONFLICT",
                message="Only confirmed orders can be marked as delivered.",
            )

        previous_status = order.status
        order.status = OrderStatus.DELIVERED
        order.delivered_at = timezone.now()
        order.save(update_fields=["status", "delivered_at", "updated_at"])

        record_audit(
            action="ORDER_DELIVERED",
            target_type="SALES_ORDER",
            target_id=str(order.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values={"status": previous_status},
            new_values={"status": order.status, "order_number": order.order_number},
            **_audit_meta(request),
        )

    loaded = get_order_by_number(order_number=order.order_number)
    assert loaded is not None
    return loaded


def expire_reservations() -> int:
    """Release expired PENDING_REVIEW order reservations (1 atomic transaction per order)."""
    now = timezone.now()
    expired_ids = list(
        SalesOrder.objects.filter(
            status=OrderStatus.PENDING_REVIEW,
            reservation_expires_at__lte=now,
        ).values_list("id", flat=True)
    )

    expired_count = 0
    for order_id in expired_ids:
        with transaction.atomic():
            order = (
                SalesOrder.objects.select_for_update()
                .filter(pk=order_id)
                .first()
            )
            if (
                order is None
                or order.status != OrderStatus.PENDING_REVIEW
                or order.reservation_expires_at is None
                or order.reservation_expires_at > now
            ):
                continue

            lines = [
                (item.product_id, item.quantity)
                for item in order.items.all().order_by("product_id")
            ]
            inventory_services.release(
                sales_order_id=order.pk,
                lines=lines,
                performed_by=None,
            )

            order.status = OrderStatus.CANCELLED
            order.cancelled_at = now
            order.cancelled_by = None
            order.cancellation_reason = "reservation expired"
            order.save(
                update_fields=[
                    "status",
                    "cancelled_at",
                    "cancelled_by",
                    "cancellation_reason",
                    "updated_at",
                ]
            )

            record_audit(
                action="ORDER_CANCELLED",
                target_type="SALES_ORDER",
                target_id=str(order.pk),
                actor_account=None,
                outcome="SUCCESS",
                previous_values={"status": OrderStatus.PENDING_REVIEW},
                new_values={
                    "status": OrderStatus.CANCELLED,
                    "order_number": order.order_number,
                    "reason": "reservation expired",
                },
            )
            expired_count += 1

    return expired_count


def place_order_from_quotation(
    *,
    quotation: Any,
    actor: Any,
    request: Any = None,
) -> SalesOrder:
    """WP-09 conversion hook: create PENDING_REVIEW SalesOrder from QUOTED Quotation (caller's tx).

    Preserves quoted unit prices and quotation.vat_rate, applies current store_setting.shipping_fee,
    reserves stock via inventory.services.reserve(), and does NOT touch the customer's cart.
    """
    profile = quotation.customer
    account = profile.account
    store = get_current_settings()

    addr = (
        Address.objects.filter(customer=profile, is_default=True).first()
        or Address.objects.filter(customer=profile).order_by("id").first()
    )
    if addr is not None:
        ship = {
            "ship_recipient_name": addr.recipient_name,
            "ship_phone": addr.phone,
            "ship_line1": addr.line1,
            "ship_line2": addr.line2,
            "ship_city": addr.city,
            "ship_governorate": addr.governorate,
            "ship_postal_code": addr.postal_code,
            "ship_country": addr.country,
        }
    else:
        fallback_name = profile.company_name or f"{account.first_name} {account.last_name}".strip() or account.email
        ship = {
            "ship_recipient_name": fallback_name[:150],
            "ship_phone": (account.phone or "+20000000000")[:20],
            "ship_line1": "On file",
            "ship_line2": None,
            "ship_city": "Cairo",
            "ship_governorate": "Cairo",
            "ship_postal_code": None,
            "ship_country": "Egypt",
        }

    vat_rate = Decimal(quotation.vat_rate)
    shipping_fee = _q2(Decimal(store.shipping_fee))
    now = timezone.now()
    reservation_expires_at = now + timedelta(hours=store.reservation_window_hours)

    subtotal = Decimal("0.00")
    vat_amount = Decimal("0.00")
    reserve_lines: list[tuple[int, int]] = []
    computed_lines: list[dict[str, Any]] = []

    for qi in quotation.items.all().order_by("product_id"):
        unit_price = _q2(Decimal(qi.quoted_unit_price))
        line_sub = _q2(unit_price * qi.requested_quantity)
        line_vat = _q2(line_sub * vat_rate)
        line_tot = _q2(line_sub + line_vat)

        subtotal += line_sub
        vat_amount += line_vat
        reserve_lines.append((qi.product_id, qi.requested_quantity))
        computed_lines.append(
            {
                "product_id": qi.product_id,
                "sku_snapshot": qi.sku_snapshot,
                "name_en_snapshot": qi.name_en_snapshot,
                "name_ar_snapshot": qi.name_ar_snapshot,
                "unit_price": unit_price,
                "quantity": qi.requested_quantity,
                "line_subtotal": line_sub,
                "line_vat_amount": line_vat,
                "line_total": line_tot,
            }
        )

    subtotal = _q2(subtotal)
    vat_amount = _q2(vat_amount)
    total = _q2(subtotal + vat_amount + shipping_fee)

    order = SalesOrder.objects.create(
        order_number=_next_order_number(now),
        customer=profile,
        quotation=quotation,
        status=OrderStatus.PENDING_REVIEW,
        payment_status=OrderPaymentStatus.UNPAID,
        currency=quotation.currency,
        subtotal=subtotal,
        vat_rate=vat_rate,
        vat_amount=vat_amount,
        shipping_fee=shipping_fee,
        total=total,
        customer_note=quotation.customer_note,
        placed_at=now,
        reservation_expires_at=reservation_expires_at,
        **ship,
    )

    for line in computed_lines:
        SalesOrderItem.objects.create(sales_order=order, **line)

    inventory_services.reserve(
        sales_order_id=order.pk,
        lines=reserve_lines,
        performed_by=actor,
    )

    record_audit(
        action="ORDER_PLACED",
        target_type="SALES_ORDER",
        target_id=str(order.pk),
        actor_account=actor,
        outcome="SUCCESS",
        previous_values=None,
        new_values={
            "order_number": order.order_number,
            "quotation_number": quotation.quotation_number,
            "status": order.status,
            "total": str(order.total),
            "currency": order.currency,
        },
        **_audit_meta(request),
    )
    return order
