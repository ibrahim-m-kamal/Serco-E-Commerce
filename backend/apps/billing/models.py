"""Billing models: Invoice, InvoiceItem, Payment, and Refund (database-schema.md §3.16–3.18, §3.23)."""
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
    currency = models.CharField(max_length=3, default="USD")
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


class PaymentMethod(models.TextChoices):
    CASH_ON_DELIVERY = "CASH_ON_DELIVERY", "Cash on Delivery"
    BANK_TRANSFER = "BANK_TRANSFER", "Bank Transfer"
    SIMULATED_CARD = "SIMULATED_CARD", "Simulated Card"
    STRIPE_CHECKOUT = "STRIPE_CHECKOUT", "Stripe Checkout"


class PaymentAttemptStatus(models.TextChoices):
    PENDING = "PENDING", "Pending"
    COMPLETED = "COMPLETED", "Completed"
    FAILED = "FAILED", "Failed"
    PARTIALLY_REFUNDED = "PARTIALLY_REFUNDED", "Partially Refunded"
    REFUNDED = "REFUNDED", "Refunded"
    RECONCILIATION_REQUIRED = "RECONCILIATION_REQUIRED", "Reconciliation Required"


class Payment(TimestampedModel):
    """Payment attempt against a SalesOrder (no card data stored)."""

    sales_order = models.ForeignKey(
        "orders.SalesOrder",
        on_delete=models.RESTRICT,
        related_name="payments",
    )
    method = models.CharField(max_length=20, choices=PaymentMethod.choices)
    status = models.CharField(
        max_length=30,
        choices=PaymentAttemptStatus.choices,
        default=PaymentAttemptStatus.PENDING,
    )
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    refunded_amount = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        default=Decimal("0.00"),
    )
    currency = models.CharField(max_length=3, default="USD")
    reference = models.CharField(max_length=128, null=True, blank=True)
    paid_at = models.DateTimeField(null=True, blank=True)
    refunded_at = models.DateTimeField(null=True, blank=True)

    # WP-F05-5: Stripe Sandbox Checkout & Quarantine fields
    stripe_checkout_session_id = models.CharField(max_length=128, null=True, blank=True, unique=True)
    stripe_payment_intent_id = models.CharField(max_length=128, null=True, blank=True, unique=True)
    checkout_idempotency_key = models.CharField(max_length=64, null=True, blank=True, unique=True)
    checkout_url = models.URLField(max_length=1024, null=True, blank=True)
    checkout_expires_at = models.DateTimeField(null=True, blank=True)
    last_checkout_error = models.TextField(null=True, blank=True)
    first_stripe_request_at = models.DateTimeField(null=True, blank=True)
    last_stripe_attempt_at = models.DateTimeField(null=True, blank=True)
    is_quarantined = models.BooleanField(default=False)
    quarantined_at = models.DateTimeField(null=True, blank=True)
    quarantine_reason = models.TextField(null=True, blank=True)

    if TYPE_CHECKING:
        sales_order_id: int
        refunds: Any
        webhook_events: Any

    class Meta:
        db_table = "payment"
        constraints = [
            models.CheckConstraint(
                condition=Q(method__in=PaymentMethod.values),
                name="ck_payment_method",
            ),
            models.CheckConstraint(
                condition=Q(status__in=PaymentAttemptStatus.values),
                name="ck_payment_status",
            ),
            models.CheckConstraint(
                condition=Q(
                    refunded_amount__gte=Decimal("0.00"),
                    refunded_amount__lte=F("amount"),
                ),
                name="ck_payment_refunded_amount_range",
            ),
            models.CheckConstraint(
                condition=(
                    Q(
                        status=PaymentAttemptStatus.PARTIALLY_REFUNDED,
                        refunded_amount__gt=Decimal("0.00"),
                        refunded_amount__lt=F("amount"),
                    )
                    | Q(
                        status=PaymentAttemptStatus.REFUNDED,
                        refunded_amount=F("amount"),
                    )
                    | (
                        ~Q(
                            status__in=[
                                PaymentAttemptStatus.PARTIALLY_REFUNDED,
                                PaymentAttemptStatus.REFUNDED,
                            ]
                        )
                        & Q(refunded_amount=Decimal("0.00"))
                    )
                ),
                name="ck_payment_refund_consistency",
            ),
            models.CheckConstraint(
                condition=Q(amount__gt=Decimal("0.00")),
                name="ck_payment_amount",
            ),
            models.CheckConstraint(
                condition=Q(currency__regex=r"^[A-Z]{3}$"),
                name="ck_payment_currency",
            ),
            models.CheckConstraint(
                condition=~Q(status=PaymentAttemptStatus.COMPLETED) | Q(paid_at__isnull=False),
                name="ck_payment_paid_at",
            ),
            models.CheckConstraint(
                condition=(
                    ~Q(
                        status__in=[
                            PaymentAttemptStatus.PARTIALLY_REFUNDED,
                            PaymentAttemptStatus.REFUNDED,
                        ]
                    )
                    | Q(refunded_at__isnull=False)
                ),
                name="ck_payment_refunded_at",
            ),
            models.CheckConstraint(
                condition=(
                    ~Q(
                        status__in=[
                            PaymentAttemptStatus.PARTIALLY_REFUNDED,
                            PaymentAttemptStatus.REFUNDED,
                        ]
                    )
                    | (Q(paid_at__isnull=False) & Q(refunded_at__gte=F("paid_at")))
                ),
                name="ck_payment_refunded_after_paid",
            ),
            models.UniqueConstraint(
                fields=["sales_order"],
                condition=Q(
                    method=PaymentMethod.STRIPE_CHECKOUT,
                    status__in=[
                        PaymentAttemptStatus.PENDING,
                        PaymentAttemptStatus.RECONCILIATION_REQUIRED,
                    ],
                ),
                name="uq_payment_one_active_stripe_checkout",
            ),
        ]
        indexes = [
            models.Index(fields=["sales_order"], name="ix_payment_order"),
            models.Index(fields=["status"], name="ix_payment_status"),
            models.Index(
                fields=["refunded_amount"],
                condition=Q(refunded_amount__gt=Decimal("0.00")),
                name="ix_payment_refunded",
            ),
        ]

    def __str__(self) -> str:
        return f"Payment({self.pk}, order={self.sales_order_id}, {self.status})"


