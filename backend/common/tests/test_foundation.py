"""Project foundation, settings, PostgreSQL-only, DRF, and migration graph tests."""
from django.apps import apps
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db.migrations import CreateModel
from django.db.migrations.loader import MigrationLoader
from django.test import SimpleTestCase
from rest_framework.test import APIClient

from apps.accounts.models import Account


class FoundationConfigTests(SimpleTestCase):
    def test_postgresql_is_the_only_configured_database_engine(self):
        engine = settings.DATABASES["default"]["ENGINE"]
        self.assertEqual(engine, "django.db.backends.postgresql")
        self.assertNotIn("sqlite", engine.lower())

    def test_timezone_and_default_language(self):
        self.assertEqual(settings.TIME_ZONE, "Africa/Cairo")
        self.assertTrue(settings.USE_TZ)
        self.assertEqual(settings.LANGUAGE_CODE, "ar")
        self.assertEqual(dict(settings.LANGUAGES), {"ar": "العربية", "en": "English"})

    def test_phase1_apps_registered_and_no_future_apps(self):
        labels = {cfg.label for cfg in apps.get_app_configs()}
        for required in (
            "localization",
            "accounts",
            "store_settings",
            "products",
            "inventory",
            "cart",
            "orders",
            "billing",
        ):
            self.assertIn(required, labels)
        for out_of_scope in ("quotations",):
            self.assertNotIn(out_of_scope, labels)

    def test_custom_user_model_configured(self):
        self.assertEqual(settings.AUTH_USER_MODEL, "accounts.Account")
        user_model = get_user_model()
        assert user_model is Account
        self.assertEqual(user_model._meta.db_table, "account")
        self.assertEqual(user_model.USERNAME_FIELD, "email")
        self.assertFalse(hasattr(user_model, "username"))

    def test_drf_configuration(self):
        drf = settings.REST_FRAMEWORK
        self.assertEqual(drf["EXCEPTION_HANDLER"], "common.exceptions.toolhub_exception_handler")
        self.assertEqual(drf["DEFAULT_PAGINATION_CLASS"], "common.pagination.DefaultPagination")
        self.assertEqual(drf["PAGE_SIZE"], 20)
        self.assertTrue(drf["COERCE_DECIMAL_TO_STRING"])

    def test_health_endpoint_api_084(self):
        client = APIClient()
        response = client.get("/api/v1/health/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})

    def test_migration_graph_valid_and_account_in_first_migration(self):
        loader = MigrationLoader(connection=None, load=False)
        loader.load_disk()
        self.assertIn(("accounts", "0001_initial"), loader.disk_migrations)
        self.assertIn(("localization", "0001_initial"), loader.disk_migrations)
        self.assertIn(("store_settings", "0001_initial"), loader.disk_migrations)

        accounts_0001 = loader.disk_migrations[("accounts", "0001_initial")]
        created_models = [
            op.name for op in accounts_0001.operations if isinstance(op, CreateModel)
        ]
        self.assertIn("Account", created_models)
        # Account must be the first CreateModel in accounts.0001_initial (AD-04)
        self.assertEqual(created_models[0], "Account")
