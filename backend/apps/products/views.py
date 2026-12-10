"""Catalog API views: Categories (API-027..030) and Products/Images (API-031..037)."""
from __future__ import annotations

from typing import Any

from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.products.image_services import (
    delete_product_image,
    update_product_image,
    upload_product_image,
)
from apps.products.selectors import (
    ALLOWED_PRODUCT_ORDERINGS,
    get_category,
    get_product_by_sku,
    list_categories,
    list_products,
)
from apps.products.serializers import (
    CategoryCreateRequestSerializer,
    CategorySerializer,
    CategoryUpdateRequestSerializer,
    ImageUpdateRequestSerializer,
    ProductCreateRequestSerializer,
    ProductDetailSerializer,
    ProductImageSerializer,
    ProductSummarySerializer,
    ProductUpdateRequestSerializer,
)
from apps.products.services import (
    create_category,
    create_product,
    update_category,
    update_product,
)
from common.exceptions import ToolHubDomainError
from common.localization import get_default_language_code, resolve_request_language
from common.pagination import CatalogCursorPagination, DefaultPagination
from common.permissions import PasswordChangeRequired, require_admin_permission


def _is_active_admin(user: Any) -> bool:
    return bool(
        user
        and getattr(user, "is_authenticated", False)
        and getattr(user, "is_active", False)
        and getattr(user, "role", None) == "ADMIN"
    )


def _parse_bool_query(raw: str | None, *, param_name: str) -> bool | None:
    if raw is None or raw == "":
        return None
    lowered = raw.strip().lower()
    if lowered == "true":
        return True
    if lowered == "false":
        return False
    raise ToolHubDomainError(
        "VALIDATION_ERROR",
        message=f"Invalid boolean value for '{param_name}'.",
        details={
            "field_errors": [
                {
                    "field": param_name,
                    "code": "invalid",
                    "message": "Expected 'true' or 'false'.",
                }
            ]
        },
    )


class CategoryListCreateView(APIView):
    """API-027 (GET /api/v1/categories/) & API-029 (POST /api/v1/categories/)."""

    def get_permissions(self):
        if self.request.method == "POST":
            return [PasswordChangeRequired(), require_admin_permission("catalog.manage")()]
        return [AllowAny()]

    def get(self, request) -> Response:
        is_admin = _is_active_admin(request.user)
        raw_is_active = request.query_params.get("is_active")
        is_active_filter = _parse_bool_query(raw_is_active, param_name="is_active")

        if is_active_filter is False and not is_admin:
            raise ToolHubDomainError(
                "PERMISSION_DENIED",
                message="Filtering inactive categories requires administrator privileges.",
            )

        lang = resolve_request_language(request)
        default_lang = get_default_language_code()
        qs = list_categories(is_admin=is_admin, is_active_filter=is_active_filter)

        paginator = DefaultPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        serializer = CategorySerializer(
            page,
            many=True,
            context={"request": request, "lang": lang, "default_lang": default_lang},
        )
        response = paginator.get_paginated_response(serializer.data)
        response["Content-Language"] = lang
        return response

    def post(self, request) -> Response:
        serializer = CategoryCreateRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        category = create_category(
            actor=request.user,
            translations=data["translations"],
            is_active=data.get("is_active", True),
            request=request,
        )
        lang = resolve_request_language(request)
        default_lang = get_default_language_code()
        out = CategorySerializer(
            category,
            context={"request": request, "lang": lang, "default_lang": default_lang},
        )
        response = Response(out.data, status=201)
        response["Content-Language"] = lang
        return response


class CategoryDetailUpdateView(APIView):
    """API-028 (GET /api/v1/categories/{id}/) & API-030 (PATCH /api/v1/categories/{id}/)."""

    def get_permissions(self):
        if self.request.method == "PATCH":
            return [PasswordChangeRequired(), require_admin_permission("catalog.manage")()]
        return [AllowAny()]

    def get(self, request, category_id: int) -> Response:
        is_admin = _is_active_admin(request.user)
        category = get_category(category_id=category_id, is_admin=is_admin)
        if category is None:
            raise ToolHubDomainError("NOT_FOUND", message="Category not found.")

        lang = resolve_request_language(request)
        default_lang = get_default_language_code()
        out = CategorySerializer(
            category,
            context={"request": request, "lang": lang, "default_lang": default_lang},
        )
        response = Response(out.data, status=200)
        response["Content-Language"] = lang
        return response

    def patch(self, request, category_id: int) -> Response:
        serializer = CategoryUpdateRequestSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        category = update_category(
            actor=request.user,
            category_id=category_id,
            translations=data.get("translations"),
            is_active=data.get("is_active"),
            request=request,
        )
        lang = resolve_request_language(request)
        default_lang = get_default_language_code()
        out = CategorySerializer(
            category,
            context={"request": request, "lang": lang, "default_lang": default_lang},
        )
        response = Response(out.data, status=200)
        response["Content-Language"] = lang
        return response



