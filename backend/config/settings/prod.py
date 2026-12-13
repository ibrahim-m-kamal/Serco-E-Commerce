"""Production settings (PostgreSQL 16, secure cookies, strict headers)."""
import os

from django.core.exceptions import ImproperlyConfigured

from .base import *  # noqa: F401, F403

DEBUG = False
IS_PRODUCTION = True
ALLOW_SIMULATED_CARD_PAYMENTS = False
STRIPE_ALLOW_LIVEMODE = False

if os.environ.get("ALLOW_SIMULATED_CARD_PAYMENTS", "").strip().lower() in ("1", "true", "yes"):
    raise ImproperlyConfigured("ALLOW_SIMULATED_CARD_PAYMENTS cannot be enabled in production.")

if os.environ.get("STRIPE_ALLOW_LIVEMODE", "").strip().lower() in ("1", "true", "yes"):
    raise ImproperlyConfigured("STRIPE_ALLOW_LIVEMODE cannot be enabled during Sandbox-only phase.")

SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_BROWSER_XSS_FILTER = True
X_FRAME_OPTIONS = "DENY"
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
