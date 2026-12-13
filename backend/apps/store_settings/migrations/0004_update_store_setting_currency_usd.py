"""Update singleton StoreSetting configuration currency from EGP to USD (config only)."""
from __future__ import annotations

from django.db import migrations


def set_store_setting_usd(apps, schema_editor):
    StoreSetting = apps.get_model("store_settings", "StoreSetting")
    StoreSetting.objects.filter(currency="EGP").update(currency="USD")


def noop_reverse(apps, schema_editor):
    pass


class Migration(migrations.Migration):
    dependencies = [
        ("store_settings", "0003_usd_currency_defaults"),
    ]

    operations = [
        migrations.RunPython(set_store_setting_usd, noop_reverse),
    ]
