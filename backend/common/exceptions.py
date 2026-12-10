"""Approved DRF error envelope and 48-code domain exception hierarchy (AD-18, docs/api/api-error-handling.md)."""
from __future__ import annotations

import logging
from typing import Any

from rest_framework import status
from rest_framework.exceptions import (
    APIException,
    AuthenticationFailed,
    MethodNotAllowed,
    NotAuthenticated,
    NotFound,
    PermissionDenied,
    Throttled,
    UnsupportedMediaType,
    ValidationError,
)
from rest_framework.response import Response

logger = logging.getLogger("toolhub.errors")

# Complete 48-code registry with strict 1:1 HTTP status mapping (docs/api/api-error-handling.md §4).
ERROR_STATUS_MAP: dict[str, int] = {
    # 400 Bad Request (9)
    "VALIDATION_ERROR": status.HTTP_400_BAD_REQUEST,
    "FIELD_NOT_WRITABLE": status.HTTP_400_BAD_REQUEST,
    "PASSWORD_POLICY_VIOLATION": status.HTTP_400_BAD_REQUEST,
    "TOKEN_INVALID": status.HTTP_400_BAD_REQUEST,
    "IMAGE_INVALID": status.HTTP_400_BAD_REQUEST,
    "ADDRESS_NOT_FOUND": status.HTTP_400_BAD_REQUEST,
    "PERMISSION_CODE_UNKNOWN": status.HTTP_400_BAD_REQUEST,
    "SELF_GRANT_FORBIDDEN": status.HTTP_400_BAD_REQUEST,
    "AUDIT_RANGE_TOO_LARGE": status.HTTP_400_BAD_REQUEST,
    # 401 Unauthorized (6)
    "AUTHENTICATION_REQUIRED": status.HTTP_401_UNAUTHORIZED,
    "NOT_AUTHENTICATED": status.HTTP_401_UNAUTHORIZED,
    "TOKEN_EXPIRED": status.HTTP_401_UNAUTHORIZED,
    "SESSION_INVALID": status.HTTP_401_UNAUTHORIZED,
    "REFRESH_INVALID": status.HTTP_401_UNAUTHORIZED,
    "INVALID_CREDENTIALS": status.HTTP_401_UNAUTHORIZED,
    # 403 Forbidden (6)
    "PERMISSION_DENIED": status.HTTP_403_FORBIDDEN,
    "ACCOUNT_INACTIVE": status.HTTP_403_FORBIDDEN,
    "BUSINESS_NOT_APPROVED": status.HTTP_403_FORBIDDEN,
    "PAYMENT_NOT_PERMITTED": status.HTTP_403_FORBIDDEN,
    "REACTIVATION_NOT_PERMITTED": status.HTTP_403_FORBIDDEN,
    "PASSWORD_CHANGE_REQUIRED": status.HTTP_403_FORBIDDEN,
    # 404 Not Found (1)
    "NOT_FOUND": status.HTTP_404_NOT_FOUND,
    # 405 Method Not Allowed (1)
    "METHOD_NOT_ALLOWED": status.HTTP_405_METHOD_NOT_ALLOWED,
    # 409 Conflict (22)
    "INSUFFICIENT_STOCK": status.HTTP_409_CONFLICT,
    "ORDER_STATE_CONFLICT": status.HTTP_409_CONFLICT,
    "PAYMENT_ALREADY_RECORDED": status.HTTP_409_CONFLICT,
    "INVALID_TRANSITION": status.HTTP_409_CONFLICT,
    "RESERVATION_EXPIRED": status.HTTP_409_CONFLICT,
    "CART_EMPTY": status.HTTP_409_CONFLICT,
    "PRODUCT_INACTIVE": status.HTTP_409_CONFLICT,
    "QUOTATION_STATE_CONFLICT": status.HTTP_409_CONFLICT,
    "QUOTATION_EXPIRED": status.HTTP_409_CONFLICT,
    "REFUND_EXCEEDS_BALANCE": status.HTTP_409_CONFLICT,
    "PAYMENT_NOT_REFUNDABLE": status.HTTP_409_CONFLICT,
    "REFUND_STATE_CONFLICT": status.HTTP_409_CONFLICT,
    "ACCOUNT_STATE_CONFLICT": status.HTTP_409_CONFLICT,
    "APPLICATION_STATE_CONFLICT": status.HTTP_409_CONFLICT,
    "DUPLICATE_PENDING_REQUEST": status.HTTP_409_CONFLICT,
    "OBLIGATIONS_PENDING": status.HTTP_409_CONFLICT,
    "SELF_TARGET_FORBIDDEN": status.HTTP_409_CONFLICT,
    "LAST_SUPER_ADMIN": status.HTTP_409_CONFLICT,
    "CATEGORY_IN_USE": status.HTTP_409_CONFLICT,
    "TRANSLATION_REQUIRED": status.HTTP_409_CONFLICT,
    "SKU_ALREADY_EXISTS": status.HTTP_409_CONFLICT,
    "EMAIL_ALREADY_REGISTERED": status.HTTP_409_CONFLICT,
    # 415 Unsupported Media Type (1)
    "UNSUPPORTED_MEDIA_TYPE": status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
    # 429 Too Many Requests (1)
    "THROTTLED": status.HTTP_429_TOO_MANY_REQUESTS,
    # 500 Internal Server Error (1)
    "SERVER_ERROR": status.HTTP_500_INTERNAL_SERVER_ERROR,
}

