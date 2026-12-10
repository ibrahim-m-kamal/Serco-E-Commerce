from django.contrib import admin

from apps.inventory.models import Inventory, StockMovement


@admin.register(Inventory)
class InventoryAdmin(admin.ModelAdmin):
    """Read-only in Django Admin so stock changes always flow through inventory services & audit."""

    list_display = ("id", "product", "quantity_on_hand", "quantity_reserved", "available_quantity", "updated_at")
    search_fields = ("product__sku",)

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(StockMovement)
class StockMovementAdmin(admin.ModelAdmin):
    """Strictly read-only append-only ledger in Django Admin."""

    list_display = (
        "id",
        "product",
        "movement_type",
        "quantity_delta",
        "reserved_delta",
        "quantity_on_hand_after",
        "quantity_reserved_after",
        "sales_order_id",
        "performed_by",
        "created_at",
    )
    list_filter = ("movement_type",)
    search_fields = ("product__sku", "reason")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
