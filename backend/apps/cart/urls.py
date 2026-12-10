"""URL routes for Cart APIs (API-042 through API-046)."""
from django.urls import path

from apps.cart.views import (
    CartDetailView,
    CartItemCreateView,
    CartItemDetailView,
    CartMergeView,
)

urlpatterns = [
    path("", CartDetailView.as_view(), name="cart-detail"),
    path("items/", CartItemCreateView.as_view(), name="cart-item-create"),
    path("items/<int:item_id>/", CartItemDetailView.as_view(), name="cart-item-detail"),
    path("merge/", CartMergeView.as_view(), name="cart-merge"),
]