class RefundStatus(models.TextChoices):
    PENDING = "PENDING", "Pending"
    PROCESSING = "PROCESSING", "Processing"
    COMPLETED = "COMPLETED", "Completed"
    FAILED = "FAILED", "Failed"
    REJECTED = "REJECTED", "Rejected"
    RECONCILIATION_REQUIRED = "RECONCILIATION_REQUIRED", "Reconciliation Required"


class Refund(TimestampedModel):
    """One refund operation against a completed Payment, full or partial."""

    refund_number = models.CharField(max_length=20)
    payment = models.ForeignKey(
        Payment,
        on_delete=models.RESTRICT,
        related_name="refunds",
    )
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    currency = models.CharField(max_length=3, default="USD")
    status = models.CharField(
        max_length=30,
        choices=RefundStatus.choices,
        default=RefundStatus.PENDING,
    )
    reason = models.TextField(null=True, blank=True)
    internal_note = models.TextField(null=True, blank=True)
    idempotency_key = models.CharField(max_length=64, null=True, blank=True)
    stripe_refund_id = models.CharField(max_length=128, null=True, blank=True, unique=True)
    stripe_idempotency_key = models.CharField(max_length=64, null=True, blank=True, unique=True)
    first_stripe_request_at = models.DateTimeField(null=True, blank=True)
    last_stripe_attempt_at = models.DateTimeField(null=True, blank=True)
    requested_by = models.ForeignKey(
        "accounts.Account",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="requested_refunds",
    )
    processed_by = models.ForeignKey(
        "accounts.Account",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="processed_refunds",
    )
    requested_at = models.DateTimeField(default=timezone.now)
    processed_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    failure_reason = models.TextField(null=True, blank=True)

    if TYPE_CHECKING:
        payment_id: int
        requested_by_id: int | None
        processed_by_id: int | None

    class Meta:
        db_table = "refund"
        constraints = [
            models.CheckConstraint(
                condition=Q(amount__gt=Decimal("0.00")),
                name="ck_refund_amount",
            ),
            models.CheckConstraint(
                condition=Q(currency__regex=r"^[A-Z]{3}$"),
                name="ck_refund_currency",
            ),
            models.CheckConstraint(
                condition=Q(status__in=RefundStatus.values),
                name="ck_refund_status",
            ),
            models.CheckConstraint(
                condition=(
                    ~Q(status=RefundStatus.COMPLETED)
                    | (Q(completed_at__isnull=False) & Q(processed_by__isnull=False))
                ),
                name="ck_refund_completed",
            ),
            models.CheckConstraint(
                condition=(
                    ~Q(status__in=[RefundStatus.FAILED, RefundStatus.REJECTED])
                    | Q(failure_reason__isnull=False)
                ),
                name="ck_refund_failure_reason",
            ),
            models.CheckConstraint(
                condition=Q(processed_at__isnull=True) | Q(processed_at__gte=F("requested_at")),
                name="ck_refund_processed_after_requested",
            ),
            models.CheckConstraint(
                condition=(
                    Q(completed_at__isnull=True)
                    | (Q(processed_at__isnull=False) & Q(completed_at__gte=F("processed_at")))
                ),
                name="ck_refund_completed_after_processed",
            ),
            models.UniqueConstraint(fields=["refund_number"], name="uq_refund_number"),
            models.UniqueConstraint(
                fields=["payment", "idempotency_key"],
                condition=Q(idempotency_key__isnull=False),
                name="uq_refund_idempotency",
            ),
        ]
        indexes = [
            models.Index(fields=["payment", "created_at"], name="ix_refund_payment"),
            models.Index(fields=["status", "-created_at"], name="ix_refund_status"),
        ]

    def __str__(self) -> str:
        return self.refund_number


