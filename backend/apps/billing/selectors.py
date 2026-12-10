"""Billing read selectors (API-061..063 & WP-03 closure obligation hook)."""
from __future__ import annotations

from datetime import datetime
from typing import Any

from django.db.models import Prefetch, QuerySet

from apps.billing.models import Invoice, InvoiceItem, InvoiceStatus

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
