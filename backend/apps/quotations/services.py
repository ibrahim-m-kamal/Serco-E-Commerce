"""Quotations / RFQ services: create_rfq, respond, convert, cancel, reject, expire_lapsed.

RB-05: Zero imports, reads, or writes to `apps.inventory` inside `apps.quotations`.
"""
from __future__ import annotations

from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from django.db import connection, transaction
from django.utils import timezone

from apps.accounts.models import ApprovalStatus, CustomerType
from apps.orders.models import SalesOrder
from apps.orders.selectors import get_order_by_number
from apps.orders.services import place_order_from_quotation
from apps.products.models import Product
from apps.quotations.models import Quotation, QuotationItem, QuotationStatus
from apps.quotations.selectors import get_quotation_by_number
from apps.store_settings.selectors import current as get_current_settings
from common.audit import record_audit
from common.currency import DEFAULT_CURRENCY, ensure_products_usd
from common.exceptions import ToolHubDomainError
from common.middleware import get_client_ip

TWO_PLACES = Decimal("0.01")


def _q2(val: Decimal) -> Decimal:
    return val.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def _audit_meta(request: Any) -> dict[str, Any]:
    if request is None:
        return {}
    return {
        "ip_address": get_client_ip(request),
        "user_agent": str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        "request_id": getattr(request, "request_id", None),
    }


def _next_quotation_number(now: Any) -> str:
    with connection.cursor() as cursor:
        cursor.execute("SELECT nextval('quotation_number_seq')")
        row = cursor.fetchone()
    seq = int(row[0]) if row else 1
    return f"TH-RFQ-{now.year}-{seq:06d}"


def enforce_approved_business_customer(profile: Any) -> None:
    """AQ-03: Enforce BOTH customer_type == BUSINESS and approval_status == APPROVED."""
    if profile.customer_type != CustomerType.BUSINESS:
        raise ToolHubDomainError(
            "BUSINESS_NOT_APPROVED",
            message="Quotations are available only to Business accounts (customer_type is not BUSINESS).",
        )
    if profile.approval_status != ApprovalStatus.APPROVED:
        raise ToolHubDomainError(
            "BUSINESS_NOT_APPROVED",
            message=f"Business account approval_status must be APPROVED (current: {profile.approval_status}).",
        )


def _extract_product_names(product: Any) -> tuple[str, str]:
    by_lang = {t.language_id: t.name for t in product.translations.all()}
    name_en = by_lang.get("en") or by_lang.get("ar") or product.sku
    name_ar = by_lang.get("ar") or name_en
    return name_en, name_ar


def create_rfq(
    *,
    profile: Any,
    lines: list[dict[str, Any]],
    customer_note: str | None = None,
    request: Any = None,
) -> Quotation:
    """API-054: Submit a new bulk RFQ (touches zero inventory)."""
    enforce_approved_business_customer(profile)

    seen_skus: set[str] = set()
    for line in lines:
        sku = line["sku"]
        if sku in seen_skus:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message=f"Duplicate SKU '{sku}' in quotation request.",
            )
        seen_skus.add(sku)

    with transaction.atomic():
        products_by_sku = {
            p.sku: p
            for p in Product.objects.prefetch_related("translations").filter(sku__in=seen_skus)
        }
        missing = [sku for sku in seen_skus if sku not in products_by_sku]
        if missing:
            raise ToolHubDomainError("NOT_FOUND", message=f"Product SKU(s) not found: {', '.join(missing)}.")

        ensure_products_usd(products_by_sku.values(), context="quotation request")
        now = timezone.now()
        quotation = Quotation.objects.create(
            quotation_number=_next_quotation_number(now),
            customer=profile,
            status=QuotationStatus.SUBMITTED,
            customer_note=customer_note,
            currency=DEFAULT_CURRENCY,
            submitted_at=now,
        )

        for line in lines:
            prod = products_by_sku[line["sku"]]
            name_en, name_ar = _extract_product_names(prod)
            QuotationItem.objects.create(
                quotation=quotation,
                product=prod,
                sku_snapshot=prod.sku,
                name_en_snapshot=name_en,
                name_ar_snapshot=name_ar,
                requested_quantity=line["requested_quantity"],
            )

        record_audit(
            action="QUOTATION_SUBMITTED",
            target_type="QUOTATION",
            target_id=str(quotation.pk),
            actor_account=profile.account,
            outcome="SUCCESS",
            previous_values=None,
            new_values={
                "quotation_number": quotation.quotation_number,
                "status": quotation.status,
                "line_count": len(lines),
            },
            **_audit_meta(request),
        )

    loaded = get_quotation_by_number(quotation_number=quotation.quotation_number)
    assert loaded is not None
    return loaded


