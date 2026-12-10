"""Catalog models: Category, Product, ProductImage (database-schema.md §3.5, §3.7, §3.9)."""
from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING, Any

from django.db import models
from django.db.models import Q

from common.models import TimestampedModel


class Category(TimestampedModel):
    """Flat catalog category; translatable text lives in `localization.CategoryTranslation`."""

    is_active = models.BooleanField(default=True)

    if TYPE_CHECKING:
        translations: Any

    class Meta:
        db_table = "category"
        indexes = [
            models.Index(fields=["is_active"], name="ix_category_active"),
        ]

    def __str__(self) -> str:
        return f"Category<{self.pk}>"


class Product(TimestampedModel):
    """Catalog product identified by unique HAZET SKU (up to 64 chars, `/` and `-` allowed)."""

    sku = models.CharField(max_length=64)
    category = models.ForeignKey(
        Category,
        on_delete=models.RESTRICT,
        related_name="products",
    )
    price = models.DecimalField(max_digits=12, decimal_places=2)
    currency = models.CharField(max_length=3, default="EGP")
    is_active = models.BooleanField(default=True)

    if TYPE_CHECKING:
        category_id: int
        translations: Any

    class Meta:
        db_table = "product"
        constraints = [
            models.CheckConstraint(
                condition=Q(price__gte=Decimal("0.00")),
                name="ck_product_price",
            ),
            models.CheckConstraint(
                condition=Q(currency__regex=r"^[A-Z]{3}$"),
                name="ck_product_currency",
            ),
            models.UniqueConstraint(
                fields=["sku"],
                name="uq_product_sku",
            ),
        ]
        indexes = [
            models.Index(
                fields=["category", "is_active", "id"],
                name="ix_product_category_active_id",
            ),
            models.Index(
                fields=["id"],
                condition=Q(is_active=True),
                name="ix_product_active",
            ),
        ]

    def __str__(self) -> str:
        return self.sku


class ProductImage(TimestampedModel):
    """Image attached to a product, with at most one primary image per product."""

    product = models.ForeignKey(
        Product,
        on_delete=models.CASCADE,
        related_name="images",
    )
    image = models.CharField(max_length=255)
    alt_text = models.CharField(max_length=200, null=True, blank=True)
    is_primary = models.BooleanField(default=False)
    display_order = models.SmallIntegerField(default=0)

    if TYPE_CHECKING:
        product_id: int

    class Meta:
        db_table = "product_image"
        constraints = [
            models.CheckConstraint(
                condition=Q(display_order__gte=0),
                name="ck_product_image_display_order",
            ),
            models.UniqueConstraint(
                fields=["product"],
                condition=Q(is_primary=True),
                name="uq_product_image_primary",
            ),
        ]
        indexes = [
            models.Index(
                fields=["product", "display_order"],
                name="ix_product_image_product",
            ),
        ]

    def __str__(self) -> str:
        return f"ProductImage<{self.pk}> ({self.product_id})"
