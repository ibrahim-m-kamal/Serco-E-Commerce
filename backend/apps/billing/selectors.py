"""Billing read selectors (API-061..069 & WP-03 closure obligation hook)."""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from django.db.models import F, Prefetch, QuerySet, Sum
from django.utils import timezone

from apps.billing.models import (
    Invoice,
    InvoiceItem,
    InvoiceStatus,
    Payment,
    PaymentAttemptStatus,
    Refund,
    RefundStatus,
)
from apps.inventory.models import Inventory
from apps.orders.models import OrderPaymentStatus, OrderStatus, SalesOrder
from apps.quotations.models import Quotation, QuotationStatus
from apps.store_settings.selectors import current as get_current_settings

ALLOWED_INVOICE_ORDERINGS = frozenset({"issued_at", "-issued_at", "total", "-total", "id", "-id"})


def has_unpaid_invoices(profile: Any) -> bool:
    """WP-03 closure obligation hook: True if customer has any ISSUED invoice on an UNPAID order."""
    return Invoice.objects.filter(
        sales_order__customer=profile,
        status=InvoiceStatus.ISSUED,
        sales_order__payment_status="UNPAID",
    ).exists()


def _invoice_base_queryset() -> QuerySet[Invoice]:
    items_prefetch = Prefetch("items", queryset=InvoiceItem.objects.order_by("id"))
    return Invoice.objects.select_related("sales_order").prefetch_related(items_prefetch)


def list_invoices(
    *,
    customer_profile: Any = None,
    status: str | None = None,
    issued_after: datetime | None = None,
    issued_before: datetime | None = None,
    ordering: str = "-issued_at",
) -> QuerySet[Invoice]:
    qs = _invoice_base_queryset()
    if customer_profile is not None:
        qs = qs.filter(sales_order__customer=customer_profile)
    if status:
        qs = qs.filter(status=status)
    if issued_after is not None:
        qs = qs.filter(issued_at__gte=issued_after)
    if issued_before is not None:
        qs = qs.filter(issued_at__lte=issued_before)
    return qs.order_by(ordering, "-id") if ordering not in ("id", "-id") else qs.order_by(ordering)


def get_invoice_by_number(*, invoice_number: str, customer_profile: Any = None) -> Invoice | None:
    qs = _invoice_base_queryset().filter(invoice_number=invoice_number)
    if customer_profile is not None:
        qs = qs.filter(sales_order__customer=customer_profile)
    return qs.first()


def list_order_payments(*, order_number: str, customer_profile: Any = None) -> tuple[SalesOrder | None, QuerySet[Payment]]:
    """API-064: Load order (owner-scoped for customers) and its payments ordered by created_at."""
    order_qs = SalesOrder.objects.filter(order_number=order_number)
    if customer_profile is not None:
        order_qs = order_qs.filter(customer=customer_profile)
    order = order_qs.first()
    if order is None:
        return None, Payment.objects.none()
    return order, Payment.objects.filter(sales_order=order).order_by("created_at", "id")


def list_payment_refunds(*, payment_id: int, customer_profile: Any = None) -> tuple[Payment | None, QuerySet[Refund]]:
    """API-066: Load payment (owner-scoped for customers) and its refunds ordered by created_at."""
    pay_qs = Payment.objects.select_related("sales_order").filter(pk=payment_id)
    if customer_profile is not None:
        pay_qs = pay_qs.filter(sales_order__customer=customer_profile)
    payment = pay_qs.first()
    if payment is None:
        return None, Refund.objects.none()
    return payment, Refund.objects.select_related("requested_by", "processed_by").filter(
        payment=payment
    ).order_by("created_at", "id")


def get_dashboard_summary(*, now: datetime | None = None, low_stock_threshold: int = 5) -> dict[str, Any]:
    """API-069 / DM-80: Live Admin Dashboard Summary with Africa/Cairo month boundaries."""
    cairo_tz = ZoneInfo("Africa/Cairo")
    ref_utc = now if now is not None else timezone.now()
    ref_cairo = ref_utc.astimezone(cairo_tz)
    month_start_cairo = ref_cairo.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    if month_start_cairo.month == 12:
        next_month_cairo = month_start_cairo.replace(year=month_start_cairo.year + 1, month=1)
    else:
        next_month_cairo = month_start_cairo.replace(month=month_start_cairo.month + 1)

    pending_orders = SalesOrder.objects.filter(status=OrderStatus.PENDING_REVIEW).count()
    pending_quotations = Quotation.objects.filter(
        status__in=[QuotationStatus.SUBMITTED, QuotationStatus.UNDER_REVIEW]
    ).count()
    low_stock_products = (
        Inventory.objects.annotate(available_qty=F("quantity_on_hand") - F("quantity_reserved"))
        .filter(available_qty__lte=low_stock_threshold)
        .count()
    )
    unpaid_confirmed_orders = SalesOrder.objects.filter(
        status__in=[OrderStatus.CONFIRMED, OrderStatus.DELIVERED],
        payment_status=OrderPaymentStatus.UNPAID,
    ).count()

    gross_paid_agg = Payment.objects.filter(
        status__in=[
            PaymentAttemptStatus.COMPLETED,
            PaymentAttemptStatus.PARTIALLY_REFUNDED,
            PaymentAttemptStatus.REFUNDED,
        ],
        paid_at__gte=month_start_cairo,
        paid_at__lt=next_month_cairo,
    ).aggregate(total=Sum("amount"))
    gross_paid = gross_paid_agg["total"] or Decimal("0.00")

    refunded_agg = Refund.objects.filter(
        status=RefundStatus.COMPLETED,
        completed_at__gte=month_start_cairo,
        completed_at__lt=next_month_cairo,
    ).aggregate(total=Sum("amount"))
    refunded = refunded_agg["total"] or Decimal("0.00")

    net = gross_paid - refunded
    store = get_current_settings()

    return {
        "pending_orders": pending_orders,
        "pending_quotations": pending_quotations,
        "low_stock_products": low_stock_products,
        "unpaid_confirmed_orders": unpaid_confirmed_orders,
        "revenue_current_month": {
            "currency": store.currency,
            "gross_paid": f"{gross_paid:.2f}",
            "refunded": f"{refunded:.2f}",
            "net": f"{net:.2f}",
        },
    }
