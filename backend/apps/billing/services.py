"""Billing services: invoices, simulated payments, refunds, and cancel-order refund hook."""
from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

from django.db import connection, transaction
from django.db.models import Sum
from django.utils import timezone

from apps.accounts.models import CustomerType
from apps.billing.models import (
    Invoice,
    InvoiceItem,
    InvoiceStatus,
    Payment,
    PaymentAttemptStatus,
    PaymentMethod,
    Refund,
    RefundStatus,
)
from apps.orders.models import OrderPaymentStatus, OrderStatus, SalesOrder
from apps.store_settings.selectors import current as get_current_settings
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


def _next_refund_number(now: Any) -> str:
    with connection.cursor() as cursor:
        cursor.execute("SELECT nextval('refund_number_seq')")
        row = cursor.fetchone()
    seq = int(row[0]) if row else 1
    return f"TH-RFD-{now.year}-{seq:06d}"


def recompute_order_payment_status(order: SalesOrder) -> str:
    """Recompute SalesOrder.payment_status from completed payments and completed refunds (caller's tx)."""
    agg = Payment.objects.filter(
        sales_order=order,
        status__in=[
            PaymentAttemptStatus.COMPLETED,
            PaymentAttemptStatus.PARTIALLY_REFUNDED,
            PaymentAttemptStatus.REFUNDED,
        ],
    ).aggregate(
        total_paid=Sum("amount"),
        total_refunded=Sum("refunded_amount"),
    )
    total_paid = agg["total_paid"] or Decimal("0.00")
    total_refunded = agg["total_refunded"] or Decimal("0.00")

    if total_paid <= Decimal("0.00"):
        new_status = OrderPaymentStatus.UNPAID
    elif total_refunded <= Decimal("0.00"):
        new_status = OrderPaymentStatus.PAID
    elif total_refunded < total_paid:
        new_status = OrderPaymentStatus.PARTIALLY_REFUNDED
    else:
        new_status = OrderPaymentStatus.REFUNDED

    if order.payment_status != new_status:
        order.payment_status = new_status
        order.save(update_fields=["payment_status", "updated_at"])
    return new_status


