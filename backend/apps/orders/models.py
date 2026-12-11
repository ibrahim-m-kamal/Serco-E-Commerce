"""Orders models: SalesOrder and SalesOrderItem (database-schema.md §3.14–3.15)."""
from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING, Any

from django.conf import settings
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Round
from django.utils import timezone

from common.models import TimestampedModel


class OrderStatus(models.TextChoices):
    PENDING_REVIEW = "PENDING_REVIEW", "Pending Review"
    CONFIRMED = "CONFIRMED", "Confirmed"
    DELIVERED = "DELIVERED", "Delivered"
    CANCELLED = "CANCELLED", "Cancelled"
    REJECTED = "REJECTED", "Rejected"


class OrderPaymentStatus(models.TextChoices):
    UNPAID = "UNPAID", "Unpaid"
    PAID = "PAID", "Paid"
    PARTIALLY_REFUNDED = "PARTIALLY_REFUNDED", "Partially Refunded"
    REFUNDED = "REFUNDED", "Refunded"


class SalesOrder(TimestampedModel):
    """Customer order with snapshotted financial totals, shipping address, and lifecycle."""

    order_number = models.CharField(max_length=20)
    customer = models.ForeignKey(
        "accounts.CustomerProfile",
        on_delete=models.RESTRICT,
        db_column="customer_id",
        related_name="orders",
    )
    # WP-09: OneToOneField to Quotation preserving physical column name `quotation_id`
    quotation = models.OneToOneField(
        "quotations.Quotation",
        null=True,
        blank=True,
        on_delete=models.RESTRICT,
        db_column="quotation_id",
        related_name="sales_order",
    )
    status = models.CharField(
        max_length=20,
        choices=OrderStatus.choices,
        default=OrderStatus.PENDING_REVIEW,
    )
    payment_status = models.CharField(
        max_length=20,
        choices=OrderPaymentStatus.choices,
        default=OrderPaymentStatus.UNPAID,
    )
    currency = models.CharField(max_length=3, default="EGP")
    subtotal = models.DecimalField(max_digits=12, decimal_places=2)
    vat_rate = models.DecimalField(max_digits=5, decimal_places=4)
    vat_amount = models.DecimalField(max_digits=12, decimal_places=2)
    shipping_fee = models.DecimalField(max_digits=12, decimal_places=2)
    total = models.DecimalField(max_digits=12, decimal_places=2)

    ship_recipient_name = models.CharField(max_length=150)
    ship_phone = models.CharField(max_length=20)
    ship_line1 = models.CharField(max_length=200)
    ship_line2 = models.CharField(max_length=200, null=True, blank=True)
    ship_city = models.CharField(max_length=100)
    ship_governorate = models.CharField(max_length=100)
    ship_postal_code = models.CharField(max_length=20, null=True, blank=True)
    ship_country = models.CharField(max_length=100, default="Egypt")

    customer_note = models.TextField(null=True, blank=True)
    admin_note = models.TextField(null=True, blank=True)

    placed_at = models.DateTimeField(default=timezone.now)
    confirmed_at = models.DateTimeField(null=True, blank=True)
    stock_committed_at = models.DateTimeField(null=True, blank=True)
    confirmed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        db_column="confirmed_by_id",
        related_name="confirmed_orders",
    )
    reservation_expires_at = models.DateTimeField(null=True, blank=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancelled_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        db_column="cancelled_by_id",
        related_name="cancelled_orders",
    )
    cancellation_reason = models.TextField(null=True, blank=True)
    rejected_at = models.DateTimeField(null=True, blank=True)

    if TYPE_CHECKING:
        customer_id: int
        quotation_id: int | None
        confirmed_by_id: int | None
        cancelled_by_id: int | None
        items: Any
        invoice: Any

    class Meta:
        db_table = "sales_order"
        constraints = [
            models.CheckConstraint(
                condition=Q(status__in=OrderStatus.values),
                name="ck_sales_order_status",
            ),
            models.CheckConstraint(
                condition=Q(payment_status__in=OrderPaymentStatus.values),
                name="ck_sales_order_payment_status",
            ),
            models.CheckConstraint(
                condition=Q(currency__regex=r"^[A-Z]{3}$"),
                name="ck_sales_order_currency",
            ),
            models.CheckConstraint(
                condition=Q(vat_rate__gte=Decimal("0.0000"), vat_rate__lte=Decimal("1.0000")),
                name="ck_sales_order_vat_rate",
            ),
            models.CheckConstraint(
                condition=Q(
                    subtotal__gte=Decimal("0.00"),
                    vat_amount__gte=Decimal("0.00"),
                    shipping_fee__gte=Decimal("0.00"),
                    total__gte=Decimal("0.00"),
                ),
                name="ck_sales_order_amounts",
            ),
            models.CheckConstraint(
                condition=Q(total=F("subtotal") + F("vat_amount") + F("shipping_fee")),
                name="ck_sales_order_total",
            ),
            models.CheckConstraint(
                condition=~Q(status=OrderStatus.CONFIRMED)
                | (
                    Q(confirmed_at__isnull=False)
                    & Q(stock_committed_at__isnull=False)
                    & Q(confirmed_by__isnull=False)
                ),
                name="ck_sales_order_confirmed_complete",
            ),
            models.CheckConstraint(
                condition=Q(stock_committed_at__isnull=True)
                | (Q(confirmed_at__isnull=False) & Q(confirmed_by__isnull=False)),
                name="ck_sales_order_commit_consistent",
            ),
            models.CheckConstraint(
                condition=~Q(status=OrderStatus.DELIVERED)
                | (Q(delivered_at__isnull=False) & Q(stock_committed_at__isnull=False)),
                name="ck_sales_order_delivered_complete",
            ),
            models.CheckConstraint(
                condition=~Q(status=OrderStatus.CANCELLED)
                | (Q(cancelled_at__isnull=False) & Q(cancellation_reason__isnull=False)),
                name="ck_sales_order_cancelled_complete",
            ),
            models.CheckConstraint(
                condition=~Q(status=OrderStatus.REJECTED) | Q(rejected_at__isnull=False),
                name="ck_sales_order_rejected_complete",
            ),
            models.CheckConstraint(
                condition=Q(reservation_expires_at__isnull=True)
                | Q(reservation_expires_at__gt=F("placed_at")),
                name="ck_sales_order_reservation_window",
            ),
            models.UniqueConstraint(fields=["order_number"], name="uq_sales_order_number"),
            models.UniqueConstraint(
                fields=["quotation"],
                condition=Q(quotation__isnull=False),
                name="uq_sales_order_quotation",
            ),
        ]
        indexes = [
            models.Index(fields=["customer", "-placed_at"], name="ix_sales_order_customer"),
            models.Index(fields=["status", "-placed_at"], name="ix_sales_order_status_placed"),
            models.Index(fields=["payment_status"], name="ix_sales_order_payment_status"),
            models.Index(
                fields=["reservation_expires_at"],
                condition=Q(status=OrderStatus.PENDING_REVIEW),
                name="ix_sales_order_reservation_expiry",
            ),
        ]

    def __str__(self) -> str:
        return self.order_number