DEFAULT_MESSAGES: dict[str, dict[str, str]] = {
    "VALIDATION_ERROR": {"en": "Validation failed.", "ar": "فشل التحقق من البيانات."},
    "AUTHENTICATION_REQUIRED": {"en": "Authentication credentials were not provided.", "ar": "المصادقة مطلوبة لإتمام هذا الطلب."},
    "INVALID_CREDENTIALS": {"en": "Invalid email or password.", "ar": "البريد الإلكتروني أو كلمة المرور غير صحيحة."},
    "PERMISSION_DENIED": {"en": "You do not have permission to perform this action.", "ar": "ليس لديك صلاحية لتنفيذ هذا الإجراء."},
    "PASSWORD_CHANGE_REQUIRED": {"en": "You must change your password before continuing.", "ar": "يجب تغيير كلمة المرور قبل المتابعة."},
    "ACCOUNT_INACTIVE": {"en": "This account is not active.", "ar": "هذا الحساب غير نشط."},
    "BUSINESS_NOT_APPROVED": {"en": "An approved business account is required.", "ar": "يتطلب هذا الإجراء حساب شركة معتمد."},
    "NOT_FOUND": {"en": "Resource not found.", "ar": "العنصر المطلوب غير موجود."},
    "METHOD_NOT_ALLOWED": {"en": "Method not allowed.", "ar": "طريقة الطلب غير مسموح بها."},
    "UNSUPPORTED_MEDIA_TYPE": {"en": "Unsupported media type.", "ar": "نوع المحتوى غير مدعوم."},
    "THROTTLED": {"en": "Too many requests. Please try again later.", "ar": "عدد الطلبات كبير جداً. يرجى المحاولة لاحقاً."},
    "SERVER_ERROR": {"en": "An unexpected error occurred.", "ar": "حدث خطأ غير متوقع في الخادم."},
}

EXCEPTION_CODE_MAP: dict[type[Exception], str] = {
    ValidationError: "VALIDATION_ERROR",
    NotAuthenticated: "AUTHENTICATION_REQUIRED",
    AuthenticationFailed: "INVALID_CREDENTIALS",
    PermissionDenied: "PERMISSION_DENIED",
    NotFound: "NOT_FOUND",
    MethodNotAllowed: "METHOD_NOT_ALLOWED",
    UnsupportedMediaType: "UNSUPPORTED_MEDIA_TYPE",
    Throttled: "THROTTLED",
}


