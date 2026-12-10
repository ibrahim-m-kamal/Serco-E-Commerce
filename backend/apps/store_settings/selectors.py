"""Read queries for store_settings."""
from apps.store_settings.models import StoreSetting


def current() -> StoreSetting:
    """Return the singleton commercial settings row."""
    return StoreSetting.objects.select_related("default_language").get(pk=1)
