"""URL routing for WP-03 Customer Profile, Addresses & Business Application (API-016..API-025)."""

from django.urls import path

from apps.accounts.profile_views import (
    AddressDetailView,
    AddressListCreateView,
    BusinessApplicationView,
    CloseAccountView,
    CustomerProfileView,
)

urlpatterns = [
    path("", CustomerProfileView.as_view(), name="me-profile"),
    path("close/", CloseAccountView.as_view(), name="me-close"),
    path("addresses/", AddressListCreateView.as_view(), name="me-addresses"),
    path("addresses/<int:address_id>/", AddressDetailView.as_view(), name="me-address-detail"),
    path("business-application/", BusinessApplicationView.as_view(), name="me-business-application"),
]
