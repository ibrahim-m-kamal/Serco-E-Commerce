"""Orders serializers: DM-46 through DM-52 with AQ-11 internal field omission."""
from __future__ import annotations

from typing import Any

from rest_framework import serializers

from apps.orders.models import SalesOrder, SalesOrderItem
from common.serializers import StrictFieldsMixin


class DeliveryAddressInputSerializer(StrictFieldsMixin, serializers.Serializer):
    recipient_name = serializers.CharField(max_length=150, required=True, allow_blank=False)
    phone = serializers.CharField(max_length=20, required=True, allow_blank=False)
    line1 = serializers.CharField(max_length=200, required=True, allow_blank=False)
    line2 = serializers.CharField(max_length=200, required=False, allow_null=True, allow_blank=True, default=None)
    city = serializers.CharField(max_length=100, required=True, allow_blank=False)
    governorate = serializers.CharField(max_length=100, required=True, allow_blank=False)
    postal_code = serializers.CharField(max_length=20, required=False, allow_null=True, allow_blank=True, default=None)
    country = serializers.CharField(max_length=100, required=False, default="Egypt")


class OrderCreateRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-49 OrderCreateRequest."""

    address_id = serializers.IntegerField(required=False, min_value=1, allow_null=True, default=None)
    delivery = DeliveryAddressInputSerializer(required=False, allow_null=True, default=None)
    customer_note = serializers.CharField(required=False, allow_null=True, allow_blank=True, default=None)


class OrderReasonRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-50 OrderRejectRequest & DM-51 OrderCancelRequest."""

    reason = serializers.CharField(required=True, allow_blank=False, max_length=2000)


class OrderLineSerializer(serializers.ModelSerializer):
    """DM-48 OrderLine."""

    sku = serializers.CharField(source="sku_snapshot", read_only=True)
    name = serializers.SerializerMethodField()
    unit_price = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    line_subtotal = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    line_vat_amount = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    line_total = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)

    class Meta:
        model = SalesOrderItem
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

    def get_name(self, obj: SalesOrderItem) -> str:
        lang = self.context.get("lang", "ar")
        return obj.name_ar_snapshot if lang == "ar" else obj.name_en_snapshot


class OrderSummarySerializer(serializers.ModelSerializer):
    """DM-46 OrderSummary."""

    total = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    item_count = serializers.SerializerMethodField()
    invoice_number = serializers.SerializerMethodField()

    class Meta:
        model = SalesOrder
        fields = (
            "order_number",
            "status",
            "payment_status",
            "currency",
            "total",
            "item_count",
            "placed_at",
            "invoice_number",
        )
        read_only_fields = fields

    def get_item_count(self, obj: SalesOrder) -> int:
        return sum(item.quantity for item in obj.items.all())

    def get_invoice_number(self, obj: SalesOrder) -> str | None:
        try:
            inv = obj.invoice
            return inv.invoice_number if inv is not None else None
        except Exception:
            return None


class OrderDetailSerializer(OrderSummarySerializer):
    """DM-47 OrderDetail (omits admin_note, confirmed_by, cancelled_by, stock_committed_at for customers)."""

    subtotal = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    vat_rate = serializers.DecimalField(max_digits=5, decimal_places=4, coerce_to_string=True)
    vat_amount = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    shipping_fee = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    lines = serializers.SerializerMethodField()
    shipping_address = serializers.SerializerMethodField()
    confirmed_by = serializers.SerializerMethodField()
    cancelled_by = serializers.SerializerMethodField()

    class Meta:
        model = SalesOrder
        fields = (
            "order_number",
            "status",
            "payment_status",
            "currency",
            "total",
            "item_count",
            "placed_at",
            "invoice_number",
            "subtotal",
            "vat_rate",
            "vat_amount",
            "shipping_fee",
            "lines",
            "shipping_address",
            "customer_note",
            "reservation_expires_at",
            "confirmed_at",
            "delivered_at",
            "cancelled_at",
            "cancellation_reason",
            "rejected_at",
            "admin_note",
            "confirmed_by",
            "cancelled_by",
            "stock_committed_at",
        )
        read_only_fields = fields

    def get_lines(self, obj: SalesOrder) -> Any:
        return OrderLineSerializer(obj.items.all(), many=True, context=self.context).data

    def get_shipping_address(self, obj: SalesOrder) -> dict[str, Any]:
        return {
            "recipient_name": obj.ship_recipient_name,
            "phone": obj.ship_phone,
            "line1": obj.ship_line1,
            "line2": obj.ship_line2,
            "city": obj.ship_city,
            "governorate": obj.ship_governorate,
            "postal_code": obj.ship_postal_code,
            "country": obj.ship_country,
        }

    def _actor_brief(self, account: Any) -> dict[str, Any] | None:
        if account is None:
            return None
        name = f"{account.first_name} {account.last_name}".strip() or account.email
        return {"id": account.pk, "name": name}

    def get_confirmed_by(self, obj: SalesOrder) -> dict[str, Any] | None:
        return self._actor_brief(obj.confirmed_by)

    def get_cancelled_by(self, obj: SalesOrder) -> dict[str, Any] | None:
        return self._actor_brief(obj.cancelled_by)

    def to_representation(self, instance: SalesOrder) -> dict[str, Any]:
        data = super().to_representation(instance)
        if not self.context.get("is_admin", False):
            for internal_field in ("admin_note", "confirmed_by", "cancelled_by", "stock_committed_at"):
                data.pop(internal_field, None)
        return data