def record_payment(
    *,
    order_number: str,
    method: str,
    outcome: str = "COMPLETED",
    actor: Any,
    is_admin: bool,
    customer_profile: Any = None,
    request: Any = None,
) -> Payment:
    """API-065: Record a simulated payment attempt against a CONFIRMED or DELIVERED order."""
    with transaction.atomic():
        order = (
            SalesOrder.objects.select_for_update()
            .select_related("customer")
            .filter(order_number=order_number)
            .first()
        )
        if order is None or (not is_admin and (customer_profile is None or order.customer_id != customer_profile.pk)):
            raise ToolHubDomainError("NOT_FOUND", message="Order not found.")

        if is_admin:
            if method not in (PaymentMethod.CASH_ON_DELIVERY, PaymentMethod.BANK_TRANSFER):
                raise ToolHubDomainError(
                    "PAYMENT_NOT_PERMITTED",
                    message="Administrators may only record CASH_ON_DELIVERY or BANK_TRANSFER payments.",
                )
        else:
            if method != PaymentMethod.SIMULATED_CARD:
                raise ToolHubDomainError(
                    "PAYMENT_NOT_PERMITTED",
                    message="Customers may only submit SIMULATED_CARD payments.",
                )

        if order.status not in (OrderStatus.CONFIRMED, OrderStatus.DELIVERED):
            raise ToolHubDomainError(
                "ORDER_STATE_CONFLICT",
                message="Payments can only be recorded on CONFIRMED or DELIVERED orders.",
            )

        already_paid = Payment.objects.filter(
            sales_order=order,
            status__in=[
                PaymentAttemptStatus.COMPLETED,
                PaymentAttemptStatus.PARTIALLY_REFUNDED,
                PaymentAttemptStatus.REFUNDED,
            ],
        ).exists()
        if already_paid:
            raise ToolHubDomainError(
                "PAYMENT_ALREADY_RECORDED",
                message="A completed payment has already been recorded for this order.",
            )

        now = timezone.now()
        attempt_status = (
            PaymentAttemptStatus.FAILED if outcome == "FAILED" else PaymentAttemptStatus.COMPLETED
        )
        reference = f"SIM-{uuid.uuid4().hex[:12].upper()}"

        payment = Payment.objects.create(
            sales_order=order,
            method=method,
            status=attempt_status,
            amount=order.total,
            refunded_amount=Decimal("0.00"),
            currency=order.currency,
            reference=reference,
            paid_at=now if attempt_status == PaymentAttemptStatus.COMPLETED else None,
        )

        if attempt_status == PaymentAttemptStatus.COMPLETED:
            recompute_order_payment_status(order)

        record_audit(
            action="PAYMENT_RECORDED",
            target_type="PAYMENT",
            target_id=str(payment.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values=None,
            new_values={
                "order_number": order.order_number,
                "method": payment.method,
                "status": payment.status,
                "amount": str(payment.amount),
                "currency": payment.currency,
                "reference": payment.reference,
            },
            **_audit_meta(request),
        )
        return payment


def request_refund(
    *,
    payment_id: int,
    amount: Decimal,
    reason: str | None = None,
    internal_note: str | None = None,
    idempotency_key: str | None = None,
    actor: Any,
    request: Any = None,
) -> tuple[Refund, bool]:
    """API-067: Create a PENDING refund request against a completed payment (idempotent per payment)."""
    with transaction.atomic():
        payment = (
            Payment.objects.select_for_update()
            .select_related("sales_order")
            .filter(pk=payment_id)
            .first()
        )
        if payment is None:
            raise ToolHubDomainError("NOT_FOUND", message="Payment not found.")

        if idempotency_key:
            existing = Refund.objects.filter(
                payment=payment,
                idempotency_key=idempotency_key,
            ).first()
            if existing is not None:
                return existing, False

        if payment.status not in (
            PaymentAttemptStatus.COMPLETED,
            PaymentAttemptStatus.PARTIALLY_REFUNDED,
        ):
            raise ToolHubDomainError(
                "PAYMENT_NOT_REFUNDABLE",
                message="Only COMPLETED or PARTIALLY_REFUNDED payments can be refunded.",
            )

        remaining = payment.amount - payment.refunded_amount
        if amount > remaining:
            raise ToolHubDomainError(
                "REFUND_EXCEEDS_BALANCE",
                message=f"Requested refund {amount} exceeds remaining refundable balance {remaining}.",
            )

        now = timezone.now()
        refund = Refund.objects.create(
            refund_number=_next_refund_number(now),
            payment=payment,
            amount=amount,
            currency=payment.currency,
            status=RefundStatus.PENDING,
            reason=reason,
            internal_note=internal_note,
            idempotency_key=idempotency_key,
            requested_by=actor,
            requested_at=now,
        )

        record_audit(
            action="REFUND_REQUESTED",
            target_type="REFUND",
            target_id=str(refund.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values=None,
            new_values={
                "refund_number": refund.refund_number,
                "payment_id": payment.pk,
                "amount": str(refund.amount),
                "currency": refund.currency,
                "status": refund.status,
            },
            **_audit_meta(request),
        )
        return refund, True


def process_refund(
    *,
    refund_number: str,
    decision: str,
    failure_reason: str | None = None,
    internal_note: str | None = None,
    actor: Any,
    request: Any = None,
) -> Refund:
    """API-068: Complete, fail, or reject a PENDING refund.

    Canonical lock order: SalesOrder -> Payment -> Refund (matches cancel_order
    and record_payment to prevent cross-module PostgreSQL deadlocks).
    """
    lookup = (
        Refund.objects.filter(refund_number=refund_number)
        .values("pk", "payment_id", "payment__sales_order_id")
        .first()
    )
    if lookup is None:
        raise ToolHubDomainError("NOT_FOUND", message="Refund not found.")

    with transaction.atomic():
        order = (
            SalesOrder.objects.select_for_update()
            .filter(pk=lookup["payment__sales_order_id"])
            .first()
        )
        payment = (
            Payment.objects.select_for_update()
            .filter(pk=lookup["payment_id"])
            .first()
        )
        refund = (
            Refund.objects.select_for_update()
            .filter(pk=lookup["pk"])
            .first()
        )
        if (
            order is None
            or payment is None
            or refund is None
            or payment.sales_order_id != order.pk
            or refund.payment_id != payment.pk
            or refund.refund_number != refund_number
        ):
            raise ToolHubDomainError("NOT_FOUND", message="Refund not found.")

        if refund.status != RefundStatus.PENDING:
            raise ToolHubDomainError(
                "REFUND_STATE_CONFLICT",
                message="Only PENDING refunds can be processed.",
            )

        now = timezone.now()
        if now < refund.requested_at:
            now = refund.requested_at
        if payment.paid_at is not None and now < payment.paid_at:
            now = payment.paid_at

        previous_status = refund.status
        if decision == "COMPLETE":
            if payment.status not in (
                PaymentAttemptStatus.COMPLETED,
                PaymentAttemptStatus.PARTIALLY_REFUNDED,
            ):
                raise ToolHubDomainError(
                    "PAYMENT_NOT_REFUNDABLE",
                    message="Payment is no longer refundable.",
                )
            remaining = payment.amount - payment.refunded_amount
            if refund.amount > remaining:
                raise ToolHubDomainError(
                    "REFUND_EXCEEDS_BALANCE",
                    message=f"Refund {refund.amount} exceeds remaining refundable balance {remaining}.",
                )

            refund.status = RefundStatus.COMPLETED
            refund.processed_by = actor
            refund.processed_at = now
            refund.completed_at = now
            if internal_note is not None:
                refund.internal_note = internal_note
            refund.save(
                update_fields=[
                    "status",
                    "processed_by",
                    "processed_at",
                    "completed_at",
                    "internal_note",
                    "updated_at",
                ]
            )

            payment.refunded_amount = payment.refunded_amount + refund.amount
            if payment.refunded_at is None:
                payment.refunded_at = now
            payment.status = (
                PaymentAttemptStatus.REFUNDED
                if payment.refunded_amount == payment.amount
                else PaymentAttemptStatus.PARTIALLY_REFUNDED
            )
            payment.save(update_fields=["refunded_amount", "refunded_at", "status", "updated_at"])
            recompute_order_payment_status(order)
        elif decision in ("FAIL", "REJECT"):
            cleaned_reason = (failure_reason or "").strip()
            if not cleaned_reason:
                raise ToolHubDomainError(
                    "VALIDATION_ERROR",
                    message="failure_reason is required when decision is FAIL or REJECT.",
                )
            refund.status = RefundStatus.FAILED if decision == "FAIL" else RefundStatus.REJECTED
            refund.processed_by = actor
            refund.processed_at = now
            refund.failure_reason = cleaned_reason
            if internal_note is not None:
                refund.internal_note = internal_note
            refund.save(
                update_fields=[
                    "status",
                    "processed_by",
                    "processed_at",
                    "failure_reason",
                    "internal_note",
                    "updated_at",
                ]
            )
        else:
            raise ToolHubDomainError("VALIDATION_ERROR", message=f"Invalid decision '{decision}'.")

        record_audit(
            action="REFUND_PROCESSED",
            target_type="REFUND",
            target_id=str(refund.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values={"status": previous_status},
            new_values={
                "refund_number": refund.refund_number,
                "status": refund.status,
                "amount": str(refund.amount),
                "payment_status": payment.status,
                "order_payment_status": order.payment_status,
            },
            **_audit_meta(request),
        )
        return refund


def refund_remaining(order: SalesOrder, *, actor: Any = None, request: Any = None) -> list[dict[str, Any]]:
    """WP-10 integration hook: auto-refund remaining completed payments on confirmed-order cancel (caller's tx)."""
    payments = list(
        Payment.objects.select_for_update()
        .filter(
            sales_order=order,
            status__in=[
                PaymentAttemptStatus.COMPLETED,
                PaymentAttemptStatus.PARTIALLY_REFUNDED,
            ],
        )
        .order_by("id")
    )
    if not payments:
        return []

    idem_key = f"cancel-{order.order_number}"
    created_refunds: list[dict[str, Any]] = []

    for payment in payments:
        remaining = payment.amount - payment.refunded_amount
        if remaining <= Decimal("0.00"):
            continue

        existing = Refund.objects.filter(payment=payment, idempotency_key=idem_key).first()
        if existing is not None:
            created_refunds.append(
                {
                    "refund_number": existing.refund_number,
                    "payment_id": payment.pk,
                    "amount": str(existing.amount),
                    "currency": existing.currency,
                    "status": existing.status,
                }
            )
            continue

        now = timezone.now()
        if payment.paid_at is not None and now < payment.paid_at:
            now = payment.paid_at

        refund = Refund.objects.create(
            refund_number=_next_refund_number(now),
            payment=payment,
            amount=remaining,
            currency=payment.currency,
            status=RefundStatus.COMPLETED,
            reason=f"Automatic refund on cancellation of order {order.order_number}",
            idempotency_key=idem_key,
            requested_by=actor,
            processed_by=actor,
            requested_at=now,
            processed_at=now,
            completed_at=now,
        )

        payment.refunded_amount = payment.amount
        if payment.refunded_at is None:
            payment.refunded_at = now
        payment.status = PaymentAttemptStatus.REFUNDED
        payment.save(update_fields=["refunded_amount", "refunded_at", "status", "updated_at"])

        record_audit(
            action="REFUND_PROCESSED",
            target_type="REFUND",
            target_id=str(refund.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values=None,
            new_values={
                "refund_number": refund.refund_number,
                "payment_id": payment.pk,
                "amount": str(refund.amount),
                "status": refund.status,
                "auto_cancel_order": order.order_number,
            },
            **_audit_meta(request),
        )
        created_refunds.append(
            {
                "refund_number": refund.refund_number,
                "payment_id": payment.pk,
                "amount": str(refund.amount),
                "currency": refund.currency,
                "status": refund.status,
            }
        )

    recompute_order_payment_status(order)
    return created_refunds
