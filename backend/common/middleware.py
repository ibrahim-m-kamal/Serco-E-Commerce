"""Request correlation middleware and client metadata helpers (WP-01)."""
from __future__ import annotations

import uuid
from typing import Callable

from django.http import HttpRequest, HttpResponse


class RequestIDMiddleware:
    """Attach a unique UUID `request_id` to every request and echo `X-Request-ID`."""

    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        request_id = uuid.uuid4()
        setattr(request, "request_id", request_id)
        response = self.get_response(request)
        response["X-Request-ID"] = str(request_id)
        return response


def get_client_ip(request: HttpRequest | None) -> str | None:
    """
    Extract client IP address safely from ``REMOTE_ADDR``.

    ``X-Forwarded-For`` is intentionally NOT trusted until an approved
    trusted-proxy allowlist is configured for the deployment environment.
    """
    if request is None:
        return None
    return request.META.get("REMOTE_ADDR") or None


def get_user_agent(request: HttpRequest | None, max_length: int = 255) -> str | None:
    """Extract truncated User-Agent string suitable for `audit_log.user_agent`."""
    if request is None:
        return None
    ua = request.META.get("HTTP_USER_AGENT", "").strip()
    return ua[:max_length] if ua else None
