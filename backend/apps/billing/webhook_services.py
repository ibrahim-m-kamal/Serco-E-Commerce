"""WP-F05-5 Task 3: Secure Stripe Webhook processing with atomic UPDATE...RETURNING fencing.

Global financial lock order:
    SalesOrder -> Payment -> Refund -> StripeWebhookEvent

Event claim/reclaim runs in a separate short autocommit transaction BEFORE any financial lock.
"""
from __future__ import annotations

from datetime import timedelta
from typing import Any
import uuid

from django.db import connection, models, transaction
from django.utils import timezone
import stripe

from apps.billing.models import (
    Payment,
    PaymentAttemptStatus,
    PaymentMethod,
    Refund,
    RefundStatus,
    StripeWebhookEvent,
    StripeWebhookEventStatus,
)
from apps.billing.services import recompute_order_payment_status
from apps.billing.stripe_client import (
    StripeAccountVerificationError,
    StripeConfigurationError,
    get_stripe_client,
    get_stripe_webhook_secret,
    to_stripe_minor_units,
    verify_primary_sandbox_account,
)
from apps.orders.models import OrderStatus, SalesOrder
from common.audit import record_audit

WEBHOOK_LEASE_DURATION = timedelta(minutes=2)

SUPPORTED_CHECKOUT_EVENTS = frozenset(
    {
        "checkout.session.completed",
        "checkout.session.async_payment_succeeded",
        "checkout.session.async_payment_failed",
        "checkout.session.expired",
    }
)

SUPPORTED_REFUND_EVENTS = frozenset(
    {
        "refund.updated",
    }
)

SUPPORTED_WEBHOOK_EVENTS = SUPPORTED_CHECKOUT_EVENTS | SUPPORTED_REFUND_EVENTS


class WebhookSignatureError(Exception):
    """Raised when Stripe webhook signature is missing, invalid, or payload is malformed."""


class StaleWebhookClaimError(Exception):
    """Raised when a worker loses its (claim_token, fencing_version) lease before finalizing."""


def _get_concrete_column(model: type[models.Model], field_name: str) -> str:
    """Return the concrete database column name for a model field, rejecting non-column relations."""
    field = model._meta.get_field(field_name)
    if not isinstance(field, models.Field) or not field.concrete or not field.column:
        raise TypeError(f"{model.__name__}.{field_name} is not a concrete database column field.")
    return field.column


def verify_and_parse_stripe_webhook(*, raw_body: bytes, sig_header: str | None) -> Any:
    """Verify cryptographic Stripe-Signature against exact raw request bytes."""
    webhook_secret = get_stripe_webhook_secret()
    if not sig_header or not sig_header.strip():
        raise WebhookSignatureError("Missing Stripe-Signature header.")

    try:
        return stripe.Webhook.construct_event(raw_body, sig_header, webhook_secret)
    except (ValueError, stripe.SignatureVerificationError) as exc:
        raise WebhookSignatureError("Invalid Stripe webhook signature or payload.") from exc


