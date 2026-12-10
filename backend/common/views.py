"""Shared infrastructure views."""
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView


class HealthView(APIView):
    """API-084: GET /api/v1/health/ liveness probe (DM-81, no auth, no secrets)."""

    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        return Response({"status": "ok"})
