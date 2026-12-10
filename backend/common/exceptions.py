"""Approved DRF error envelope handler (AD-18, docs/api/api-error-handling.md)."""
from rest_framework import status
from rest_framework.exceptions import (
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
from rest_framework.views import exception_handler as drf_exception_handler

EXCEPTION_CODE_MAP = {
    ValidationError: "VALIDATION_ERROR",
    NotAuthenticated: "AUTHENTICATION_REQUIRED",
    AuthenticationFailed: "INVALID_CREDENTIALS",
    PermissionDenied: "PERMISSION_DENIED",
    NotFound: "NOT_FOUND",
    MethodNotAllowed: "METHOD_NOT_ALLOWED",
    UnsupportedMediaType: "UNSUPPORTED_MEDIA_TYPE",
    Throttled: "THROTTLED",
}


def toolhub_exception_handler(exc, context):
    """Wrap DRF exceptions into the canonical {error: {code, message, details}} envelope."""
    response = drf_exception_handler(exc, context)
    if response is None:
        return Response(
            {
                "error": {
                    "code": "SERVER_ERROR",
                    "message": "An unexpected error occurred.",
                    "details": {},
                }
            },
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    code = EXCEPTION_CODE_MAP.get(type(exc), "VALIDATION_ERROR")
    details = {}
    if isinstance(exc, ValidationError):
        message = "Validation failed."
        details = {"field_errors": response.data}
    else:
        message = str(getattr(exc, "detail", "Request failed."))

    response.data = {
        "error": {
            "code": code,
            "message": message,
            "details": details,
        }
    }
    return response
