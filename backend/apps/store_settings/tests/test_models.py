"""Unit tests for store_settings app (singleton model, constraints, defaults)."""
from decimal import Decimal

from django.test import SimpleTestCase

from apps.store_settings.models import StoreSetting


class StoreSettingModelTests(SimpleTestCase):
    def test_table_name_defaults_and_constraints(self):
        self.assertEqual(StoreSetting._meta.db_table, "store_setting")
        setting = StoreSetting(
            seller_legal_name="Serco",
            seller_address="Cairo, Egypt",
            seller_phone="+201000000000",
            seller_email="info@serco.example",
        )
        self.assertEqual(setting.id, 1)
        self.assertEqual(setting.vat_rate, Decimal("0.1400"))
        self.assertEqual(setting.shipping_fee, Decimal("0.00"))
        self.assertEqual(setting.currency, "EGP")
        self.assertEqual(setting.default_language_id, "ar")
        self.assertEqual(setting.reservation_window_hours, 48)

        constraint_names = {c.name for c in StoreSetting._meta.constraints}
        for expected in (
            "ck_store_setting_singleton",
            "ck_store_setting_vat_rate",
            "ck_store_setting_shipping_fee",
            "ck_store_setting_currency",
            "ck_store_setting_reservation_window",
        ):
            self.assertIn(expected, constraint_names)