def claim_webhook_event(*, event_id: str, event_type: str) -> tuple[str, tuple[uuid.UUID, int] | None]:
    """Atomically insert and claim (or reclaim expired lease) via PostgreSQL UPDATE...RETURNING.

    Executes in its own short autocommit operations, releasing any event row lock
    before financial locks are acquired.
    """
    now = timezone.now()
    lease_cutoff = now - WEBHOOK_LEASE_DURATION
    new_token = uuid.uuid4()

    StripeWebhookEvent.objects.bulk_create(
        [
            StripeWebhookEvent(
                stripe_event_id=event_id,
                event_type=event_type,
                status=StripeWebhookEventStatus.RECEIVED,
                received_at=now,
            )
        ],
        ignore_conflicts=True,
    )

    qn = connection.ops.quote_name
    table = qn(StripeWebhookEvent._meta.db_table)
    col_status = qn(_get_concrete_column(StripeWebhookEvent, "status"))
    col_token = qn(_get_concrete_column(StripeWebhookEvent, "claim_token"))
    col_ver = qn(_get_concrete_column(StripeWebhookEvent, "fencing_version"))
    col_started = qn(_get_concrete_column(StripeWebhookEvent, "processing_started_at"))
    col_updated = qn(_get_concrete_column(StripeWebhookEvent, "updated_at"))
    col_event_id = qn(_get_concrete_column(StripeWebhookEvent, "stripe_event_id"))

    sql = (
        f"UPDATE {table} "
        f"SET {col_status} = %s, "
        f"    {col_token} = %s, "
        f"    {col_ver} = {col_ver} + 1, "
        f"    {col_started} = %s, "
        f"    {col_updated} = %s "
        f"WHERE {col_event_id} = %s "
        f"  AND ("
        f"    {col_status} IN (%s, %s) "
        f"    OR ({col_status} = %s AND {col_started} < %s)"
        f"  ) "
        f"RETURNING {col_token}, {col_ver}"
    )
    params = [
        StripeWebhookEventStatus.PROCESSING,
        new_token,
        now,
        now,
        event_id,
        StripeWebhookEventStatus.RECEIVED,
        StripeWebhookEventStatus.FAILED,
        StripeWebhookEventStatus.PROCESSING,
        lease_cutoff,
    ]

    with connection.cursor() as cursor:
        cursor.execute(sql, params)
        row = cursor.fetchone()

    if row is not None:
        returned_token, returned_version = row[0], int(row[1])
        if not isinstance(returned_token, uuid.UUID):
            returned_token = uuid.UUID(str(returned_token))
        return "CLAIMED", (returned_token, returned_version)

    existing_status = (
        StripeWebhookEvent.objects.filter(stripe_event_id=event_id)
        .values_list("status", flat=True)
        .first()
    )
    if existing_status in (
        StripeWebhookEventStatus.PROCESSED,
        StripeWebhookEventStatus.QUARANTINED,
    ):
        return "ALREADY_FINALIZED", None
    return "IN_PROGRESS", None


def _finalize_event_with_fence(
    *,
    event_id: str,
    claim_token: uuid.UUID,
    fencing_version: int,
    final_status: str,
    payment: Payment | None = None,
    error_message: str | None = None,
) -> None:
    """Finalize StripeWebhookEvent ONLY if this worker still owns (claim_token, fencing_version)."""
    now = timezone.now()
    updated = StripeWebhookEvent.objects.filter(
        stripe_event_id=event_id,
        status=StripeWebhookEventStatus.PROCESSING,
        claim_token=claim_token,
        fencing_version=fencing_version,
    ).update(
        status=final_status,
        payment=payment,
        processed_at=now if final_status == StripeWebhookEventStatus.PROCESSED else None,
        error_message=error_message,
        updated_at=now,
    )
    if updated != 1:
        raise StaleWebhookClaimError("Webhook claim was reclaimed by another worker.")


def _mark_event_failed_if_owned(
    *,
    event_id: str,
    claim_token: uuid.UUID,
    fencing_version: int,
    error_message: str,
) -> None:
    """Release claim to FAILED (retryable) ONLY if this worker still owns the lease."""
    StripeWebhookEvent.objects.filter(
        stripe_event_id=event_id,
        status=StripeWebhookEventStatus.PROCESSING,
        claim_token=claim_token,
        fencing_version=fencing_version,
    ).update(
        status=StripeWebhookEventStatus.FAILED,
        error_message=error_message[:500],
        updated_at=timezone.now(),
    )


