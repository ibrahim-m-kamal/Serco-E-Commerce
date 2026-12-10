"""Inventory API views: API-038, API-039, API-040, API-041."""
from __future__ import annotations

from datetime import datetime

from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.inventory.models import MovementType
from apps.inventory.selectors import (
    get_inventory_by_sku,
    get_recent_movements_for_product,
    list_inventory,
    list_movements,
)
from apps.inventory.serializers import (
    AdjustmentRequestSerializer,
    StockMovementSerializer,
    StockPositionSerializer,
)
from apps.inventory.services import adjust
from common.exceptions import ToolHubDomainError
from common.localization import get_default_language_code, resolve_request_language
from common.pagination import DefaultPagination
from common.permissions import PasswordChangeRequired, require_admin_permission


def _parse_int_query(raw: str | None, *, param_name: str, min_value: int | None = None) -> int | None:
    if raw is None or raw == "":
        return None
    try:
        value = int(raw)
    except ValueError as exc:
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message=f"Invalid integer for '{param_name}'.",
            details={
                "field_errors": [
                    {"field": param_name, "code": "invalid", "message": "Expected an integer."}
                ]
            },
        ) from exc
    if min_value is not None and value < min_value:
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message=f"'{param_name}' must be >= {min_value}.",
            details={
                "field_errors": [
                    {"field": param_name, "code": "min_value", "message": f"Must be >= {min_value}."}
                ]
            },
        )
    return value


def _parse_datetime_query(raw: str | None, *, param_name: str) -> datetime | None:
    if raw is None or raw == "":
        return None
    parsed = parse_datetime(raw)
    if parsed is None:
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message=f"Invalid ISO-8601 timestamp for '{param_name}'.",
            details={
                "field_errors": [
                    {"field": param_name, "code": "invalid", "message": "Expected an ISO-8601 timestamp."}
                ]
            },
        )
    return parsed


class InventoryListView(APIView):
    """API-038: GET /api/v1/inventory/ (requires inventory.read)."""

    permission_classes = [PasswordChangeRequired, require_admin_permission("inventory.read")]

    def get(self, request) -> Response:
        low_stock = _parse_int_query(request.query_params.get("low_stock"), param_name="low_stock", min_value=0)
        category_id = _parse_int_query(request.query_params.get("category"), param_name="category", min_value=1)
        search = request.query_params.get("search")
        if search is not None:
            search = search.strip()
            if search and len(search) < 3:
                raise ToolHubDomainError(
                    "VALIDATION_ERROR",
                    message="Search query must be at least 3 characters.",
                    details={
                        "field_errors": [
                            {
                                "field": "search",
                                "code": "min_length",
                                "message": "Must be at least 3 characters.",
                            }
                        ]
                    },
                )

        lang = resolve_request_language(request)
        default_lang = get_default_language_code()
        qs = list_inventory(low_stock=low_stock, category_id=category_id, search=search or None)
        paginator = DefaultPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        serializer = StockPositionSerializer(
            page,
            many=True,
            context={
                "request": request,
                "lang": lang,
                "default_lang": default_lang,
                "low_stock_threshold": low_stock,
            },
        )
        response = paginator.get_paginated_response(serializer.data)
        response["Content-Language"] = lang
        return response


class InventoryDetailView(APIView):
    """API-039: GET /api/v1/inventory/{sku}/ (requires inventory.read)."""

    permission_classes = [PasswordChangeRequired, require_admin_permission("inventory.read")]

    def get(self, request, sku: str) -> Response:
        inv = get_inventory_by_sku(sku)
        if inv is None:
            raise ToolHubDomainError("NOT_FOUND", message="Inventory position not found.")

        lang = resolve_request_language(request)
        default_lang = get_default_language_code()
        pos_data = StockPositionSerializer(
            inv,
            context={"request": request, "lang": lang, "default_lang": default_lang},
        ).data
        recent_movements = get_recent_movements_for_product(inv.product_id, limit=20)
        pos_data["movements"] = StockMovementSerializer(recent_movements, many=True).data
        response = Response(pos_data, status=status.HTTP_200_OK)
        response["Content-Language"] = lang
        return response


class InventoryAdjustmentView(APIView):
    """API-040: POST /api/v1/inventory/{sku}/adjustments/ (requires inventory.adjust)."""

    permission_classes = [PasswordChangeRequired, require_admin_permission("inventory.adjust")]

    def post(self, request, sku: str) -> Response:
        serializer = AdjustmentRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        movement = adjust(
            actor=request.user,
            sku=sku,
            quantity_delta=serializer.validated_data["quantity_delta"],
            reason=serializer.validated_data["reason"],
            request=request,
        )
        return Response(StockMovementSerializer(movement).data, status=status.HTTP_201_CREATED)


class StockMovementListView(APIView):
    """API-041: GET /api/v1/inventory/movements/ (requires inventory.read, read-only ledger)."""

    permission_classes = [PasswordChangeRequired, require_admin_permission("inventory.read")]

    def get(self, request) -> Response:
        product_sku = (request.query_params.get("product") or "").strip() or None
        order_id = _parse_int_query(request.query_params.get("order"), param_name="order", min_value=1)
        movement_type = (request.query_params.get("movement_type") or "").strip() or None
        if movement_type is not None and movement_type not in MovementType.values:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message="Invalid movement_type.",
                details={
                    "field_errors": [
                        {
                            "field": "movement_type",
                            "code": "invalid_choice",
                            "message": f"Must be one of: {', '.join(MovementType.values)}.",
                        }
                    ]
                },
            )
        created_after = _parse_datetime_query(
            request.query_params.get("created_after"), param_name="created_after"
        )
        created_before = _parse_datetime_query(
            request.query_params.get("created_before"), param_name="created_before"
        )
        if created_after is not None and created_before is not None and created_after > created_before:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message="created_after must be earlier than or equal to created_before.",
                details={
                    "field_errors": [
                        {
                            "field": "created_after",
                            "code": "invalid_range",
                            "message": "Must be <= created_before.",
                        }
                    ]
                },
            )

        qs = list_movements(
            product_sku=product_sku,
            order_id=order_id,
            movement_type=movement_type,
            created_after=created_after,
            created_before=created_before,
        )
        paginator = DefaultPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        serializer = StockMovementSerializer(page, many=True)
        return paginator.get_paginated_response(serializer.data)
