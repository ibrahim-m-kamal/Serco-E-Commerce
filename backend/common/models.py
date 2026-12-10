"""Shared abstract base models (no database tables)."""
from django.db import models


class TimestampedModel(models.Model):
    """Abstract base carrying UTC created_at and updated_at timestamps."""

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True
