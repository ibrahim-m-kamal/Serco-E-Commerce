"""Write services for store_settings."""
from django.db import transaction

from apps.localization.services import sync_default_language_flag
from apps.store_settings.models import StoreSetting


def update_settings(**fields) -> StoreSetting:
    """Update the singleton store_setting row.

    When default_language_code changes, validates the target language is active
    and mirrors it onto language.is_default in the same transaction (CR-001, API-083).
    """
    with transaction.atomic():
        setting = StoreSetting.objects.select_for_update().get(pk=1)
        new_lang_code = fields.pop("default_language_code", None)
        if new_lang_code is not None:
            sync_default_language_flag(new_lang_code)
            setting.default_language_id = new_lang_code
        for attr, value in fields.items():
            setattr(setting, attr, value)
        setting.save()
        return setting
