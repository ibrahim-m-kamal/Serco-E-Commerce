"""URL routing for WP-04 Administration & Store Settings (API-073..API-083)."""

from django.urls import path

from apps.accounts.admin_views import (
    AdminAccountListCreateView,
    AdminAccountResendInvitationView,
    AdminAccountStatusView,
    AdminPermissionsView,
    AdminStoreSettingsView,
    AuditLogQueryView,
    BusinessApplicationApproveView,
    BusinessApplicationQueueView,
    BusinessApplicationRejectView,
)
from apps.billing.views import AdminDashboardSummaryView

urlpatterns = [
    path("business-applications/", BusinessApplicationQueueView.as_view(), name="admin-biz-apps"),
    path(
        "business-applications/<int:profile_id>/approve/",
        BusinessApplicationApproveView.as_view(),
        name="admin-biz-app-approve",
    ),
    path(
        "business-applications/<int:profile_id>/reject/",
        BusinessApplicationRejectView.as_view(),
        name="admin-biz-app-reject",
    ),
    path("accounts/", AdminAccountListCreateView.as_view(), name="admin-accounts"),
    path("accounts/<int:account_id>/", AdminAccountStatusView.as_view(), name="admin-account-status"),
    path(
        "accounts/<int:account_id>/resend-invitation/",
        AdminAccountResendInvitationView.as_view(),
        name="admin-account-resend-invitation",
    ),
    path(
        "accounts/<int:account_id>/permissions/",
        AdminPermissionsView.as_view(),
        name="admin-account-permissions",
    ),
    path("audit-log/", AuditLogQueryView.as_view(), name="admin-audit-log"),
    path("settings/", AdminStoreSettingsView.as_view(), name="admin-settings"),
    path("dashboard/summary/", AdminDashboardSummaryView.as_view(), name="admin-dashboard-summary"),
]
