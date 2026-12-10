"""
WP-03 Customer Profile, Address Book, and Business Application API views (API-016 through API-025).
"""

from __future__ import annotations

from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts import profile_services
from apps.accounts.profile_serializers import (
    AddressWriteSerializer,
    BusinessApplicationSerializer,
    CloseAccountSerializer,
    ProfileUpdateSerializer,
    serialize_address,
    serialize_business_application,
    serialize_profile,
)
from apps.accounts.views import _clear_refresh_cookie
from common.middleware import get_client_ip, get_user_agent
from common.pagination import DefaultPagination
from common.permissions import IsCustomer, PasswordChangeRequired


# ---------------------------------------------------------------------------
# API-016 & API-017: GET / PATCH /api/v1/me/
# ---------------------------------------------------------------------------


class CustomerProfileView(APIView):
    permission_classes = [IsCustomer, PasswordChangeRequired]

    def get(self, request):
        profile = profile_services.get_customer_profile(request.user)
        return Response(serialize_profile(profile), status=status.HTTP_200_OK)

    def patch(self, request):
        serializer = ProfileUpdateSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        profile = profile_services.update_profile(
            account=request.user,
            data=serializer.validated_data,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(serialize_profile(profile), status=status.HTTP_200_OK)


# ---------------------------------------------------------------------------
# API-018: POST /api/v1/me/close/
# ---------------------------------------------------------------------------


class CloseAccountView(APIView):
    permission_classes = [IsCustomer, PasswordChangeRequired]

    def post(self, request):
        serializer = CloseAccountSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        profile_services.close_account(
            account=request.user,
            current_password=serializer.validated_data["current_password"],
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        response = Response(status=status.HTTP_204_NO_CONTENT)
        _clear_refresh_cookie(response)
        return response


# ---------------------------------------------------------------------------
# API-019 & API-020: GET / POST /api/v1/me/addresses/
# ---------------------------------------------------------------------------


class AddressListCreateView(APIView):
    permission_classes = [IsCustomer, PasswordChangeRequired]

    def get(self, request):
        queryset = profile_services.list_addresses(request.user)
        paginator = DefaultPagination()
        page = paginator.paginate_queryset(queryset, request, view=self)
        items = page if page is not None else list(queryset)
        return paginator.get_paginated_response([serialize_address(a) for a in items])

    def post(self, request):
        serializer = AddressWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        address = profile_services.create_address(
            account=request.user,
            data=serializer.validated_data,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(serialize_address(address), status=status.HTTP_201_CREATED)


# ---------------------------------------------------------------------------
# API-021, API-022, API-023: GET / PATCH / DELETE /api/v1/me/addresses/{id}/
# ---------------------------------------------------------------------------


class AddressDetailView(APIView):
    permission_classes = [IsCustomer, PasswordChangeRequired]

    def get(self, request, address_id: int):
        address = profile_services.get_own_address(request.user, address_id)
        return Response(serialize_address(address), status=status.HTTP_200_OK)

    def patch(self, request, address_id: int):
        serializer = AddressWriteSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        address = profile_services.update_address(
            account=request.user,
            address_id=address_id,
            data=serializer.validated_data,
        )
        return Response(serialize_address(address), status=status.HTTP_200_OK)

    def delete(self, request, address_id: int):
        profile_services.delete_address(account=request.user, address_id=address_id)
        return Response(status=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# API-024 & API-025: POST / GET /api/v1/me/business-application/
# ---------------------------------------------------------------------------


class BusinessApplicationView(APIView):
    permission_classes = [IsCustomer, PasswordChangeRequired]

    def get(self, request):
        profile = profile_services.get_customer_profile(request.user)
        return Response(serialize_business_application(profile), status=status.HTTP_200_OK)

    def post(self, request):
        serializer = BusinessApplicationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        profile = profile_services.submit_business_application(
            account=request.user,
            data=serializer.validated_data,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(serialize_business_application(profile), status=status.HTTP_201_CREATED)
