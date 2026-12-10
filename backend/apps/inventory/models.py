"""Inventory and append-only stock ledger models (database-schema.md §3.10–3.11)."""
from __future__ import annotations

from typing import TYPE_CHECKING

from django.conf import settings
from django.db import models
from django.db.models import F, Q

from common.models import TimestampedModel


class MovementType(models.TextChoices):
    ORDER_RESERVATION = "ORDER_RESERVATION", "Order Reservation"
    ORDER_RESERVATION_RELEASE = "ORDER_RESERVATION_RELEASE", "Order Reservation Release"
    ORDER_CONFIRMATION = "ORDER_CONFIRMATION", "Order Confirmation"
    ORDER_CANCELLATION = "ORDER_CANCELLATION", "Order Cancellation"
    ADMIN_ADJUSTMENT = "ADMIN_ADJUSTMENT", "Admin Adjustment"


class Inventory(TimestampedModel):
    """Current stock position per product (1:1). `available_quantity` is computed, never stored."""

    product = models.OneToOneField(
        "products.Product",
        on_delete=models.CASCADE,
        related_name="inventory",
    )
    quantity_on_hand = models.IntegerField(default=0)
    quantity_reserved = models.IntegerField(default=0)

    if TYPE_CHECKING:
        product_id: int

    class Meta:
        db_table = "inventory"
        constraints = [
            models.CheckConstraint(
                condition=Q(quantity_on_hand__gte=0),
                name="ck_inventory_quantity_non_negative",
            ),
            models.CheckConstraint(
                condition=Q(quantity_reserved__gte=0),
                name="ck_inventory_reserved_non_negative",
            ),
            models.CheckConstraint(
                condition=Q(quantity_reserved__lte=F("quantity_on_hand")),
                name="ck_inventory_reserved_within_stock",
            ),
        ]
        indexes = [
            models.Index(
                F("quantity_on_hand") - F("quantity_reserved"),
                name="ix_inventory_available",
            ),
        ]

    @property
    def available_quantity(self) -> int:
        return self.quantity_on_hand - self.quantity_reserved

    def __str__(self) -> str:
        return f"Inventory(product={self.product_id}, on_hand={self.quantity_on_hand}, reserved={self.quantity_reserved})"


class StockMovement(TimestampedModel):
    """Append-only stock ledger (database-schema.md §3.11). Never updated or deleted."""

    product = models.ForeignKey(
        "products.Product",
        on_delete=models.RESTRICT,
        related_name="stock_movements",
    )
    # WP-08: ForeignKey to SalesOrder preserving physical column name `sales_order_id`
    sales_order = models.ForeignKey(
        "orders.SalesOrder",
        null=True,
        blank=True,
        on_delete=models.RESTRICT,
        db_column="sales_order_id",
        related_name="stock_movements",
    )
    movement_type = models.CharField(
        max_length=30,
        choices=MovementType.choices,
    )
    quantity_delta = models.IntegerField()
    reserved_delta = models.IntegerField()
    quantity_on_hand_after = models.IntegerField()
    quantity_reserved_after = models.IntegerField()
    performed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="stock_movements",
    )
    reason = models.CharField(max_length=200, null=True, blank=True)

    if TYPE_CHECKING:
        product_id: int
        sales_order_id: int | None
        performed_by_id: int | None

    class Meta:
        db_table = "stock_movement"
        constraints = [
            models.CheckConstraint(
                condition=Q(movement_type__in=MovementType.values),
                name="ck_stock_movement_type",
            ),
            models.CheckConstraint(
                condition=(
                    Q(
                        movement_type=MovementType.ORDER_RESERVATION,
                        quantity_delta=0,
                        reserved_delta__gt=0,
                    )
                    | Q(
                        movement_type=MovementType.ORDER_RESERVATION_RELEASE,
                        quantity_delta=0,
                        reserved_delta__lt=0,
                    )
                    | Q(
                        movement_type=MovementType.ORDER_CONFIRMATION,
                        quantity_delta__lt=0,
                        reserved_delta__lte=0,
                    )
                    | Q(
                        movement_type=MovementType.ORDER_CANCELLATION,
                        quantity_delta__gt=0,
                        reserved_delta=0,
                    )
                    | (
                        Q(movement_type=MovementType.ADMIN_ADJUSTMENT, reserved_delta=0)
                        & ~Q(quantity_delta=0)
                    )
                ),
                name="ck_stock_movement_direction",
            ),
            models.CheckConstraint(
                condition=Q(quantity_on_hand_after__gte=0, quantity_reserved_after__gte=0),
                name="ck_stock_movement_after",
            ),
            models.CheckConstraint(
                condition=Q(quantity_reserved_after__lte=F("quantity_on_hand_after")),
                name="ck_stock_movement_after_within",
            ),
            models.CheckConstraint(
                condition=(
                    Q(movement_type=MovementType.ADMIN_ADJUSTMENT, sales_order_id__isnull=True)
                    | (~Q(movement_type=MovementType.ADMIN_ADJUSTMENT) & Q(sales_order_id__isnull=False))
                ),
                name="ck_stock_movement_order_link",
            ),
            models.CheckConstraint(
                condition=(
                    ~Q(movement_type=MovementType.ADMIN_ADJUSTMENT)
                    | Q(reason__isnull=False)
                ),
                name="ck_stock_movement_reason",
            ),
            models.UniqueConstraint(
                fields=["sales_order_id", "product"],
                condition=Q(movement_type=MovementType.ORDER_RESERVATION),
                name="uq_stock_movement_order_reservation",
            ),
            models.UniqueConstraint(
                fields=["sales_order_id", "product"],
                condition=Q(movement_type=MovementType.ORDER_RESERVATION_RELEASE),
                name="uq_stock_movement_order_release",
            ),
            models.UniqueConstraint(
                fields=["sales_order_id", "product"],
                condition=Q(movement_type=MovementType.ORDER_CONFIRMATION),
                name="uq_stock_movement_order_confirmation",
            ),
            models.UniqueConstraint(
                fields=["sales_order_id", "product"],
                condition=Q(movement_type=MovementType.ORDER_CANCELLATION),
                name="uq_stock_movement_order_cancellation",
            ),
        ]
        indexes = [
            models.Index(fields=["product", "-created_at"], name="ix_stock_movement_product"),
            models.Index(fields=["sales_order_id", "created_at"], name="ix_stock_movement_order"),
        ]

    def save(self, *args, **kwargs):
        if not self._state.adding or self.pk is not None:
            raise ValueError("StockMovement is append-only and cannot be updated.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValueError("StockMovement is append-only and cannot be deleted.")

    def __str__(self) -> str:
        return f"StockMovement(id={self.id}, type={self.movement_type}, product={self.product_id})"
