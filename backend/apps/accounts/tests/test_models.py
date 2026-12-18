"""Unit tests for accounts app (custom User model, manager, and all 8 tables)."""
from unittest.mock import patch

from django.contrib.auth.hashers import check_password
from django.db import models
from django.test import SimpleTestCase

from apps.accounts.models import (
    Account,
    AccountRole,
    AccountStatus,
    AccountToken,
    AccountTokenPurpose,
    Address,
    AdminPermission,
    AuditLog,
    CustomerProfile,
    RefreshToken,
    Session,
)


class AccountModelAndManagerTests(SimpleTestCase):
    def test_account_table_constraints_and_indexes(self):
        self.assertEqual(Account._meta.db_table, "account")
        constraint_names = {c.name for c in Account._meta.constraints}
        for expected in (
            "ck_account_role",
            "ck_account_role_staff",
            "ck_account_superuser_staff",
            "ck_account_status",
            "ck_account_token_version",
            "uq_account_phone",
        ):
            self.assertIn(expected, constraint_names)
        index_names = {i.name for i in Account._meta.indexes}
        self.assertIn("ix_account_role_status", index_names)

    def test_create_user_normalizes_email_and_hashes_password(self):
        with patch.object(Account, "save", return_value=None):
            user = Account.objects.create_user(
                email="  Ahmed.Sabry@Example.COM ",
                password="StrongPassword!123",
                first_name="Ahmed",
                last_name="Sabry",
            )
        self.assertEqual(user.email, "ahmed.sabry@example.com")
        self.assertEqual(user.role, AccountRole.CUSTOMER)
        self.assertFalse(user.is_staff)
        self.assertFalse(user.is_superuser)
        self.assertEqual(user.status, AccountStatus.ACTIVE)
        self.assertTrue(user.is_active)
        self.assertFalse(user.must_change_password)
        self.assertNotEqual(user.password, "StrongPassword!123")
        self.assertTrue(check_password("StrongPassword!123", user.password))

    def test_create_user_rejects_empty_email_and_staff_customer(self):
        with self.assertRaises(ValueError):
            Account.objects.create_user(email="", password="StrongPassword!123")
        with self.assertRaises(ValueError):
            Account.objects.create_user(
                email="bad@example.com",
                password="StrongPassword!123",
                role=AccountRole.CUSTOMER,
                is_staff=True,
            )

    def test_create_superuser_sets_admin_and_superuser_flags(self):
        with patch.object(Account, "save", return_value=None):
            admin = Account.objects.create_superuser(
                email="Super@ToolHub.Local",
                password="SuperSecret!Password1",
                first_name="Ibrahim",
                last_name="Mohamed",
            )
        self.assertEqual(admin.email, "super@toolhub.local")
        self.assertEqual(admin.role, AccountRole.ADMIN)
        self.assertTrue(admin.is_staff)
        self.assertTrue(admin.is_superuser)
        self.assertTrue(admin.has_perm("any.perm"))
        self.assertTrue(admin.has_module_perms("accounts"))

    def test_all_eight_accounts_tables_and_token_purposes(self):
        self.assertEqual(CustomerProfile._meta.db_table, "customer_profile")
        self.assertEqual(Address._meta.db_table, "address")
        self.assertEqual(Session._meta.db_table, "session")
        self.assertEqual(RefreshToken._meta.db_table, "refresh_token")
        self.assertEqual(AuditLog._meta.db_table, "audit_log")
        self.assertEqual(AdminPermission._meta.db_table, "admin_permission")
        self.assertEqual(AccountToken._meta.db_table, "account_token")
        self.assertEqual(
            set(AccountTokenPurpose.values),
            {"PASSWORD_RESET", "EMAIL_CHANGE", "REACTIVATION", "ADMIN_INVITATION"},
        )
        # AuditLog is append-only (no updated_at field)
        audit_fields = {f.name for f in AuditLog._meta.get_fields()}
        self.assertIn("created_at", audit_fields)
        self.assertNotIn("updated_at", audit_fields)

    def test_explicit_named_unique_constraints_and_non_redundant_replaced_by(self):
        self.assertIn("uq_account_email", {c.name for c in Account._meta.constraints})
        self.assertIn("uq_customer_profile_account", {c.name for c in CustomerProfile._meta.constraints})
        self.assertIn("uq_refresh_token_hash", {c.name for c in RefreshToken._meta.constraints})
        self.assertIn("uq_refresh_token_replaced", {c.name for c in RefreshToken._meta.constraints})
        self.assertIn("uq_account_token_hash", {c.name for c in AccountToken._meta.constraints})
        # CR-003: replaced_by is a ForeignKey (not OneToOneField) so uq_refresh_token_replaced is the sole unique constraint
        replaced_by_field = RefreshToken._meta.get_field("replaced_by")
        self.assertIsInstance(replaced_by_field, models.ForeignKey)
        assert isinstance(replaced_by_field, models.ForeignKey)
        self.assertEqual(replaced_by_field.get_internal_type(), "ForeignKey")
        self.assertFalse(replaced_by_field.unique)

    def test_is_active_derived_from_status_and_not_persisted_column(self):
        concrete_field_names = {f.name for f in Account._meta.concrete_fields}
        self.assertIn("status", concrete_field_names)
        self.assertNotIn("is_active", concrete_field_names)

        acc = Account(email="status@serco.test", status=AccountStatus.ACTIVE)
        self.assertTrue(acc.is_active)

        acc.status = AccountStatus.SUSPENDED
        self.assertFalse(acc.is_active)

        acc.status = AccountStatus.DEACTIVATED
        self.assertFalse(acc.is_active)

        acc.status = AccountStatus.ACTIVE
        self.assertTrue(acc.is_active)

        with self.assertRaises(AttributeError):
            acc.is_active = False

    def test_admin_creation_form_hashes_password_and_enforces_roles(self):
        from apps.accounts.forms import AccountAdminCreationForm

        with patch.object(Account, "validate_constraints", return_value=None):
            # Rejects mismatched passwords
            bad_pw = AccountAdminCreationForm(
                data={
                    "email": "a@example.com",
                    "first_name": "A",
                    "last_name": "B",
                    "role": AccountRole.CUSTOMER,
                    "status": AccountStatus.ACTIVE,
                    "password1": "Pass1234!",
                    "password2": "Different!",
                }
            )
            self.assertFalse(bad_pw.is_valid())

            # Rejects CUSTOMER with is_staff=True
            bad_role = AccountAdminCreationForm(
                data={
                    "email": "a@example.com",
                    "first_name": "A",
                    "last_name": "B",
                    "role": AccountRole.CUSTOMER,
                    "is_staff": True,
                    "status": AccountStatus.ACTIVE,
                    "password1": "Pass1234!",
                    "password2": "Pass1234!",
                }
            )
            self.assertFalse(bad_role.is_valid())

            # Valid form hashes password without saving to DB
            good = AccountAdminCreationForm(
                data={
                    "email": "admin@example.com",
                    "first_name": "A",
                    "last_name": "B",
                    "role": AccountRole.ADMIN,
                    "is_staff": True,
                    "is_superuser": False,
                    "status": AccountStatus.ACTIVE,
                    "password1": "StrongPass123!",
                    "password2": "StrongPass123!",
                }
            )
            self.assertTrue(good.is_valid(), good.errors)
            account = good.save(commit=False)
            self.assertNotEqual(account.password, "StrongPass123!")
            self.assertTrue(check_password("StrongPass123!", account.password))
