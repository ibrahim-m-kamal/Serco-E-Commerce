"""Billing API views: Invoices (API-061..063), Payments (API-064..065), Refunds (API-066..068), Dashboard (API-069)."""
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
    get_dashboard_summary,
    get_invoice_by_number,
    list_invoices,
    list_order_payments,
    list_payment_refunds,
)
from apps.billing.serializers import (
    InvoiceDetailSerializer,
    InvoiceSummarySerializer,
    PaymentCreateSerializer,
    PaymentSerializer,
    RefundCreateSerializer,
    RefundProcessSerializer,
    RefundSerializer,
    StripeCheckoutSessionRequestSerializer,
    StripeCheckoutSessionResponseSerializer,
)
from apps.billing.services import (
    create_stripe_checkout_session,
    process_refund,
    record_payment,
    request_refund,
)
from apps.billing.webhook_services import process_stripe_webhook
from common.exceptions import ToolHubDomainError
from common.localization import resolve_request_language
from common.pagination import DefaultPagination
from common.permissions import IsActiveAccount, IsCustomer, PasswordChangeRequired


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


def _resolve_billing_actor(request, *, admin_permission: str) -> tuple[bool, CustomerProfile | None]:
    user = request.user
    role = getattr(user, "role", None)
    if role == "ADMIN":
        if admin_permission not in effective_permissions(user):
            raise ToolHubDomainError("PERMISSION_DENIED", message=f"Missing {admin_permission} permission.")
        return True, None
    if role == "CUSTOMER":
        profile = CustomerProfile.objects.filter(account=user).first()
        if profile is None:
            raise ToolHubDomainError("NOT_FOUND", message="Customer profile not found.")
        return False, profile
    raise ToolHubDomainError("PERMISSION_DENIED", message="Access denied.")


def _require_admin_permission(request, permission_code: str) -> None:
    user = request.user
    if getattr(user, "role", None) != "ADMIN":
        raise ToolHubDomainError("PERMISSION_DENIED", message="Admin access required.")
    if permission_code not in effective_permissions(user):
        raise ToolHubDomainError("PERMISSION_DENIED", message=f"Missing {permission_code} permission.")


class OrderPaymentsView(APIView):
    """API-064 (GET) & API-065 (POST): /api/v1/orders/{order_number}/payments/."""

    permission_classes = [IsActiveAccount, PasswordChangeRequired]

    def get(self, request, order_number: str) -> Response:
        is_admin, profile = _resolve_billing_actor(request, admin_permission="orders.manage")
        order, payments = list_order_payments(
            order_number=order_number,
            customer_profile=None if is_admin else profile,
        )
        if order is None:
            raise ToolHubDomainError("NOT_FOUND", message="Order not found.")
        return Response(PaymentSerializer(payments, many=True).data, status=200)

    def post(self, request, order_number: str) -> Response:
        is_admin, profile = _resolve_billing_actor(request, admin_permission="orders.manage")
        serializer = PaymentCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data: dict[str, Any] = serializer.validated_data  # type: ignore[assignment]

        payment = record_payment(
            order_number=order_number,
            method=data["method"],
            outcome=data.get("outcome", "COMPLETED"),
            actor=request.user,
            is_admin=is_admin,
            customer_profile=profile,
            request=request,
        )
        return Response(PaymentSerializer(payment).data, status=201)


class StripeCheckoutSessionCreateView(APIView):
    """WP-F05-5 Task 2: POST /api/v1/orders/{order_number}/payments/stripe/checkout-session/."""

    permission_classes = [IsCustomer, PasswordChangeRequired]

    def post(self, request, order_number: str) -> Response:
        serializer = StripeCheckoutSessionRequestSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)

        profile = CustomerProfile.objects.filter(account=request.user).first()
        if profile is None:
            raise ToolHubDomainError("NOT_FOUND", message="Customer profile not found.")

        lang = resolve_request_language(request)
        payment, created = create_stripe_checkout_session(
            order_number=order_number,
            customer_profile=profile,
            actor=request.user,
            lang=lang,
            request=request,
        )
        out = StripeCheckoutSessionResponseSerializer(payment)
        return Response(out.data, status=201 if created else 200)


class PaymentRefundsView(APIView):
    """API-066 (GET) & API-067 (POST): /api/v1/payments/{payment_id}/refunds/."""

    permission_classes = [IsActiveAccount, PasswordChangeRequired]

    def get(self, request, payment_id: int) -> Response:
        is_admin, profile = _resolve_billing_actor(request, admin_permission="orders.manage")
        payment, refunds = list_payment_refunds(
            payment_id=payment_id,
            customer_profile=None if is_admin else profile,
        )
        if payment is None:
            raise ToolHubDomainError("NOT_FOUND", message="Payment not found.")
        return Response(
            RefundSerializer(refunds, many=True, context={"is_admin": is_admin}).data,
            status=200,
        )

    def post(self, request, payment_id: int) -> Response:
        _require_admin_permission(request, "refunds.process")
        serializer = RefundCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data: dict[str, Any] = serializer.validated_data  # type: ignore[assignment]

        refund, created = request_refund(
            payment_id=payment_id,
            amount=data["amount"],
            reason=data.get("reason"),
            internal_note=data.get("internal_note"),
            idempotency_key=data.get("idempotency_key"),
            actor=request.user,
            request=request,
        )
        return Response(
            RefundSerializer(refund, context={"is_admin": True}).data,
            status=201 if created else 200,
        )


class RefundProcessView(APIView):
    """API-068: POST /api/v1/refunds/{refund_number}/process/."""

    permission_classes = [IsActiveAccount, PasswordChangeRequired]

    def post(self, request, refund_number: str) -> Response:
        _require_admin_permission(request, "refunds.process")
        serializer = RefundProcessSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data: dict[str, Any] = serializer.validated_data  # type: ignore[assignment]

        refund = process_refund(
            refund_number=refund_number,
            decision=data["decision"],
            failure_reason=data.get("failure_reason"),
            internal_note=data.get("internal_note"),
            actor=request.user,
            request=request,
        )
        return Response(RefundSerializer(refund, context={"is_admin": True}).data, status=200)


class AdminDashboardSummaryView(APIView):
    """API-069: GET /api/v1/admin/dashboard/summary/ (DM-80, live queries, Africa/Cairo month)."""

    permission_classes = [IsActiveAccount, PasswordChangeRequired]

    def get(self, request) -> Response:
        _require_admin_permission(request, "dashboard.read")
        return Response(get_dashboard_summary(), status=200)


class StripeWebhookView(APIView):
    """WP-F05-5 Task 3: Public Stripe Sandbox webhook receiver (verified strictly by Stripe-Signature)."""

    authentication_classes = ()
    permission_classes = ()
    throttle_classes = ()

    def post(self, request) -> Response:
        raw_body = request._request.body
        sig_header = request.META.get("HTTP_STRIPE_SIGNATURE")
        status_code, payload = process_stripe_webhook(raw_body=raw_body, sig_header=sig_header)
        return Response(payload, status=status_code)