def _get_field(obj: Any, key: str, default: Any = None) -> Any:
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def process_stripe_webhook(*, raw_body: bytes, sig_header: str | None) -> tuple[int, dict[str, Any]]:
    """Verify, claim, validate, and process an incoming Stripe Sandbox webhook event.

    Returns (http_status_code, json_payload).
    """
    try:
        event = verify_and_parse_stripe_webhook(raw_body=raw_body, sig_header=sig_header)
    except WebhookSignatureError:
        return 400, {"error": {"code": "VALIDATION_ERROR", "message": "Invalid webhook signature."}}
    except StripeConfigurationError:
        return 503, {"error": {"code": "SERVER_ERROR", "message": "Webhook configuration unavailable."}}

    event_id = str(_get_field(event, "id", "") or "").strip()
    event_type = str(_get_field(event, "type", "") or "").strip()
    if not event_id or not event_type:
        return 400, {"error": {"code": "VALIDATION_ERROR", "message": "Invalid Stripe event structure."}}

    claim_state, claim_data = claim_webhook_event(event_id=event_id, event_type=event_type)
    if claim_state == "ALREADY_FINALIZED":
        return 200, {"received": True, "duplicate": True}
    if claim_state == "IN_PROGRESS" or claim_data is None:
        return 503, {"error": {"code": "SERVER_ERROR", "message": "Event is currently being processed."}}

    claim_token, fencing_version = claim_data

    try:
        # 1. Strict Sandbox-only & primary-account gate (no Live Mode, no Connect)
        event_livemode = _get_field(event, "livemode", None)
        event_account = _get_field(event, "account", None)
        if event_livemode is not False or event_account is not None:
            reason = (
                "Rejected non-Sandbox event (livemode must be False)."
                if event_livemode is not False
                else "Rejected connected-account event (event.account must be None)."
            )
            with transaction.atomic():
                _finalize_event_with_fence(
                    event_id=event_id,
                    claim_token=claim_token,
                    fencing_version=fencing_version,
                    final_status=StripeWebhookEventStatus.QUARANTINED,
                    payment=None,
                    error_message=reason,
                )
            return 200, {"received": True, "quarantined": True}

        # 2. Unsupported event types -> safely finalize without external API call or financial mutation
        if event_type not in SUPPORTED_WEBHOOK_EVENTS:
            with transaction.atomic():
                _finalize_event_with_fence(
                    event_id=event_id,
                    claim_token=claim_token,
                    fencing_version=fencing_version,
                    final_status=StripeWebhookEventStatus.PROCESSED,
                    payment=None,
                    error_message=None,
                )
            return 200, {"received": True, "ignored": True}

        # 3. Verify primary Sandbox account context outside DB locks
        client = get_stripe_client()
        verify_primary_sandbox_account(client=client)

        if event_type in SUPPORTED_REFUND_EVENTS:
            return _process_refund_updated_event(
                event=event,
                event_id=event_id,
                event_type=event_type,
                claim_token=claim_token,
                fencing_version=fencing_version,
            )

        # 4. Extract Checkout Session payload
        data_container = _get_field(event, "data", None)
        session_obj = _get_field(data_container, "object", None)
        candidate_session_id = str(_get_field(session_obj, "id", "") or "").strip()
        metadata = _get_field(session_obj, "metadata", None) or {}
        payment_id_raw = _get_field(metadata, "payment_id", None)
        order_number = str(_get_field(metadata, "order_number", "") or "").strip()

        try:
            payment_id = int(str(payment_id_raw).strip())
        except (TypeError, ValueError):
            payment_id = None

        if not candidate_session_id or payment_id is None or not order_number:
            with transaction.atomic():
                _finalize_event_with_fence(
                    event_id=event_id,
                    claim_token=claim_token,
                    fencing_version=fencing_version,
                    final_status=StripeWebhookEventStatus.QUARANTINED,
                    payment=None,
                    error_message="Missing session ID or required metadata (payment_id/order_number).",
                )
            return 200, {"received": True, "quarantined": True}

        # 5. Financial transaction in canonical global lock order:
        #    SalesOrder -> Payment -> Refund -> StripeWebhookEvent
        with transaction.atomic():
            order = (
                SalesOrder.objects.select_for_update()
                .filter(order_number=order_number)
                .first()
            )
            payment = (
                Payment.objects.select_for_update()
                .filter(pk=payment_id)
                .first()
            )
            if (
                order is None
                or payment is None
                or payment.sales_order_id != order.pk
                or payment.method != PaymentMethod.STRIPE_CHECKOUT
            ):
                _finalize_event_with_fence(
                    event_id=event_id,
                    claim_token=claim_token,
                    fencing_version=fencing_version,
                    final_status=StripeWebhookEventStatus.QUARANTINED,
                    payment=payment if (order is not None and payment is not None and payment.sales_order_id == order.pk) else None,
                    error_message="Payment/Order correlation mismatch.",
                )
                return 200, {"received": True, "quarantined": True}

            def _quarantine_payment_and_event(reason: str) -> tuple[int, dict[str, Any]]:
                now_q = timezone.now()
                if payment.status == PaymentAttemptStatus.PENDING:
                    payment.status = PaymentAttemptStatus.RECONCILIATION_REQUIRED
                payment.is_quarantined = True
                payment.quarantined_at = payment.quarantined_at or now_q
                payment.quarantine_reason = reason
                payment.save(
                    update_fields=[
                        "status",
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
                    actor_account=None,
                    outcome="SUCCESS",
                    previous_values=None,
                    new_values={
                        "event_id": event_id,
                        "event_type": event_type,
                        "reason": reason,
                    },
                )
                _finalize_event_with_fence(
                    event_id=event_id,
                    claim_token=claim_token,
                    fencing_version=fencing_version,
                    final_status=StripeWebhookEventStatus.QUARANTINED,
                    payment=payment,
                    error_message=reason,
                )
                return 200, {"received": True, "quarantined": True}

            # Session ID correlation check
            if payment.stripe_checkout_session_id and payment.stripe_checkout_session_id != candidate_session_id:
                return _quarantine_payment_and_event("Conflicting Checkout Session ID for Payment.")

            # client_reference_id correlation check (if present on session)
            client_ref = _get_field(session_obj, "client_reference_id", None)
            if client_ref is not None and str(client_ref).strip() != order.order_number:
                return _quarantine_payment_and_event("Conflicting client_reference_id on Checkout Session.")

            # Session livemode check
            if _get_field(session_obj, "livemode", None) is not False:
                return _quarantine_payment_and_event("Checkout Session object is not Sandbox (livemode=False).")

            now = timezone.now()
            is_success_event = (
                (
                    event_type == "checkout.session.completed"
                    and str(_get_field(session_obj, "payment_status", "")).lower() == "paid"
                )
                or event_type == "checkout.session.async_payment_succeeded"
            )
            is_unpaid_completed = (
                event_type == "checkout.session.completed"
                and str(_get_field(session_obj, "payment_status", "")).lower() != "paid"
            )
            is_failure_event = event_type in (
                "checkout.session.async_payment_failed",
                "checkout.session.expired",
            )

            if is_success_event:
                # Verify currency & exact minor-unit amount
                session_currency = str(_get_field(session_obj, "currency", "") or "").lower()
                session_amount = _get_field(session_obj, "amount_total", None)
                expected_minor = to_stripe_minor_units(payment.amount)
                if session_currency != payment.currency.lower() or session_currency not in ("usd", "egp"):
                    return _quarantine_payment_and_event("Currency mismatch on Checkout Session.")
                if (
                    isinstance(session_amount, bool)
                    or not isinstance(session_amount, int)
                    or session_amount != expected_minor
                ):
                    return _quarantine_payment_and_event("Amount mismatch on Checkout Session.")

                # Verify PaymentIntent consistency if already set
                incoming_pi = _get_field(session_obj, "payment_intent", None)
                incoming_pi_str = str(incoming_pi).strip() if incoming_pi else None
                if (
                    payment.stripe_payment_intent_id
                    and incoming_pi_str
                    and payment.stripe_payment_intent_id != incoming_pi_str
                ):
                    return _quarantine_payment_and_event("Conflicting PaymentIntent ID for Payment.")

                # Already completed -> idempotent no-op
                if payment.status in (
                    PaymentAttemptStatus.COMPLETED,
                    PaymentAttemptStatus.PARTIALLY_REFUNDED,
                    PaymentAttemptStatus.REFUNDED,
                ):
                    _finalize_event_with_fence(
                        event_id=event_id,
                        claim_token=claim_token,
                        fencing_version=fencing_version,
                        final_status=StripeWebhookEventStatus.PROCESSED,
                        payment=payment,
                    )
                    return 200, {"received": True}

                # Another completed payment already exists for this order -> quarantine
                other_completed = (
                    Payment.objects.filter(
                        sales_order=order,
                        status__in=[
                            PaymentAttemptStatus.COMPLETED,
                            PaymentAttemptStatus.PARTIALLY_REFUNDED,
                            PaymentAttemptStatus.REFUNDED,
                        ],
                    )
                    .exclude(pk=payment.pk)
                    .exists()
                )
                if other_completed:
                    return _quarantine_payment_and_event("Order already has another completed payment.")

                # Already quarantined payment must never be silently completed
                if payment.is_quarantined:
                    return _quarantine_payment_and_event(
                        "Success webhook received for quarantined payment; manual reconciliation required."
                    )

                # Non-payable order status (e.g., CANCELLED / REJECTED / PENDING_REVIEW) -> quarantine
                if order.status not in (OrderStatus.CONFIRMED, OrderStatus.DELIVERED):
                    return _quarantine_payment_and_event(
                        f"Success webhook received for non-payable order status ({order.status}); reconciliation required."
                    )

                # Local FAILED receiving success -> quarantine for reconciliation
                if payment.status == PaymentAttemptStatus.FAILED:
                    return _quarantine_payment_and_event(
                        "Success webhook received for locally FAILED payment; reconciliation required."
                    )

                # Attach session ID if early webhook arrived before Tx 2
                if not payment.stripe_checkout_session_id:
                    payment.stripe_checkout_session_id = candidate_session_id
                    payment.reference = candidate_session_id
                if incoming_pi_str and not payment.stripe_payment_intent_id:
                    payment.stripe_payment_intent_id = incoming_pi_str

                previous_status = payment.status
                payment.status = PaymentAttemptStatus.COMPLETED
                payment.paid_at = now
                payment.last_checkout_error = None
                payment.save(
                    update_fields=[
                        "stripe_checkout_session_id",
                        "reference",
                        "stripe_payment_intent_id",
                        "status",
                        "paid_at",
                        "last_checkout_error",
                        "updated_at",
                    ]
                )
                recompute_order_payment_status(order)
                record_audit(
                    action="PAYMENT_RECORDED",
                    target_type="PAYMENT",
                    target_id=str(payment.pk),
                    actor_account=None,
                    outcome="SUCCESS",
                    previous_values={"status": previous_status},
                    new_values={
                        "order_number": order.order_number,
                        "payment_id": payment.pk,
                        "status": payment.status,
                        "event_id": event_id,
                    },
                )
            elif is_unpaid_completed:
                # Session completed but payment_status is unpaid -> keep PENDING (do not mutate quarantined payment)
                if not payment.is_quarantined and not payment.stripe_checkout_session_id:
                    payment.stripe_checkout_session_id = candidate_session_id
                    payment.reference = candidate_session_id
                    payment.save(update_fields=["stripe_checkout_session_id", "reference", "updated_at"])
            elif is_failure_event:
                # Never downgrade COMPLETED/REFUNDED/RECONCILIATION_REQUIRED/quarantined
                if (
                    payment.status == PaymentAttemptStatus.PENDING
                    and not payment.is_quarantined
                ):
                    previous_status = payment.status
                    payment.status = PaymentAttemptStatus.FAILED
                    payment.last_checkout_error = f"Stripe event: {event_type}"
                    payment.save(update_fields=["status", "last_checkout_error", "updated_at"])
                    record_audit(
                        action="PAYMENT_FAILED",
                        target_type="PAYMENT",
                        target_id=str(payment.pk),
                        actor_account=None,
                        outcome="SUCCESS",
                        previous_values={"status": previous_status},
                        new_values={
                            "order_number": order.order_number,
                            "payment_id": payment.pk,
                            "status": payment.status,
                            "event_id": event_id,
                        },
                    )

            _finalize_event_with_fence(
                event_id=event_id,
                claim_token=claim_token,
                fencing_version=fencing_version,
                final_status=StripeWebhookEventStatus.PROCESSED,
                payment=payment,
            )
            return 200, {"received": True}

    except StaleWebhookClaimError:
        return 503, {"error": {"code": "SERVER_ERROR", "message": "Webhook claim expired."}}
    except (StripeConfigurationError, StripeAccountVerificationError):
        _mark_event_failed_if_owned(
            event_id=event_id,
            claim_token=claim_token,
            fencing_version=fencing_version,
            error_message="Stripe account/config verification temporarily unavailable.",
        )
        return 503, {"error": {"code": "SERVER_ERROR", "message": "Payment provider verification unavailable."}}
    except Exception:  # noqa: BLE001
        _mark_event_failed_if_owned(
            event_id=event_id,
            claim_token=claim_token,
            fencing_version=fencing_version,
            error_message="Transient webhook processing error.",
        )
        return 500, {"error": {"code": "SERVER_ERROR", "message": "Temporary webhook processing error."}}


def _process_refund_updated_event(
    *,
    event: Any,
    event_id: str,
    event_type: str,
    claim_token: uuid.UUID,
    fencing_version: int,
) -> tuple[int, dict[str, Any]]:
    """WP-F05-5 Task 4: Process Stripe refund.updated webhook in canonical lock order."""
    data_container = _get_field(event, "data", None)
    refund_obj = _get_field(data_container, "object", None)
    incoming_refund_id = str(_get_field(refund_obj, "id", "") or "").strip()
    incoming_pi = str(_get_field(refund_obj, "payment_intent", "") or "").strip()
    incoming_currency = str(_get_field(refund_obj, "currency", "") or "").lower()
    incoming_amount = _get_field(refund_obj, "amount", None)
    incoming_status = str(_get_field(refund_obj, "status", "") or "").lower()
    metadata = _get_field(refund_obj, "metadata", None) or {}
    meta_refund_id_raw = _get_field(metadata, "refund_id", None)
    meta_payment_id_raw = _get_field(metadata, "payment_id", None)
    meta_order_number = str(_get_field(metadata, "order_number", "") or "").strip()

    if not incoming_refund_id:
        with transaction.atomic():
            _finalize_event_with_fence(
                event_id=event_id,
                claim_token=claim_token,
                fencing_version=fencing_version,
                final_status=StripeWebhookEventStatus.QUARANTINED,
                payment=None,
                error_message="refund.updated missing Stripe Refund ID.",
            )
        return 200, {"received": True, "quarantined": True}

    lookup = (
        Refund.objects.filter(stripe_refund_id=incoming_refund_id)
        .values("pk", "payment_id", "payment__sales_order_id")
        .first()
    )
    if lookup is None and meta_refund_id_raw is not None:
        try:
            meta_refund_pk = int(str(meta_refund_id_raw).strip())
        except (TypeError, ValueError):
            meta_refund_pk = None
        if meta_refund_pk is not None:
            lookup = (
                Refund.objects.filter(pk=meta_refund_pk)
                .values("pk", "payment_id", "payment__sales_order_id")
                .first()
            )

    if lookup is None:
        with transaction.atomic():
            _finalize_event_with_fence(
                event_id=event_id,
                claim_token=claim_token,
                fencing_version=fencing_version,
                final_status=StripeWebhookEventStatus.QUARANTINED,
                payment=None,
                error_message="Unable to correlate refund.updated to local Refund.",
            )
        return 200, {"received": True, "quarantined": True}

    # Canonical global lock order: SalesOrder -> Payment -> Refund -> StripeWebhookEvent
    with transaction.atomic():
        order = SalesOrder.objects.select_for_update().filter(pk=lookup["payment__sales_order_id"]).first()
        payment = Payment.objects.select_for_update().filter(pk=lookup["payment_id"]).first()
        refund = Refund.objects.select_for_update().filter(pk=lookup["pk"]).first()
        if (
            order is None
            or payment is None
            or refund is None
            or payment.sales_order_id != order.pk
            or refund.payment_id != payment.pk
            or payment.method != PaymentMethod.STRIPE_CHECKOUT
        ):
            _finalize_event_with_fence(
                event_id=event_id,
                claim_token=claim_token,
                fencing_version=fencing_version,
                final_status=StripeWebhookEventStatus.QUARANTINED,
                payment=payment if (order is not None and payment is not None and payment.sales_order_id == order.pk) else None,
                error_message="Refund/Payment/Order correlation mismatch.",
            )
            return 200, {"received": True, "quarantined": True}

        def _quarantine_refund_event(reason: str, *, mark_refund_reconciliation: bool = False) -> tuple[int, dict[str, Any]]:
            now_q = timezone.now()
            if mark_refund_reconciliation and refund.status != RefundStatus.COMPLETED:
                refund.status = RefundStatus.RECONCILIATION_REQUIRED
                if not refund.stripe_refund_id:
                    refund.stripe_refund_id = incoming_refund_id
                refund.save(update_fields=["status", "stripe_refund_id", "updated_at"])
            payment.is_quarantined = True
            payment.quarantined_at = payment.quarantined_at or now_q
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
                actor_account=None,
                outcome="SUCCESS",
                previous_values=None,
                new_values={
                    "event_id": event_id,
                    "event_type": event_type,
                    "refund_number": refund.refund_number,
                    "reason": reason,
                },
            )
            _finalize_event_with_fence(
                event_id=event_id,
                claim_token=claim_token,
                fencing_version=fencing_version,
                final_status=StripeWebhookEventStatus.QUARANTINED,
                payment=payment,
                error_message=reason,
            )
            return 200, {"received": True, "quarantined": True}

        # Strict financial & correlation checks
        if refund.stripe_refund_id and refund.stripe_refund_id != incoming_refund_id:
            return _quarantine_refund_event("Conflicting Stripe Refund ID on refund.updated.")
        if not payment.stripe_payment_intent_id or incoming_pi != payment.stripe_payment_intent_id:
            return _quarantine_refund_event("PaymentIntent mismatch on refund.updated.")
        if incoming_currency != payment.currency.lower() or incoming_currency not in ("usd", "egp"):
            return _quarantine_refund_event("Currency mismatch on refund.updated.")
        expected_minor = to_stripe_minor_units(refund.amount)
        if isinstance(incoming_amount, bool) or not isinstance(incoming_amount, int) or incoming_amount != expected_minor:
            return _quarantine_refund_event("Amount mismatch on refund.updated.")
        if meta_payment_id_raw is not None and str(meta_payment_id_raw).strip() != str(payment.pk):
            return _quarantine_refund_event("Metadata payment_id mismatch on refund.updated.")
        if meta_order_number and meta_order_number != order.order_number:
            return _quarantine_refund_event("Metadata order_number mismatch on refund.updated.")

        now = timezone.now()
        if refund.processed_at is not None and now < refund.processed_at:
            now = refund.processed_at
        if payment.paid_at is not None and now < payment.paid_at:
            now = payment.paid_at

        if incoming_status == "succeeded":
            if refund.status == RefundStatus.COMPLETED:
                _finalize_event_with_fence(
                    event_id=event_id,
                    claim_token=claim_token,
                    fencing_version=fencing_version,
                    final_status=StripeWebhookEventStatus.PROCESSED,
                    payment=payment,
                )
                return 200, {"received": True}

            if refund.status in (RefundStatus.FAILED, RefundStatus.REJECTED):
                return _quarantine_refund_event(
                    f"Late Stripe refund succeeded after local {refund.status}; manual reconciliation required.",
                    mark_refund_reconciliation=True,
                )

            if refund.status == RefundStatus.RECONCILIATION_REQUIRED or payment.is_quarantined:
                return _quarantine_refund_event(
                    "refund.updated succeeded received for quarantined payment/refund; manual reconciliation required."
                )

            if refund.processed_by_id is None:
                return _quarantine_refund_event(
                    "refund.updated succeeded received for Refund with processed_by=None; manual reconciliation required.",
                    mark_refund_reconciliation=True,
                )

            # M-2: Explicit Decimal over-refund protection before financial mutation
            if payment.refunded_amount + refund.amount > payment.amount:
                return _quarantine_refund_event(
                    "refund.updated succeeded would exceed Payment amount; manual reconciliation required.",
                    mark_refund_reconciliation=True,
                )

            prev_status = refund.status
            if not refund.stripe_refund_id:
                refund.stripe_refund_id = incoming_refund_id
            if refund.processed_at is None:
                refund.processed_at = now
            refund.status = RefundStatus.COMPLETED
            refund.completed_at = now
            refund.save(
                update_fields=[
                    "stripe_refund_id",
                    "processed_at",
                    "status",
                    "completed_at",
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
            record_audit(
                action="REFUND_PROCESSED",
                target_type="REFUND",
                target_id=str(refund.pk),
                actor_account=None,
                outcome="SUCCESS",
                previous_values={"status": prev_status},
                new_values={
                    "refund_number": refund.refund_number,
                    "stripe_refund_id": refund.stripe_refund_id,
                    "status": refund.status,
                    "amount": str(refund.amount),
                    "payment_status": payment.status,
                    "order_payment_status": order.payment_status,
                    "event_id": event_id,
                },
            )
            _finalize_event_with_fence(
                event_id=event_id,
                claim_token=claim_token,
                fencing_version=fencing_version,
                final_status=StripeWebhookEventStatus.PROCESSED,
                payment=payment,
            )
            return 200, {"received": True}

        if incoming_status == "pending":
            if not payment.is_quarantined and not refund.stripe_refund_id:
                refund.stripe_refund_id = incoming_refund_id
                refund.save(update_fields=["stripe_refund_id", "updated_at"])
            _finalize_event_with_fence(
                event_id=event_id,
                claim_token=claim_token,
                fencing_version=fencing_version,
                final_status=StripeWebhookEventStatus.PROCESSED,
                payment=payment,
            )
            return 200, {"received": True}

        if incoming_status in ("failed", "canceled"):
            if refund.status == RefundStatus.COMPLETED:
                return _quarantine_refund_event(
                    f"Contradictory Stripe refund {incoming_status} received after local COMPLETED."
                )
            if refund.status in (RefundStatus.FAILED, RefundStatus.REJECTED):
                _finalize_event_with_fence(
                    event_id=event_id,
                    claim_token=claim_token,
                    fencing_version=fencing_version,
                    final_status=StripeWebhookEventStatus.PROCESSED,
                    payment=payment,
                )
                return 200, {"received": True}
            if refund.status == RefundStatus.RECONCILIATION_REQUIRED or payment.is_quarantined:
                return _quarantine_refund_event(
                    f"refund.updated {incoming_status} received for quarantined payment/refund."
                )

            prev_status = refund.status
            if not refund.stripe_refund_id:
                refund.stripe_refund_id = incoming_refund_id
            refund.status = RefundStatus.FAILED
            refund.failure_reason = f"Stripe refund {incoming_status}."
            refund.save(update_fields=["stripe_refund_id", "status", "failure_reason", "updated_at"])
            record_audit(
                action="REFUND_PROCESSED",
                target_type="REFUND",
                target_id=str(refund.pk),
                actor_account=None,
                outcome="SUCCESS",
                previous_values={"status": prev_status},
                new_values={
                    "refund_number": refund.refund_number,
                    "stripe_refund_id": refund.stripe_refund_id,
                    "status": refund.status,
                    "failure_reason": refund.failure_reason,
                    "event_id": event_id,
                },
            )
            _finalize_event_with_fence(
                event_id=event_id,
                claim_token=claim_token,
                fencing_version=fencing_version,
                final_status=StripeWebhookEventStatus.PROCESSED,
                payment=payment,
            )
            return 200, {"received": True}

        return _quarantine_refund_event(
            f"Unsupported Stripe refund status '{incoming_status}' on refund.updated.",
            mark_refund_reconciliation=True,
        )
