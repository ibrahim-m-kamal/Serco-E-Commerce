"""Django Admin registrations for Quotation and QuotationItem (dev-only per AD-43)."""
from django.contrib import admin

from apps.quotations.models import Quotation, QuotationItem


class QuotationItemInline(admin.TabularInline):
    model = QuotationItem
    extra = 0


@admin.register(Quotation)
class QuotationAdmin(admin.ModelAdmin):
    list_display = ("quotation_number", "customer", "status", "currency", "quoted_total", "valid_until")
    list_filter = ("status", "currency")
    search_fields = ("quotation_number",)
    inlines = [QuotationItemInline]
