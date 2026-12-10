"""Inventory mutation services (database-schema.md §3.10–3.11, key-workflows.md).

Transaction ownership:
- open_stock_position, reserve, commit, release, restore participate in the
  caller's transaction (no independent commit).
- adjust owns its own transaction.atomic() block and writes STOCK_ADJUSTED audit
  in the same transaction.

Concurrency:
- Every stock transition locks Inventory rows with select_for_update().order_by("product_id")
  (ascending product_id) to prevent deadlocks and overselling.
"""
from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from django.db import transaction

from apps.inventory.models import Inventory, MovementType, StockMovement
from common.audit import record_audit
from common.exceptions import ToolHubDomainError
from common.middleware import get_client_ip


def _audit_meta(request: Any) -> dict[str, Any]:
    if request is None:
        return {}
    return {
        "ip_address": get_client_ip(request),
        "user_agent": str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        "request_id": getattr(request, "request_id", None),
    }


def _validate_strict_int(value: Any, *, field_name: str, allow_negative: bool = False) -> int:
    """Validate that value is an actual int (explicitly rejecting bool and float)."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message=f"{field_name} must be an integer.",
            details={
                "field_errors": [
                    {"field": field_name, "code": "invalid", "message": "Expected an integer."}
                ]
            },
        )
    if not allow_negative and value <= 0:
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message=f"{field_name} must be a positive integer.",
            details={
                "field_errors": [
                    {"field": field_name, "code": "min_value", "message": "Must be a positive integer."}
                ]
            },
        )
    if allow_negative and value == 0:
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message=f"{field_name} must be non-zero.",
            details={
                "field_errors": [
                    {"field": field_name, "code": "invalid", "message": "Must be a non-zero integer."}
                ]
            },
        )
    return value


def _normalize_lines(lines: Sequence[tuple[int, int]]) -> list[tuple[int, int]]:
    """Aggregate and sort (product_id, quantity) pairs in ascending product_id order."""
    if not lines:
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message="At least one stock line is required.",
        )
    totals: dict[int, int] = {}
    for product_id, qty in lines:
        pid = _validate_strict_int(product_id, field_name="product_id", allow_negative=False)
        valid_qty = _validate_strict_int(qty, field_name="quantity", allow_negative=False)
        totals[pid] = totals.get(pid, 0) + valid_qty
    return sorted(totals.items(), key=lambda item: item[0])


def _lock_positions(product_ids: list[int]) -> dict[int, Inventory]:
    """Lock Inventory rows only (of=('self',)) in ascending product_id order."""
    locked = list(
        Inventory.objects.select_for_update(of=("self",))
        .select_related("product")
        .filter(product_id__in=product_ids)
        .order_by("product_id")
    )
    by_id = {inv.product_id: inv for inv in locked}
    missing = [pid for pid in product_ids if pid not in by_id]
    if missing:
        raise ToolHubDomainError(
            "NOT_FOUND",
            message=f"Inventory position not found for product_id(s): {missing}.",
        )
    return by_id


def open_stock_position(product: Any) -> Inventory:
    """Create initial zero-stock Inventory row inside caller's transaction (WP05/WP06)."""
    return Inventory.objects.create(
        product=product,
        quantity_on_hand=0,
        quantity_reserved=0,
    )


def reserve(
    *,
    sales_order_id: int,
    lines: Sequence[tuple[int, int]],
    performed_by: Any = None,
    reason: str | None = None,
) -> list[StockMovement]:
    """Reserve stock at order placement (participates in caller's transaction)."""
    ordered = _normalize_lines(lines)
    positions = _lock_positions([pid for pid, _ in ordered])
    movements: list[StockMovement] = []

    for product_id, qty in ordered:
        inv = positions[product_id]
        available = inv.available_quantity
        if available < qty:
            raise ToolHubDomainError(
                "INSUFFICIENT_STOCK",
                message="Insufficient available stock.",
                details={
                    "sku": inv.product.sku,
                    "requested": qty,
                    "available": available,
                },
            )
        inv.quantity_reserved += qty
        inv.save(update_fields=["quantity_reserved", "updated_at"])
        movements.append(
            StockMovement.objects.create(
                product_id=product_id,
                sales_order_id=sales_order_id,
                movement_type=MovementType.ORDER_RESERVATION,
                quantity_delta=0,
                reserved_delta=qty,
                quantity_on_hand_after=inv.quantity_on_hand,
                quantity_reserved_after=inv.quantity_reserved,
                performed_by=performed_by,
                reason=reason,
            )
        )
    return movements


def commit(
    *,
    sales_order_id: int,
    lines: Sequence[tuple[int, int]],
    performed_by: Any = None,
    reason: str | None = None,
) -> list[StockMovement]:
    """Deduct on-hand and reserved stock at order confirmation (caller's transaction)."""
    ordered = _normalize_lines(lines)
    positions = _lock_positions([pid for pid, _ in ordered])
    movements: list[StockMovement] = []

    for product_id, qty in ordered:
        inv = positions[product_id]
        if inv.quantity_on_hand < qty or inv.quantity_reserved < qty:
            raise ToolHubDomainError(
                "INSUFFICIENT_STOCK",
                message="Insufficient reserved or on-hand stock to commit order.",
                details={
                    "sku": inv.product.sku,
                    "requested": qty,
                    "available": inv.available_quantity,
                },
            )
        inv.quantity_on_hand -= qty
        inv.quantity_reserved -= qty
        inv.save(update_fields=["quantity_on_hand", "quantity_reserved", "updated_at"])
        movements.append(
            StockMovement.objects.create(
                product_id=product_id,
                sales_order_id=sales_order_id,
                movement_type=MovementType.ORDER_CONFIRMATION,
                quantity_delta=-qty,
                reserved_delta=-qty,
                quantity_on_hand_after=inv.quantity_on_hand,
                quantity_reserved_after=inv.quantity_reserved,
                performed_by=performed_by,
                reason=reason,
            )
        )
    return movements


