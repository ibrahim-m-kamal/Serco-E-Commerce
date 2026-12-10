"""Cart read selectors and single authoritative DM-40/DM-41 payload builder (WP-07)."""
from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from django.db.models import Prefetch

from apps.cart.models import Cart, CartItem
from apps.store_settings.selectors import current as get_current_settings
from common.localization import get_default_language_code, resolve_translation

TWO_PLACES = Decimal("0.01")


def _quantize_money(amount: Decimal) -> Decimal:
    return amount.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def get_cart_with_lines(profile: Any) -> Cart:
    """Fetch customer's Cart with prefetched items, products, inventory, and translations."""
    items_prefetch = Prefetch(
        "items",
        queryset=CartItem.objects.select_related("product", "product__inventory")
        .prefetch_related("product__translations")
        .order_by("id"),
    )
    return Cart.objects.prefetch_related(items_prefetch).get(customer=profile)


def build_cart_payload(
    cart: Cart,
    *,
    lang: str | None = None,
    default_lang: str | None = None,
) -> dict[str, Any]:
    """Build exact DM-40 Cart response with DM-41 CartLine items using live catalog prices."""
    resolved_default = default_lang or get_default_language_code()
    resolved_lang = lang or resolved_default

    lines: list[dict[str, Any]] = []
    item_count = 0
    subtotal = Decimal("0.00")
    currency: str | None = None

    for item in cart.items.all():
        product = item.product
        if currency is None:
            currency = product.currency

        tr_row, _ = resolve_translation(
            product.translations.all(),
            resolved_lang,
            default_lang=resolved_default,
        )
        name = tr_row.name if tr_row is not None else product.sku

        inv = getattr(product, "inventory", None)
        available_qty = max(0, int(inv.available_quantity)) if inv is not None else 0
        is_available = bool(product.is_active and available_qty > 0)

        unit_price = _quantize_money(Decimal(product.price))
        line_subtotal = _quantize_money(unit_price * item.quantity)

        item_count += item.quantity
        subtotal += line_subtotal

        lines.append(
            {
                "id": item.pk,
                "sku": product.sku,
                "name": name,
                "unit_price": f"{unit_price:.2f}",
                "quantity": item.quantity,
                "line_subtotal": f"{line_subtotal:.2f}",
                "available_quantity": available_qty,
                "is_available": is_available,
            }
        )

    if currency is None:
        currency = get_current_settings().currency

    subtotal = _quantize_money(subtotal)

    return {
        "id": cart.pk,
        "lines": lines,
        "line_count": len(lines),
        "item_count": item_count,
        "subtotal": f"{subtotal:.2f}",
        "currency": currency,
    }
