"""
WP-02 Authentication & Session API views (API-001 through API-015).

Views are thin HTTP/cookie adapters delegating all business logic, locking,
transactions, and auditing to ``apps.accounts.auth_services``.
"""

from __future__ import annotations

from django.conf import settings
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from apps.accounts import auth_services
from apps.accounts.models import Account, Session
from apps.accounts.serializers import (
    EmailChangeRequestSerializer,
    LoginRequestSerializer,
    PasswordChangeSerializer,
    PasswordResetConfirmSerializer,
    PasswordResetRequestSerializer,
    ReactivationRequestSerializer,
    RegisterRequestSerializer,
    TokenConfirmSerializer,
    serialize_account_summary,
    serialize_session,
    serialize_token_pair,
)
from common.exceptions import ToolHubDomainError, toolhub_exception_handler
from common.localization import resolve_request_language
from common.middleware import get_client_ip, get_user_agent
from common.permissions import (
    IsActiveAccount,
    IsSuperAdmin,
    PasswordChangeRequired,
    validate_cookie_csrf,
)


def _set_refresh_cookie(response: Response, raw_refresh_token: str) -> None:
    response.set_cookie(
        key=getattr(settings, "REFRESH_COOKIE_NAME", "th_refresh"),
        value=raw_refresh_token,
        max_age=7 * 24 * 60 * 60,
        httponly=True,
        secure=not getattr(settings, "DEBUG", False),
        samesite=getattr(settings, "REFRESH_COOKIE_SAMESITE", "Lax"),
        path=getattr(settings, "REFRESH_COOKIE_PATH", "/api/v1/auth/"),
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        key=getattr(settings, "REFRESH_COOKIE_NAME", "th_refresh"),
        path=getattr(settings, "REFRESH_COOKIE_PATH", "/api/v1/auth/"),
        samesite=getattr(settings, "REFRESH_COOKIE_SAMESITE", "Lax"),
    )


def _get_refresh_cookie(request) -> str | None:
    cookie_name = getattr(settings, "REFRESH_COOKIE_NAME", "th_refresh")
    return request.COOKIES.get(cookie_name)


# ---------------------------------------------------------------------------
# API-001: POST /api/v1/auth/register/
# ---------------------------------------------------------------------------


class RegisterView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "register"

    def post(self, request):
        validate_cookie_csrf(request)
        serializer = RegisterRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        result = auth_services.register_customer(
            email=data["email"],
            password=data["password"],
            first_name=data["first_name"],
            last_name=data["last_name"],
            customer_type=data["customer_type"],
            phone=data.get("phone") or None,
            company_name=data.get("company_name") or None,
            tax_registration_number=data.get("tax_registration_number") or None,
            commercial_register_number=data.get("commercial_register_number") or None,
            contact_person_name=data.get("contact_person_name") or None,
            contact_person_phone=data.get("contact_person_phone") or None,
            contact_person_email=data.get("contact_person_email") or None,
            preferred_language_code=data.get("preferred_language_code") or None,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )

        body = serialize_token_pair(
            access_token=result.access_token,
            access_expires_at=result.access_expires_at,
            session=result.session,
        )
        body["account"] = serialize_account_summary(result.account)
        response = Response(body, status=status.HTTP_201_CREATED)
        _set_refresh_cookie(response, result.raw_refresh_token)
        return response


# ---------------------------------------------------------------------------
# API-002: POST /api/v1/auth/login/
# ---------------------------------------------------------------------------


class LoginView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"

    def post(self, request):
        validate_cookie_csrf(request)
        serializer = LoginRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        result = auth_services.sign_in(
            email=data["email"],
            password=data["password"],
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )

        body = serialize_token_pair(
            access_token=result.access_token,
            access_expires_at=result.access_expires_at,
            session=result.session,
        )
        body["account"] = serialize_account_summary(result.account)
        response = Response(body, status=status.HTTP_200_OK)
        _set_refresh_cookie(response, result.raw_refresh_token)
        return response


# ---------------------------------------------------------------------------
# API-003: POST /api/v1/auth/refresh/
# ---------------------------------------------------------------------------


class RefreshView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "refresh"

    def post(self, request):
        validate_cookie_csrf(request)
        try:
            result = auth_services.rotate_refresh_token(
                raw_refresh_token=_get_refresh_cookie(request),
                ip_address=get_client_ip(request),
                user_agent=get_user_agent(request),
                request_id=getattr(request, "request_id", None),
            )
        except ToolHubDomainError as exc:
            if exc.error_code in ("REFRESH_INVALID", "ACCOUNT_INACTIVE"):
                response = toolhub_exception_handler(exc, self.get_exception_handler_context())
                _clear_refresh_cookie(response)
                return response
            raise
        body = serialize_token_pair(
            access_token=result.access_token,
            access_expires_at=result.access_expires_at,
            session=result.session,
        )
        response = Response(body, status=status.HTTP_200_OK)
        _set_refresh_cookie(response, result.raw_refresh_token)
        return response


# ---------------------------------------------------------------------------
# API-004: POST /api/v1/auth/logout/  (exempt from must_change_password)
# ---------------------------------------------------------------------------


