"""Billing serializers: Invoices (DM-59..61), Payments (DM-62..63), Refunds (DM-64..66)."""
from __future__ import annotations

from decimal import Decimal
from typing import Any

from rest_framework import serializers

from apps.billing.models import Invoice, InvoiceItem, Payment, PaymentMethod, Refund
from common.serializers import StrictFieldsMixin


class InvoiceLineSerializer(serializers.ModelSerializer):
    """DM-61 InvoiceLine."""

    sku = serializers.CharField(source="sku_snapshot", read_only=True)
    name = serializers.SerializerMethodField()
    unit_price = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    line_subtotal = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    line_vat_amount = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    line_total = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)

    class Meta:
        model = InvoiceItem
        fields = (
            "sku",
            "name",
            "unit_price",
            "quantity",
            "line_subtotal",
            "line_vat_amount",
            "line_total",
        )
        read_only_fields = fields

    def get_name(self, obj: InvoiceItem) -> str:
        lang = self.context.get("lang", "ar")
        return obj.name_ar_snapshot if lang == "ar" else obj.name_en_snapshot


class InvoiceSummarySerializer(serializers.ModelSerializer):
    """DM-59 InvoiceSummary."""

    order_number = serializers.CharField(source="sales_order.order_number", read_only=True)
    total = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)

    class Meta:
        model = Invoice
        fields = ("invoice_number", "order_number", "status", "currency", "total", "issued_at")
        read_only_fields = fields


class InvoiceDetailSerializer(serializers.ModelSerializer):
    """DM-60 InvoiceDetail."""

    order_number = serializers.CharField(source="sales_order.order_number", read_only=True)
    subtotal = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    vat_rate = serializers.DecimalField(max_digits=5, decimal_places=4, coerce_to_string=True)
    vat_amount = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    shipping_fee = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    total = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    billed_to = serializers.SerializerMethodField()
    seller = serializers.SerializerMethodField()
    lines = serializers.SerializerMethodField()

    class Meta:
        model = Invoice
        fields = (
            "invoice_number",
            "order_number",
            "status",
            "currency",
            "total",
            "issued_at",
            "subtotal",
            "vat_rate",
            "vat_amount",
            "shipping_fee",
            "billed_to",
            "seller",
            "lines",
        )
        read_only_fields = fields

    def get_billed_to(self, obj: Invoice) -> dict[str, Any]:
        return {
            "name": obj.billed_to_name,
            "tax_registration_number": obj.billed_to_tax_registration_number,
            "commercial_register_number": obj.billed_to_commercial_register_number,
            "address": obj.billed_to_address,
        }

    def get_seller(self, obj: Invoice) -> dict[str, Any]:
        return {
            "name": obj.seller_name,
            "address": obj.seller_address,
            "phone": obj.seller_phone,
            "email": obj.seller_email,
        }

    def get_lines(self, obj: Invoice) -> Any:
        return InvoiceLineSerializer(obj.items.all(), many=True, context=self.context).data


class PaymentSerializer(serializers.ModelSerializer):
    """DM-62 Payment."""

    amount = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    refunded_amount = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)

    class Meta:
        model = Payment
        fields = (
            "id",
            "method",
            "status",
            "amount",
            "refunded_amount",
            "currency",
            "reference",
            "paid_at",
            "refunded_at",
            "created_at",
        )
        read_only_fields = fields


class PaymentCreateSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-63 PaymentCreateRequest (strict: rejects card_number/cvv/expiry/card_token & unknown fields)."""

    method = serializers.ChoiceField(choices=PaymentMethod.values)
    outcome = serializers.ChoiceField(choices=("COMPLETED", "FAILED"), required=False, default="COMPLETED")


class StripeCheckoutSessionRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """WP-F05-5 Task 2: Strict empty request body (rejects client-supplied amount/currency/urls)."""

    pass


class StripeCheckoutSessionResponseSerializer(serializers.Serializer):
    """WP-F05-5 Task 2: Safe Checkout Session response (never exposes secrets)."""

    payment_id = serializers.IntegerField(source="pk", read_only=True)
    order_number = serializers.CharField(source="sales_order.order_number", read_only=True)
    session_id = serializers.CharField(source="stripe_checkout_session_id", read_only=True)
    checkout_url = serializers.URLField(read_only=True)
    status = serializers.CharField(read_only=True)
    amount = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True, read_only=True)
    currency = serializers.CharField(read_only=True)
    expires_at = serializers.DateTimeField(source="checkout_expires_at", allow_null=True, read_only=True)


class RefundSerializer(serializers.ModelSerializer):
    """DM-64 Refund (omits internal_note and processed_by for customer callers)."""

    amount = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    processed_by = serializers.SerializerMethodField()

    class Meta:
        model = Refund
        fields = (
            "refund_number",
            "payment_id",
            "amount",
            "currency",
            "status",
            "reason",
            "internal_note",
            "requested_at",
            "processed_at",
            "completed_at",
            "failure_reason",
            "processed_by",
        )
        read_only_fields = fields

    def get_processed_by(self, obj: Refund) -> int | None:
        return obj.processed_by_id

    def to_representation(self, instance: Refund) -> dict[str, Any]:
        data = super().to_representation(instance)
        if not self.context.get("is_admin", False):
            data.pop("internal_note", None)
            data.pop("processed_by", None)
        return data


class RefundCreateSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-65 RefundCreateRequest."""

    amount = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0.01"))
    reason = serializers.CharField(required=False, allow_blank=True, allow_null=True, max_length=2000)
    internal_note = serializers.CharField(required=False, allow_blank=True, allow_null=True, max_length=2000)
    idempotency_key = serializers.CharField(required=False, allow_blank=False, allow_null=True, max_length=64)


class RefundProcessSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-66 RefundProcessRequest."""

    decision = serializers.ChoiceField(choices=("COMPLETE", "FAIL", "REJECT"))
    failure_reason = serializers.CharField(required=False, allow_blank=True, allow_null=True, max_length=2000)
    internal_note = serializers.CharField(required=False, allow_blank=True, allow_null=True, max_length=2000)
