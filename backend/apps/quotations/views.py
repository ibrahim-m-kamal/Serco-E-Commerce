"""Quotations API views: API-054 through API-060."""
from __future__ import annotations

from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import CustomerProfile
from apps.orders.serializers import OrderDetailSerializer
from apps.quotations.selectors import (
    ALLOWED_QUOTATION_ORDERINGS,
    get_quotation_by_number,
    list_quotations,
)
from apps.quotations.serializers import (
    QuotationCreateRequestSerializer,
    QuotationDetailSerializer,
    QuotationReasonRequestSerializer,
    QuotationRespondRequestSerializer,
    QuotationSummarySerializer,
)
from apps.quotations.services import cancel, convert, create_rfq, reject, respond
from common.exceptions import ToolHubDomainError
from common.localization import resolve_request_language
from common.pagination import DefaultPagination, QuotationCursorPagination
from common.permissions import (
    IsActiveAccount,
    IsCustomer,
    PasswordChangeRequired,
    require_admin_permission,
)


def _get_customer_profile(user) -> CustomerProfile:
    profile = CustomerProfile.objects.filter(account=user).first()
    if profile is None:
        raise ToolHubDomainError("NOT_FOUND", message="Customer profile not found.")
    return profile


class QuotationListCreateView(APIView):
    """API-054 (POST /api/v1/quotations/) & API-055 (GET /api/v1/quotations/)."""

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsCustomer(), PasswordChangeRequired()]
        return [IsActiveAccount(), PasswordChangeRequired()]

    def post(self, request) -> Response:
        serializer = QuotationCreateRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        profile = _get_customer_profile(request.user)
        quotation = create_rfq(
            profile=profile,
            lines=data["lines"],
            customer_note=data.get("customer_note"),
            request=request,
        )
        lang = resolve_request_language(request)
        out = QuotationDetailSerializer(quotation, context={"lang": lang, "is_admin": False})
        response = Response(out.data, status=201)
        response["Content-Language"] = lang
        return response

    def get(self, request) -> Response:
        is_admin = getattr(request.user, "role", None) == "ADMIN"
        ordering = (request.query_params.get("ordering") or "-submitted_at").strip()
        if ordering not in ALLOWED_QUOTATION_ORDERINGS:
            raise ToolHubDomainError("VALIDATION_ERROR", message=f"Invalid ordering '{ordering}'.")

        status_filter = request.query_params.get("status")
        profile = None if is_admin else _get_customer_profile(request.user)
        qs = list_quotations(
            customer_profile=profile,
            status=status_filter,
            ordering=ordering,
        )
        if is_admin:
            paginator = DefaultPagination()
            page = paginator.paginate_queryset(qs, request, view=self)
            serializer = QuotationSummarySerializer(page, many=True)
            return paginator.get_paginated_response(serializer.data)

        cursor_paginator = QuotationCursorPagination()
        page = cursor_paginator.paginate_queryset(qs, request, view=self)
        serializer = QuotationSummarySerializer(page, many=True)
        return cursor_paginator.get_paginated_response(serializer.data)


class QuotationDetailView(APIView):
    """API-056: GET /api/v1/quotations/{quotation_number}/."""

    permission_classes = [IsActiveAccount, PasswordChangeRequired]

    def get(self, request, quotation_number: str) -> Response:
        is_admin = getattr(request.user, "role", None) == "ADMIN"
        profile = None if is_admin else _get_customer_profile(request.user)
        quotation = get_quotation_by_number(
            quotation_number=quotation_number, customer_profile=profile
        )
        if quotation is None:
            raise ToolHubDomainError("NOT_FOUND", message="Quotation not found.")

        lang = resolve_request_language(request)
        out = QuotationDetailSerializer(quotation, context={"lang": lang, "is_admin": is_admin})
        response = Response(out.data, status=200)
        response["Content-Language"] = lang
        return response


class QuotationRespondView(APIView):
    """API-057: POST /api/v1/quotations/{quotation_number}/respond/."""

    permission_classes = [PasswordChangeRequired, require_admin_permission("quotations.manage")]

    def post(self, request, quotation_number: str) -> Response:
        serializer = QuotationRespondRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        quotation = respond(
            quotation_number=quotation_number,
            actor=request.user,
            lines=data["lines"],
            valid_until=data["valid_until"],
            admin_note=data.get("admin_note"),
            request=request,
        )
        lang = resolve_request_language(request)
        out = QuotationDetailSerializer(quotation, context={"lang": lang, "is_admin": True})
        response = Response(out.data, status=200)
        response["Content-Language"] = lang
        return response


class QuotationConvertView(APIView):
    """API-058: POST /api/v1/quotations/{quotation_number}/convert/."""

    permission_classes = [IsCustomer, PasswordChangeRequired]

    def post(self, request, quotation_number: str) -> Response:
        profile = _get_customer_profile(request.user)
        order = convert(
            quotation_number=quotation_number,
            profile=profile,
            request=request,
        )
        lang = resolve_request_language(request)
        payload = {
            "order": OrderDetailSerializer(order, context={"lang": lang, "is_admin": False}).data,
            "invoice": None,
            "refunds": [],
        }
        response = Response(payload, status=201)
        response["Content-Language"] = lang
        return response


class QuotationCancelView(APIView):
    """API-059: POST /api/v1/quotations/{quotation_number}/cancel/."""

    permission_classes = [IsCustomer, PasswordChangeRequired]

    def post(self, request, quotation_number: str) -> Response:
        serializer = QuotationReasonRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        profile = _get_customer_profile(request.user)
        quotation = cancel(
            quotation_number=quotation_number,
            profile=profile,
            reason=serializer.validated_data["reason"],
            request=request,
        )
        lang = resolve_request_language(request)
        out = QuotationDetailSerializer(quotation, context={"lang": lang, "is_admin": False})
        response = Response(out.data, status=200)
        response["Content-Language"] = lang
        return response


class QuotationRejectView(APIView):
    """API-060: POST /api/v1/quotations/{quotation_number}/reject/."""

    permission_classes = [PasswordChangeRequired, require_admin_permission("quotations.manage")]

    def post(self, request, quotation_number: str) -> Response:
        serializer = QuotationReasonRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        quotation = reject(
            quotation_number=quotation_number,
            actor=request.user,
            reason=serializer.validated_data["reason"],
            request=request,
        )
        lang = resolve_request_language(request)
        out = QuotationDetailSerializer(quotation, context={"lang": lang, "is_admin": True})
        response = Response(out.data, status=200)
        response["Content-Language"] = lang
        return response
