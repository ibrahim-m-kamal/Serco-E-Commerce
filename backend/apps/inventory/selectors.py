"""Read queries for inventory positions and stock ledger (API-038, API-039, API-041)."""
from __future__ import annotations

from datetime import datetime

from django.db.models import F, Q, QuerySet

from apps.inventory.models import Inventory, StockMovement


def list_inventory(
    *,
    low_stock: int | None = None,
    category_id: int | None = None,
    search: str | None = None,
) -> QuerySet[Inventory]:
    """API-038: List stock positions with computed available_quantity annotation."""
    qs = (
        Inventory.objects.select_related("product", "product__category")
        .prefetch_related("product__translations")
        .annotate(available_qty=F("quantity_on_hand") - F("quantity_reserved"))
        .order_by("product_id")
    )
    if low_stock is not None:
        qs = qs.filter(available_qty__lte=low_stock)
    if category_id is not None:
        qs = qs.filter(product__category_id=category_id)
    if search:
        qs = qs.filter(
            Q(product__sku__icontains=search)
            | Q(product__translations__name__icontains=search)
        ).distinct()
    return qs


def get_inventory_by_sku(sku: str) -> Inventory | None:
    """API-039: Fetch one stock position by product SKU."""
    return (
        Inventory.objects.select_related("product")
        .prefetch_related("product__translations")
        .filter(product__sku=sku)
        .first()
    )


def get_recent_movements_for_product(product_id: int, *, limit: int = 20) -> QuerySet[StockMovement]:
    """API-039: Return latest `limit` stock movements for a product (newest first)."""
    return (
        StockMovement.objects.select_related("product", "performed_by", "sales_order")
        .filter(product_id=product_id)
        .order_by("-created_at", "-id")[:limit]
    )


def list_movements(
    *,
    product_sku: str | None = None,
    order_id: int | None = None,
    order_ref: str | None = None,
    movement_type: str | None = None,
    created_after: datetime | None = None,
    created_before: datetime | None = None,
) -> QuerySet[StockMovement]:
    """API-041: Read-only stock ledger query with documented filters."""
    qs = StockMovement.objects.select_related("product", "performed_by", "sales_order").order_by(
        "-created_at", "-id"
    )
    if product_sku:
        qs = qs.filter(product__sku=product_sku)
    if order_id is not None:
        qs = qs.filter(sales_order_id=order_id)
    elif order_ref:
        if order_ref.isdigit():
            qs = qs.filter(sales_order_id=int(order_ref))
        else:
            qs = qs.filter(sales_order__order_number=order_ref)
    if movement_type:
        qs = qs.filter(movement_type=movement_type)
    if created_after is not None:
        qs = qs.filter(created_at__gte=created_after)
    if created_before is not None:
        qs = qs.filter(created_at__lte=created_before)
    return qs
