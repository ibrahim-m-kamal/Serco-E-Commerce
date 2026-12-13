"""Orders read selectors (API-048..049 & WP-03 closure obligation hook)."""
from __future__ import annotations

from datetime import datetime
from typing import Any

from django.db.models import Prefetch, QuerySet

from apps.orders.models import OrderStatus, SalesOrder, SalesOrderItem

# Customer cursor-paginated orderings (unique / nearly-unique fields only; excludes non-unique total).
ALLOWED_ORDER_ORDERINGS = frozenset({"placed_at", "-placed_at", "id", "-id"})

# Admin page-number-paginated orderings preserve full support including total / -total.
ALLOWED_ADMIN_ORDER_ORDERINGS = frozenset({"placed_at", "-placed_at", "total", "-total", "id", "-id"})


def resolve_order_ordering_tuple(ordering: str) -> tuple[str, ...]:
    """Return a deterministic ordering tuple with matching-direction `id` tie-breaker."""
    if ordering in ("id", "-id"):
        return (ordering,)
    tie_breaker = "-id" if ordering.startswith("-") else "id"
    return (ordering, tie_breaker)


def has_pending_review_orders(profile: Any) -> bool:
    """WP-03 closure obligation hook: True if customer has any PENDING_REVIEW order."""
    return SalesOrder.objects.filter(
        customer=profile,
        status=OrderStatus.PENDING_REVIEW,
    ).exists()


def _order_base_queryset() -> QuerySet[SalesOrder]:
    items_prefetch = Prefetch("items", queryset=SalesOrderItem.objects.order_by("id"))
    return (
        SalesOrder.objects.select_related(
            "customer",
            "customer__account",
            "confirmed_by",
            "cancelled_by",
            "invoice",
        )
        .prefetch_related(items_prefetch)
    )


def list_orders(
    *,
    customer_profile: Any = None,
    status: str | None = None,
    payment_status: str | None = None,
    placed_after: datetime | None = None,
    placed_before: datetime | None = None,
    ordering: str = "-placed_at",
) -> QuerySet[SalesOrder]:
    qs = _order_base_queryset()
    if customer_profile is not None:
        qs = qs.filter(customer=customer_profile)
    if status:
        qs = qs.filter(status=status)
    if payment_status:
        qs = qs.filter(payment_status=payment_status)
    if placed_after is not None:
        qs = qs.filter(placed_at__gte=placed_after)
    if placed_before is not None:
        qs = qs.filter(placed_at__lte=placed_before)
    return qs.order_by(*resolve_order_ordering_tuple(ordering))


def get_order_by_number(*, order_number: str, customer_profile: Any = None) -> SalesOrder | None:
    qs = _order_base_queryset().filter(order_number=order_number)
    if customer_profile is not None:
        qs = qs.filter(customer=customer_profile)
    return qs.first()
