"""
Strict DRF serializer primitives for ToolHub (WP-01 Security Requirement).

All request serializers across the nine Django apps MUST inherit from
``StrictSerializer`` or ``StrictModelSerializer`` (or include
``StrictFieldsMixin``) so that unknown input fields are rejected globally
with ``400 VALIDATION_ERROR`` instead of being silently ignored by DRF.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from rest_framework import serializers
from rest_framework.exceptions import ErrorDetail

if TYPE_CHECKING:
    _SerializerBase = serializers.Serializer[Any]
else:
    _SerializerBase = object


class StrictFieldsMixin(_SerializerBase):
    """
    Reject any input key not declared in ``self.fields`` before standard
    DRF field validation runs.

    - Supports both ``Serializer`` and ``ModelSerializer``.
    - Supports ``partial=True`` updates (subset of known fields allowed;
      unknown fields still rejected).
    - Non-mapping payloads (e.g., list, string, int, None) are delegated
      safely to DRF's default validation without raising unexpected errors.
    """

    def to_internal_value(self, data: Any) -> Any:
        if isinstance(data, Mapping):
            allowed_keys = set(self.fields.keys())
            unknown_keys = sorted(str(key) for key in data.keys() if key not in allowed_keys)
            if unknown_keys:
                raise serializers.ValidationError(
                    {
                        key: [ErrorDetail("Unknown field.", code="unknown_field")]
                        for key in unknown_keys
                    }
                )
        return super().to_internal_value(data)


class StrictSerializer(StrictFieldsMixin, serializers.Serializer):
    """Base non-model serializer that rejects unknown input fields."""


class StrictModelSerializer(StrictFieldsMixin, serializers.ModelSerializer):
    """Base model serializer that rejects unknown input fields."""
