"""
WP-04 Administration & Store Settings API views (API-070 through API-083).
"""

from __future__ import annotations

from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts import admin_services
from apps.accounts.admin_serializers import (
    AdminAccountCreateSerializer,
    AdminStatusRequestSerializer,
    ApplicationApproveRequestSerializer,
    ApplicationRejectRequestSerializer,
    CustomerStatusRequestSerializer,
    PermissionsReplaceRequestSerializer,
    StoreSettingsUpdateSerializer,
    serialize_admin_account,
    serialize_audit_record,
    serialize_business_application_queue_item,
    serialize_customer_admin_detail,
    serialize_customer_admin_summary,
    serialize_store_settings,
)
from common.exceptions import ToolHubDomainError
from common.middleware import get_client_ip, get_user_agent
from common.pagination import AuditLogCursorPagination, DefaultPagination
from common.permissions import (
    IsSuperAdmin,
    PasswordChangeRequired,
    require_admin_permission,
)


# ---------------------------------------------------------------------------
# API-070: GET /api/v1/customers/
# ---------------------------------------------------------------------------


class CustomerAdminListView(APIView):
    permission_classes = [require_admin_permission("customers.read"), PasswordChangeRequired]

    def get(self, request):
        qs = admin_services.list_customers(
            status_filter=request.GET.get("status"),
            customer_type=request.GET.get("customer_type"),
            search=request.GET.get("search"),
        )
        paginator = DefaultPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        items = page if page is not None else list(qs)
        return paginator.get_paginated_response(
            [serialize_customer_admin_summary(p) for p in items]
        )


# ---------------------------------------------------------------------------
# API-071 & API-072: GET / PATCH /api/v1/customers/{id}/
# ---------------------------------------------------------------------------


