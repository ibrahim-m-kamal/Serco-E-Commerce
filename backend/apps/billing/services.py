"""Billing services: invoices, simulated payments, refunds, and cancel-order refund hook."""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone as dt_timezone
from decimal import Decimal
from typing import Any

from django.conf import settings
from django.db import IntegrityError, connection, transaction
from django.db.models import Sum
from django.utils import timezone
import stripe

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
from apps.billing.stripe_client import (
    get_stripe_client,
    to_stripe_minor_units,
    verify_primary_sandbox_account,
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


_ACTIVE_REFUND_RESERVATION_STATUSES = (
    RefundStatus.PENDING,
    RefundStatus.PROCESSING,
    RefundStatus.RECONCILIATION_REQUIRED,
)


def _reserved_refund_amount(payment: Payment, *, exclude_refund_id: int | None = None) -> Decimal:
    """Return total Decimal amount reserved by active non-completed refunds on a payment."""
    qs = Refund.objects.filter(
        payment=payment,
        status__in=_ACTIVE_REFUND_RESERVATION_STATUSES,
    )
    if exclude_refund_id is not None:
        qs = qs.exclude(pk=exclude_refund_id)
    total = qs.aggregate(total=Sum("amount"))["total"]
    return total if isinstance(total, Decimal) else Decimal("0.00")


def _quarantine_payment_and_refund(
    *,
    payment: Payment,
    refund: Refund,
    reason: str,
    actor: Any,
    request: Any = None,
) -> None:
    """Transition refund to RECONCILIATION_REQUIRED and quarantine parent payment atomically."""
    now = timezone.now()
    if refund.status not in (
        RefundStatus.COMPLETED,
        RefundStatus.RECONCILIATION_REQUIRED,
    ):
        refund.status = RefundStatus.RECONCILIATION_REQUIRED
    refund.save(update_fields=["status", "updated_at"])

    payment.is_quarantined = True
    payment.quarantined_at = payment.quarantined_at or now
    payment.quarantine_reason = reason
    payment.save(
        update_fields=[
            "is_quarantined",
            "quarantined_at",
            "quarantine_reason",
            "updated_at",
        ]
    )
    record_audit(
        action="PAYMENT_QUARANTINED",
        target_type="PAYMENT",
        target_id=str(payment.pk),
        actor_account=actor,
        outcome="SUCCESS",
        previous_values=None,
        new_values={
            "payment_id": payment.pk,
            "refund_number": refund.refund_number,
            "reason": reason,
        },
        **_audit_meta(request),
    )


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
    """API-067: Create a PENDING refund request against a completed payment (idempotent per payment).

    Canonical lock order: SalesOrder -> Payment.
    """
    lookup = (
        Payment.objects.filter(pk=payment_id)
        .values("pk", "sales_order_id")
        .first()
    )
    if lookup is None:
        raise ToolHubDomainError("NOT_FOUND", message="Payment not found.")

    with transaction.atomic():
        order = (
            SalesOrder.objects.select_for_update()
            .filter(pk=lookup["sales_order_id"])
            .first()
        )
        payment = (
            Payment.objects.select_for_update()
            .filter(pk=lookup["pk"])
            .first()
        )
        if order is None or payment is None or payment.sales_order_id != order.pk:
            raise ToolHubDomainError("NOT_FOUND", message="Payment not found.")

        if idempotency_key:
            existing = Refund.objects.filter(
                payment=payment,
                idempotency_key=idempotency_key,
            ).first()
            if existing is not None:
                return existing, False

        if payment.is_quarantined:
            raise ToolHubDomainError(
                "PAYMENT_NOT_REFUNDABLE",
                message="Quarantined payment cannot accept new refund requests.",
            )

        if payment.status not in (
            PaymentAttemptStatus.COMPLETED,
            PaymentAttemptStatus.PARTIALLY_REFUNDED,
        ):
            raise ToolHubDomainError(
                "PAYMENT_NOT_REFUNDABLE",
                message="Only COMPLETED or PARTIALLY_REFUNDED payments can be refunded.",
            )

        reserved = _reserved_refund_amount(payment)
        remaining = payment.amount - payment.refunded_amount - reserved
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

        if payment.is_quarantined:
            raise ToolHubDomainError(
                "PAYMENT_NOT_REFUNDABLE",
                message="Quarantined payment cannot process refunds.",
            )

        # Stripe Checkout COMPLETE path uses the two-transaction Stripe execution flow.
        if decision == "COMPLETE" and payment.method == PaymentMethod.STRIPE_CHECKOUT:
            pass
        elif refund.status != RefundStatus.PENDING:
            raise ToolHubDomainError(
                "REFUND_STATE_CONFLICT",
                message="Only PENDING refunds can be processed.",
            )

        now = timezone.now()
        if now < refund.requested_at:
            now = refund.requested_at
        if payment.paid_at is not None and now < payment.paid_at:
            now = payment.paid_at

        if decision == "COMPLETE" and payment.method == PaymentMethod.STRIPE_CHECKOUT:
            # Handle Stripe Checkout two-transaction flow outside this atomic block.
            break_to_stripe = True
        else:
            break_to_stripe = False

        if not break_to_stripe:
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
                other_reserved = _reserved_refund_amount(payment, exclude_refund_id=refund.pk)
                remaining = payment.amount - payment.refunded_amount - other_reserved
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

    return _execute_stripe_refund(
        refund_pk=lookup["pk"],
        payment_pk=lookup["payment_id"],
        order_pk=lookup["payment__sales_order_id"],
        refund_number=refund_number,
        internal_note=internal_note,
        actor=actor,
        request=request,
    )


def _validate_stripe_refund_object(
    *,
    stripe_refund: Any,
    expected_payment_intent: str,
    expected_amount_minor: int,
    expected_currency: str,
    expected_refund_id: int,
    expected_payment_id: int,
) -> tuple[str | None, str | None]:
    """Validate returned Stripe Refund object strictly for Sandbox & financial invariants.

    Returns (stripe_refund_id, error_reason). If error_reason is not None, validation failed.
    """
    refund_id_raw = (
        stripe_refund.get("id")
        if isinstance(stripe_refund, dict)
        else getattr(stripe_refund, "id", None)
    )
    stripe_refund_id = str(refund_id_raw).strip() if refund_id_raw else ""
    if not stripe_refund_id:
        return None, "Stripe Refund response missing refund ID."

    # Stripe's /v1/refunds response omits `livemode`; Test Mode is enforced by
    # sk_test_, verify_primary_sandbox_account(), and the PaymentIntent.
    # Reject explicitly if livemode is True.
    livemode = (
        stripe_refund.get("livemode")
        if isinstance(stripe_refund, dict)
        else getattr(stripe_refund, "livemode", None)
    )
    if livemode is True:
        return None, "Stripe Refund response is not Sandbox (livemode must not be True)."

    pi_raw = (
        stripe_refund.get("payment_intent")
        if isinstance(stripe_refund, dict)
        else getattr(stripe_refund, "payment_intent", None)
    )
    pi_str = str(pi_raw).strip() if pi_raw else ""
    if pi_str != expected_payment_intent:
        return None, "Stripe Refund PaymentIntent mismatch."

    amount_raw = (
        stripe_refund.get("amount")
        if isinstance(stripe_refund, dict)
        else getattr(stripe_refund, "amount", None)
    )
    if isinstance(amount_raw, bool) or not isinstance(amount_raw, int) or amount_raw != expected_amount_minor:
        return None, "Stripe Refund amount mismatch."

    currency_raw = (
        stripe_refund.get("currency")
        if isinstance(stripe_refund, dict)
        else getattr(stripe_refund, "currency", None)
    )
    if str(currency_raw or "").lower() != expected_currency.lower():
        return None, f"Stripe Refund currency mismatch (expected {expected_currency.upper()})."

    metadata = (
        stripe_refund.get("metadata")
        if isinstance(stripe_refund, dict)
        else getattr(stripe_refund, "metadata", None)
    )
    if metadata:
        meta_ref_id = metadata.get("refund_id") if isinstance(metadata, dict) else getattr(metadata, "refund_id", None)
        meta_pay_id = metadata.get("payment_id") if isinstance(metadata, dict) else getattr(metadata, "payment_id", None)
        if meta_ref_id is not None and str(meta_ref_id).strip() != str(expected_refund_id):
            return None, "Stripe Refund metadata refund_id mismatch."
        if meta_pay_id is not None and str(meta_pay_id).strip() != str(expected_payment_id):
            return None, "Stripe Refund metadata payment_id mismatch."

    return stripe_refund_id, None


def _execute_stripe_refund(
    *,
    refund_pk: int,
    payment_pk: int,
    order_pk: int,
    refund_number: str,
    internal_note: str | None,
    actor: Any,
    request: Any = None,
) -> Refund:
    """WP-F05-5 Task 4: Two-transaction Stripe Refund execution (Tx1 -> Stripe API -> Tx2)."""
    reconciliation_exceeded = False
    payment_intent_id = ""
    refund_amount_minor = 0
    refund_currency = "USD"
    idem_key = ""
    order_number = ""

    # Stage A — Tx 1: Reserve, validate, persist idempotency key, mark PROCESSING
    with transaction.atomic():
        order = SalesOrder.objects.select_for_update().filter(pk=order_pk).first()
        payment = Payment.objects.select_for_update().filter(pk=payment_pk).first()
        refund = Refund.objects.select_for_update().filter(pk=refund_pk).first()
        if (
            order is None
            or payment is None
            or refund is None
            or payment.sales_order_id != order.pk
            or refund.payment_id != payment.pk
            or refund.refund_number != refund_number
        ):
            raise ToolHubDomainError("NOT_FOUND", message="Refund not found.")

        if payment.is_quarantined:
            raise ToolHubDomainError(
                "PAYMENT_NOT_REFUNDABLE",
                message="Quarantined payment cannot process refunds.",
            )
        if payment.status not in (
            PaymentAttemptStatus.COMPLETED,
            PaymentAttemptStatus.PARTIALLY_REFUNDED,
        ):
            raise ToolHubDomainError(
                "PAYMENT_NOT_REFUNDABLE",
                message="Payment is no longer refundable.",
            )
        if not payment.stripe_payment_intent_id:
            raise ToolHubDomainError(
                "PAYMENT_NOT_REFUNDABLE",
                message="Stripe PaymentIntent ID is missing for this payment.",
            )

        now = timezone.now()
        if now < refund.requested_at:
            now = refund.requested_at
        if payment.paid_at is not None and now < payment.paid_at:
            now = payment.paid_at

        if refund.status == RefundStatus.PROCESSING:
            if refund.stripe_refund_id:
                raise ToolHubDomainError(
                    "REFUND_STATE_CONFLICT",
                    message="Refund is already submitted to Stripe and awaiting confirmation.",
                )
            if (
                refund.last_stripe_attempt_at is not None
                and (now - refund.last_stripe_attempt_at) < STRIPE_IN_FLIGHT_GUARD_WINDOW
            ):
                raise ToolHubDomainError(
                    "REFUND_STATE_CONFLICT",
                    message="A Stripe refund attempt is already in flight. Please wait before retrying.",
                )
            if (
                refund.first_stripe_request_at is not None
                and (now - refund.first_stripe_request_at) >= STRIPE_IDEMPOTENCY_RETRY_WINDOW
            ):
                _quarantine_payment_and_refund(
                    payment=payment,
                    refund=refund,
                    reason="Stripe refund retry window (23h) exceeded; manual reconciliation required.",
                    actor=actor,
                    request=request,
                )
                reconciliation_exceeded = True
        elif refund.status != RefundStatus.PENDING:
            raise ToolHubDomainError(
                "REFUND_STATE_CONFLICT",
                message="Only PENDING or retryable PROCESSING refunds can be processed.",
            )

        if not reconciliation_exceeded:
            other_reserved = _reserved_refund_amount(payment, exclude_refund_id=refund.pk)
            remaining = payment.amount - payment.refunded_amount - other_reserved
            if refund.amount > remaining:
                raise ToolHubDomainError(
                    "REFUND_EXCEEDS_BALANCE",
                    message=f"Refund {refund.amount} exceeds remaining refundable balance {remaining}.",
                )

            if not refund.stripe_idempotency_key:
                refund.stripe_idempotency_key = f"ref-{refund.pk}-{uuid.uuid4().hex[:16]}"
            if refund.first_stripe_request_at is None:
                refund.first_stripe_request_at = now
            refund.last_stripe_attempt_at = now
            refund.processed_by = actor
            if refund.processed_at is None:
                refund.processed_at = now
            refund.status = RefundStatus.PROCESSING
            if internal_note is not None:
                refund.internal_note = internal_note
            refund.save(
                update_fields=[
                    "stripe_idempotency_key",
                    "first_stripe_request_at",
                    "last_stripe_attempt_at",
                    "processed_by",
                    "processed_at",
                    "status",
                    "internal_note",
                    "updated_at",
                ]
            )
            payment_intent_id = payment.stripe_payment_intent_id
            refund_amount_minor = to_stripe_minor_units(refund.amount)
            refund_currency = payment.currency
            idem_key = refund.stripe_idempotency_key
            order_number = order.order_number

    if reconciliation_exceeded:
        raise ToolHubDomainError(
            "REFUND_STATE_CONFLICT",
            message="Stripe refund retry window exceeded; moved to reconciliation required.",
        )

    # Stage B — External Stripe API call (outside DB locks)
    try:
        client = get_stripe_client()
        verify_primary_sandbox_account(client=client)
        stripe_refund = client.v1.refunds.create(
            params={
                "payment_intent": payment_intent_id,
                "amount": refund_amount_minor,
                "metadata": {
                    "refund_id": str(refund_pk),
                    "refund_number": refund_number,
                    "payment_id": str(payment_pk),
                    "order_number": order_number,
                },
            },
            options={"idempotency_key": idem_key},
        )
    except (stripe.InvalidRequestError, stripe.CardError) as exc:
        # Definitive Stripe rejection -> mark local Refund FAILED in Tx 2
        safe_reason = f"Stripe refund rejected: {getattr(exc, 'user_message', None) or str(exc)}"[:500]
        with transaction.atomic():
            order = SalesOrder.objects.select_for_update().filter(pk=order_pk).first()
            payment = Payment.objects.select_for_update().filter(pk=payment_pk).first()
            refund = Refund.objects.select_for_update().filter(pk=refund_pk).first()
            if refund is not None and refund.status == RefundStatus.PROCESSING:
                prev = refund.status
                refund.status = RefundStatus.FAILED
                refund.failure_reason = safe_reason
                refund.save(update_fields=["status", "failure_reason", "updated_at"])
                record_audit(
                    action="REFUND_PROCESSED",
                    target_type="REFUND",
                    target_id=str(refund.pk),
                    actor_account=actor,
                    outcome="SUCCESS",
                    previous_values={"status": prev},
                    new_values={
                        "refund_number": refund.refund_number,
                        "status": refund.status,
                        "failure_reason": safe_reason,
                    },
                    **_audit_meta(request),
                )
        raise ToolHubDomainError("REFUND_STATE_CONFLICT", message=safe_reason) from exc
    except Exception as exc:  # noqa: BLE001
        # Ambiguous network/timeout/rate-limit/config error -> keep PROCESSING with same idempotency key
        raise ToolHubDomainError(
            "SERVER_ERROR",
            message="Stripe refund request did not complete definitively; safe to retry with same idempotency key.",
        ) from exc

    # Stage C — Validate returned Stripe Refund & Tx 2
    validated_id, validation_error = _validate_stripe_refund_object(
        stripe_refund=stripe_refund,
        expected_payment_intent=payment_intent_id,
        expected_amount_minor=refund_amount_minor,
        expected_currency=refund_currency,
        expected_refund_id=refund_pk,
        expected_payment_id=payment_pk,
    )
    if validation_error is not None or validated_id is None:
        reason = validation_error or "Stripe Refund response validation failed."
        with transaction.atomic():
            order = SalesOrder.objects.select_for_update().filter(pk=order_pk).first()
            payment = Payment.objects.select_for_update().filter(pk=payment_pk).first()
            refund = Refund.objects.select_for_update().filter(pk=refund_pk).first()
            if payment is not None and refund is not None:
                _quarantine_payment_and_refund(
                    payment=payment,
                    refund=refund,
                    reason=reason,
                    actor=actor,
                    request=request,
                )
        raise ToolHubDomainError("SERVER_ERROR", message=reason)

    stripe_status = str(
        stripe_refund.get("status")
        if isinstance(stripe_refund, dict)
        else getattr(stripe_refund, "status", "")
        or ""
    ).lower()

    quarantined_reason: str | None = None
    quarantined_code = "SERVER_ERROR"
    with transaction.atomic():
        order = SalesOrder.objects.select_for_update().filter(pk=order_pk).first()
        payment = Payment.objects.select_for_update().filter(pk=payment_pk).first()
        refund = Refund.objects.select_for_update().filter(pk=refund_pk).first()
        if order is None or payment is None or refund is None:
            raise ToolHubDomainError("NOT_FOUND", message="Refund not found.")

        # Idempotent if early webhook already completed this refund
        if refund.status == RefundStatus.COMPLETED:
            return refund

        if payment.is_quarantined:
            raise ToolHubDomainError(
                "PAYMENT_NOT_REFUNDABLE",
                message="Payment was quarantined during refund execution.",
            )

        # M-1: Revalidate that Refund is still PROCESSING before applying outcome
        if refund.status != RefundStatus.PROCESSING:
            quarantined_reason = (
                f"Contradictory local Refund status '{refund.status}' when applying Stripe refund outcome '{stripe_status}'."
            )
            quarantined_code = "REFUND_STATE_CONFLICT"
            _quarantine_payment_and_refund(
                payment=payment,
                refund=refund,
                reason=quarantined_reason,
                actor=actor,
                request=request,
            )
        else:
            now2 = timezone.now()
            if refund.processed_at is not None and now2 < refund.processed_at:
                now2 = refund.processed_at
            if payment.paid_at is not None and now2 < payment.paid_at:
                now2 = payment.paid_at

            prev_status = refund.status
            if not refund.stripe_refund_id:
                refund.stripe_refund_id = validated_id

            if stripe_status == "succeeded":
                if payment.refunded_amount + refund.amount > payment.amount:
                    quarantined_reason = (
                        "Stripe refund succeeded would exceed Payment amount; manual reconciliation required."
                    )
                    quarantined_code = "REFUND_EXCEEDS_BALANCE"
                    _quarantine_payment_and_refund(
                        payment=payment,
                        refund=refund,
                        reason=quarantined_reason,
                        actor=actor,
                        request=request,
                    )
                else:
                    refund.status = RefundStatus.COMPLETED
                    refund.completed_at = now2
                    refund.save(
                        update_fields=[
                            "stripe_refund_id",
                            "status",
                            "completed_at",
                            "updated_at",
                        ]
                    )
                    payment.refunded_amount = payment.refunded_amount + refund.amount
                    if payment.refunded_at is None:
                        payment.refunded_at = now2
                    payment.status = (
                        PaymentAttemptStatus.REFUNDED
                        if payment.refunded_amount == payment.amount
                        else PaymentAttemptStatus.PARTIALLY_REFUNDED
                    )
                    payment.save(update_fields=["refunded_amount", "refunded_at", "status", "updated_at"])
                    recompute_order_payment_status(order)
                    record_audit(
                        action="REFUND_PROCESSED",
                        target_type="REFUND",
                        target_id=str(refund.pk),
                        actor_account=actor,
                        outcome="SUCCESS",
                        previous_values={"status": prev_status},
                        new_values={
                            "refund_number": refund.refund_number,
                            "stripe_refund_id": refund.stripe_refund_id,
                            "status": refund.status,
                            "amount": str(refund.amount),
                            "payment_status": payment.status,
                            "order_payment_status": order.payment_status,
                        },
                        **_audit_meta(request),
                    )
                    return refund
            elif stripe_status == "pending":
                refund.save(update_fields=["stripe_refund_id", "updated_at"])
                return refund
            elif stripe_status in ("failed", "canceled"):
                refund.status = RefundStatus.FAILED
                refund.failure_reason = f"Stripe refund {stripe_status}."
                refund.save(
                    update_fields=[
                        "stripe_refund_id",
                        "status",
                        "failure_reason",
                        "updated_at",
                    ]
                )
                record_audit(
                    action="REFUND_PROCESSED",
                    target_type="REFUND",
                    target_id=str(refund.pk),
                    actor_account=actor,
                    outcome="SUCCESS",
                    previous_values={"status": prev_status},
                    new_values={
                        "refund_number": refund.refund_number,
                        "stripe_refund_id": refund.stripe_refund_id,
                        "status": refund.status,
                        "failure_reason": refund.failure_reason,
                    },
                    **_audit_meta(request),
                )
                return refund
            else:
                quarantined_reason = f"Unexpected Stripe refund status '{stripe_status}'."
                quarantined_code = "SERVER_ERROR"
                _quarantine_payment_and_refund(
                    payment=payment,
                    refund=refund,
                    reason=quarantined_reason,
                    actor=actor,
                    request=request,
                )

    if quarantined_reason is not None:
        raise ToolHubDomainError(quarantined_code, message=quarantined_reason)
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
        if payment.method == PaymentMethod.STRIPE_CHECKOUT:
            if payment.is_quarantined:
                raise ToolHubDomainError(
                    "PAYMENT_NOT_REFUNDABLE",
                    message="Cannot reserve cancellation refund for a quarantined Stripe payment.",
                )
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

            reserved = _reserved_refund_amount(payment)
            available = payment.amount - payment.refunded_amount - reserved
            if available <= Decimal("0.00"):
                continue

            now = timezone.now()
            refund = Refund.objects.create(
                refund_number=_next_refund_number(now),
                payment=payment,
                amount=available,
                currency=payment.currency,
                status=RefundStatus.PENDING,
                reason=f"Cancellation refund reservation for order {order.order_number}",
                idempotency_key=idem_key,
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
            continue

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


STRIPE_IDEMPOTENCY_RETRY_WINDOW = timedelta(hours=23)
STRIPE_IN_FLIGHT_GUARD_WINDOW = timedelta(seconds=30)


def create_stripe_checkout_session(
    *,
    order_number: str,
    customer_profile: Any,
    actor: Any,
    lang: str = "ar",
    request: Any = None,
) -> tuple[Payment, bool]:
    """WP-F05-5 Task 2: Create or safely reuse a Stripe Sandbox Checkout Session for an eligible order.

    Follows global lock order SalesOrder -> Payment. Keeps Stripe network I/O outside DB locks.
    Returns (payment, created_new_session).
    """
    safe_lang = "en" if lang == "en" else "ar"
    client = get_stripe_client()
    verify_primary_sandbox_account(client=client)

    now = timezone.now()
    needs_reconcile_conflict = False
    payment: Payment | None = None
    order_total = Decimal("0.00")
    order_currency = "USD"
    minor_units = 0

    try:
        with transaction.atomic():
            order = (
                SalesOrder.objects.select_for_update()
                .select_related("customer")
                .filter(order_number=order_number)
                .first()
            )
            if order is None or order.customer_id != customer_profile.pk:
                raise ToolHubDomainError("NOT_FOUND", message="Order not found.")

            if order.status not in (OrderStatus.CONFIRMED, OrderStatus.DELIVERED):
                raise ToolHubDomainError(
                    "ORDER_STATE_CONFLICT",
                    message="Checkout is only available for CONFIRMED or DELIVERED orders.",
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

            if order.currency.upper() != "USD":
                raise ToolHubDomainError("VALIDATION_ERROR", message="Only USD currency is supported for new Stripe Checkout sessions.")

            minor_units = to_stripe_minor_units(order.total)
            order_total = order.total
            order_currency = order.currency.upper()

            active = (
                Payment.objects.select_for_update()
                .filter(
                    sales_order=order,
                    method=PaymentMethod.STRIPE_CHECKOUT,
                    status__in=[
                        PaymentAttemptStatus.PENDING,
                        PaymentAttemptStatus.RECONCILIATION_REQUIRED,
                    ],
                )
                .first()
            )

            if active is not None:
                if active.status == PaymentAttemptStatus.RECONCILIATION_REQUIRED:
                    raise ToolHubDomainError(
                        "ORDER_STATE_CONFLICT",
                        message="An existing payment attempt requires reconciliation.",
                    )

                # Reusable unexpired session
                if (
                    active.stripe_checkout_session_id
                    and active.checkout_url
                    and (active.checkout_expires_at is None or active.checkout_expires_at > now)
                ):
                    return active, False

                # Expired session -> mark FAILED and replace
                if active.checkout_expires_at is not None and active.checkout_expires_at <= now:
                    active.status = PaymentAttemptStatus.FAILED
                    active.last_checkout_error = "Checkout session expired."
                    active.save(update_fields=["status", "last_checkout_error", "updated_at"])
                    active = None
                else:
                    # Ambiguous PENDING attempt without saved session ID
                    if (
                        active.first_stripe_request_at is not None
                        and (now - active.first_stripe_request_at) >= STRIPE_IDEMPOTENCY_RETRY_WINDOW
                    ):
                        active.status = PaymentAttemptStatus.RECONCILIATION_REQUIRED
                        active.last_checkout_error = "Retry window exceeded; reconciliation required."
                        active.save(update_fields=["status", "last_checkout_error", "updated_at"])
                        needs_reconcile_conflict = True
                    elif (
                        active.last_stripe_attempt_at is not None
                        and (now - active.last_stripe_attempt_at) < STRIPE_IN_FLIGHT_GUARD_WINDOW
                    ):
                        raise ToolHubDomainError(
                            "ORDER_STATE_CONFLICT",
                            message="A checkout session request is already in progress. Please retry shortly.",
                        )
                    else:
                        active.last_stripe_attempt_at = now
                        active.save(update_fields=["last_stripe_attempt_at", "updated_at"])
                        payment = active

            if not needs_reconcile_conflict and payment is None:
                payment = Payment.objects.create(
                    sales_order=order,
                    method=PaymentMethod.STRIPE_CHECKOUT,
                    status=PaymentAttemptStatus.PENDING,
                    amount=order_total,
                    refunded_amount=Decimal("0.00"),
                    currency=order_currency,
                    checkout_idempotency_key=f"chk-{order.pk}-{uuid.uuid4().hex[:16]}",
                    first_stripe_request_at=now,
                    last_stripe_attempt_at=now,
                )
    except IntegrityError as exc:
        raise ToolHubDomainError(
            "ORDER_STATE_CONFLICT",
            message="A checkout session request is already in progress for this order.",
        ) from exc

    if needs_reconcile_conflict:
        raise ToolHubDomainError(
            "ORDER_STATE_CONFLICT",
            message="An existing payment attempt requires reconciliation.",
        )

    assert payment is not None
    frontend_base = getattr(settings, "FRONTEND_BASE_URL", "http://localhost:5173").rstrip("/")
    success_url = f"{frontend_base}/{safe_lang}/orders/{order_number}?checkout=success"
    cancel_url = f"{frontend_base}/{safe_lang}/orders/{order_number}?checkout=cancelled"

    try:
        session: Any = client.v1.checkout.sessions.create(
            params={
                "mode": "payment",
                "client_reference_id": order_number,
                "success_url": success_url,
                "cancel_url": cancel_url,
                "metadata": {
                    "order_number": order_number,
                    "payment_id": str(payment.pk),
                },
                "line_items": [
                    {
                        "price_data": {
                            "currency": "usd",
                            "unit_amount": minor_units,
                            "product_data": {
                                "name": f"ToolHub Order {order_number}",
                            },
                        },
                        "quantity": 1,
                    }
                ],
            },
            options={"idempotency_key": payment.checkout_idempotency_key},
        )
    except stripe.InvalidRequestError as exc:
        with transaction.atomic():
            locked_order = SalesOrder.objects.select_for_update().filter(order_number=order_number).first()
            if locked_order is not None:
                locked_payment = Payment.objects.select_for_update().filter(pk=payment.pk).first()
                if locked_payment is not None and locked_payment.status == PaymentAttemptStatus.PENDING:
                    locked_payment.status = PaymentAttemptStatus.FAILED
                    locked_payment.last_checkout_error = "Stripe rejected checkout session parameters."
                    locked_payment.save(update_fields=["status", "last_checkout_error", "updated_at"])
        raise ToolHubDomainError(
            "SERVER_ERROR",
            message="Unable to initialize payment checkout session.",
        ) from exc
    except Exception as exc:  # noqa: BLE001
        with transaction.atomic():
            locked_order = SalesOrder.objects.select_for_update().filter(order_number=order_number).first()
            if locked_order is not None:
                locked_payment = Payment.objects.select_for_update().filter(pk=payment.pk).first()
                if locked_payment is not None and locked_payment.status == PaymentAttemptStatus.PENDING:
                    locked_payment.last_checkout_error = "Transient Stripe communication error."
                    locked_payment.save(update_fields=["last_checkout_error", "updated_at"])
        raise ToolHubDomainError(
            "SERVER_ERROR",
            message="Payment provider is temporarily unavailable. Please retry.",
        ) from exc

    session_livemode = getattr(session, "livemode", None)
    if session_livemode is not False:
        with transaction.atomic():
            locked_order = SalesOrder.objects.select_for_update().filter(order_number=order_number).first()
            if locked_order is not None:
                locked_payment = Payment.objects.select_for_update().filter(pk=payment.pk).first()
                if locked_payment is not None and locked_payment.status == PaymentAttemptStatus.PENDING:
                    quarantine_now = timezone.now()
                    locked_payment.status = PaymentAttemptStatus.RECONCILIATION_REQUIRED
                    locked_payment.is_quarantined = True
                    locked_payment.quarantined_at = quarantine_now
                    locked_payment.quarantine_reason = (
                        "Returned Stripe Checkout Session could not be verified as Sandbox (livemode=False)."
                    )
                    locked_payment.last_checkout_error = locked_payment.quarantine_reason
                    locked_payment.save(
                        update_fields=[
                            "status",
                            "is_quarantined",
                            "quarantined_at",
                            "quarantine_reason",
                            "last_checkout_error",
                            "updated_at",
                        ]
                    )
        raise ToolHubDomainError(
            "SERVER_ERROR",
            message="Checkout session failed Sandbox mode verification.",
        )

    expires_epoch = getattr(session, "expires_at", None)
    expires_at = (
        datetime.fromtimestamp(int(expires_epoch), tz=dt_timezone.utc)
        if expires_epoch is not None
        else None
    )

    with transaction.atomic():
        locked_order = SalesOrder.objects.select_for_update().filter(order_number=order_number).first()
        locked_payment = Payment.objects.select_for_update().filter(pk=payment.pk).first()
        assert locked_order is not None and locked_payment is not None
        if locked_payment.status == PaymentAttemptStatus.PENDING and not locked_payment.stripe_checkout_session_id:
            locked_payment.stripe_checkout_session_id = session.id
            locked_payment.reference = session.id
            locked_payment.checkout_url = session.url
            locked_payment.checkout_expires_at = expires_at
            locked_payment.last_checkout_error = None
            locked_payment.save(
                update_fields=[
                    "stripe_checkout_session_id",
                    "reference",
                    "checkout_url",
                    "checkout_expires_at",
                    "last_checkout_error",
                    "updated_at",
                ]
            )
            record_audit(
                action="CHECKOUT_SESSION_CREATED",
                target_type="PAYMENT",
                target_id=str(locked_payment.pk),
                actor_account=actor,
                outcome="SUCCESS",
                previous_values=None,
                new_values={
                    "order_number": order_number,
                    "payment_id": locked_payment.pk,
                    "session_id": session.id,
                    "amount": str(locked_payment.amount),
                    "currency": locked_payment.currency,
                },
                **_audit_meta(request),
            )
        return locked_payment, True
