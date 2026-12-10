"""URL routing for inventory (API-038..041)."""
from django.urls import path

from apps.inventory.views import (
    InventoryAdjustmentView,
    InventoryDetailView,
    InventoryListView,
    StockMovementListView,
)

urlpatterns = [
    path("", InventoryListView.as_view(), name="inventory-list"),
    path("movements/", StockMovementListView.as_view(), name="inventory-movements"),
    path("<path:sku>/adjustments/", InventoryAdjustmentView.as_view(), name="inventory-adjust"),
    path("<path:sku>/", InventoryDetailView.as_view(), name="inventory-detail"),
]
