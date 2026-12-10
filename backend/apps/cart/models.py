"""Shopping cart models: Cart and CartItem (database-schema.md §3.12–3.13)."""
from __future__ import annotations

from typing import TYPE_CHECKING, Any

from django.db import models
from django.db.models import Q

from common.models import TimestampedModel


class Cart(TimestampedModel):
    """Persistent shopping cart owned 1:1 by a registered CustomerProfile (never by session)."""

    customer = models.OneToOneField(
        "accounts.CustomerProfile",
        on_delete=models.CASCADE,
        db_column="customer_id",
        related_name="cart",
    )

    if TYPE_CHECKING:
        customer_id: int
        items: Any

    class Meta:
        db_table = "cart"
        constraints = [
            models.UniqueConstraint(
                fields=["customer"],
                name="uq_cart_customer",
            ),
        ]

    def __str__(self) -> str:
        return f"Cart<{self.pk}> (customer={self.customer_id})"


class CartItem(TimestampedModel):
    """One product line inside a Cart, storing quantity only (prices/totals are never stored)."""

    cart = models.ForeignKey(
        Cart,
        on_delete=models.CASCADE,
        related_name="items",
    )
    product = models.ForeignKey(
        "products.Product",
        on_delete=models.CASCADE,
        related_name="cart_items",
    )
    quantity = models.IntegerField()

    if TYPE_CHECKING:
        cart_id: int
        product_id: int

    class Meta:
        db_table = "cart_item"
        constraints = [
            models.CheckConstraint(
                condition=Q(quantity__gt=0),
                name="ck_cart_item_quantity",
            ),
            models.UniqueConstraint(
                fields=["cart", "product"],
                name="uq_cart_item_cart_product",
            ),
        ]
        indexes = [
            models.Index(
                fields=["product"],
                name="ix_cart_item_product",
            ),
        ]

    def __str__(self) -> str:
        return f"CartItem<{self.pk}> (cart={self.cart_id}, product={self.product_id}, qty={self.quantity})"
