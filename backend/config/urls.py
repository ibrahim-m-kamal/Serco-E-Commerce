"""Root URL configuration for ToolHub backend (/api/v1/ per AD-17)."""
from django.conf import settings
from django.contrib import admin
from django.urls import include, path

from apps.accounts.admin_views import CustomerAdminDetailView, CustomerAdminListView
from common.views import HealthView

urlpatterns = [
    path("api/v1/health/", HealthView.as_view(), name="health"),
    path("api/v1/auth/", include("apps.accounts.urls")),
    path("api/v1/me/", include("apps.accounts.profile_urls")),
    path("api/v1/customers/", CustomerAdminListView.as_view(), name="admin-customers"),
    path("api/v1/customers/<int:profile_id>/", CustomerAdminDetailView.as_view(), name="admin-customer-detail"),
    path("api/v1/admin/", include("apps.accounts.admin_urls")),
]

# AD-43: Django admin site is a development tool only, not routed in production.
if settings.DEBUG:
    urlpatterns.append(path("django-admin/", admin.site.urls))
