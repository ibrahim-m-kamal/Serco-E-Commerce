"""Quotations read selectors (API-055..056)."""
from __future__ import annotations

from typing import Any

from django.db.models import Prefetch, QuerySet

from apps.quotations.models import Quotation, QuotationItem

ALLOWED_QUOTATION_ORDERINGS = frozenset({"submitted_at", "-submitted_at", "valid_until", "-valid_until", "id", "-id"})


def _quotation_base_queryset() -> QuerySet[Quotation]:
    items_prefetch = Prefetch("items", queryset=QuotationItem.objects.order_by("id"))
    return (
        Quotation.objects.select_related(
            "customer",
            "customer__account",
            "responded_by",
            "sales_order",
        )
        .prefetch_related(items_prefetch)
    )


def list_quotations(
    *,
    customer_profile: Any = None,
    status: str | None = None,
    ordering: str = "-submitted_at",
) -> QuerySet[Quotation]:
    qs = _quotation_base_queryset()
    if customer_profile is not None:
        qs = qs.filter(customer=customer_profile)
    if status:
        qs = qs.filter(status=status)
    return qs.order_by(ordering, "-id") if ordering not in ("id", "-id") else qs.order_by(ordering)


def get_quotation_by_number(*, quotation_number: str, customer_profile: Any = None) -> Quotation | None:
    qs = _quotation_base_queryset().filter(quotation_number=quotation_number)
    if customer_profile is not None:
        qs = qs.filter(customer=customer_profile)
    return qs.first()
