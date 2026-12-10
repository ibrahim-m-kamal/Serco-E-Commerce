"""Inventory serializers: DM-37 (StockPosition), DM-38 (StockMovement), DM-39 (AdjustmentRequest)."""
from __future__ import annotations

from typing import Any

from rest_framework import serializers

from apps.inventory.models import Inventory, StockMovement
from common.localization import get_default_language_code, resolve_translation
from common.serializers import StrictFieldsMixin


class StockPositionSerializer(serializers.ModelSerializer):
    """DM-37 StockPosition."""

    sku = serializers.CharField(source="product.sku", read_only=True)
    product_name = serializers.SerializerMethodField()
    available_quantity = serializers.SerializerMethodField()
    is_low_stock = serializers.SerializerMethodField()

    class Meta:
        model = Inventory
        fields = (
            "sku",
            "product_name",
            "quantity_on_hand",
            "quantity_reserved",
            "available_quantity",
            "is_low_stock",
            "updated_at",
        )
        read_only_fields = fields

    def get_product_name(self, obj: Inventory) -> str:
        lang = self.context.get("lang") or get_default_language_code()
        default_lang = self.context.get("default_lang") or get_default_language_code()
        row, _ = resolve_translation(obj.product.translations.all(), lang, default_lang=default_lang)
        return row.name if row is not None else ""

    def get_available_quantity(self, obj: Inventory) -> int:
        return obj.available_quantity

    def get_is_low_stock(self, obj: Inventory) -> bool:
        threshold = self.context.get("low_stock_threshold")
        if threshold is None:
            return False
        return obj.available_quantity <= threshold


class StockMovementSerializer(serializers.ModelSerializer):
    """DM-38 StockMovement (read-only ledger entry)."""

    sku = serializers.CharField(source="product.sku", read_only=True)
    order_number = serializers.SerializerMethodField()
    performed_by = serializers.SerializerMethodField()

    class Meta:
        model = StockMovement
        fields = (
            "id",
            "sku",
            "movement_type",
            "quantity_delta",
            "reserved_delta",
            "quantity_on_hand_after",
            "quantity_reserved_after",
            "order_number",
            "performed_by",
            "reason",
            "created_at",
        )
        read_only_fields = fields

    def get_order_number(self, obj: StockMovement) -> str | None:
        if obj.sales_order_id is None:
            return None
        return obj.sales_order.order_number if obj.sales_order is not None else None

    def get_performed_by(self, obj: StockMovement) -> dict[str, Any] | None:
        actor = obj.performed_by
        if actor is None:
            return None
        full_name = f"{actor.first_name} {actor.last_name}".strip() or actor.email
        return {"id": actor.pk, "name": full_name}


class AdjustmentRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-39 AdjustmentRequest for POST /api/v1/inventory/{sku}/adjustments/."""

    quantity_delta = serializers.IntegerField(required=True)
    reason = serializers.CharField(max_length=200, required=True, allow_blank=False, trim_whitespace=True)

    def validate_quantity_delta(self, value: int) -> int:
        if value == 0:
            raise serializers.ValidationError("Must be a non-zero integer.")
        return value

    def validate_reason(self, value: str) -> str:
        if not value.strip():
            raise serializers.ValidationError("This field may not be blank.")
        return value.strip()
