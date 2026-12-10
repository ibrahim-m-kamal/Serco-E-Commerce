"""Django Admin registrations for Invoice and InvoiceItem (dev-only per AD-43)."""
from django.contrib import admin

from apps.billing.models import Invoice, InvoiceItem


class InvoiceItemInline(admin.TabularInline):
    model = InvoiceItem
    extra = 0
    readonly_fields = (
        "sales_order_item",
        "product",
        "sku_snapshot",
        "name_en_snapshot",
        "name_ar_snapshot",
        "unit_price",
        "quantity",
        "line_subtotal",
        "line_vat_amount",
        "line_total",
    )


@admin.register(Invoice)
class InvoiceAdmin(admin.ModelAdmin):
    list_display = ("invoice_number", "sales_order", "status", "currency", "total", "issued_at")
    list_filter = ("status", "currency")
    search_fields = ("invoice_number", "sales_order__order_number", "billed_to_name")
    inlines = [InvoiceItemInline]