def respond(
    *,
    quotation_number: str,
    actor: Any,
    lines: list[dict[str, Any]],
    valid_until: date,
    admin_note: str | None = None,
    request: Any = None,
) -> Quotation:
    """API-057: Admin prices every requested line, snapshots store VAT rate, sets QUOTED."""
    today = timezone.localdate()
    if valid_until < today:
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message="valid_until must be today or a future date.",
        )

    price_by_sku: dict[str, Decimal] = {}
    for entry in lines:
        sku = entry["sku"]
        if sku in price_by_sku:
            raise ToolHubDomainError("VALIDATION_ERROR", message=f"Duplicate SKU '{sku}' in response.")
        price_by_sku[sku] = _q2(Decimal(entry["quoted_unit_price"]))

    with transaction.atomic():
        quotation = (
            Quotation.objects.select_for_update()
            .filter(quotation_number=quotation_number)
            .first()
        )
        if quotation is None:
            raise ToolHubDomainError("NOT_FOUND", message="Quotation not found.")

        if quotation.status not in (QuotationStatus.SUBMITTED, QuotationStatus.UNDER_REVIEW):
            raise ToolHubDomainError(
                "QUOTATION_STATE_CONFLICT",
                message="Only SUBMITTED or UNDER_REVIEW quotations can be responded to.",
            )

        q_items = list(quotation.items.all().order_by("id"))
        expected_skus = {item.sku_snapshot for item in q_items}
        if set(price_by_sku.keys()) != expected_skus:
            raise ToolHubDomainError(
                "VALIDATION_ERROR",
                message="Every requested line SKU must be priced exactly once.",
            )

        store = get_current_settings()
        vat_rate = Decimal(store.vat_rate)
        subtotal = Decimal("0.00")
        vat_amount = Decimal("0.00")

        for item in q_items:
            unit_price = price_by_sku[item.sku_snapshot]
            line_sub = _q2(unit_price * item.requested_quantity)
            line_vat = _q2(line_sub * vat_rate)
            item.quoted_unit_price = unit_price
            item.quoted_line_total = line_sub
            item.save(update_fields=["quoted_unit_price", "quoted_line_total", "updated_at"])
            subtotal += line_sub
            vat_amount += line_vat

        subtotal = _q2(subtotal)
        vat_amount = _q2(vat_amount)
        total = _q2(subtotal + vat_amount)

        previous_status = quotation.status
        quotation.status = QuotationStatus.QUOTED
        quotation.vat_rate = vat_rate
        quotation.quoted_subtotal = subtotal
        quotation.quoted_vat_amount = vat_amount
        quotation.quoted_total = total
        quotation.valid_until = valid_until
        quotation.admin_note = admin_note
        quotation.responded_by = actor
        quotation.responded_at = timezone.now()
        quotation.save(
            update_fields=[
                "status",
                "vat_rate",
                "quoted_subtotal",
                "quoted_vat_amount",
                "quoted_total",
                "valid_until",
                "admin_note",
                "responded_by",
                "responded_at",
                "updated_at",
            ]
        )

        record_audit(
            action="QUOTATION_RESPONDED",
            target_type="QUOTATION",
            target_id=str(quotation.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values={"status": previous_status},
            new_values={
                "status": quotation.status,
                "quotation_number": quotation.quotation_number,
                "quoted_total": str(quotation.quoted_total),
                "valid_until": str(quotation.valid_until),
            },
            **_audit_meta(request),
        )

    loaded = get_quotation_by_number(quotation_number=quotation.quotation_number)
    assert loaded is not None
    return loaded


def convert(
    *,
    quotation_number: str,
    profile: Any,
    request: Any = None,
) -> SalesOrder:
    """API-058: Convert QUOTED RFQ into a PENDING_REVIEW SalesOrder (one-time, atomic)."""
    enforce_approved_business_customer(profile)
    today = timezone.localdate()

    # Check lazy expiry first in a small independent transaction so EXPIRED persists
    expired_flag = False
    order_num = ""
    with transaction.atomic():
        quotation = (
            Quotation.objects.select_for_update()
            .filter(quotation_number=quotation_number, customer=profile)
            .first()
        )
        if quotation is None:
            raise ToolHubDomainError("NOT_FOUND", message="Quotation not found.")

        if quotation.status != QuotationStatus.QUOTED:
            raise ToolHubDomainError(
                "QUOTATION_STATE_CONFLICT",
                message="Only QUOTED quotations can be converted to an order.",
            )

        if quotation.valid_until is not None and quotation.valid_until < today:
            quotation.status = QuotationStatus.EXPIRED
            quotation.save(update_fields=["status", "updated_at"])
            record_audit(
                action="QUOTATION_EXPIRED",
                target_type="QUOTATION",
                target_id=str(quotation.pk),
                actor_account=profile.account,
                outcome="SUCCESS",
                previous_values={"status": QuotationStatus.QUOTED},
                new_values={"status": QuotationStatus.EXPIRED, "quotation_number": quotation.quotation_number},
                **_audit_meta(request),
            )
            expired_flag = True
        else:
            order = place_order_from_quotation(
                quotation=quotation,
                actor=profile.account,
                request=request,
            )
            quotation.status = QuotationStatus.CONVERTED
            quotation.converted_at = timezone.now()
            quotation.save(update_fields=["status", "converted_at", "updated_at"])
            record_audit(
                action="QUOTATION_CONVERTED",
                target_type="QUOTATION",
                target_id=str(quotation.pk),
                actor_account=profile.account,
                outcome="SUCCESS",
                previous_values={"status": QuotationStatus.QUOTED},
                new_values={
                    "status": QuotationStatus.CONVERTED,
                    "quotation_number": quotation.quotation_number,
                    "order_number": order.order_number,
                },
                **_audit_meta(request),
            )
            order_num = order.order_number

    if expired_flag:
        raise ToolHubDomainError(
            "QUOTATION_EXPIRED",
            message="This quotation has passed its validity date and has expired.",
        )

    loaded = get_order_by_number(order_number=order_num)
    assert loaded is not None
    return loaded


def cancel(
    *,
    quotation_number: str,
    profile: Any,
    reason: str,
    request: Any = None,
) -> Quotation:
    """API-059: Customer withdraws own RFQ from SUBMITTED, UNDER_REVIEW, or QUOTED."""
    with transaction.atomic():
        quotation = (
            Quotation.objects.select_for_update()
            .filter(quotation_number=quotation_number, customer=profile)
            .first()
        )
        if quotation is None:
            raise ToolHubDomainError("NOT_FOUND", message="Quotation not found.")

        if quotation.status not in (
            QuotationStatus.SUBMITTED,
            QuotationStatus.UNDER_REVIEW,
            QuotationStatus.QUOTED,
        ):
            raise ToolHubDomainError(
                "QUOTATION_STATE_CONFLICT",
                message="Quotation cannot be cancelled from its current status.",
            )

        previous_status = quotation.status
        quotation.status = QuotationStatus.CANCELLED
        quotation.save(update_fields=["status", "updated_at"])

        record_audit(
            action="QUOTATION_CANCELLED",
            target_type="QUOTATION",
            target_id=str(quotation.pk),
            actor_account=profile.account,
            outcome="SUCCESS",
            previous_values={"status": previous_status},
            new_values={
                "status": quotation.status,
                "quotation_number": quotation.quotation_number,
                "reason": reason,
            },
            **_audit_meta(request),
        )

    loaded = get_quotation_by_number(quotation_number=quotation.quotation_number)
    assert loaded is not None
    return loaded


def reject(
    *,
    quotation_number: str,
    actor: Any,
    reason: str,
    request: Any = None,
) -> Quotation:
    """API-060: Admin declines RFQ from SUBMITTED or UNDER_REVIEW."""
    with transaction.atomic():
        quotation = (
            Quotation.objects.select_for_update()
            .filter(quotation_number=quotation_number)
            .first()
        )
        if quotation is None:
            raise ToolHubDomainError("NOT_FOUND", message="Quotation not found.")

        if quotation.status not in (QuotationStatus.SUBMITTED, QuotationStatus.UNDER_REVIEW):
            raise ToolHubDomainError(
                "QUOTATION_STATE_CONFLICT",
                message="Only SUBMITTED or UNDER_REVIEW quotations can be rejected.",
            )

        previous_status = quotation.status
        quotation.status = QuotationStatus.REJECTED
        quotation.save(update_fields=["status", "updated_at"])

        record_audit(
            action="QUOTATION_REJECTED",
            target_type="QUOTATION",
            target_id=str(quotation.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values={"status": previous_status},
            new_values={
                "status": quotation.status,
                "quotation_number": quotation.quotation_number,
                "reason": reason,
            },
            **_audit_meta(request),
        )

    loaded = get_quotation_by_number(quotation_number=quotation.quotation_number)
    assert loaded is not None
    return loaded


def expire_lapsed() -> int:
    """Mark QUOTED quotations with valid_until < today as EXPIRED (1 atomic tx per record)."""
    today = timezone.localdate()
    lapsed_ids = list(
        Quotation.objects.filter(
            status=QuotationStatus.QUOTED,
            valid_until__lt=today,
        ).values_list("id", flat=True)
    )

    expired_count = 0
    for qid in lapsed_ids:
        with transaction.atomic():
            quotation = Quotation.objects.select_for_update().filter(pk=qid).first()
            if (
                quotation is None
                or quotation.status != QuotationStatus.QUOTED
                or quotation.valid_until is None
                or quotation.valid_until >= today
            ):
                continue

            quotation.status = QuotationStatus.EXPIRED
            quotation.save(update_fields=["status", "updated_at"])
            record_audit(
                action="QUOTATION_EXPIRED",
                target_type="QUOTATION",
                target_id=str(quotation.pk),
                actor_account=None,
                outcome="SUCCESS",
                previous_values={"status": QuotationStatus.QUOTED},
                new_values={"status": QuotationStatus.EXPIRED, "quotation_number": quotation.quotation_number},
            )
            expired_count += 1

    return expired_count
