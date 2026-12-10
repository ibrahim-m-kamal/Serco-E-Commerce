"""Localization models (docs/database/database-schema.md §3.4, §3.6, §3.8)."""
from __future__ import annotations

from typing import TYPE_CHECKING

from django.contrib.postgres.indexes import GinIndex
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import Q

from common.models import TimestampedModel


class Language(TimestampedModel):
    """Supported application languages.

    `store_setting.default_language_code` is the single source of truth for
    translation fallback; `language.is_default` mirrors it under `uq_language_default`.
    """

    code = models.CharField(max_length=5, primary_key=True)
    name = models.CharField(max_length=50)
    is_default = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)

    class Meta:
        db_table = "language"
        constraints = [
            models.UniqueConstraint(
                fields=["is_default"],
                condition=Q(is_default=True),
                name="uq_language_default",
            ),
        ]

    def clean(self):
        super().clean()
        if self.is_default and not self.is_active:
            raise ValidationError("The default language must be active.")

    def __str__(self) -> str:
        return f"{self.code} ({self.name})"


class CategoryTranslation(TimestampedModel):
    """One row per category per language, holding translated name and description."""

    category = models.ForeignKey(
        "products.Category",
        on_delete=models.CASCADE,
        related_name="translations",
    )
    language = models.ForeignKey(
        Language,
        to_field="code",
        db_column="language_code",
        on_delete=models.RESTRICT,
        related_name="category_translations",
    )
    name = models.CharField(max_length=150)
    description = models.TextField(null=True, blank=True)

    if TYPE_CHECKING:
        category_id: int
        language_id: str

    class Meta:
        db_table = "category_translation"
        constraints = [
            models.UniqueConstraint(
                fields=["category", "language"],
                name="uq_category_translation",
            ),
        ]
        indexes = [
            models.Index(
                fields=["language", "name"],
                name="ix_category_translation_language",
            ),
        ]

    def __str__(self) -> str:
        return f"CategoryTranslation<{self.category_id}:{self.language_id}>"


class ProductTranslation(TimestampedModel):
    """One row per product per language, holding translated name and description."""

    product = models.ForeignKey(
        "products.Product",
        on_delete=models.CASCADE,
        related_name="translations",
    )
    language = models.ForeignKey(
        Language,
        to_field="code",
        db_column="language_code",
        on_delete=models.RESTRICT,
        related_name="product_translations",
    )
    name = models.CharField(max_length=200)
    description = models.TextField(null=True, blank=True)

    if TYPE_CHECKING:
        product_id: int
        language_id: str

    class Meta:
        db_table = "product_translation"
        constraints = [
            models.UniqueConstraint(
                fields=["product", "language"],
                name="uq_product_translation",
            ),
        ]
        indexes = [
            models.Index(
                fields=["language", "name"],
                name="ix_product_translation_language",
            ),
            GinIndex(
                fields=["name"],
                opclasses=["gin_trgm_ops"],
                name="ix_product_translation_name_trgm",
            ),
            GinIndex(
                fields=["description"],
                opclasses=["gin_trgm_ops"],
                name="ix_product_translation_description_trgm",
            ),
        ]

    def __str__(self) -> str:
        return f"ProductTranslation<{self.product_id}:{self.language_id}>"
