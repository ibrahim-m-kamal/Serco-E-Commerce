"""Pagination classes per AD-19 (docs/api/api-contract-specification.md §3.4)."""
import binascii
import re
from base64 import b64decode, b64encode
from urllib import parse

from django.utils.dateparse import parse_datetime
from rest_framework.pagination import Cursor, CursorPagination, PageNumberPagination, _positive_int
from rest_framework.utils.urls import replace_query_param

from common.exceptions import ToolHubDomainError

# PostgreSQL BigAutoField (bigint / bigserial) positive primary-key bounds.
MIN_BIGAUTO_ID = 1
MAX_BIGAUTO_ID = 9223372036854775807
_POSITIVE_INT_RE = re.compile(r"^[1-9]\d*$")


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
    """Cursor pagination for customer order lists with dynamic ordering bound to the cursor.

    DRF's stock CursorPagination unconditionally overwrites queryset.order_by() with a static
    class-level `ordering` and does not encode the ordering into the cursor token. This subclass:
    - Accepts a validated ordering tuple per request (e.g. `("-placed_at", "-id")`, `("placed_at", "id")`,
      `("-id",)`, `("id",)`).
    - Binds `ord` into the base64 cursor payload and rejects missing/mismatched/malformed cursors
      with a controlled 400 VALIDATION_ERROR instead of silently applying a wrong cursor or raising 500.
    """

    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100
    ordering = ("-placed_at", "-id")

    def __init__(self, ordering: tuple[str, ...] | None = None):
        super().__init__()
        if ordering is not None:
            self.ordering = tuple(ordering)

    def _ordering_token(self) -> str:
        if isinstance(self.ordering, str):
            return self.ordering
        return ",".join(self.ordering)

    def encode_cursor(self, cursor):
        tokens = {"ord": self._ordering_token()}
        if cursor.offset != 0:
            tokens["o"] = str(cursor.offset)
        if cursor.reverse:
            tokens["r"] = "1"
        if cursor.position is not None:
            tokens["p"] = cursor.position

        querystring = parse.urlencode(tokens, doseq=True)
        encoded = b64encode(querystring.encode("ascii")).decode("ascii")
        return replace_query_param(self.base_url, self.cursor_query_param, encoded)

    def decode_cursor(self, request):
        encoded = request.query_params.get(self.cursor_query_param)
        if encoded is None:
            return None

        try:
            querystring = b64decode(encoded.encode("ascii"), validate=True).decode("ascii")
            tokens = parse.parse_qs(querystring, keep_blank_values=True)

            cursor_ord = tokens.get("ord", [None])[0]
            if cursor_ord != self._ordering_token():
                raise ToolHubDomainError(
                    "VALIDATION_ERROR",
                    message="Pagination cursor does not match the requested ordering.",
                )

            offset_raw = tokens.get("o", ["0"])[0]
            offset = _positive_int(offset_raw, cutoff=self.offset_cutoff)

            reverse_raw = tokens.get("r", ["0"])[0]
            if reverse_raw not in ("0", "1"):
                raise ValueError("Invalid reverse flag")
            reverse = bool(int(reverse_raw))

            position = tokens.get("p", [None])[0]
            if position is not None:
                primary_field = (
                    self.ordering.lstrip("-")
                    if isinstance(self.ordering, str)
                    else self.ordering[0].lstrip("-")
                )
                if primary_field == "id":
                    if not _POSITIVE_INT_RE.fullmatch(position):
                        raise ValueError("Invalid integer cursor position")
                    parsed_id = int(position)
                    if parsed_id < MIN_BIGAUTO_ID or parsed_id > MAX_BIGAUTO_ID:
                        raise ValueError("Integer cursor position out of BigAutoField range")
                elif primary_field == "placed_at":
                    if parse_datetime(position) is None:
                        raise ValueError("Invalid datetime cursor position")
        except ToolHubDomainError:
            raise
        except (binascii.Error, UnicodeError, TypeError, ValueError) as exc:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message="Invalid pagination cursor.",
            ) from exc

        return Cursor(offset=offset, reverse=reverse, position=position)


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