class ToolHubDomainError(APIException):
    """Base domain exception mapped strictly to the 48-code ToolHub error registry."""

    def __init__(
        self,
        code: str,
        message: str | None = None,
        details: dict[str, Any] | None = None,
        status_code: int | None = None,
    ) -> None:
        if code not in ERROR_STATUS_MAP:
            raise ValueError(f"Unregistered ToolHub error code: {code!r}")
        self.error_code = code
        self.status_code = status_code or ERROR_STATUS_MAP[code]
        self.error_details = details or {}
        self.custom_message = message
        super().__init__(detail=message or code, code=code)


def _flatten_field_errors(data: Any, prefix: str = "") -> list[dict[str, str]]:
    """Normalize DRF validation errors into [{field, code, message}] (api-error-handling.md §5)."""
    items: list[dict[str, str]] = []
    if isinstance(data, dict):
        for key, value in data.items():
            field = f"{prefix}.{key}" if prefix else str(key)
            items.extend(_flatten_field_errors(value, field))
    elif isinstance(data, list):
        for entry in data:
            if isinstance(entry, (dict, list)):
                items.extend(_flatten_field_errors(entry, prefix))
            else:
                items.append(
                    {
                        "field": prefix or "non_field_errors",
                        "code": getattr(entry, "code", "invalid") or "invalid",
                        "message": str(entry),
                    }
                )
    else:
        items.append(
            {
                "field": prefix or "non_field_errors",
                "code": getattr(data, "code", "invalid") or "invalid",
                "message": str(data),
            }
        )
    return items


def _resolve_lang(context: dict[str, Any]) -> str:
    """Resolve response language: request.toolhub_lang -> ?lang= -> Accept-Language -> store default."""
    request = context.get("request")
    if request is None:
        return "en"
    lang = getattr(request, "toolhub_lang", None)
    if lang in ("ar", "en"):
        return lang
    from common.localization import resolve_request_language

    return resolve_request_language(request)


def _default_message(code: str, lang: str, fallback: str) -> str:
    localized = DEFAULT_MESSAGES.get(code)
    if localized:
        return localized.get(lang) or localized["en"]
    return fallback


def toolhub_exception_handler(exc: Exception, context: dict[str, Any]) -> Response:
    """Wrap all DRF and ToolHubDomainError exceptions into {error: {code, message, details?}}."""
    lang = _resolve_lang(context)
    request = context.get("request")
    request_id = str(getattr(request, "request_id", "")) if request is not None else ""

    if isinstance(exc, ToolHubDomainError):
        code = exc.error_code
        message = exc.custom_message or _default_message(code, lang, code)
        error_payload: dict[str, Any] = {"code": code, "message": message}
        if exc.error_details:
            error_payload["details"] = exc.error_details
        logger.warning("domain_error code=%s status=%s request_id=%s", code, exc.status_code, request_id)
        return Response({"error": error_payload}, status=exc.status_code)

    from rest_framework.views import exception_handler as drf_exception_handler

    response = drf_exception_handler(exc, context)
    if response is None:
        logger.exception("unhandled_server_error request_id=%s", request_id)
        return Response(
            {
                "error": {
                    "code": "SERVER_ERROR",
                    "message": _default_message("SERVER_ERROR", lang, "An unexpected error occurred."),
                }
            },
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    code = EXCEPTION_CODE_MAP.get(type(exc), "VALIDATION_ERROR")
    error_payload = {"code": code, "message": ""}
    if isinstance(exc, ValidationError):
        error_payload["message"] = _default_message("VALIDATION_ERROR", lang, "Validation failed.")
        error_payload["details"] = {"field_errors": _flatten_field_errors(response.data)}
    else:
        raw_detail = getattr(exc, "detail", None)
        fallback = str(raw_detail) if raw_detail else "Request failed."
        error_payload["message"] = _default_message(code, lang, fallback)

    logger.warning("api_error code=%s status=%s request_id=%s", code, response.status_code, request_id)
    response.data = {"error": error_payload}
    return response
