"""Pagination classes per AD-19 (docs/api/api-contract-specification.md §3.4)."""
from rest_framework.pagination import CursorPagination, PageNumberPagination


class DefaultPagination(PageNumberPagination):
    """Page-number pagination for admin screens (default 20, max 100)."""

    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100


class CatalogCursorPagination(CursorPagination):
    """Cursor pagination for storefront and customer lists (default 20, max 100)."""

    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100
    ordering = "-created_at"
