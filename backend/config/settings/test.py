"""Test settings (PostgreSQL 16 ONLY — never SQLite)."""
import os

# Safe non-secret defaults for non-DB unit tests when .env is absent;
# DB-backed tests still connect strictly to PostgreSQL.
os.environ.setdefault("DJANGO_SECRET_KEY", "test-only-insecure-key-not-for-production")


from .base import *  # noqa: E402, F401, F403

DEBUG = False
EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
]