class LogoutView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    allow_must_change_password = True

    def post(self, request):
        validate_cookie_csrf(request)
        auth_services.revoke_session_by_refresh_token(
            raw_refresh_token=_get_refresh_cookie(request),
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        response = Response(status=status.HTTP_204_NO_CONTENT)
        _clear_refresh_cookie(response)
        return response


# ---------------------------------------------------------------------------
# API-005: POST /api/v1/auth/logout-all/
# ---------------------------------------------------------------------------


class LogoutAllView(APIView):
    permission_classes = [IsActiveAccount, PasswordChangeRequired]

    def post(self, request):
        auth_services.revoke_all_sessions(
            account=request.user,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        response = Response(status=status.HTTP_204_NO_CONTENT)
        _clear_refresh_cookie(response)
        return response


# ---------------------------------------------------------------------------
# API-006: GET /api/v1/auth/sessions/
# ---------------------------------------------------------------------------


class SessionListView(APIView):
    permission_classes = [IsActiveAccount, PasswordChangeRequired]

    def get(self, request):
        current_session: Session | None = getattr(request, "current_session", None)
        current_id = current_session.pk if current_session else None
        sessions = auth_services.list_live_sessions(request.user)
        return Response(
            [serialize_session(s, current_session_id=current_id) for s in sessions],
            status=status.HTTP_200_OK,
        )


# ---------------------------------------------------------------------------
# API-007: DELETE /api/v1/auth/sessions/{id}/
# ---------------------------------------------------------------------------


class SessionDetailView(APIView):
    permission_classes = [IsActiveAccount, PasswordChangeRequired]

    def delete(self, request, session_id: int):
        auth_services.revoke_own_session(
            account=request.user,
            session_id=session_id,
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# API-008: POST /api/v1/auth/password/reset/
# ---------------------------------------------------------------------------


class PasswordResetRequestView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"

    def post(self, request):
        serializer = PasswordResetRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        auth_services.request_password_reset(
            email=serializer.validated_data["email"],
            language=resolve_request_language(request),
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(status=status.HTTP_202_ACCEPTED)


# ---------------------------------------------------------------------------
# API-009: POST /api/v1/auth/password/reset/confirm/ (exempt)
# ---------------------------------------------------------------------------


class PasswordResetConfirmView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    allow_must_change_password = True

    def post(self, request):
        serializer = PasswordResetConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        auth_services.confirm_password_reset(
            raw_token=serializer.validated_data["token"],
            new_password=serializer.validated_data["new_password"],
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class AdminInvitationAcceptView(APIView):
    """Public endpoint: POST /api/v1/auth/admin/invitations/accept/ (WP-F08 R2)."""

    permission_classes = [AllowAny]
    authentication_classes = []
    allow_must_change_password = True

    def post(self, request):
        serializer = PasswordResetConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        auth_services.accept_admin_invitation(
            raw_token=serializer.validated_data["token"],
            new_password=serializer.validated_data["new_password"],
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(
            {"message": "Admin account activated. You may now sign in."},
            status=status.HTTP_200_OK,
        )


# ---------------------------------------------------------------------------
# API-010: POST /api/v1/auth/email/change/
# ---------------------------------------------------------------------------


class EmailChangeRequestView(APIView):
    permission_classes = [IsActiveAccount, PasswordChangeRequired]

    def post(self, request):
        serializer = EmailChangeRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        auth_services.request_email_change(
            account=request.user,
            current_password=serializer.validated_data["current_password"],
            new_email=serializer.validated_data["new_email"],
            language=resolve_request_language(request),
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(status=status.HTTP_202_ACCEPTED)


# ---------------------------------------------------------------------------
# API-011: POST /api/v1/auth/email/change/confirm/
# ---------------------------------------------------------------------------


class EmailChangeConfirmView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def post(self, request):
        serializer = TokenConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        auth_services.confirm_email_change(
            raw_token=serializer.validated_data["token"],
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------------------
# API-012: GET /api/v1/auth/me/ (exempt from must_change_password)
# ---------------------------------------------------------------------------


class AuthMeView(APIView):
    permission_classes = [IsActiveAccount, PasswordChangeRequired]
    allow_must_change_password = True

    def get(self, request):
        return Response(serialize_account_summary(request.user), status=status.HTTP_200_OK)


# ---------------------------------------------------------------------------
# API-013: POST /api/v1/auth/password/change/ (exempt from must_change_password)
# ---------------------------------------------------------------------------


class PasswordChangeView(APIView):
    permission_classes = [IsActiveAccount, PasswordChangeRequired]
    allow_must_change_password = True
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "password_change"

    def post(self, request):
        serializer = PasswordChangeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        auth_services.change_password(
            account=request.user,
            current_password=serializer.validated_data["current_password"],
            new_password=serializer.validated_data["new_password"],
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        response = Response(status=status.HTTP_204_NO_CONTENT)
        _clear_refresh_cookie(response)
        return response


# ---------------------------------------------------------------------------
# API-014: POST /api/v1/auth/admin/{id}/password-reset/ (Super Admin only)
# ---------------------------------------------------------------------------


class AdminPasswordResetView(APIView):
    permission_classes = [IsSuperAdmin, PasswordChangeRequired]

    def post(self, request, account_id: int):
        auth_services.admin_trigger_password_reset(
            caller=request.user,
            target_account_id=account_id,
            language=resolve_request_language(request),
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        return Response(status=status.HTTP_202_ACCEPTED)


# ---------------------------------------------------------------------------
# API-015: POST /api/v1/auth/reactivate/ (unauthenticated, no session opened)
# ---------------------------------------------------------------------------


class ReactivateAccountView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"

    def post(self, request):
        serializer = ReactivationRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        result = auth_services.reactivate_customer_account(
            email=data["email"],
            password=data["password"],
            confirm=data["confirm"],
            raw_token=data.get("token") or None,
            language=resolve_request_language(request),
            ip_address=get_client_ip(request),
            user_agent=get_user_agent(request),
            request_id=getattr(request, "request_id", None),
        )
        if isinstance(result, Account):
            return Response(serialize_account_summary(result), status=status.HTTP_200_OK)
        return Response(result, status=status.HTTP_200_OK)
