"""Billing serializers: DM-59 InvoiceSummary, DM-60 InvoiceDetail, DM-61 InvoiceLine."""
from __future__ import annotations

from typing import Any

from rest_framework import serializers

from apps.billing.models import Invoice, InvoiceItem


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
