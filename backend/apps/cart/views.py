"""Cart API views: API-042 through API-046 (Customer-only, live-priced)."""
from __future__ import annotations

from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import CustomerProfile
from apps.cart.selectors import build_cart_payload
from apps.cart.serializers import (
    CartItemRequestSerializer,
    CartItemUpdateRequestSerializer,
    CartMergeRequestSerializer,
)
from apps.cart.services import add_item, get_cart, merge_guest_cart, remove_item, update_item
from common.exceptions import ToolHubDomainError
from common.localization import get_default_language_code, resolve_request_language
from common.permissions import IsCustomer, PasswordChangeRequired


def _get_customer_profile(user) -> CustomerProfile:
    profile = CustomerProfile.objects.filter(account=user).first()
    if profile is None:
        raise ToolHubDomainError("NOT_FOUND", message="Customer profile not found.")
    return profile


def _cart_response(request, cart, *, status_code: int = 200) -> Response:
    lang = resolve_request_language(request)
    default_lang = get_default_language_code()
    payload = build_cart_payload(cart, lang=lang, default_lang=default_lang)
    response = Response(payload, status=status_code)
    response["Content-Language"] = lang
    return response


class CartDetailView(APIView):
    """API-042: GET /api/v1/cart/."""

    permission_classes = [IsCustomer, PasswordChangeRequired]

    def get(self, request) -> Response:
        cart = get_cart(_get_customer_profile(request.user))
        return _cart_response(request, cart, status_code=200)


class CartItemCreateView(APIView):
    """API-043: POST /api/v1/cart/items/."""

    permission_classes = [IsCustomer, PasswordChangeRequired]

    def post(self, request) -> Response:
        serializer = CartItemRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        cart = add_item(
            profile=_get_customer_profile(request.user),
            sku=data["sku"],
            quantity=data["quantity"],
        )
        return _cart_response(request, cart, status_code=201)


class CartItemDetailView(APIView):
    """API-044 (PATCH) & API-045 (DELETE) /api/v1/cart/items/{id}/."""

    permission_classes = [IsCustomer, PasswordChangeRequired]

    def patch(self, request, item_id: int) -> Response:
        serializer = CartItemUpdateRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        cart = update_item(
            profile=_get_customer_profile(request.user),
            item_id=item_id,
            quantity=data["quantity"],
        )
        return _cart_response(request, cart, status_code=200)

    def delete(self, request, item_id: int) -> Response:
        cart = remove_item(
            profile=_get_customer_profile(request.user),
            item_id=item_id,
        )
        # AQ-08: DELETE returns 200 with the full recomputed DM-40 cart.
        return _cart_response(request, cart, status_code=200)


class CartMergeView(APIView):
    """API-046: POST /api/v1/cart/merge/."""

    permission_classes = [IsCustomer, PasswordChangeRequired]

    def post(self, request) -> Response:
        serializer = CartMergeRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        cart, dropped, capped = merge_guest_cart(
            profile=_get_customer_profile(request.user),
            items=data["items"],
        )
        lang = resolve_request_language(request)
        default_lang = get_default_language_code()
        payload = {
            "cart": build_cart_payload(cart, lang=lang, default_lang=default_lang),
            "dropped": dropped,
            "capped": capped,
        }
        response = Response(payload, status=200)
        response["Content-Language"] = lang
        return response
