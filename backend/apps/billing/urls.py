"""URL routes for Billing / Invoices APIs (API-061..063)."""
from django.urls import path

from apps.billing.views import InvoiceDetailView, InvoiceListView, InvoicePDFView

urlpatterns = [
    path("", InvoiceListView.as_view(), name="invoices-list"),
    path("<str:invoice_number>/pdf/", InvoicePDFView.as_view(), name="invoices-pdf"),
    path("<str:invoice_number>/", InvoiceDetailView.as_view(), name="invoices-detail"),
]