def _actor_role(user: Any) -> str:
    if not user or not getattr(user, "is_authenticated", False) or not getattr(user, "is_active", False):
        return "GUEST"
    role = getattr(user, "role", None)
    if role == "ADMIN":
        return "ADMIN"
    if role == "CUSTOMER":
        return "CUSTOMER"
    return "GUEST"


class ProductListCreateView(APIView):
    """API-031 (GET /api/v1/products/) & API-033 (POST /api/v1/products/)."""

    def get_permissions(self):
        if self.request.method == "POST":
            return [PasswordChangeRequired(), require_admin_permission("catalog.manage")()]
        return [AllowAny()]

    def get(self, request) -> Response:
        role = _actor_role(request.user)
        is_admin = role == "ADMIN"

        # ?is_active=
        is_active_filter = _parse_bool_query(
            request.query_params.get("is_active"), param_name="is_active"
        )
        if is_active_filter is False and not is_admin:
            raise ToolHubDomainError(
                "PERMISSION_DENIED",
                message="Filtering inactive products requires administrator privileges.",
            )

        # ?category=
        category_id: int | None = None
        raw_cat = request.query_params.get("category")
        if raw_cat is not None and raw_cat != "":
            try:
                category_id = int(raw_cat)
                if category_id < 1:
                    raise ValueError
            except ValueError as exc:
                raise ToolHubDomainError(
                    "VALIDATION_ERROR",
                    message="Invalid 'category' filter.",
                    details={
                        "field_errors": [
                            {"field": "category", "code": "invalid", "message": "Expected a positive integer."}
                        ]
                    },
                ) from exc

        # ?search= (min 3 characters when provided)
        search: str | None = None
        raw_search = request.query_params.get("search")
        if raw_search is not None and raw_search != "":
            cleaned_search = raw_search.strip()
            if len(cleaned_search) < 3:
                raise ToolHubDomainError(
                    "VALIDATION_ERROR",
                    message="Search query must be at least 3 characters.",
                    details={
                        "field_errors": [
                            {
                                "field": "search",
                                "code": "min_length",
                                "message": "Enter at least 3 characters to search.",
                            }
                        ]
                    },
                )
            search = cleaned_search

        # ?ordering=
        ordering = (request.query_params.get("ordering") or "id").strip()
        if ordering not in ALLOWED_PRODUCT_ORDERINGS:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message=f"Unsupported ordering '{ordering}'.",
                details={
                    "field_errors": [
                        {
                            "field": "ordering",
                            "code": "invalid",
                            "message": f"Allowed values: {', '.join(sorted(ALLOWED_PRODUCT_ORDERINGS))}.",
                        }
                    ]
                },
            )

        lang = resolve_request_language(request)
        default_lang = get_default_language_code()
        qs = list_products(
            is_admin=is_admin,
            category_id=category_id,
            search=search,
            is_active_filter=is_active_filter,
            ordering=ordering,
        )

        paginator = CatalogCursorPagination()
        paginator.ordering = (ordering, "id") if ordering not in ("id", "-id") else ordering
        page = paginator.paginate_queryset(qs, request, view=self)
        serializer = ProductSummarySerializer(
            page,
            many=True,
            context={
                "request": request,
                "lang": lang,
                "default_lang": default_lang,
                "actor_role": role,
            },
        )
        response = paginator.get_paginated_response(serializer.data)
        response["Content-Language"] = lang
        return response

    def post(self, request) -> Response:
        serializer = ProductCreateRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        product = create_product(
            actor=request.user,
            sku=data["sku"],
            category_id=data["category_id"],
            price=data["price"],
            currency=data.get("currency"),
            is_active=data.get("is_active", True),
            translations=data["translations"],
            request=request,
        )
        lang = resolve_request_language(request)
        default_lang = get_default_language_code()
        out = ProductDetailSerializer(
            product,
            context={
                "request": request,
                "lang": lang,
                "default_lang": default_lang,
                "actor_role": "ADMIN",
            },
        )
        response = Response(out.data, status=201)
        response["Content-Language"] = lang
        return response


