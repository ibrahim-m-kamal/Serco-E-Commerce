"""URL routes for Quotations APIs (API-054 through API-060)."""
from django.urls import path

from apps.quotations.views import (
    QuotationCancelView,
    QuotationConvertView,
    QuotationDetailView,
    QuotationListCreateView,
    QuotationRejectView,
    QuotationRespondView,
)

urlpatterns = [
    path("", QuotationListCreateView.as_view(), name="quotations-list-create"),
    path("<str:quotation_number>/respond/", QuotationRespondView.as_view(), name="quotations-respond"),
    path("<str:quotation_number>/convert/", QuotationConvertView.as_view(), name="quotations-convert"),
    path("<str:quotation_number>/cancel/", QuotationCancelView.as_view(), name="quotations-cancel"),
    path("<str:quotation_number>/reject/", QuotationRejectView.as_view(), name="quotations-reject"),
    path("<str:quotation_number>/", QuotationDetailView.as_view(), name="quotations-detail"),
]
