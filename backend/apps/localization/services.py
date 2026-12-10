"""Localization write services: default-language sync and translation upserts."""
from __future__ import annotations

from typing import Any

from django.core.exceptions import ValidationError
from django.db import transaction

from apps.localization.models import CategoryTranslation, Language, ProductTranslation
from common.exceptions import ToolHubDomainError
from common.localization import get_default_language_code


def sync_default_language_flag(language_code: str) -> Language:
    """Mirror store_setting.default_language_code onto language.is_default atomically.

    Rejects switching to an inactive language (CR-001) and clears the previous
    default first so partial unique index `uq_language_default` is never violated.
    """
    with transaction.atomic():
        target = Language.objects.select_for_update().get(code=language_code)
        if not target.is_active:
            raise ValidationError(
                f"Cannot set inactive language '{language_code}' as the default language."
            )
        Language.objects.filter(is_default=True).exclude(code=language_code).update(is_default=False)
        if not target.is_default:
            target.is_default = True
            target.save(update_fields=["is_default", "updated_at"])
        return target


def set_language_active(language_code: str, is_active: bool) -> Language:
    """Activate or deactivate a language; refuses deactivating the default language (CR-001)."""
    with transaction.atomic():
        target = Language.objects.select_for_update().get(code=language_code)
        if not is_active and target.is_default:
            raise ValidationError(
                f"Cannot deactivate the current default language '{language_code}'."
            )
        if target.is_active != is_active:
            target.is_active = is_active
            target.save(update_fields=["is_active", "updated_at"])
        return target


def validate_translation_inputs(
    translations: list[dict[str, Any]],
    *,
    require_default_language: bool = False,
    error_code_on_missing_default: str = "VALIDATION_ERROR",
) -> str:
    """Validate translation list: active languages, no duplicates, optional default-language check.

    Returns the authoritative store default language code.
    """
    default_lang = get_default_language_code()
    if not translations:
        if require_default_language:
            raise ToolHubDomainError(
                error_code_on_missing_default,
                message=f"A translation for the default language '{default_lang}' is required.",
                details={
                    "field_errors": [
                        {
                            "field": "translations",
                            "code": "required",
                            "message": f"Default language '{default_lang}' translation is required.",
                        }
                    ]
                },
            )
        return default_lang

    seen_codes: set[str] = set()
    active_codes = set(Language.objects.filter(is_active=True).values_list("code", flat=True))

    for idx, item in enumerate(translations):
        code = str(item.get("language_code", "")).strip().lower()
        if code not in active_codes:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message=f"Unsupported or inactive language code '{code}'.",
                details={
                    "field_errors": [
                        {
                            "field": f"translations[{idx}].language_code",
                            "code": "invalid",
                            "message": f"Language '{code}' is not an active language.",
                        }
                    ]
                },
            )
        if code in seen_codes:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message=f"Duplicate translation for language '{code}'.",
                details={
                    "field_errors": [
                        {
                            "field": f"translations[{idx}].language_code",
                            "code": "duplicate",
                            "message": f"Duplicate language_code '{code}'.",
                        }
                    ]
                },
            )
        seen_codes.add(code)

    if require_default_language and default_lang not in seen_codes:
        raise ToolHubDomainError(
            error_code_on_missing_default,
            message=f"A translation for the default language '{default_lang}' is required.",
            details={
                "field_errors": [
                    {
                        "field": "translations",
                        "code": "missing_default_language",
                        "message": f"Default language '{default_lang}' translation is required.",
                    }
                ]
            },
        )

    return default_lang


def upsert_category_translations(category: Any, translations: list[dict[str, Any]]) -> list[CategoryTranslation]:
    """Upsert CategoryTranslation rows inside the caller's atomic transaction."""
    rows: list[CategoryTranslation] = []
    for item in translations:
        code = str(item["language_code"]).strip().lower()
        row, _ = CategoryTranslation.objects.update_or_create(
            category=category,
            language_id=code,
            defaults={
                "name": item["name"],
                "description": item.get("description"),
            },
        )
        rows.append(row)
    return rows


def upsert_product_translations(product: Any, translations: list[dict[str, Any]]) -> list[ProductTranslation]:
    """Upsert ProductTranslation rows inside the caller's atomic transaction."""
    rows: list[ProductTranslation] = []
    for item in translations:
        code = str(item["language_code"]).strip().lower()
        row, _ = ProductTranslation.objects.update_or_create(
            product=product,
            language_id=code,
            defaults={
                "name": item["name"],
                "description": item.get("description"),
            },
        )
        rows.append(row)
    return rows
