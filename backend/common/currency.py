"""Authoritative project currency policy (WP-F05-5 Task 4.6).

- All newly created Products and new business/financial transactions use USD.
- Historical EGP records remain valid and unchanged; never silently reinterpret
  EGP numeric amounts as USD or mix currencies in a single transaction.
"""
from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from common.exceptions import ToolHubDomainError

DEFAULT_CURRENCY = "USD"
SUPPORTED_HISTORICAL_CURRENCIES = frozenset({"USD", "EGP"})


def require_usd_currency(currency: str | None, *, context: str) -> str:
    """Return 'USD' for new records, rejecting any non-USD client-supplied currency."""
    if currency is None or not currency.strip():
        return DEFAULT_CURRENCY
    normalized = currency.strip().upper()
    if normalized != DEFAULT_CURRENCY:
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message=f"Only {DEFAULT_CURRENCY} currency is supported for {context}.",
        )
    return DEFAULT_CURRENCY


def ensure_products_usd(products: Iterable[Any], *, context: str) -> None:
    """Ensure every referenced Product is priced in USD before computing totals."""
    non_usd_skus: list[str] = []
    for product in products:
        prod_currency = str(getattr(product, "currency", "") or "").strip().upper()
        if prod_currency != DEFAULT_CURRENCY:
            non_usd_skus.append(str(getattr(product, "sku", getattr(product, "pk", "unknown"))))
    if non_usd_skus:
        skus_display = ", ".join(non_usd_skus)
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message=(
                f"Cannot include non-{DEFAULT_CURRENCY} product(s) ({skus_display}) in {context}. "
                f"All items must be priced in {DEFAULT_CURRENCY}."
            ),
        )
