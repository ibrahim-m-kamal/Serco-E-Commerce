"""Root URL configuration for ToolHub backend (/api/v1/ per AD-17)."""
from django.conf import settings
from django.contrib import admin
from django.urls import include, path

from apps.accounts.admin_views import CustomerAdminDetailView, CustomerAdminListView
from apps.billing.views import PaymentRefundsView, RefundProcessView, StripeWebhookView
from apps.localization.views import LanguageListView
from apps.products.views import (
    CategoryDetailUpdateView,
    CategoryListCreateView,
    ProductDetailUpdateView,
    ProductImageDetailDeleteView,
    ProductImageUploadView,
    ProductListCreateView,
)
from common.views import HealthView

urlpatterns = [
    path("api/v1/health/", HealthView.as_view(), name="health"),
    path("api/v1/auth/", include("apps.accounts.urls")),
    path("api/v1/me/", include("apps.accounts.profile_urls")),
    path("api/v1/languages/", LanguageListView.as_view(), name="languages-list"),
    path("api/v1/categories/", CategoryListCreateView.as_view(), name="categories-list-create"),
    path("api/v1/categories/<int:category_id>/", CategoryDetailUpdateView.as_view(), name="categories-detail-update"),
    path("api/v1/products/", ProductListCreateView.as_view(), name="products-list-create"),
    path(
        "api/v1/products/<path:sku>/images/<int:image_id>/",
        ProductImageDetailDeleteView.as_view(),
        name="product-image-detail-delete",
    ),
    path(
        "api/v1/products/<path:sku>/images/",
        ProductImageUploadView.as_view(),
        name="product-image-upload",
    ),
    path("api/v1/products/<path:sku>/", ProductDetailUpdateView.as_view(), name="products-detail-update"),
    path("api/v1/inventory/", include("apps.inventory.urls")),
    path("api/v1/cart/", include("apps.cart.urls")),
    path("api/v1/orders/", include("apps.orders.urls")),
    path("api/v1/quotations/", include("apps.quotations.urls")),
    path("api/v1/invoices/", include("apps.billing.urls")),
    path("api/v1/payments/<int:payment_id>/refunds/", PaymentRefundsView.as_view(), name="payment-refunds"),
    path("api/v1/refunds/<str:refund_number>/process/", RefundProcessView.as_view(), name="refund-process"),
    path("api/v1/webhooks/stripe/", StripeWebhookView.as_view(), name="stripe-webhook"),
    path("api/v1/customers/", CustomerAdminListView.as_view(), name="admin-customers"),
    path("api/v1/customers/<int:profile_id>/", CustomerAdminDetailView.as_view(), name="admin-customer-detail"),
    path("api/v1/admin/", include("apps.accounts.admin_urls")),
]

# AD-43: Django admin site is a development tool only, not routed in production.
if settings.DEBUG:
    urlpatterns.append(path("django-admin/", admin.site.urls))