class CustomerAdminDetailView(APIView):
    def get_permissions(self):
        if self.request.method == "PATCH":
            return [require_admin_permission("customers.deactivate")(), PasswordChangeRequired()]
        return [require_admin_permission("customers.read")(), PasswordChangeRequired()]

    def get(self, request, profile_id: int):
        profile = admin_services.get_customer_detail(profile_id)
        return Response(serialize_customer_admin_detail(profile), status=status.HTTP_200_OK)

    def patch(self, request, profile_id: int):
        serializer = CustomerStatusRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        profile = admin_services.set_customer_status(
            caller=request.user,
            profile_id=profile_id,
            new_status=serializer.validated_data["status"],
            reason=serializer.validated_data["reason"],
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(serialize_customer_admin_detail(profile), status=status.HTTP_200_OK)


# ---------------------------------------------------------------------------
# API-073, API-074, API-075: Business Application Queue, Approve, Reject
# ---------------------------------------------------------------------------


class BusinessApplicationQueueView(APIView):
    permission_classes = [
        require_admin_permission("customers.business.review"),
        PasswordChangeRequired,
    ]

    def get(self, request):
        qs = admin_services.list_business_applications(
            approval_status=request.GET.get("approval_status")
        )
        paginator = DefaultPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        items = page if page is not None else list(qs)
        return paginator.get_paginated_response(
            [serialize_business_application_queue_item(p) for p in items]
        )


class BusinessApplicationApproveView(APIView):
    permission_classes = [
        require_admin_permission("customers.business.review"),
        PasswordChangeRequired,
    ]

    def post(self, request, profile_id: int):
        serializer = ApplicationApproveRequestSerializer(data=request.data or {})
        serializer.is_valid(raise_exception=True)
        profile = admin_services.approve_business_application(
            caller=request.user,
            profile_id=profile_id,
            reason=serializer.validated_data.get("reason") or None,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(
            serialize_business_application_queue_item(profile), status=status.HTTP_200_OK
        )


class BusinessApplicationRejectView(APIView):
    permission_classes = [
        require_admin_permission("customers.business.review"),
        PasswordChangeRequired,
    ]

    def post(self, request, profile_id: int):
        serializer = ApplicationRejectRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        profile = admin_services.reject_business_application(
            caller=request.user,
            profile_id=profile_id,
            reason=serializer.validated_data["reason"],
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(
            serialize_business_application_queue_item(profile), status=status.HTTP_200_OK
        )


# ---------------------------------------------------------------------------
# API-076, API-077, API-078: Admin Accounts (Super Admin only)
# ---------------------------------------------------------------------------


class AdminAccountListCreateView(APIView):
    permission_classes = [IsSuperAdmin, PasswordChangeRequired]

    def get(self, request):
        raw_su = request.GET.get("is_superuser")
        is_su = None
        if raw_su is not None:
            is_su = raw_su.lower() == "true"
        qs = admin_services.list_admin_accounts(
            status_filter=request.GET.get("status"),
            is_superuser=is_su,
        )
        paginator = DefaultPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        items = page if page is not None else list(qs)
        return paginator.get_paginated_response([serialize_admin_account(a) for a in items])

    def post(self, request):
        serializer = AdminAccountCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        admin = admin_services.create_admin_account(
            caller=request.user,
            email=data["email"],
            first_name=data["first_name"],
            last_name=data["last_name"],
            phone=data.get("phone") or None,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(serialize_admin_account(admin), status=status.HTTP_201_CREATED)


class AdminAccountResendInvitationView(APIView):
    permission_classes = [IsSuperAdmin, PasswordChangeRequired]

    def post(self, request, account_id: int):
        admin = admin_services.resend_admin_invitation(
            caller=request.user,
            target_account_id=account_id,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(serialize_admin_account(admin), status=status.HTTP_200_OK)


class AdminAccountStatusView(APIView):
    permission_classes = [IsSuperAdmin, PasswordChangeRequired]

    def patch(self, request, account_id: int):
        serializer = AdminStatusRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        admin = admin_services.set_admin_status(
            caller=request.user,
            target_account_id=account_id,
            new_status=serializer.validated_data["status"],
            reason=serializer.validated_data["reason"],
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(serialize_admin_account(admin), status=status.HTTP_200_OK)


# ---------------------------------------------------------------------------
# API-079 & API-080: Admin Custom Permissions (Strong ETag / If-Match)
# ---------------------------------------------------------------------------


class AdminPermissionsView(APIView):
    permission_classes = [IsSuperAdmin, PasswordChangeRequired]

    def get(self, request, account_id: int):
        payload, etag = admin_services.get_admin_permissions(
            caller=request.user,
            target_account_id=account_id,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        response = Response(payload, status=status.HTTP_200_OK)
        response["ETag"] = etag
        return response

    def put(self, request, account_id: int):
        serializer = PermissionsReplaceRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        payload, new_etag = admin_services.replace_admin_permissions(
            caller=request.user,
            target_account_id=account_id,
            if_match=request.headers.get("If-Match"),
            entries=serializer.validated_data["permissions"],
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        response = Response(payload, status=status.HTTP_200_OK)
        response["ETag"] = new_etag
        return response


# ---------------------------------------------------------------------------
# API-081: GET /api/v1/admin/audit-log/
# ---------------------------------------------------------------------------


class AuditLogQueryView(APIView):
    permission_classes = [require_admin_permission("audit.read"), PasswordChangeRequired]

    def get(self, request):
        created_after = None
        created_before = None
        raw_after = request.GET.get("created_after")
        raw_before = request.GET.get("created_before")
        if raw_after:
            created_after = parse_datetime(raw_after)
            if created_after is None:
                raise ToolHubDomainError("VALIDATION_ERROR", message="Invalid created_after timestamp.")
        if raw_before:
            created_before = parse_datetime(raw_before)
            if created_before is None:
                raise ToolHubDomainError("VALIDATION_ERROR", message="Invalid created_before timestamp.")

        actor_id: int | None = None
        target_id: int | None = None
        if request.GET.get("actor"):
            try:
                actor_id = int(request.GET["actor"])
            except ValueError as exc:
                raise ToolHubDomainError(
                    "VALIDATION_ERROR", message="actor must be an integer."
                ) from exc
        if request.GET.get("target_id"):
            try:
                target_id = int(request.GET["target_id"])
            except ValueError as exc:
                raise ToolHubDomainError(
                    "VALIDATION_ERROR", message="target_id must be an integer."
                ) from exc

        qs = admin_services.query_audit_log(
            caller=request.user,
            actor_id=actor_id,
            action=request.GET.get("action"),
            target_type=request.GET.get("target_type"),
            target_id=target_id,
            outcome=request.GET.get("outcome"),
            created_after=created_after,
            created_before=created_before,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        paginator = AuditLogCursorPagination()
        page = paginator.paginate_queryset(qs, request, view=self)
        items = page if page is not None else list(qs)
        return paginator.get_paginated_response([serialize_audit_record(e) for e in items])


# ---------------------------------------------------------------------------
# API-082 & API-083: GET / PATCH /api/v1/admin/settings/
# ---------------------------------------------------------------------------


class AdminStoreSettingsView(APIView):
    permission_classes = [require_admin_permission("settings.manage"), PasswordChangeRequired]

    def get(self, request):
        setting = admin_services.get_store_settings()
        return Response(serialize_store_settings(setting), status=status.HTTP_200_OK)

    def patch(self, request):
        serializer = StoreSettingsUpdateSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        setting = admin_services.update_store_settings(
            caller=request.user,
            data=serializer.validated_data,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(serialize_store_settings(setting), status=status.HTTP_200_OK)
