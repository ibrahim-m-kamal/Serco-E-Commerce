"""Seed singleton store_setting row (id=1, ar, 14% VAT, EGP) per database-schema.md §3.21."""
from decimal import Decimal

from django.db import migrations


def seed_store_setting(apps, schema_editor):
    StoreSetting = apps.get_model("store_settings", "StoreSetting")
    StoreSetting.objects.get_or_create(
        id=1,
        defaults={
            "vat_rate": Decimal("0.1400"),
            "shipping_fee": Decimal("0.00"),
            "currency": "EGP",
            "default_language_id": "ar",
            "reservation_window_hours": 48,
            "seller_legal_name": "Serco — الشركة المصرية المتحدة للتجارة",
            "seller_address": "Cairo, Egypt",
            "seller_phone": "+200000000000",
            "seller_email": "info@toolhub.local",
        },
    )


def unseed_store_setting(apps, schema_editor):
    StoreSetting = apps.get_model("store_settings", "StoreSetting")
    StoreSetting.objects.filter(id=1).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("store_settings", "0001_initial"),
        ("localization", "0002_seed_languages"),
    ]

    operations = [
        migrations.RunPython(seed_store_setting, unseed_store_setting),
    ]
