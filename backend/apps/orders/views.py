"""Orders API views: API-047 through API-053."""
from __future__ import annotations

from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import CustomerProfile
from apps.billing.serializers import InvoiceSummarySerializer
from apps.orders.selectors import (
    ALLOWED_ADMIN_ORDER_ORDERINGS,
    ALLOWED_ORDER_ORDERINGS,
    get_order_by_number,
    list_orders,
    resolve_order_ordering_tuple,
)
from apps.orders.serializers import (
    OrderCreateRequestSerializer,
    OrderDetailSerializer,
    OrderReasonRequestSerializer,
    OrderSummarySerializer,
)
from apps.orders.services import (
    cancel_order,
    confirm_order,
    mark_delivered,
    place_order,
    reject_order,
)
from common.exceptions import ToolHubDomainError
from common.localization import resolve_request_language
from common.pagination import DefaultPagination, OrderCursorPagination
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


class OrderListCreateView(APIView):
    """API-047 (POST /api/v1/orders/) & API-048 (GET /api/v1/orders/)."""

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsCustomer(), PasswordChangeRequired()]
        return [IsActiveAccount(), PasswordChangeRequired()]

    def post(self, request) -> Response:
        serializer = OrderCreateRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        profile = _get_customer_profile(request.user)
        order = place_order(
            profile=profile,
            address_id=data.get("address_id"),
            delivery=data.get("delivery"),
            customer_note=data.get("customer_note"),
            request=request,
        )
        lang = resolve_request_language(request)
        out = OrderDetailSerializer(order, context={"lang": lang, "is_admin": False})
        response = Response(out.data, status=201)
        response["Content-Language"] = lang
        return response

    def get(self, request) -> Response:
        is_admin = getattr(request.user, "role", None) == "ADMIN"
        status_filter = request.query_params.get("status")
        payment_status_filter = request.query_params.get("payment_status")

        if (status_filter or payment_status_filter) and not is_admin:
            raise ToolHubDomainError(
                "PERMISSION_DENIED",
                message="Status filters are available to administrators only.",
            )

        ordering = (request.query_params.get("ordering") or "-placed_at").strip()
        allowed_orderings = ALLOWED_ADMIN_ORDER_ORDERINGS if is_admin else ALLOWED_ORDER_ORDERINGS
        if ordering not in allowed_orderings:
            raise ToolHubDomainError("VALIDATION_ERROR", message=f"Invalid ordering '{ordering}'.")

        profile = None if is_admin else _get_customer_profile(request.user)
        qs = list_orders(
            customer_profile=profile,
            status=status_filter,
            payment_status=payment_status_filter,
            ordering=ordering,
        )

        if is_admin:
            paginator = DefaultPagination()
            page = paginator.paginate_queryset(qs, request, view=self)
            serializer = OrderSummarySerializer(page, many=True)
            return paginator.get_paginated_response(serializer.data)

        cursor_paginator = OrderCursorPagination(ordering=resolve_order_ordering_tuple(ordering))
        page = cursor_paginator.paginate_queryset(qs, request, view=self)
        serializer = OrderSummarySerializer(page, many=True)
        return cursor_paginator.get_paginated_response(serializer.data)


class OrderDetailView(APIView):
    """API-049: GET /api/v1/orders/{order_number}/."""

    permission_classes = [IsActiveAccount, PasswordChangeRequired]

    def get(self, request, order_number: str) -> Response:
        is_admin = getattr(request.user, "role", None) == "ADMIN"
        profile = None if is_admin else _get_customer_profile(request.user)
        order = get_order_by_number(order_number=order_number, customer_profile=profile)
        if order is None:
            raise ToolHubDomainError("NOT_FOUND", message="Order not found.")

        lang = resolve_request_language(request)
        out = OrderDetailSerializer(order, context={"lang": lang, "is_admin": is_admin})
        response = Response(out.data, status=200)
        response["Content-Language"] = lang
        return response


class OrderConfirmView(APIView):
    """API-050: POST /api/v1/orders/{order_number}/confirm/."""

    permission_classes = [PasswordChangeRequired, require_admin_permission("orders.manage")]

    def post(self, request, order_number: str) -> Response:
        order, invoice = confirm_order(
            order_number=order_number,
            actor=request.user,
            request=request,
        )
        lang = resolve_request_language(request)
        payload = {
            "order": OrderDetailSerializer(order, context={"lang": lang, "is_admin": True}).data,
            "invoice": InvoiceSummarySerializer(invoice).data,
            "refunds": [],
        }
        response = Response(payload, status=200)
        response["Content-Language"] = lang
        return response


class OrderRejectView(APIView):
    """API-051: POST /api/v1/orders/{order_number}/reject/."""

    permission_classes = [PasswordChangeRequired, require_admin_permission("orders.manage")]

    def post(self, request, order_number: str) -> Response:
        serializer = OrderReasonRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        order = reject_order(
            order_number=order_number,
            actor=request.user,
            reason=serializer.validated_data["reason"],
            request=request,
        )
        lang = resolve_request_language(request)
        payload = {
            "order": OrderDetailSerializer(order, context={"lang": lang, "is_admin": True}).data,
            "invoice": None,
            "refunds": [],
        }
        response = Response(payload, status=200)
        response["Content-Language"] = lang
        return response


class OrderCancelView(APIView):
    """API-052: POST /api/v1/orders/{order_number}/cancel/."""

    permission_classes = [IsActiveAccount, PasswordChangeRequired]

    def post(self, request, order_number: str) -> Response:
        is_admin = getattr(request.user, "role", None) == "ADMIN"
        if is_admin:
            from apps.accounts.services import effective_permissions

            if "orders.manage" not in effective_permissions(request.user):
                raise ToolHubDomainError("PERMISSION_DENIED", message="Missing orders.manage permission.")
            profile = None
        else:
            profile = _get_customer_profile(request.user)

        serializer = OrderReasonRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        order, refunds = cancel_order(
            order_number=order_number,
            actor=request.user,
            reason=serializer.validated_data["reason"],
            is_admin=is_admin,
            customer_profile=profile,
            request=request,
        )
        lang = resolve_request_language(request)
        payload = {
            "order": OrderDetailSerializer(order, context={"lang": lang, "is_admin": is_admin}).data,
            "invoice": None,
            "refunds": refunds,
        }
        response = Response(payload, status=200)
        response["Content-Language"] = lang
        return response


class OrderDeliverView(APIView):
    """API-053: POST /api/v1/orders/{order_number}/deliver/."""

    permission_classes = [PasswordChangeRequired, require_admin_permission("orders.manage")]

    def post(self, request, order_number: str) -> Response:
        order = mark_delivered(
            order_number=order_number,
            actor=request.user,
            request=request,
        )
        lang = resolve_request_language(request)
        payload = {
            "order": OrderDetailSerializer(order, context={"lang": lang, "is_admin": True}).data,
            "invoice": None,
            "refunds": [],
        }
        response = Response(payload, status=200)
        response["Content-Language"] = lang
        return response
