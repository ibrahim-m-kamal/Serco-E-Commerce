"""Catalog serializers for categories (DM-27, DM-29) and products/images (DM-30..DM-36)."""
from __future__ import annotations

import re
from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from django.conf import settings
from django.core.files.storage import default_storage
from rest_framework import serializers

from apps.localization.serializers import TranslationInputSerializer
from apps.products.models import Category, Product, ProductImage
from apps.products.selectors import get_available_quantity
from common.localization import get_default_language_code, resolve_translation
from common.serializers import StrictFieldsMixin

CURRENCY_RE = re.compile(r"^[A-Z]{3}$")
SHORT_DESCRIPTION_MAX_LEN = 200


class CategoryTranslationInputSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-28 TranslationInput scoped to CategoryTranslation (name max 150)."""

    language_code = serializers.CharField(max_length=5, required=True)
    name = serializers.CharField(max_length=150, required=True, allow_blank=False)
    description = serializers.CharField(required=False, allow_null=True, allow_blank=True, default=None)


class CategorySerializer(serializers.ModelSerializer):
    """DM-27 Category with server-resolved language name and description."""

    name = serializers.SerializerMethodField()
    description = serializers.SerializerMethodField()

    class Meta:
        model = Category
        fields = ("id", "name", "description", "is_active")
        read_only_fields = fields

    def _get_resolved(self, obj: Category) -> Any:
        lang = self.context.get("lang") or get_default_language_code()
        default_lang = self.context.get("default_lang") or get_default_language_code()
        row, _ = resolve_translation(obj.translations.all(), lang, default_lang=default_lang)
        return row

    def get_name(self, obj: Category) -> str:
        row = self._get_resolved(obj)
        return row.name if row is not None else ""

    def get_description(self, obj: Category) -> str | None:
        row = self._get_resolved(obj)
        return row.description if row is not None else None


class CategoryCreateRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-29 CategoryWriteRequest for POST /api/v1/categories/."""

    translations = CategoryTranslationInputSerializer(many=True, required=True, allow_empty=False)
    is_active = serializers.BooleanField(required=False, default=True)


class CategoryUpdateRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-29 CategoryWriteRequest (partial) for PATCH /api/v1/categories/{id}/."""

    translations = CategoryTranslationInputSerializer(many=True, required=False, allow_empty=False)
    is_active = serializers.BooleanField(required=False)


class ProductImageSerializer(serializers.ModelSerializer):
    """DM-32 ProductImage."""

    url = serializers.SerializerMethodField()

    class Meta:
        model = ProductImage
        fields = ("id", "url", "alt_text", "is_primary", "display_order")
        read_only_fields = fields

    def get_url(self, obj: ProductImage) -> str:
        if not obj.image:
            return ""
        try:
            url = default_storage.url(obj.image)
        except Exception:
            media_url = getattr(settings, "MEDIA_URL", "/media/")
            url = f"{media_url.rstrip('/')}/{obj.image.lstrip('/')}"
        request = self.context.get("request")
        if request is not None and url.startswith("/"):
            return request.build_absolute_uri(url)
        return url


def _resolve_product_translation(product: Product, context: Mapping[str, Any]) -> Any:
    lang = context.get("lang") or get_default_language_code()
    default_lang = context.get("default_lang") or get_default_language_code()
    row, _ = resolve_translation(product.translations.all(), lang, default_lang=default_lang)
    return row


def _resolve_category_brief(product: Product, context: Mapping[str, Any]) -> dict[str, Any]:
    lang = context.get("lang") or get_default_language_code()
    default_lang = context.get("default_lang") or get_default_language_code()
    row, _ = resolve_translation(product.category.translations.all(), lang, default_lang=default_lang)
    return {
        "id": product.category_id,
        "name": row.name if row is not None else "",
    }


def _primary_image_data(product: Product, context: Mapping[str, Any]) -> dict[str, Any] | None:
    images = list(product.images.all())
    for img in images:
        if img.is_primary:
            return ProductImageSerializer(img, context=context).data
    return None


class ProductSummarySerializer(serializers.ModelSerializer):
    """DM-30 ProductSummary with strict role-based field omission (RB-11, NFR-AA-15)."""

    name = serializers.SerializerMethodField()
    short_description = serializers.SerializerMethodField()
    category = serializers.SerializerMethodField()
    primary_image = serializers.SerializerMethodField()
    availability = serializers.SerializerMethodField()
    price = serializers.DecimalField(max_digits=12, decimal_places=2, coerce_to_string=True)
    available_quantity = serializers.SerializerMethodField()

    class Meta:
        model = Product
        fields = (
            "id",
            "sku",
            "name",
            "short_description",
            "category",
            "primary_image",
            "availability",
            "price",
            "currency",
            "available_quantity",
            "is_active",
        )
        read_only_fields = fields

    def get_name(self, obj: Product) -> str:
        row = _resolve_product_translation(obj, self.context)
        return row.name if row is not None else ""

    def get_short_description(self, obj: Product) -> str | None:
        row = _resolve_product_translation(obj, self.context)
        if row is None or row.description is None:
            return None
        if len(row.description) <= SHORT_DESCRIPTION_MAX_LEN:
            return row.description
        return row.description[:SHORT_DESCRIPTION_MAX_LEN]

    def get_category(self, obj: Product) -> dict[str, Any]:
        return _resolve_category_brief(obj, self.context)

    def get_primary_image(self, obj: Product) -> dict[str, Any] | None:
        return _primary_image_data(obj, self.context)

    def get_availability(self, obj: Product) -> str:
        return "IN_STOCK" if get_available_quantity(obj) > 0 else "OUT_OF_STOCK"

    def get_available_quantity(self, obj: Product) -> int:
        return get_available_quantity(obj)

    def to_representation(self, instance: Product) -> dict[str, Any]:
        data = super().to_representation(instance)
        actor_role = self.context.get("actor_role", "GUEST")
        if actor_role == "GUEST":
            data.pop("price", None)
            data.pop("currency", None)
            data.pop("available_quantity", None)
            data.pop("is_active", None)
        elif actor_role != "ADMIN":
            data.pop("is_active", None)
        return data


class ProductDetailSerializer(ProductSummarySerializer):
    """DM-31 ProductDetail: DM-30 plus description, images, and admin-only fields."""

    description = serializers.SerializerMethodField()
    images = serializers.SerializerMethodField()
    translations = serializers.SerializerMethodField()

    class Meta:
        model = Product
        fields = (
            "id",
            "sku",
            "name",
            "short_description",
            "category",
            "primary_image",
            "availability",
            "price",
            "currency",
            "available_quantity",
            "is_active",
            "description",
            "images",
            "translations",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields

    def get_description(self, obj: Product) -> str | None:
        row = _resolve_product_translation(obj, self.context)
        return row.description if row is not None else None

    def get_images(self, obj: Product) -> Any:
        imgs = sorted(obj.images.all(), key=lambda i: (not i.is_primary, i.display_order, i.pk))
        return ProductImageSerializer(imgs, many=True, context=self.context).data

    def get_translations(self, obj: Product) -> list[dict[str, Any]]:
        rows = sorted(obj.translations.all(), key=lambda t: t.language_id)
        return [
            {
                "language_code": t.language_id,
                "name": t.name,
                "description": t.description,
            }
            for t in rows
        ]

    def to_representation(self, instance: Product) -> dict[str, Any]:
        data = super().to_representation(instance)
        actor_role = self.context.get("actor_role", "GUEST")
        if actor_role != "ADMIN":
            data.pop("translations", None)
            data.pop("created_at", None)
            data.pop("updated_at", None)
        return data


class ProductCreateRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-33 ProductCreateRequest for POST /api/v1/products/."""

    sku = serializers.CharField(max_length=64, required=True, allow_blank=False)
    category_id = serializers.IntegerField(required=True, min_value=1)
    price = serializers.DecimalField(
        max_digits=12, decimal_places=2, required=True, min_value=Decimal("0.00")
    )
    currency = serializers.CharField(max_length=3, required=False)
    is_active = serializers.BooleanField(required=False, default=True)
    translations = TranslationInputSerializer(many=True, required=True, allow_empty=False)

    def validate_sku(self, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise serializers.ValidationError("SKU cannot be blank.")
        return cleaned

    def validate_currency(self, value: str) -> str:
        if not CURRENCY_RE.match(value):
            raise serializers.ValidationError("Currency must be a 3-letter uppercase ISO code.")
        return value


class ProductUpdateRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-34 ProductUpdateRequest for PATCH /api/v1/products/{sku}/ (sku is immutable)."""

    category_id = serializers.IntegerField(required=False, min_value=1)
    price = serializers.DecimalField(
        max_digits=12, decimal_places=2, required=False, min_value=Decimal("0.00")
    )
    currency = serializers.CharField(max_length=3, required=False)
    is_active = serializers.BooleanField(required=False)
    translations = TranslationInputSerializer(many=True, required=False, allow_empty=False)

    def validate_currency(self, value: str) -> str:
        if not CURRENCY_RE.match(value):
            raise serializers.ValidationError("Currency must be a 3-letter uppercase ISO code.")
        return value



class ImageUpdateRequestSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-36 ImageUpdateRequest for PATCH /api/v1/products/{sku}/images/{id}/."""

    alt_text = serializers.CharField(max_length=200, required=False, allow_null=True, allow_blank=True)
    is_primary = serializers.BooleanField(required=False)
    display_order = serializers.IntegerField(required=False, min_value=0, max_value=32767)
