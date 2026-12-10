"""Catalog write services for categories (Phase 1) and products/images (Phases 3-4)."""
from __future__ import annotations

from decimal import Decimal
from typing import Any

from django.db import IntegrityError, transaction

from apps.localization.services import (
    upsert_category_translations,
    upsert_product_translations,
    validate_translation_inputs,
)
from apps.products.models import Category, Product
from apps.store_settings.selectors import current as get_current_settings
from common.audit import record_audit
from common.exceptions import ToolHubDomainError
from common.localization import get_default_language_code
from common.middleware import get_client_ip


def _audit_meta(request: Any) -> dict[str, Any]:
    if request is None:
        return {}
    return {
        "ip_address": get_client_ip(request),
        "user_agent": str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        "request_id": getattr(request, "request_id", None),
    }


def _category_snapshot(category: Category) -> dict[str, Any]:
    return {
        "id": category.pk,
        "is_active": category.is_active,
        "translations": [
            {
                "language_code": t.language_id,
                "name": t.name,
                "description": t.description,
            }
            for t in category.translations.all().order_by("language_id")
        ],
    }


def create_category(
    *,
    actor: Any,
    translations: list[dict[str, Any]],
    is_active: bool = True,
    request: Any = None,
) -> Category:
    """API-029: Create a category and its translations atomically with CATEGORY_CREATED audit."""
    validate_translation_inputs(
        translations,
        require_default_language=True,
        error_code_on_missing_default="VALIDATION_ERROR",
    )

    with transaction.atomic():
        category = Category.objects.create(is_active=is_active)
        upsert_category_translations(category, translations)
        category = Category.objects.prefetch_related("translations").get(pk=category.pk)
        record_audit(
            action="CATEGORY_CREATED",
            target_type="CATEGORY",
            target_id=str(category.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values=None,
            new_values=_category_snapshot(category),
            **_audit_meta(request),
        )
        return category


def update_category(
    *,
    actor: Any,
    category_id: int,
    translations: list[dict[str, Any]] | None = None,
    is_active: bool | None = None,
    request: Any = None,
) -> Category:
    """API-030: Update category and/or translations atomically with CATEGORY_UPDATED audit."""
    if translations is not None:
        validate_translation_inputs(translations, require_default_language=False)

    with transaction.atomic():
        category = Category.objects.select_for_update().filter(pk=category_id).first()
        if category is None:
            raise ToolHubDomainError("NOT_FOUND", message="Category not found.")

        previous = _category_snapshot(
            Category.objects.prefetch_related("translations").get(pk=category.pk)
        )

        if is_active is False and category.is_active:
            if Product.objects.filter(category=category, is_active=True).exists():
                raise ToolHubDomainError(
                    "CATEGORY_IN_USE",
                    message="Cannot deactivate a category that still has active products.",
                )

        if is_active is not None and category.is_active != is_active:
            category.is_active = is_active
            category.save(update_fields=["is_active", "updated_at"])

        if translations is not None:
            upsert_category_translations(category, translations)

        category = Category.objects.prefetch_related("translations").get(pk=category.pk)
        record_audit(
            action="CATEGORY_UPDATED",
            target_type="CATEGORY",
            target_id=str(category.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values=previous,
            new_values=_category_snapshot(category),
            **_audit_meta(request),
        )
        return category


def _product_snapshot(product: Product) -> dict[str, Any]:
    return {
        "id": product.pk,
        "sku": product.sku,
        "category_id": product.category_id,
        "price": str(product.price),
        "currency": product.currency,
        "is_active": product.is_active,
        "translations": [
            {
                "language_code": t.language_id,
                "name": t.name,
                "description": t.description,
            }
            for t in product.translations.all().order_by("language_id")
        ],
    }


def _open_inventory_position(product: Product) -> None:
    """Invoke WP-06 inventory.open_stock_position(product) synchronously in caller's tx.

    Deferred cross-WP integration hook: once apps.inventory is introduced in WP-06,
    this activates automatically with zero code changes.
    """
    try:
        from apps.inventory.services import open_stock_position  # type: ignore[import-not-found]
    except ModuleNotFoundError as exc:
        if exc.name in ("apps.inventory", "apps.inventory.services"):
            return
        raise
    open_stock_position(product)


def create_product(
    *,
    actor: Any,
    sku: str,
    category_id: int,
    price: Decimal,
    translations: list[dict[str, Any]],
    currency: str | None = None,
    is_active: bool = True,
    request: Any = None,
) -> Product:
    """API-033: Atomically create Product, ProductTranslations, Inventory(0/0), and audit."""
    validate_translation_inputs(
        translations,
        require_default_language=is_active,
        error_code_on_missing_default="TRANSLATION_REQUIRED",
    )

    resolved_currency = currency or get_current_settings().currency

    with transaction.atomic():
        # Lock Category before creating Product (lock order: Category -> Product)
        # to serialize against concurrent update_category(is_active=False).
        category = Category.objects.select_for_update().filter(pk=category_id).first()
        if category is None:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message="Category does not exist.",
                details={
                    "field_errors": [
                        {
                            "field": "category_id",
                            "code": "invalid",
                            "message": f"Category {category_id} does not exist.",
                        }
                    ]
                },
            )
        if is_active and not category.is_active:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message="Cannot create an active product in an inactive category.",
                details={
                    "field_errors": [
                        {
                            "field": "category_id",
                            "code": "inactive_category",
                            "message": "Target category is inactive.",
                        }
                    ]
                },
            )

        if Product.objects.filter(sku=sku).exists():
            raise ToolHubDomainError(
                "SKU_ALREADY_EXISTS",
                message=f"A product with SKU '{sku}' already exists.",
            )

        try:
            product = Product.objects.create(
                sku=sku,
                category=category,
                price=price,
                currency=resolved_currency,
                is_active=is_active,
            )
        except IntegrityError as exc:
            raise ToolHubDomainError(
                "SKU_ALREADY_EXISTS",
                message=f"A product with SKU '{sku}' already exists.",
            ) from exc

        upsert_product_translations(product, translations)
        _open_inventory_position(product)

        product = (
            Product.objects.select_related("category")
            .prefetch_related("translations", "category__translations", "images")
            .get(pk=product.pk)
        )
        record_audit(
            action="PRODUCT_CREATED",
            target_type="PRODUCT",
            target_id=str(product.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values=None,
            new_values=_product_snapshot(product),
            **_audit_meta(request),
        )
        return product


def update_product(
    *,
    actor: Any,
    sku: str,
    category_id: int | None = None,
    price: Decimal | None = None,
    currency: str | None = None,
    is_active: bool | None = None,
    translations: list[dict[str, Any]] | None = None,
    request: Any = None,
) -> Product:
    """API-034: Partially update Product and upsert translations atomically with PRODUCT_UPDATED audit."""
    if translations is not None:
        validate_translation_inputs(translations, require_default_language=False)

    with transaction.atomic():
        # Consistent lock order (Category -> Product) prevents deadlocks with update_category.
        current_cat_id = (
            Product.objects.filter(sku=sku).values_list("category_id", flat=True).first()
        )
        if current_cat_id is None:
            raise ToolHubDomainError("NOT_FOUND", message="Product not found.")

        target_cat_id = category_id if category_id is not None else current_cat_id
        target_category = Category.objects.select_for_update().filter(pk=target_cat_id).first()
        if target_category is None:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message="Category does not exist.",
                details={
                    "field_errors": [
                        {
                            "field": "category_id",
                            "code": "invalid",
                            "message": f"Category {target_cat_id} does not exist.",
                        }
                    ]
                },
            )

        product = Product.objects.select_for_update().filter(sku=sku).first()
        if product is None:
            raise ToolHubDomainError("NOT_FOUND", message="Product not found.")

        previous = _product_snapshot(
            Product.objects.prefetch_related("translations").get(pk=product.pk)
        )

        update_fields: list[str] = []
        if category_id is not None and category_id != product.category_id:
            product.category = target_category
            update_fields.append("category")

        if price is not None and price != product.price:
            product.price = price
            update_fields.append("price")

        if currency is not None and currency != product.currency:
            product.currency = currency
            update_fields.append("currency")

        target_active = product.is_active if is_active is None else is_active
        if target_active and not target_category.is_active:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message="Cannot have an active product in an inactive category.",
                details={
                    "field_errors": [
                        {
                            "field": "category_id",
                            "code": "inactive_category",
                            "message": "Target category is inactive.",
                        }
                    ]
                },
            )
        if is_active is not None and is_active != product.is_active:
            product.is_active = is_active
            update_fields.append("is_active")

        if translations is not None:
            upsert_product_translations(product, translations)

        if target_active:
            default_lang = get_default_language_code()
            if not product.translations.filter(language_id=default_lang).exists():
                raise ToolHubDomainError(
                    "TRANSLATION_REQUIRED",
                    message=f"An active product must have a translation in the default language '{default_lang}'.",
                )

        if update_fields:
            update_fields.append("updated_at")
            product.save(update_fields=update_fields)

        product = (
            Product.objects.select_related("category")
            .prefetch_related("translations", "category__translations", "images")
            .get(pk=product.pk)
        )
        record_audit(
            action="PRODUCT_UPDATED",
            target_type="PRODUCT",
            target_id=str(product.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values=previous,
            new_values=_product_snapshot(product),
            **_audit_meta(request),
        )
        return product
