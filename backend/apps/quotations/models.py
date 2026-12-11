"""Quotations / RFQ models: Quotation and QuotationItem (database-schema.md §3.19–3.20)."""
from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING, Any

from django.conf import settings
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Round
from django.utils import timezone

from common.models import TimestampedModel


class QuotationStatus(models.TextChoices):
    SUBMITTED = "SUBMITTED", "Submitted"
    UNDER_REVIEW = "UNDER_REVIEW", "Under Review"
    QUOTED = "QUOTED", "Quoted"
    CONVERTED = "CONVERTED", "Converted"
    REJECTED = "REJECTED", "Rejected"
    EXPIRED = "EXPIRED", "Expired"
    CANCELLED = "CANCELLED", "Cancelled"


class Quotation(TimestampedModel):
    """Bulk RFQ document (never touches inventory until converted via orders.place_order_from_quotation)."""

    quotation_number = models.CharField(max_length=20)
    customer = models.ForeignKey(
        "accounts.CustomerProfile",
        on_delete=models.RESTRICT,
        db_column="customer_id",
        related_name="quotations",
    )
    status = models.CharField(
        max_length=20,
        choices=QuotationStatus.choices,
        default=QuotationStatus.SUBMITTED,
    )
    customer_note = models.TextField(null=True, blank=True)
    admin_note = models.TextField(null=True, blank=True)
    currency = models.CharField(max_length=3, default="EGP")
    vat_rate = models.DecimalField(max_digits=5, decimal_places=4, null=True, blank=True)
    quoted_subtotal = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    quoted_vat_amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    quoted_total = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    valid_until = models.DateField(null=True, blank=True)
    responded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        db_column="responded_by_id",
        related_name="responded_quotations",
    )
    responded_at = models.DateTimeField(null=True, blank=True)
    submitted_at = models.DateTimeField(default=timezone.now)
    converted_at = models.DateTimeField(null=True, blank=True)

    if TYPE_CHECKING:
        customer_id: int
        responded_by_id: int | None
        items: Any
        sales_order: Any

    class Meta:
        db_table = "quotation"
        constraints = [
            models.CheckConstraint(
                condition=Q(status__in=QuotationStatus.values),
                name="ck_quotation_status",
            ),
            models.CheckConstraint(
                condition=Q(currency__regex=r"^[A-Z]{3}$"),
                name="ck_quotation_currency",
            ),
            models.CheckConstraint(
                condition=Q(vat_rate__isnull=True)
                | Q(vat_rate__gte=Decimal("0.0000"), vat_rate__lte=Decimal("1.0000")),
                name="ck_quotation_vat_rate",
            ),
            models.CheckConstraint(
                condition=(
                    (Q(quoted_subtotal__isnull=True) | Q(quoted_subtotal__gte=Decimal("0.00")))
                    & (Q(quoted_vat_amount__isnull=True) | Q(quoted_vat_amount__gte=Decimal("0.00")))
                    & (Q(quoted_total__isnull=True) | Q(quoted_total__gte=Decimal("0.00")))
                ),
                name="ck_quotation_amounts",
            ),
            models.CheckConstraint(
                condition=Q(quoted_total__isnull=True)
                | Q(quoted_total=F("quoted_subtotal") + F("quoted_vat_amount")),
                name="ck_quotation_total",
            ),
            models.CheckConstraint(
                condition=~Q(status__in=[QuotationStatus.QUOTED, QuotationStatus.CONVERTED])
                | (
                    Q(responded_by__isnull=False)
                    & Q(responded_at__isnull=False)
                    & Q(valid_until__isnull=False)
                    & Q(quoted_total__isnull=False)
                ),
                name="ck_quotation_responded_complete",
            ),
            models.CheckConstraint(
                condition=~Q(status=QuotationStatus.CONVERTED) | Q(converted_at__isnull=False),
                name="ck_quotation_converted_complete",
            ),
            models.UniqueConstraint(fields=["quotation_number"], name="uq_quotation_number"),
        ]
        indexes = [
            models.Index(fields=["customer", "-submitted_at"], name="ix_quotation_customer"),
            models.Index(fields=["status", "-submitted_at"], name="ix_quotation_status"),
            models.Index(
                fields=["valid_until"],
                condition=Q(status=QuotationStatus.QUOTED),
                name="ix_quotation_valid_until",
            ),
        ]

    def __str__(self) -> str:
        return self.quotation_number


class QuotationItem(TimestampedModel):
    """One product line of an RFQ with snapshotted text and optional admin-quoted price."""

    quotation = models.ForeignKey(
        Quotation,
        on_delete=models.CASCADE,
        related_name="items",
    )
    product = models.ForeignKey(
        "products.Product",
        on_delete=models.RESTRICT,
        related_name="quotation_items",
    )
    sku_snapshot = models.CharField(max_length=64)
    name_en_snapshot = models.CharField(max_length=200)
    name_ar_snapshot = models.CharField(max_length=200)
    requested_quantity = models.IntegerField()
    quoted_unit_price = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    quoted_line_total = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)

    if TYPE_CHECKING:
        quotation_id: int
        product_id: int

    class Meta:
        db_table = "quotation_item"
        constraints = [
            models.CheckConstraint(
                condition=Q(requested_quantity__gt=0),
                name="ck_quotation_item_requested_quantity",
            ),
            models.CheckConstraint(
                condition=Q(quoted_unit_price__isnull=True)
                | Q(quoted_unit_price__gte=Decimal("0.00")),
                name="ck_quotation_item_quoted_price",
            ),
            models.CheckConstraint(
                condition=Q(quoted_line_total__isnull=True)
                | (
                    Q(quoted_unit_price__isnull=False)
                    & Q(quoted_line_total=Round(F("quoted_unit_price") * F("requested_quantity"), 2))
                ),
                name="ck_quotation_item_line_total",
            ),
            models.UniqueConstraint(
                fields=["quotation", "product"],
                name="uq_quotation_item_quotation_product",
            ),
        ]
        indexes = [
            models.Index(fields=["product"], name="ix_quotation_item_product"),
        ]

    def __str__(self) -> str:
        return f"{self.quotation_id}:{self.sku_snapshot} x{self.requested_quantity}"
