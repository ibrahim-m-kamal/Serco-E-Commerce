from django.contrib import admin

from apps.localization.services import sync_default_language_flag
from apps.store_settings.models import StoreSetting


@admin.register(StoreSetting)
class StoreSettingAdmin(admin.ModelAdmin):
    list_display = ("id", "vat_rate", "shipping_fee", "currency", "default_language", "reservation_window_hours")

    def save_model(self, request, obj, form, change):
        sync_default_language_flag(obj.default_language_id)
        super().save_model(request, obj, form, change)
