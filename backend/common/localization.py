"""Request language resolution and translation fallback helpers (database-schema.md §8)."""
from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from django.http import HttpRequest

SUPPORTED_LANGUAGES = ("ar", "en")


def get_default_language_code() -> str:
    """Read authoritative fallback language from `store_setting.default_language_code`."""
    from apps.store_settings.selectors import current as get_current_settings

    try:
        return get_current_settings().default_language.code
    except Exception:
        return "ar"


def resolve_request_language(request: HttpRequest | None) -> str:
    """Resolve requested language: `?lang=` -> `Accept-Language` -> `store_setting.default_language_code`."""
    if request is not None:
        query_lang = request.GET.get("lang", "").strip().lower()
        if query_lang in SUPPORTED_LANGUAGES:
            setattr(request, "toolhub_lang", query_lang)
            return query_lang

        accept = request.META.get("HTTP_ACCEPT_LANGUAGE", "")
        for part in accept.split(","):
            code = part.split(";")[0].strip().lower()[:2]
            if code in SUPPORTED_LANGUAGES:
                setattr(request, "toolhub_lang", code)
                return code

    default_code = get_default_language_code()
    if request is not None:
        setattr(request, "toolhub_lang", default_code)
    return default_code


def resolve_translation(
    translations: Iterable[Any],
    requested_lang: str,
    default_lang: str | None = None,
) -> tuple[Any | None, str | None]:
    """Select translation row by fallback order: requested -> store_setting default -> any row."""
    by_code = {getattr(row, "language_code", getattr(row, "language_id", None)): row for row in translations}
    if not by_code:
        return None, None

    if requested_lang in by_code:
        return by_code[requested_lang], requested_lang

    fallback = default_lang or get_default_language_code()
    if fallback in by_code:
        return by_code[fallback], fallback

    first_code = next(iter(by_code))
    return by_code[first_code], first_code
