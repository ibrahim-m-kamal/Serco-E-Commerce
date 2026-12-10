"""Billing API views: API-061..063 (Invoice list, detail, on-demand AD-24 PDF)."""
from __future__ import annotations

from typing import Any

from django.http import HttpResponse
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import CustomerProfile
from apps.accounts.services import effective_permissions
from apps.billing.pdf_renderer import render_invoice_pdf
from apps.billing.selectors import (
    ALLOWED_INVOICE_ORDERINGS,
    get_invoice_by_number,
    list_invoices,
)
from apps.billing.serializers import InvoiceDetailSerializer, InvoiceSummarySerializer
from common.exceptions import ToolHubDomainError
from common.localization import resolve_request_language
from common.pagination import DefaultPagination
from common.permissions import IsActiveAccount, PasswordChangeRequired


def _resolve_invoice_actor(request) -> tuple[bool, CustomerProfile | None]:
    user = request.user
    role = getattr(user, "role", None)
    if role == "ADMIN":
        if "invoices.read" not in effective_permissions(user):
            raise ToolHubDomainError("PERMISSION_DENIED", message="Missing invoices.read permission.")
        return True, None
    if role == "CUSTOMER":
        profile = CustomerProfile.objects.filter(account=user).first()
        if profile is None:
            raise ToolHubDomainError("NOT_FOUND", message="Customer profile not found.")
        return False, profile
    raise ToolHubDomainError("PERMISSION_DENIED", message="Access denied.")


class InvoiceListView(APIView):
    """API-061: GET /api/v1/invoices/."""

    permission_classes = [IsActiveAccount, PasswordChangeRequired]

    def get(self, request) -> Response:
        is_admin, profile = _resolve_invoice_actor(request)
        ordering = (request.query_params.get("ordering") or "-issued_at").strip()
        if ordering not in ALLOWED_INVOICE_ORDERINGS:
            raise ToolHubDomainError("VALIDATION_ERROR", message=f"Invalid ordering '{ordering}'.")

        status_filter = request.query_params.get("status")
        qs = list_invoices(
            customer_profile=None if is_admin else profile,
            status=status_filter,
            ordering=ordering,
        )
        paginator = DefaultPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        serializer = InvoiceSummarySerializer(page, many=True)
        return paginator.get_paginated_response(serializer.data)


class InvoiceDetailView(APIView):
    """API-062: GET /api/v1/invoices/{invoice_number}/."""

    permission_classes = [IsActiveAccount, PasswordChangeRequired]

    def get(self, request, invoice_number: str) -> Response:
        is_admin, profile = _resolve_invoice_actor(request)
        invoice = get_invoice_by_number(
            invoice_number=invoice_number,
            customer_profile=None if is_admin else profile,
        )
        if invoice is None:
            raise ToolHubDomainError("NOT_FOUND", message="Invoice not found.")

        lang = resolve_request_language(request)
        out = InvoiceDetailSerializer(invoice, context={"lang": lang})
        response = Response(out.data, status=200)
        response["Content-Language"] = lang
        return response


class InvoicePDFView(APIView):
    """API-063: GET /api/v1/invoices/{invoice_number}/pdf/ (on-demand AD-24 PDF outside tx)."""

    permission_classes = [IsActiveAccount, PasswordChangeRequired]

    def get(self, request, invoice_number: str) -> HttpResponse:
        is_admin, profile = _resolve_invoice_actor(request)
        invoice = get_invoice_by_number(
            invoice_number=invoice_number,
            customer_profile=None if is_admin else profile,
        )
        if invoice is None:
            raise ToolHubDomainError("NOT_FOUND", message="Invoice not found.")

        lang = resolve_request_language(request)
        pdf_bytes = render_invoice_pdf(invoice, lang=lang)
        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = f'inline; filename="{invoice.invoice_number}.pdf"'
        response["Content-Language"] = lang
        return response
