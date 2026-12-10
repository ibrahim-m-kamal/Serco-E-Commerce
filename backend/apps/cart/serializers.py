"""Strict DRF request serializers for Cart APIs (DM-42, DM-43, DM-44)."""
from __future__ import annotations

from typing import Any

from rest_framework import serializers

from common.serializers import StrictFieldsMixin


class StrictPositiveIntegerField(serializers.IntegerField):
    """IntegerField that strictly rejects booleans and non-positive values."""

    def to_internal_value(self, data: Any) -> int:
        if isinstance(data, bool):
            self.fail("invalid")
        return super().to_internal_value(data)


class CartItemRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-42 CartItemRequest for POST /api/v1/cart/items/."""

    sku = serializers.CharField(max_length=64, required=True, allow_blank=False)
    quantity = StrictPositiveIntegerField(required=True, min_value=1)

    def validate_sku(self, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise serializers.ValidationError("SKU cannot be blank.")
        return cleaned


class CartItemUpdateRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-43 CartItemUpdateRequest for PATCH /api/v1/cart/items/{id}/."""

    quantity = StrictPositiveIntegerField(required=True, min_value=1)


class CartMergeItemInputSerializer(StrictFieldsMixin, serializers.Serializer):
    """Single item entry inside DM-44 CartMergeRequest."""

    product_id = StrictPositiveIntegerField(required=True, min_value=1)
    quantity = StrictPositiveIntegerField(required=True, min_value=1)


class CartMergeRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-44 CartMergeRequest for POST /api/v1/cart/merge/."""

    items = CartMergeItemInputSerializer(many=True, required=True, allow_empty=True)
