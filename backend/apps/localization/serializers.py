"""Localization serializers: DM-26 Language and DM-28 TranslationInput."""
from __future__ import annotations

from rest_framework import serializers

from apps.localization.models import Language
from common.serializers import StrictFieldsMixin


class LanguageSerializer(serializers.ModelSerializer):
    """DM-26 Language."""

    class Meta:
        model = Language
        fields = ("code", "name", "is_default", "is_active")
        read_only_fields = fields


class TranslationInputSerializer(StrictFieldsMixin, serializers.Serializer):
    """DM-28 TranslationInput."""

    language_code = serializers.CharField(max_length=5, required=True)
    name = serializers.CharField(max_length=200, required=True, allow_blank=False)
    description = serializers.CharField(required=False, allow_null=True, allow_blank=True, default=None)
