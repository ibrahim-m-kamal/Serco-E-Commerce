"""URL routing for WP-02 Authentication & Sessions (API-001 through API-015)."""

from django.urls import path

from apps.accounts.views import (
    AdminInvitationAcceptView,
    AdminPasswordResetView,
    AuthMeView,
    EmailChangeConfirmView,
    EmailChangeRequestView,
    LoginView,
    LogoutAllView,
    LogoutView,
    PasswordChangeView,
    PasswordResetConfirmView,
    PasswordResetRequestView,
    ReactivateAccountView,
    RefreshView,
    RegisterView,
    SessionDetailView,
    SessionListView,
)

urlpatterns = [
    path("register/", RegisterView.as_view(), name="auth-register"),
    path("login/", LoginView.as_view(), name="auth-login"),
    path("refresh/", RefreshView.as_view(), name="auth-refresh"),
    path("logout/", LogoutView.as_view(), name="auth-logout"),
    path("logout-all/", LogoutAllView.as_view(), name="auth-logout-all"),
    path("sessions/", SessionListView.as_view(), name="auth-sessions"),
    path("sessions/<int:session_id>/", SessionDetailView.as_view(), name="auth-session-detail"),
    path("password/reset/", PasswordResetRequestView.as_view(), name="auth-password-reset"),
    path(
        "password/reset/confirm/",
        PasswordResetConfirmView.as_view(),
        name="auth-password-reset-confirm",
    ),
    path("email/change/", EmailChangeRequestView.as_view(), name="auth-email-change"),
    path(
        "email/change/confirm/",
        EmailChangeConfirmView.as_view(),
        name="auth-email-change-confirm",
    ),
    path("me/", AuthMeView.as_view(), name="auth-me"),
    path("password/change/", PasswordChangeView.as_view(), name="auth-password-change"),
    path(
        "admin/<int:account_id>/password-reset/",
        AdminPasswordResetView.as_view(),
        name="auth-admin-password-reset",
    ),
    path(
        "admin/invitations/accept/",
        AdminInvitationAcceptView.as_view(),
        name="auth-admin-invitation-accept",
    ),
    path("reactivate/", ReactivateAccountView.as_view(), name="auth-reactivate"),
]
