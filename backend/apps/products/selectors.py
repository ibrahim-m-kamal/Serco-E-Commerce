"""Catalog selectors for categories and products (WP-05)."""
from __future__ import annotations

from django.db.models import Prefetch, Q, QuerySet

from apps.products.models import Category, Product, ProductImage

ALLOWED_PRODUCT_ORDERINGS = frozenset({"id", "-id", "price", "-price", "created_at", "-created_at"})


def list_categories(*, is_admin: bool, is_active_filter: bool | None = None) -> QuerySet[Category]:
    """Return prefetched categories respecting actor visibility."""
    qs = Category.objects.prefetch_related("translations").order_by("id")
    if not is_admin:
        return qs.filter(is_active=True)
    if is_active_filter is not None:
        return qs.filter(is_active=is_active_filter)
    return qs


def get_category(*, category_id: int, is_admin: bool) -> Category | None:
    """Fetch one category by ID with translations prefetched, enforcing visibility."""
    qs = Category.objects.prefetch_related("translations").filter(pk=category_id)
    if not is_admin:
        qs = qs.filter(is_active=True)
    return qs.first()


def get_available_quantity(product: Product) -> int:
    """Return available stock (on_hand - reserved) from inventory if WP-06 is present, else 0."""
    inv = getattr(product, "inventory", None)
    if inv is None:
        return 0
    return max(0, int(inv.quantity_on_hand) - int(inv.quantity_reserved))


def _product_base_queryset() -> QuerySet[Product]:
    images_prefetch = Prefetch(
        "images",
        queryset=ProductImage.objects.order_by("-is_primary", "display_order", "id"),
    )
    return Product.objects.select_related("category", "inventory").prefetch_related(
        "translations",
        "category__translations",
        images_prefetch,
    )


def list_products(
    *,
    is_admin: bool,
    category_id: int | None = None,
    search: str | None = None,
    is_active_filter: bool | None = None,
    ordering: str = "id",
) -> QuerySet[Product]:
    """Return prefetched products with filters, pg_trgm-backed search, and visibility rules."""
    qs = _product_base_queryset()
    if not is_admin:
        qs = qs.filter(is_active=True)
    elif is_active_filter is not None:
        qs = qs.filter(is_active=is_active_filter)

    if category_id is not None:
        qs = qs.filter(category_id=category_id)

    if search:
        qs = qs.filter(
            Q(sku__icontains=search)
            | Q(translations__name__icontains=search)
            | Q(translations__description__icontains=search)
        ).distinct()

    return qs.order_by(ordering, "id") if ordering not in ("id", "-id") else qs.order_by(ordering)


def get_product_by_sku(*, sku: str, is_admin: bool) -> Product | None:
    """Fetch one product by SKU with translations, category, and ordered images prefetched."""
    qs = _product_base_queryset().filter(sku=sku)
    if not is_admin:
        qs = qs.filter(is_active=True)
    return qs.first()
