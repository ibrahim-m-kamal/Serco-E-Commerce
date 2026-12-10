from django.contrib import admin
from django.core.exceptions import ValidationError

from apps.localization.models import Language


@admin.register(Language)
class LanguageAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "is_default", "is_active")
    list_filter = ("is_default", "is_active")
    search_fields = ("code", "name")
    readonly_fields = ("is_default",)

    def save_model(self, request, obj, form, change):
        if obj.is_default and not obj.is_active:
            raise ValidationError("Cannot deactivate the current default language.")
        super().save_model(request, obj, form, change)