class SalesOrderItem(TimestampedModel):
    """Snapshotted product line inside a SalesOrder."""

    sales_order = models.ForeignKey(
        SalesOrder,
        on_delete=models.CASCADE,
        related_name="items",
    )
    product = models.ForeignKey(
        "products.Product",
        on_delete=models.RESTRICT,
        related_name="sales_order_items",
    )
    sku_snapshot = models.CharField(max_length=64)
    name_en_snapshot = models.CharField(max_length=200)
    name_ar_snapshot = models.CharField(max_length=200)
    unit_price = models.DecimalField(max_digits=12, decimal_places=2)
    quantity = models.IntegerField()
    line_subtotal = models.DecimalField(max_digits=12, decimal_places=2)
    line_vat_amount = models.DecimalField(max_digits=12, decimal_places=2)
    line_total = models.DecimalField(max_digits=12, decimal_places=2)

    if TYPE_CHECKING:
        sales_order_id: int
        product_id: int

    class Meta:
        db_table = "sales_order_item"
        constraints = [
            models.CheckConstraint(condition=Q(quantity__gt=0), name="ck_sales_order_item_quantity"),
            models.CheckConstraint(
                condition=Q(unit_price__gte=Decimal("0.00")), name="ck_sales_order_item_unit_price"
            ),
            models.CheckConstraint(
                condition=Q(line_subtotal=Round(F("unit_price") * F("quantity"), 2)),
                name="ck_sales_order_item_subtotal",
            ),
            models.CheckConstraint(
                condition=Q(line_total=F("line_subtotal") + F("line_vat_amount")),
                name="ck_sales_order_item_total",
            ),
            models.UniqueConstraint(
                fields=["sales_order", "product"],
                name="uq_sales_order_item_order_product",
            ),
        ]
        indexes = [
            models.Index(fields=["product"], name="ix_sales_order_item_product"),
        ]

    def __str__(self) -> str:
        return f"{self.sales_order_id}:{self.sku_snapshot} x{self.quantity}"