class ProductDetailUpdateView(APIView):
    """API-032 (GET /api/v1/products/{sku}/) & API-034 (PATCH /api/v1/products/{sku}/)."""

    def get_permissions(self):
        if self.request.method == "PATCH":
            return [PasswordChangeRequired(), require_admin_permission("catalog.manage")()]
        return [AllowAny()]

    def get(self, request, sku: str) -> Response:
        role = _actor_role(request.user)
        is_admin = role == "ADMIN"
        product = get_product_by_sku(sku=sku, is_admin=is_admin)
        if product is None:
            raise ToolHubDomainError("NOT_FOUND", message="Product not found.")

        lang = resolve_request_language(request)
        default_lang = get_default_language_code()
        out = ProductDetailSerializer(
            product,
            context={
                "request": request,
                "lang": lang,
                "default_lang": default_lang,
                "actor_role": role,
            },
        )
        response = Response(out.data, status=200)
        response["Content-Language"] = lang
        return response

    def patch(self, request, sku: str) -> Response:
        serializer = ProductUpdateRequestSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        product = update_product(
            actor=request.user,
            sku=sku,
            category_id=data.get("category_id"),
            price=data.get("price"),
            currency=data.get("currency"),
            is_active=data.get("is_active"),
            translations=data.get("translations"),
            request=request,
        )
        lang = resolve_request_language(request)
        default_lang = get_default_language_code()
        out = ProductDetailSerializer(
            product,
            context={
                "request": request,
                "lang": lang,
                "default_lang": default_lang,
                "actor_role": "ADMIN",
            },
        )
        response = Response(out.data, status=200)
        response["Content-Language"] = lang
        return response



class ProductImageUploadView(APIView):
    """API-035: POST /api/v1/products/{sku}/images/ (multipart/form-data)."""

    parser_classes = [MultiPartParser, FormParser]
    permission_classes = [PasswordChangeRequired, require_admin_permission("catalog.manage")]

    def post(self, request, sku: str) -> Response:
        uploaded = request.FILES.get("image")
        if uploaded is None:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message="Image file is required.",
                details={
                    "field_errors": [
                        {"field": "image", "code": "required", "message": "This field is required."}
                    ]
                },
            )

        alt_text = request.data.get("alt_text")
        if alt_text is not None and len(str(alt_text)) > 200:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message="alt_text exceeds 200 characters.",
                details={
                    "field_errors": [
                        {"field": "alt_text", "code": "max_length", "message": "Max length is 200."}
                    ]
                },
            )

        raw_primary = request.data.get("is_primary")
        is_primary = _parse_bool_query(
            str(raw_primary) if raw_primary is not None else None,
            param_name="is_primary",
        ) or False

        display_order: int | None = None
        raw_order = request.data.get("display_order")
        if raw_order is not None and str(raw_order) != "":
            try:
                display_order = int(raw_order)
                if display_order < 0 or display_order > 32767:
                    raise ValueError
            except ValueError as exc:
                raise ToolHubDomainError(
                    "VALIDATION_ERROR",
                    message="Invalid display_order.",
                    details={
                        "field_errors": [
                            {
                                "field": "display_order",
                                "code": "invalid",
                                "message": "Expected an integer between 0 and 32767.",
                            }
                        ]
                    },
                ) from exc

        img = upload_product_image(
            actor=request.user,
            sku=sku,
            uploaded_file=uploaded,
            alt_text=str(alt_text) if alt_text is not None else None,
            is_primary=is_primary,
            display_order=display_order,
            request=request,
        )
        out = ProductImageSerializer(img, context={"request": request})
        return Response(out.data, status=201)


class ProductImageDetailDeleteView(APIView):
    """API-036 (PATCH) & API-037 (DELETE) /api/v1/products/{sku}/images/{id}/."""

    permission_classes = [PasswordChangeRequired, require_admin_permission("catalog.manage")]

    def patch(self, request, sku: str, image_id: int) -> Response:
        serializer = ImageUpdateRequestSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        img = update_product_image(
            actor=request.user,
            sku=sku,
            image_id=image_id,
            alt_text=data["alt_text"] if "alt_text" in data else ...,
            is_primary=data.get("is_primary"),
            display_order=data.get("display_order"),
            request=request,
        )
        out = ProductImageSerializer(img, context={"request": request})
        return Response(out.data, status=200)

    def delete(self, request, sku: str, image_id: int) -> Response:
        delete_product_image(
            actor=request.user,
            sku=sku,
            image_id=image_id,
            request=request,
        )
        return Response(status=204)
