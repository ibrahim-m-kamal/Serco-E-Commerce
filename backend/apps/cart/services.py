"""Shopping Cart business services (API-042..046 & WP-08 clear hook)."""
from __future__ import annotations

from typing import Any

from django.db import IntegrityError, transaction

from apps.cart.models import Cart, CartItem
from apps.cart.selectors import get_cart_with_lines
from apps.products.models import Product
from common.exceptions import ToolHubDomainError


def _validate_positive_quantity(quantity: Any, *, field: str = "quantity") -> int:
    if isinstance(quantity, bool) or not isinstance(quantity, int) or quantity <= 0:
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message="Quantity must be a positive integer.",
            details={
                "field_errors": [
                    {
                        "field": field,
                        "code": "invalid",
                        "message": "Expected a positive integer greater than zero.",
                    }
                ]
            },
        )
    return quantity


def ensure_cart(profile: Any) -> Cart:
    """Idempotently ensure a CustomerProfile owns exactly one persistent Cart.

    Safe to call inside an outer `transaction.atomic()` (uses a savepoint on race)
    and safe under concurrent requests.
    """
    existing = Cart.objects.filter(customer=profile).first()
    if existing is not None:
        return existing
    try:
        with transaction.atomic():
            return Cart.objects.create(customer=profile)
    except IntegrityError:
        return Cart.objects.get(customer=profile)


def get_cart(profile: Any) -> Cart:
    """API-042: Return customer's persistent Cart with prefetched lines."""
    ensure_cart(profile)
    return get_cart_with_lines(profile)


def add_item(*, profile: Any, sku: str, quantity: int) -> Cart:
    """API-043: Atomically add SKU to customer's cart or increment existing line."""
    qty = _validate_positive_quantity(quantity)

    with transaction.atomic():
        cart = ensure_cart(profile)
        cart = Cart.objects.select_for_update().get(pk=cart.pk)

        product = Product.objects.filter(sku=sku).first()
        if product is None:
            raise ToolHubDomainError("NOT_FOUND", message="Product not found.")
        if not product.is_active:
            raise ToolHubDomainError(
                "PRODUCT_INACTIVE",
                message="This product is currently inactive and cannot be added to the cart.",
            )

        existing = (
            CartItem.objects.select_for_update()
            .filter(cart=cart, product=product)
            .first()
        )
        if existing is not None:
            existing.quantity += qty
            existing.save(update_fields=["quantity", "updated_at"])
        else:
            CartItem.objects.create(cart=cart, product=product, quantity=qty)

    return get_cart_with_lines(profile)


def update_item(*, profile: Any, item_id: int, quantity: int) -> Cart:
    """API-044: Atomically set quantity on a line of the caller's own cart."""
    qty = _validate_positive_quantity(quantity)

    with transaction.atomic():
        cart = Cart.objects.select_for_update().filter(customer=profile).first()
        if cart is None:
            raise ToolHubDomainError("NOT_FOUND", message="Cart item not found.")

        item = (
            CartItem.objects.select_for_update()
            .select_related("product")
            .filter(cart=cart, pk=item_id)
            .first()
        )
        if item is None:
            raise ToolHubDomainError("NOT_FOUND", message="Cart item not found.")
        if not item.product.is_active:
            raise ToolHubDomainError(
                "PRODUCT_INACTIVE",
                message="This product is inactive and its quantity cannot be updated.",
            )

        item.quantity = qty
        item.save(update_fields=["quantity", "updated_at"])

    return get_cart_with_lines(profile)


def remove_item(*, profile: Any, item_id: int) -> Cart:
    """API-045: Atomically remove a line from the caller's own cart and return recomputed cart."""
    with transaction.atomic():
        cart = Cart.objects.select_for_update().filter(customer=profile).first()
        if cart is None:
            raise ToolHubDomainError("NOT_FOUND", message="Cart item not found.")

        item = (
            CartItem.objects.select_for_update()
            .filter(cart=cart, pk=item_id)
            .first()
        )
        if item is None:
            raise ToolHubDomainError("NOT_FOUND", message="Cart item not found.")

        item.delete()

    return get_cart_with_lines(profile)


