"""Billing services: issue_invoice, void_invoice, and WP-10 refund_remaining hook."""
from __future__ import annotations

from typing import Any

from django.db import connection
from django.utils import timezone

from apps.accounts.models import CustomerType
from apps.billing.models import Invoice, InvoiceItem, InvoiceStatus
from apps.store_settings.selectors import current as get_current_settings
from common.audit import record_audit
from common.middleware import get_client_ip


def _audit_meta(request: Any) -> dict[str, Any]:
    if request is None:
        return {}
    return {
        "ip_address": get_client_ip(request),
        "user_agent": str(request.META.get("HTTP_USER_AGENT", ""))[:255],
        "request_id": getattr(request, "request_id", None),
    }


def _next_invoice_number(now: Any) -> str:
    with connection.cursor() as cursor:
        cursor.execute("SELECT nextval('invoice_number_seq')")
        row = cursor.fetchone()
    seq = int(row[0]) if row else 1
    return f"TH-INV-{now.year}-{seq:06d}"


def _format_address(order: Any) -> str:
    parts = [order.ship_line1]
    if order.ship_line2:
        parts.append(order.ship_line2)
    parts.extend([order.ship_city, order.ship_governorate])
    if order.ship_postal_code:
        parts.append(order.ship_postal_code)
    parts.append(order.ship_country)
    return ", ".join(parts)


def issue_invoice(order: Any, *, actor: Any = None, request: Any = None) -> Invoice:
    """Issue an immutable Invoice + InvoiceItems for a confirmed SalesOrder (caller's tx)."""
    now = timezone.now()
    store = get_current_settings()
    profile = order.customer
    account = profile.account

    if profile.customer_type == CustomerType.BUSINESS and profile.company_name:
        billed_to_name = profile.company_name
    else:
        billed_to_name = f"{account.first_name} {account.last_name}".strip() or account.email

    invoice = Invoice.objects.create(
        invoice_number=_next_invoice_number(now),
        sales_order=order,
        status=InvoiceStatus.ISSUED,
        currency=order.currency,
        subtotal=order.subtotal,
        vat_rate=order.vat_rate,
        vat_amount=order.vat_amount,
        shipping_fee=order.shipping_fee,
        total=order.total,
        billed_to_name=billed_to_name,
        billed_to_tax_registration_number=profile.tax_registration_number,
        billed_to_commercial_register_number=profile.commercial_register_number,
        billed_to_address=_format_address(order),
        seller_name=store.seller_legal_name,
        seller_address=store.seller_address,
        seller_phone=store.seller_phone,
        seller_email=store.seller_email,
        issued_at=now,
    )

    for line in order.items.all().order_by("id"):
        InvoiceItem.objects.create(
            invoice=invoice,
            sales_order_item=line,
            product_id=line.product_id,
            sku_snapshot=line.sku_snapshot,
            name_en_snapshot=line.name_en_snapshot,
            name_ar_snapshot=line.name_ar_snapshot,
            unit_price=line.unit_price,
            quantity=line.quantity,
            line_subtotal=line.line_subtotal,
            line_vat_amount=line.line_vat_amount,
            line_total=line.line_total,
        )

    record_audit(
        action="INVOICE_ISSUED",
        target_type="INVOICE",
        target_id=str(invoice.pk),
        actor_account=actor,
        outcome="SUCCESS",
        previous_values=None,
        new_values={
            "invoice_number": invoice.invoice_number,
            "order_number": order.order_number,
            "total": str(invoice.total),
            "currency": invoice.currency,
        },
        **_audit_meta(request),
    )
    return invoice


def void_invoice(order: Any, *, actor: Any = None, request: Any = None) -> Invoice | None:
    """Void the invoice associated with a cancelled confirmed order (caller's tx, amounts untouched)."""
    invoice = Invoice.objects.select_for_update().filter(sales_order=order).first()
    if invoice is None or invoice.status == InvoiceStatus.VOID:
        return invoice

    previous_status = invoice.status
    invoice.status = InvoiceStatus.VOID
    invoice.save(update_fields=["status", "updated_at"])

    record_audit(
        action="INVOICE_VOIDED",
        target_type="INVOICE",
        target_id=str(invoice.pk),
        actor_account=actor,
        outcome="SUCCESS",
        previous_values={"status": previous_status},
        new_values={"status": InvoiceStatus.VOID, "invoice_number": invoice.invoice_number},
        **_audit_meta(request),
    )
    return invoice


def refund_remaining(order: Any, *, actor: Any = None, request: Any = None) -> list[dict[str, Any]]:
    """WP-10 integration hook: auto-refund remaining completed payments on confirmed-order cancel."""
    return []
