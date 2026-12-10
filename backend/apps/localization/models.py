"""Localization models (docs/database/database-schema.md §3.4)."""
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
