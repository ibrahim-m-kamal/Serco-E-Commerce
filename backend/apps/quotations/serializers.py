"""Quotations serializers: DM-53 through DM-58 with AQ-11 internal field omission."""
from __future__ import annotations

from decimal import Decimal
from typing import Any

from rest_framework import serializers

from apps.quotations.models import Quotation, QuotationItem
from common.serializers import StrictFieldsMixin


class QuotationLineInputSerializer(StrictFieldsMixin, serializers.Serializer):
    sku = serializers.CharField(max_length=64, required=True, allow_blank=False)
    requested_quantity = serializers.IntegerField(required=True, min_value=1)


class QuotationCreateRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-56 QuotationCreateRequest."""

    lines = QuotationLineInputSerializer(many=True, required=True, allow_empty=False)
    customer_note = serializers.CharField(required=False, allow_null=True, allow_blank=True, default=None)


class QuotationRespondLineInputSerializer(StrictFieldsMixin, serializers.Serializer):
    sku = serializers.CharField(max_length=64, required=True, allow_blank=False)
    quoted_unit_price = serializers.DecimalField(
        max_digits=12, decimal_places=2, required=True, min_value=Decimal("0.00")
    )


class QuotationRespondRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-57 QuotationRespondRequest."""

    lines = QuotationRespondLineInputSerializer(many=True, required=True, allow_empty=False)
    valid_until = serializers.DateField(required=True)
    admin_note = serializers.CharField(required=False, allow_null=True, allow_blank=True, default=None)


class QuotationReasonRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-58 QuotationRejectRequest & API-059 cancel reason."""

    reason = serializers.CharField(required=True, allow_blank=False, max_length=2000)


class QuotationLineSerializer(serializers.ModelSerializer):
    """DM-55 QuotationLine."""

    sku = serializers.CharField(source="sku_snapshot", read_only=True)
    name = serializers.SerializerMethodField()
    quoted_unit_price = serializers.DecimalField(
        max_digits=12, decimal_places=2, coerce_to_string=True, allow_null=True
    )
    quoted_line_total = serializers.DecimalField(
        max_digits=12, decimal_places=2, coerce_to_string=True, allow_null=True
    )

    class Meta:
        model = QuotationItem
        fields = ("sku", "name", "requested_quantity", "quoted_unit_price", "quoted_line_total")
        read_only_fields = fields

    def get_name(self, obj: QuotationItem) -> str:
        lang = self.context.get("lang", "ar")
        return obj.name_ar_snapshot if lang == "ar" else obj.name_en_snapshot


class QuotationSummarySerializer(serializers.ModelSerializer):
    """DM-53 QuotationSummary."""

    quoted_total = serializers.DecimalField(
        max_digits=12, decimal_places=2, coerce_to_string=True, allow_null=True
    )
    item_count = serializers.SerializerMethodField()

    class Meta:
        model = Quotation
        fields = (
            "quotation_number",
            "status",
            "currency",
            "submitted_at",
            "valid_until",
            "quoted_total",
            "item_count",
        )
        read_only_fields = fields

    def get_item_count(self, obj: Quotation) -> int:
        return sum(item.requested_quantity for item in obj.items.all())


class QuotationDetailSerializer(QuotationSummarySerializer):
    """DM-54 QuotationDetail (omits admin_note and responded_by for customers per AQ-11)."""

    vat_rate = serializers.DecimalField(
        max_digits=5, decimal_places=4, coerce_to_string=True, allow_null=True
    )
    quoted_subtotal = serializers.DecimalField(
        max_digits=12, decimal_places=2, coerce_to_string=True, allow_null=True
    )
    quoted_vat_amount = serializers.DecimalField(
        max_digits=12, decimal_places=2, coerce_to_string=True, allow_null=True
    )
    lines = serializers.SerializerMethodField()
    order_number = serializers.SerializerMethodField()
    responded_by = serializers.SerializerMethodField()

    class Meta:
        model = Quotation
        fields = (
            "quotation_number",
            "status",
            "currency",
            "submitted_at",
            "valid_until",
            "quoted_total",
            "item_count",
            "customer_note",
            "lines",
            "vat_rate",
            "quoted_subtotal",
            "quoted_vat_amount",
            "responded_at",
            "converted_at",
            "order_number",
            "admin_note",
            "responded_by",
        )
        read_only_fields = fields

    def get_lines(self, obj: Quotation) -> Any:
        return QuotationLineSerializer(obj.items.all(), many=True, context=self.context).data

    def get_order_number(self, obj: Quotation) -> str | None:
        try:
            order = obj.sales_order
            return order.order_number if order is not None else None
        except Exception:
            return None

    def get_responded_by(self, obj: Quotation) -> dict[str, Any] | None:
        actor = obj.responded_by
        if actor is None:
            return None
        name = f"{actor.first_name} {actor.last_name}".strip() or actor.email
        return {"id": actor.pk, "name": name}

    def to_representation(self, instance: Quotation) -> dict[str, Any]:
        data = super().to_representation(instance)
        if not self.context.get("is_admin", False):
            data.pop("admin_note", None)
            data.pop("responded_by", None)
        return data