def release(
    *,
    sales_order_id: int,
    lines: Sequence[tuple[int, int]],
    performed_by: Any = None,
    reason: str | None = None,
) -> list[StockMovement]:
    """Release reserved stock on pending-order rejection, cancellation, or expiry (caller's tx)."""
    ordered = _normalize_lines(lines)
    positions = _lock_positions([pid for pid, _ in ordered])
    movements: list[StockMovement] = []

    for product_id, qty in ordered:
        inv = positions[product_id]
        if inv.quantity_reserved < qty:
            raise ToolHubDomainError(
                "INSUFFICIENT_STOCK",
                message="Cannot release more stock than is currently reserved.",
                details={
                    "sku": inv.product.sku,
                    "requested": qty,
                    "reserved": inv.quantity_reserved,
                },
            )
        inv.quantity_reserved -= qty
        inv.save(update_fields=["quantity_reserved", "updated_at"])
        movements.append(
            StockMovement.objects.create(
                product_id=product_id,
                sales_order_id=sales_order_id,
                movement_type=MovementType.ORDER_RESERVATION_RELEASE,
                quantity_delta=0,
                reserved_delta=-qty,
                quantity_on_hand_after=inv.quantity_on_hand,
                quantity_reserved_after=inv.quantity_reserved,
                performed_by=performed_by,
                reason=reason,
            )
        )
    return movements


def restore(
    *,
    sales_order_id: int,
    lines: Sequence[tuple[int, int]],
    performed_by: Any = None,
    reason: str | None = None,
) -> list[StockMovement]:
    """Restore on-hand stock when a confirmed order is cancelled (caller's transaction)."""
    ordered = _normalize_lines(lines)
    positions = _lock_positions([pid for pid, _ in ordered])
    movements: list[StockMovement] = []

    for product_id, qty in ordered:
        inv = positions[product_id]
        inv.quantity_on_hand += qty
        inv.save(update_fields=["quantity_on_hand", "updated_at"])
        movements.append(
            StockMovement.objects.create(
                product_id=product_id,
                sales_order_id=sales_order_id,
                movement_type=MovementType.ORDER_CANCELLATION,
                quantity_delta=qty,
                reserved_delta=0,
                quantity_on_hand_after=inv.quantity_on_hand,
                quantity_reserved_after=inv.quantity_reserved,
                performed_by=performed_by,
                reason=reason,
            )
        )
    return movements


def adjust(
    *,
    actor: Any,
    sku: str,
    quantity_delta: int,
    reason: str,
    request: Any = None,
) -> StockMovement:
    """API-040: Manual admin stock adjustment (atomic with STOCK_ADJUSTED audit)."""
    quantity_delta = _validate_strict_int(
        quantity_delta, field_name="quantity_delta", allow_negative=True
    )
    cleaned_reason = (reason or "").strip() if isinstance(reason, str) else ""
    if not cleaned_reason:
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message="reason is required.",
            details={
                "field_errors": [
                    {
                        "field": "reason",
                        "code": "blank",
                        "message": "This field may not be blank.",
                    }
                ]
            },
        )

    with transaction.atomic():
        inv = (
            Inventory.objects.select_for_update(of=("self",))
            .select_related("product")
            .filter(product__sku=sku)
            .first()
        )
        if inv is None:
            raise ToolHubDomainError("NOT_FOUND", message="Inventory position not found.")

        previous_on_hand = inv.quantity_on_hand
        new_on_hand = previous_on_hand + quantity_delta
        if new_on_hand < 0 or new_on_hand < inv.quantity_reserved:
            raise ToolHubDomainError(
                "INSUFFICIENT_STOCK",
                message="Adjustment would reduce stock below zero or below reserved quantity.",
                details={
                    "sku": inv.product.sku,
                    "requested_delta": quantity_delta,
                    "available": inv.available_quantity,
                },
            )

        inv.quantity_on_hand = new_on_hand
        inv.save(update_fields=["quantity_on_hand", "updated_at"])

        movement = StockMovement.objects.create(
            product=inv.product,
            sales_order_id=None,
            movement_type=MovementType.ADMIN_ADJUSTMENT,
            quantity_delta=quantity_delta,
            reserved_delta=0,
            quantity_on_hand_after=inv.quantity_on_hand,
            quantity_reserved_after=inv.quantity_reserved,
            performed_by=actor,
            reason=cleaned_reason,
        )

        # Authoritative Audit Action Register specifies STOCK_ADJUSTED for API-040.
        record_audit(
            action="STOCK_ADJUSTED",
            target_type="INVENTORY",
            target_id=str(inv.pk),
            target_label=inv.product.sku,
            actor_account=actor,
            outcome="SUCCESS",
            reason=cleaned_reason,
            previous_values={"quantity_on_hand": previous_on_hand},
            new_values={"quantity_on_hand": inv.quantity_on_hand},
            **_audit_meta(request),
        )
        return movement
