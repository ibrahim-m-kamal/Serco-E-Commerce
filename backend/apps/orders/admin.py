"""Django Admin registrations for SalesOrder and SalesOrderItem (dev-only per AD-43)."""
from django.contrib import admin

from apps.orders.models import SalesOrder, SalesOrderItem


class SalesOrderItemInline(admin.TabularInline):
    model = SalesOrderItem
    extra = 0


@admin.register(SalesOrder)
class SalesOrderAdmin(admin.ModelAdmin):
    list_display = ("order_number", "customer", "status", "payment_status", "total", "placed_at")
    list_filter = ("status", "payment_status")
    search_fields = ("order_number",)
    inlines = [SalesOrderItemInline]
