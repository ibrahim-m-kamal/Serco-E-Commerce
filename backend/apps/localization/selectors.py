"""Read queries for localization."""
from apps.localization.models import Language


def get_active_languages():
    return Language.objects.filter(is_active=True).order_by("-is_default", "code")


def get_default_language() -> Language:
    return Language.objects.get(is_default=True)
