"""Billing models: Invoice and InvoiceItem (database-schema.md §3.16–3.17)."""
from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING, Any

from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Round
from django.utils import timezone

from common.models import TimestampedModel


class InvoiceStatus(models.TextChoices):
    ISSUED = "ISSUED", "Issued"
    VOID = "VOID", "Void"


class Invoice(TimestampedModel):
    """Immutable financial invoice issued atomically upon order confirmation."""

    invoice_number = models.CharField(max_length=20)
    sales_order = models.OneToOneField(
        "orders.SalesOrder",
        on_delete=models.RESTRICT,
        related_name="invoice",
    )
    status = models.CharField(
        max_length=10,
        choices=InvoiceStatus.choices,
        default=InvoiceStatus.ISSUED,
    )
    currency = models.CharField(max_length=3, default="EGP")
    subtotal = models.DecimalField(max_digits=12, decimal_places=2)
    vat_rate = models.DecimalField(max_digits=5, decimal_places=4)
    vat_amount = models.DecimalField(max_digits=12, decimal_places=2)
    shipping_fee = models.DecimalField(max_digits=12, decimal_places=2)
    total = models.DecimalField(max_digits=12, decimal_places=2)

    billed_to_name = models.CharField(max_length=200)
    billed_to_tax_registration_number = models.CharField(max_length=30, null=True, blank=True)
    billed_to_commercial_register_number = models.CharField(max_length=30, null=True, blank=True)
    billed_to_address = models.TextField()

    seller_name = models.CharField(max_length=200)
    seller_address = models.TextField()
    seller_phone = models.CharField(max_length=20)
    seller_email = models.CharField(max_length=254)

    issued_at = models.DateTimeField(default=timezone.now)

    if TYPE_CHECKING:
        sales_order_id: int
        items: Any

    class Meta:
        db_table = "invoice"
        constraints = [
            models.CheckConstraint(
                condition=Q(status__in=InvoiceStatus.values),
                name="ck_invoice_status",
            ),
            models.CheckConstraint(
                condition=Q(currency__regex=r"^[A-Z]{3}$"),
                name="ck_invoice_currency",
            ),
            models.CheckConstraint(
                condition=Q(vat_rate__gte=Decimal("0.0000"), vat_rate__lte=Decimal("1.0000")),
                name="ck_invoice_vat_rate",
            ),
            models.CheckConstraint(
                condition=Q(
                    subtotal__gte=Decimal("0.00"),
                    vat_amount__gte=Decimal("0.00"),
                    shipping_fee__gte=Decimal("0.00"),
                    total__gte=Decimal("0.00"),
                ),
                name="ck_invoice_amounts",
            ),
            models.CheckConstraint(
                condition=Q(total=F("subtotal") + F("vat_amount") + F("shipping_fee")),
                name="ck_invoice_total",
            ),
            models.UniqueConstraint(fields=["invoice_number"], name="uq_invoice_number"),
            models.UniqueConstraint(fields=["sales_order"], name="uq_invoice_order"),
        ]
        indexes = [
            models.Index(fields=["issued_at"], name="ix_invoice_issued_at"),
        ]

    def __str__(self) -> str:
        return self.invoice_number


class InvoiceItem(TimestampedModel):
    """Snapshotted billed line on an Invoice."""

    invoice = models.ForeignKey(
        Invoice,
        on_delete=models.CASCADE,
        related_name="items",
    )
    sales_order_item = models.OneToOneField(
        "orders.SalesOrderItem",
        on_delete=models.RESTRICT,
        related_name="invoice_item",
    )
    product = models.ForeignKey(
        "products.Product",
        on_delete=models.RESTRICT,
        related_name="invoice_items",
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
        invoice_id: int
        sales_order_item_id: int
        product_id: int

    class Meta:
        db_table = "invoice_item"
        constraints = [
            models.CheckConstraint(condition=Q(quantity__gt=0), name="ck_invoice_item_quantity"),
            models.CheckConstraint(
                condition=Q(unit_price__gte=Decimal("0.00")), name="ck_invoice_item_unit_price"
            ),
            models.CheckConstraint(
                condition=Q(line_subtotal=Round(F("unit_price") * F("quantity"), 2)),
                name="ck_invoice_item_subtotal",
            ),
            models.CheckConstraint(
                condition=Q(line_total=F("line_subtotal") + F("line_vat_amount")),
                name="ck_invoice_item_total",
            ),
            models.UniqueConstraint(
                fields=["sales_order_item"],
                name="uq_invoice_item_order_item",
            ),
        ]
        indexes = [
            models.Index(fields=["invoice"], name="ix_invoice_item_invoice"),
            models.Index(fields=["product"], name="ix_invoice_item_product"),
        ]

    def __str__(self) -> str:
        return f"{self.invoice_id}:{self.sku_snapshot} x{self.quantity}"
