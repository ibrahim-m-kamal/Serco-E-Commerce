"""Localization API views: API-026 GET /api/v1/languages/."""
from __future__ import annotations

from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.localization.models import Language
from apps.localization.serializers import LanguageSerializer


class LanguageListView(APIView):
    """API-026: List active supported languages, default language first. Cacheable."""

    authentication_classes = []
    permission_classes = [AllowAny]

    def get(self, request) -> Response:
        languages = Language.objects.filter(is_active=True).order_by("-is_default", "code")
        serializer = LanguageSerializer(languages, many=True)
        response = Response(serializer.data, status=200)
        response["Cache-Control"] = "public, max-age=300"
        return response
