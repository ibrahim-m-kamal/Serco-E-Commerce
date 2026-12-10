"""Write services for localization."""
from django.core.exceptions import ValidationError
from django.db import transaction

from apps.localization.models import Language


def sync_default_language_flag(language_code: str) -> Language:
    """Mirror store_setting.default_language_code onto language.is_default atomically.

    Rejects switching to an inactive language (CR-001) and clears the previous
    default first so partial unique index `uq_language_default` is never violated.
    """
    with transaction.atomic():
        target = Language.objects.select_for_update().get(code=language_code)
        if not target.is_active:
            raise ValidationError(
                f"Cannot set inactive language '{language_code}' as the default language."
            )
        Language.objects.filter(is_default=True).exclude(code=language_code).update(is_default=False)
        if not target.is_default:
            target.is_default = True
            target.save(update_fields=["is_default", "updated_at"])
        return target


def set_language_active(language_code: str, is_active: bool) -> Language:
    """Activate or deactivate a language; refuses deactivating the default language (CR-001)."""
    with transaction.atomic():
        target = Language.objects.select_for_update().get(code=language_code)
        if not is_active and target.is_default:
            raise ValidationError(
                f"Cannot deactivate the current default language '{language_code}'."
            )
        if target.is_active != is_active:
            target.is_active = is_active
            target.save(update_fields=["is_active", "updated_at"])
        return target
