"""Seed approved languages ('ar' default, 'en' active) per database-schema.md §3.4."""
from django.db import migrations


def seed_languages(apps, schema_editor):
    Language = apps.get_model("localization", "Language")
    Language.objects.get_or_create(
        code="ar",
        defaults={"name": "العربية", "is_default": True, "is_active": True},
    )
    Language.objects.get_or_create(
        code="en",
        defaults={"name": "English", "is_default": False, "is_active": True},
    )


def unseed_languages(apps, schema_editor):
    Language = apps.get_model("localization", "Language")
    Language.objects.filter(code__in=["ar", "en"]).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("localization", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(seed_languages, unseed_languages),
    ]