def clear(profile: Any) -> None:
    """Delete all lines from the customer's cart inside the caller's active transaction."""
    CartItem.objects.filter(cart__customer=profile).delete()


def merge_guest_cart(
    *,
    profile: Any,
    items: list[dict[str, Any]],
) -> tuple[Cart, list[dict[str, Any]], list[dict[str, Any]]]:
    """API-046: Atomically merge browser guest-cart lines into customer's persistent cart.

    - Locks Cart and its existing CartItem rows deterministically (ordered by product_id).
    - Sums duplicate product_ids in the submitted list.
    - Re-reads products and inventory availability from PostgreSQL.
    - Drops unknown/inactive (`PRODUCT_INACTIVE`) and zero-stock (`OUT_OF_STOCK`) items.
    - Caps combined quantities at current `available_quantity` and reports capped lines.
    - Never mutates inventory.
    """
    # Aggregate duplicate product_ids preserving first-seen order
    requested_by_pid: dict[int, int] = {}
    for idx, entry in enumerate(items):
        pid = entry.get("product_id")
        qty = _validate_positive_quantity(entry.get("quantity"), field=f"items[{idx}].quantity")
        if isinstance(pid, bool) or not isinstance(pid, int) or pid <= 0:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message="Invalid product_id in merge items.",
                details={
                    "field_errors": [
                        {
                            "field": f"items[{idx}].product_id",
                            "code": "invalid",
                            "message": "Expected a positive integer.",
                        }
                    ]
                },
            )
        requested_by_pid[pid] = requested_by_pid.get(pid, 0) + qty

    dropped: list[dict[str, Any]] = []
    capped: list[dict[str, Any]] = []

    with transaction.atomic():
        cart = ensure_cart(profile)
        cart = Cart.objects.select_for_update().get(pk=cart.pk)

        existing_items = list(
            CartItem.objects.select_for_update()
            .filter(cart=cart)
            .order_by("product_id")
        )
        existing_by_pid = {item.product_id: item for item in existing_items}

        if requested_by_pid:
            products_by_id = {
                p.pk: p
                for p in Product.objects.select_related("inventory").filter(
                    pk__in=requested_by_pid.keys()
                )
            }

            for pid, guest_qty in requested_by_pid.items():
                product = products_by_id.get(pid)
                if product is None:
                    dropped.append(
                        {"product_id": pid, "sku": None, "reason": "PRODUCT_NOT_FOUND"}
                    )
                    continue

                if not product.is_active:
                    dropped.append(
                        {"product_id": pid, "sku": product.sku, "reason": "PRODUCT_INACTIVE"}
                    )
                    continue

                inv = getattr(product, "inventory", None)
                available_qty = max(0, int(inv.available_quantity)) if inv is not None else 0
                if available_qty <= 0:
                    dropped.append(
                        {"product_id": pid, "sku": product.sku, "reason": "OUT_OF_STOCK"}
                    )
                    continue

                existing_item = existing_by_pid.get(pid)
                existing_qty = existing_item.quantity if existing_item is not None else 0
                combined_qty = existing_qty + guest_qty
                merged_qty = min(combined_qty, available_qty)

                if merged_qty < combined_qty:
                    capped.append(
                        {
                            "sku": product.sku,
                            "requested_quantity": combined_qty,
                            "merged_quantity": merged_qty,
                        }
                    )

                if existing_item is not None:
                    if existing_item.quantity != merged_qty:
                        existing_item.quantity = merged_qty
                        existing_item.save(update_fields=["quantity", "updated_at"])
                else:
                    CartItem.objects.create(
                        cart=cart,
                        product=product,
                        quantity=merged_qty,
                    )

    return get_cart_with_lines(profile), dropped, capped
