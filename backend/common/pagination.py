"""Pagination classes per AD-19 (docs/api/api-contract-specification.md §3.4)."""
from rest_framework.pagination import CursorPagination, PageNumberPagination


class DefaultPagination(PageNumberPagination):
    """Page-number pagination for admin screens (default 20, max 100)."""

    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100


class CatalogCursorPagination(CursorPagination):
    """Cursor pagination for storefront catalog lists (ordered by `id`)."""

    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100
    ordering = "id"


class OrderCursorPagination(CursorPagination):
    """Cursor pagination for customer order lists (ordered by `(placed_at, id)`)."""

    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100
    ordering = ("-placed_at", "-id")


class QuotationCursorPagination(CursorPagination):
    """Cursor pagination for customer quotation lists (ordered by `(submitted_at, id)`)."""

    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100
    ordering = ("-submitted_at", "-id")


class AuditLogCursorPagination(CursorPagination):
    """Cursor pagination for audit trail queries (newest first)."""

    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100
    ordering = ("-created_at", "-id")
