"""URL routes for Orders APIs (API-047 through API-053)."""
from django.urls import path

from apps.billing.views import OrderPaymentsView, StripeCheckoutSessionCreateView
from apps.orders.views import (
    OrderCancelView,
    OrderConfirmView,
    OrderDeliverView,
    OrderDetailView,
    OrderListCreateView,
    OrderRejectView,
)

urlpatterns = [
    path("", OrderListCreateView.as_view(), name="orders-list-create"),
    path("<str:order_number>/confirm/", OrderConfirmView.as_view(), name="orders-confirm"),
    path("<str:order_number>/reject/", OrderRejectView.as_view(), name="orders-reject"),
    path("<str:order_number>/cancel/", OrderCancelView.as_view(), name="orders-cancel"),
    path("<str:order_number>/deliver/", OrderDeliverView.as_view(), name="orders-deliver"),
    path(
        "<str:order_number>/payments/stripe/checkout-session/",
        StripeCheckoutSessionCreateView.as_view(),
        name="orders-stripe-checkout-session",
    ),
    path("<str:order_number>/payments/", OrderPaymentsView.as_view(), name="orders-payments"),
    path("<str:order_number>/", OrderDetailView.as_view(), name="orders-detail"),
]