class StripeWebhookEventStatus(models.TextChoices):
    RECEIVED = "RECEIVED", "Received"
    PROCESSING = "PROCESSING", "Processing"
    PROCESSED = "PROCESSED", "Processed"
    QUARANTINED = "QUARANTINED", "Quarantined"
    FAILED = "FAILED", "Failed"


class StripeWebhookEvent(TimestampedModel):
    """Durable Stripe webhook event ledger supporting atomic lease/fencing and quarantine."""

    stripe_event_id = models.CharField(max_length=100, unique=True)
    event_type = models.CharField(max_length=100)
    status = models.CharField(
        max_length=20,
        choices=StripeWebhookEventStatus.choices,
        default=StripeWebhookEventStatus.RECEIVED,
    )
    claim_token = models.UUIDField(null=True, blank=True)
    fencing_version = models.PositiveIntegerField(default=0)
    processing_started_at = models.DateTimeField(null=True, blank=True)
    received_at = models.DateTimeField(default=timezone.now)
    processed_at = models.DateTimeField(null=True, blank=True)
    resolved_at = models.DateTimeField(null=True, blank=True)
    resolved_by = models.ForeignKey(
        "accounts.Account",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="resolved_stripe_webhook_events",
    )
    error_message = models.TextField(null=True, blank=True)
    payment = models.ForeignKey(
        "billing.Payment",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="webhook_events",
    )

    if TYPE_CHECKING:
        payment_id: int | None
        resolved_by_id: int | None

    class Meta:
        db_table = "stripe_webhook_event"
        constraints = [
            models.CheckConstraint(
                condition=Q(status__in=StripeWebhookEventStatus.values),
                name="ck_stripe_webhook_event_status",
            ),
        ]
        indexes = [
            models.Index(
                fields=["payment", "status", "resolved_at"],
                name="ix_stripe_evt_pay_status_res",
            ),
            models.Index(
                fields=["status", "received_at"],
                name="ix_stripe_evt_status_recv",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.stripe_event_id} ({self.status})"
