"""Root URL configuration for ToolHub backend (/api/v1/ per AD-17)."""
from django.conf import settings
from django.contrib import admin
from django.urls import include, path

from common.views import HealthView

urlpatterns = [
    path("api/v1/health/", HealthView.as_view(), name="health"),
    path("api/v1/auth/", include("apps.accounts.urls")),
    path("api/v1/me/", include("apps.accounts.profile_urls")),
]

# AD-43: Django admin site is a development tool only, not routed in production.
if settings.DEBUG:
    urlpatterns.append(path("django-admin/", admin.site.urls))
