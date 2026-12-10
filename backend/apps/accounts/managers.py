"""Custom manager for the ToolHub Account model (Email + Password only, AD-04)."""
from django.contrib.auth.base_user import BaseUserManager
from django.utils import timezone


class AccountManager(BaseUserManager):
    """Manager for email-only Account creation (no username field)."""

    use_in_migrations = False

    def _normalize_email(self, email: str) -> str:
        if not email or not email.strip():
            raise ValueError("An email address is required.")
        return self.normalize_email(email).strip().lower()

    def create_user(self, email: str, password: str | None = None, **extra_fields):
        """Create an ordinary CUSTOMER account (public registration always writes CUSTOMER)."""
        email = self._normalize_email(email)
        extra_fields.setdefault("role", "CUSTOMER")
        extra_fields.setdefault("is_staff", False)
        extra_fields.setdefault("is_superuser", False)
        extra_fields.setdefault("status", "ACTIVE")
        if "password_changed_at" not in extra_fields and password:
            extra_fields["password_changed_at"] = timezone.now()

        if extra_fields.get("role") == "CUSTOMER" and (
            extra_fields.get("is_staff") or extra_fields.get("is_superuser")
        ):
            raise ValueError("Customer accounts cannot have is_staff or is_superuser set.")

        user = self.model(email=email, **extra_fields)
        if password:
            user.set_password(password)
        else:
            user.set_unusable_password()
        user.save(using=self._db)
        return user

    def create_superuser(self, email: str, password: str | None = None, **extra_fields):
        """Create a Super Admin account (role='ADMIN', is_staff=True, is_superuser=True)."""
        if not password:
            raise ValueError("Superuser accounts must have a password.")
        extra_fields["role"] = "ADMIN"
        extra_fields["is_staff"] = True
        extra_fields["is_superuser"] = True
        extra_fields.setdefault("status", "ACTIVE")
        extra_fields.setdefault("password_changed_at", timezone.now())
        return self.create_user(email=email, password=password, **extra_fields)
