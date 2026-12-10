"""Unit tests for localization app (schema, constraints, and seed migration)."""
from django.core.exceptions import ValidationError
from django.test import SimpleTestCase

from apps.localization.models import Language


class LocalizationModelTests(SimpleTestCase):
    def test_table_name_and_primary_key(self):
        self.assertEqual(Language._meta.db_table, "language")
        pk_field = Language._meta.pk
        self.assertEqual(pk_field.name, "code")
        self.assertEqual(pk_field.max_length, 5)

    def test_default_language_partial_unique_constraint_exists(self):
        names = {c.name for c in Language._meta.constraints}
        self.assertIn("uq_language_default", names)

    def test_language_defaults(self):
        lang = Language(code="fr", name="Français")
        self.assertFalse(lang.is_default)
        self.assertTrue(lang.is_active)
        self.assertEqual(str(lang), "fr (Français)")

    def test_default_language_cannot_be_inactive(self):
        lang = Language(code="ar", name="العربية", is_default=True, is_active=False)
        with self.assertRaises(ValidationError):
            lang.clean()
