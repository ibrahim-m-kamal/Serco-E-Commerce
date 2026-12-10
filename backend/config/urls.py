"""Root URL configuration for ToolHub backend (/api/v1/ per AD-17)."""
from django.conf import settings
from django.contrib import admin
from django.urls import path

from common.views import HealthView

urlpatterns = [
    path("api/v1/health/", HealthView.as_view(), name="health"),
]

# AD-43: Django admin site is a development tool only, not routed in production.
if settings.DEBUG:
    urlpatterns.append(path("django-admin/", admin.site.urls))
