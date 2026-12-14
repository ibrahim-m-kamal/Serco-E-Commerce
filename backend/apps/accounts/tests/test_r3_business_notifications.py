"""
Comprehensive WP-F08 R3 tests: Business Application Notifications (DB Outbox + Management Command).

Covers:
- Atomic enqueue inside approval/rejection transactions & rollback safety
- Duplicate prevention on repeated/invalid decisions
- New Business Registration vs Individual Business Upgrade (approval & rejection)
- Bilingual EN/AR email rendering, rejection reason, company name preservation, no admin_notes
- Outbox delivery, sent_at, bounded retry backoff, next_attempt_at, max_attempts -> FAILED
- Expired PROCESSING lease recovery, batch-size limit, secret redaction in last_error
- Real 2-connection PostgreSQL SKIP LOCKED concurrent claim isolation
- Management command `process_notification_outbox` execution & repeated runs
"""

from __future__ import annotations

import io
import threading
from datetime import timedelta
from unittest.mock import patch

import pytest
from django.core import mail
from django.core.cache import cache
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import connection, connections, transaction
from django.utils import timezone

from apps.accounts import admin_services, auth_services, profile_services
from apps.accounts.models import (
    Account,
    AccountRole,
    ApprovalStatus,
    AuditLog,
    AuditOutcome,
    CustomerProfile,
    CustomerType,
    NotificationEventType,
    NotificationOutbox,
    NotificationOutboxStatus,
)
from apps.accounts.notification_outbox import (
    APPLICATION_TYPE_REGISTRATION,
    APPLICATION_TYPE_UPGRADE,
    claim_due_notifications,
    deliver_notification,
    process_outbox_batch,
    render_business_application_email,
)
from apps.localization.models import Language
from apps.store_settings.models import StoreSetting
from common.exceptions import ToolHubDomainError


@pytest.fixture(autouse=True)
def _seed_base():
    call_command("createcachetable")
    cache.clear()
    Language.objects.get_or_create(
        code="ar", defaults={"name": "العربية", "is_active": True, "is_default": True}
    )
    Language.objects.get_or_create(
        code="en", defaults={"name": "English", "is_active": True, "is_default": False}
    )
    StoreSetting.objects.update_or_create(
        pk=1,
        defaults={
            "default_language_id": "en",
            "vat_rate": "0.1400",
            "currency": "USD",
            "shipping_fee": "50.00",
            "reservation_window_hours": 24,
        },
    )


def _make_admin(email: str = "r3_admin@serco.test") -> Account:
    return Account.objects.create_user(
        email=email,
        password="StrongPassword123!",
        first_name="Admin",
        last_name="Reviewer",
        role=AccountRole.ADMIN,
        is_staff=True,
        is_superuser=True,
        password_changed_at=timezone.now(),
    )


def _register_business(email: str, company_name: str = "Nile Tools LLC") -> CustomerProfile:
    reg = auth_services.register_customer(
        email=email,
        password="StrongPassword123!",
        first_name="Omar",
        last_name="Hassan",
        customer_type=CustomerType.BUSINESS,
        company_name=company_name,
        tax_registration_number="123-456-789",
        commercial_register_number="CR-9001",
        contact_person_name="Omar",
        contact_person_phone="+201000000111",
    )
    return CustomerProfile.objects.get(account=reg.account)


def _register_and_submit_upgrade(email: str, company_name: str = "Delta Hardware") -> CustomerProfile:
    reg = auth_services.register_customer(
        email=email,
        password="StrongPassword123!",
        first_name="Nadia",
        last_name="Sami",
        customer_type=CustomerType.INDIVIDUAL,
    )
    profile_services.submit_business_application(
        account=reg.account,
        data={
            "company_name": company_name,
            "tax_registration_number": "987-654-321",
            "commercial_register_number": "CR-9002",
            "contact_person_name": "Nadia",
            "contact_person_phone": "+201000000222",
        },
    )
    return CustomerProfile.objects.get(account=reg.account)


@pytest.mark.django_db
class TestR3BusinessApplicationNotifications:
    def test_approval_and_rejection_atomically_enqueue_and_prevent_duplicates(self):
        admin = _make_admin()
        p_app = _register_business("biz_approve@serco.test", "Cairo Bolts Co")
        p_rej = _register_business("biz_reject@serco.test", "Alex Drills Co")

        admin_services.approve_business_application(caller=admin, profile_id=p_app.pk)
        outbox_app = NotificationOutbox.objects.filter(target_id=p_app.pk)
        assert outbox_app.count() == 1
        rec_app = outbox_app.get()
        assert rec_app.event_type == NotificationEventType.BUSINESS_APPLICATION_APPROVED
        assert rec_app.status == NotificationOutboxStatus.PENDING
        assert rec_app.payload["application_type"] == APPLICATION_TYPE_REGISTRATION
        assert rec_app.payload["company_name"] == "Cairo Bolts Co"
        assert AuditLog.objects.filter(
            action="NOTIFICATION_OUTBOX_QUEUED", target_id=p_app.pk
        ).exists()

        # Repeated approval fails with 409 and creates no duplicate Outbox record
        with pytest.raises(ToolHubDomainError) as exc_info:
            admin_services.approve_business_application(caller=admin, profile_id=p_app.pk)
        assert exc_info.value.error_code == "APPLICATION_STATE_CONFLICT"
        assert NotificationOutbox.objects.filter(target_id=p_app.pk).count() == 1

        # Rejection enqueues exactly one Outbox record
        admin_services.reject_business_application(
            caller=admin, profile_id=p_rej.pk, reason="Tax document expired"
        )
        outbox_rej = NotificationOutbox.objects.filter(target_id=p_rej.pk)
        assert outbox_rej.count() == 1
        rec_rej = outbox_rej.get()
        assert rec_rej.event_type == NotificationEventType.BUSINESS_APPLICATION_REJECTED
        assert rec_rej.payload["rejection_reason"] == "Tax document expired"

    def test_rolled_back_decision_creates_no_outbox_record(self):
        admin = _make_admin()
        p_app = _register_business("biz_rb_app@serco.test")
        p_rej = _register_business("biz_rb_rej@serco.test")

        with pytest.raises(RuntimeError, match="forced-rollback"):
            with transaction.atomic():
                admin_services.approve_business_application(caller=admin, profile_id=p_app.pk)
                raise RuntimeError("forced-rollback")

        assert NotificationOutbox.objects.filter(target_id=p_app.pk).count() == 0

        with pytest.raises(RuntimeError, match="forced-rollback"):
            with transaction.atomic():
                admin_services.reject_business_application(
                    caller=admin, profile_id=p_rej.pk, reason="Incomplete paperwork"
                )
                raise RuntimeError("forced-rollback")

        assert NotificationOutbox.objects.filter(target_id=p_rej.pk).count() == 0

    def test_upgrade_rejection_preserves_company_name_in_outbox_while_clearing_profile(self):
        admin = _make_admin()
        p_upg = _register_and_submit_upgrade("upg_rej@serco.test", "Giza Industrial")

        admin_services.reject_business_application(
            caller=admin, profile_id=p_upg.pk, reason="Missing commercial register"
        )
        p_upg.refresh_from_db()
        # Existing upgrade rejection lifecycle preserved
        assert p_upg.customer_type == CustomerType.INDIVIDUAL
        assert p_upg.approval_status == ApprovalStatus.NOT_REQUIRED
        assert p_upg.company_name is None

        # Outbox captured company_name BEFORE it was cleared
        rec = NotificationOutbox.objects.get(target_id=p_upg.pk)
        assert rec.payload["application_type"] == APPLICATION_TYPE_UPGRADE
        assert rec.payload["company_name"] == "Giza Industrial"
        assert rec.payload["rejection_reason"] == "Missing commercial register"

    def test_bilingual_email_content_all_four_variants_and_no_admin_notes(self):
        admin = _make_admin()
        p_reg_app = _register_business("en_reg_app@serco.test", "Alpha Tools")
        p_reg_rej = _register_business("ar_reg_rej@serco.test", "Beta Tools")
        p_upg_app = _register_and_submit_upgrade("en_upg_app@serco.test", "Gamma Tools")
        p_upg_rej = _register_and_submit_upgrade("ar_upg_rej@serco.test", "Delta Tools")

        # EN approval (registration + upgrade)
        StoreSetting.objects.filter(pk=1).update(default_language_id="en")
        admin_services.approve_business_application(
            caller=admin, profile_id=p_reg_app.pk, reason="INTERNAL_ADMIN_NOTE_SECRET_1"
        )
        admin_services.approve_business_application(
            caller=admin, profile_id=p_upg_app.pk, reason="INTERNAL_ADMIN_NOTE_SECRET_2"
        )

        # AR rejection (registration + upgrade)
        StoreSetting.objects.filter(pk=1).update(default_language_id="ar")
        admin_services.reject_business_application(
            caller=admin, profile_id=p_reg_rej.pk, reason="السجل التجاري غير واضح"
        )
        admin_services.reject_business_application(
            caller=admin, profile_id=p_upg_rej.pk, reason="البطاقة الضريبية منتهية"
        )

        subj1, body1 = render_business_application_email(NotificationOutbox.objects.get(target_id=p_reg_app.pk))
        assert "Business Registration Was Approved" in subj1
        assert "Alpha Tools" in body1
        assert "INTERNAL_ADMIN_NOTE_SECRET_1" not in body1

        subj2, body2 = render_business_application_email(NotificationOutbox.objects.get(target_id=p_upg_app.pk))
        assert "Business Account Upgrade Was Approved" in subj2
        assert "Gamma Tools" in body2
        assert "INTERNAL_ADMIN_NOTE_SECRET_2" not in body2

        subj3, body3 = render_business_application_email(NotificationOutbox.objects.get(target_id=p_reg_rej.pk))
        assert "تسجيل حساب الأعمال" in subj3
        assert "Beta Tools" in body3
        assert "السجل التجاري غير واضح" in body3

        subj4, body4 = render_business_application_email(NotificationOutbox.objects.get(target_id=p_upg_rej.pk))
        assert "ترقية حسابك إلى حساب أعمال" in subj4
        assert "Delta Tools" in body4
        assert "البطاقة الضريبية منتهية" in body4

    @pytest.mark.django_db(transaction=True, serialized_rollback=True)
    def test_delivery_retry_backoff_max_attempts_lease_recovery_batch_and_command(self):
        admin = _make_admin()
        p1 = _register_business("deliver_ok@serco.test", "Ok Co")
        p2 = _register_business("deliver_fail@serco.test", "Fail Co")
        p3 = _register_business("deliver_batch@serco.test", "Batch Co")

        admin_services.approve_business_application(caller=admin, profile_id=p1.pk)
        admin_services.approve_business_application(caller=admin, profile_id=p2.pk)
        admin_services.approve_business_application(caller=admin, profile_id=p3.pk)

        r1 = NotificationOutbox.objects.get(target_id=p1.pk)
        r2 = NotificationOutbox.objects.get(target_id=p2.pk)
        r3 = NotificationOutbox.objects.get(target_id=p3.pk)
        r2.max_attempts = 2
        r2.save(update_fields=["max_attempts"])

        # Batch size = 1 claims and sends only r1
        mail.outbox.clear()
        out = io.StringIO()
        call_command("process_notification_outbox", batch_size=1, stdout=out)
        assert "claimed=1 sent=1 retried=0 failed=0" in out.getvalue()
        r1.refresh_from_db()
        assert r1.status == NotificationOutboxStatus.SENT
        assert r1.sent_at is not None
        assert r1.attempt_count == 1
        assert len(mail.outbox) == 1
        assert AuditLog.objects.filter(
            action="NOTIFICATION_DELIVERY_SENT", target_id=p1.pk, outcome=AuditOutcome.SUCCESS
        ).exists()

        # Simulate SMTP failure with secret in exception text for r2 (attempt 1 -> PENDING + retry scheduled)
        t0 = timezone.now()
        with patch(
            "apps.accounts.notification_outbox.send_mail",
            side_effect=OSError("SMTP auth failed password=supersecret123"),
        ):
            summary = process_outbox_batch(batch_size=1, now=t0)
        assert summary == {"claimed": 1, "sent": 0, "retried": 1, "failed": 0, "stale": 0}
        r2.refresh_from_db()
        assert r2.status == NotificationOutboxStatus.PENDING
        assert r2.attempt_count == 1
        assert r2.next_attempt_at > t0
        assert r2.last_error is not None
        assert "supersecret123" not in r2.last_error
        assert "[REDACTED]" in r2.last_error

        # Before next_attempt_at, r2 is NOT claimed (r3 is claimed instead)
        mail.outbox.clear()
        summary_before = process_outbox_batch(batch_size=10, now=t0 + timedelta(seconds=10))
        assert summary_before == {"claimed": 1, "sent": 1, "retried": 0, "failed": 0, "stale": 0}
        r3.refresh_from_db()
        assert r3.status == NotificationOutboxStatus.SENT

        # After next_attempt_at, r2 fails attempt 2 == max_attempts -> FAILED
        with patch(
            "apps.accounts.notification_outbox.send_mail",
            side_effect=OSError("SMTP down"),
        ):
            summary_final = process_outbox_batch(
                batch_size=10, now=r2.next_attempt_at + timedelta(seconds=1)
            )
        assert summary_final == {"claimed": 1, "sent": 0, "retried": 0, "failed": 1, "stale": 0}
        r2.refresh_from_db()
        assert r2.status == NotificationOutboxStatus.FAILED
        assert r2.attempt_count == 2
        assert AuditLog.objects.filter(
            action="NOTIFICATION_DELIVERY_FAILED", target_id=p2.pk, outcome=AuditOutcome.FAILURE
        ).exists()

        # Repeated run does NOT resend SENT or FAILED records
        mail.outbox.clear()
        summary_repeat = process_outbox_batch(batch_size=10, now=r2.next_attempt_at + timedelta(hours=2))
        assert summary_repeat == {"claimed": 0, "sent": 0, "retried": 0, "failed": 0, "stale": 0}
        assert len(mail.outbox) == 0

        # Expired PROCESSING lease recovery
        p4 = _register_business("lease_recover@serco.test", "Lease Co")
        admin_services.approve_business_application(caller=admin, profile_id=p4.pk)
        r4 = NotificationOutbox.objects.get(target_id=p4.pk)
        NotificationOutbox.objects.filter(pk=r4.pk).update(
            status=NotificationOutboxStatus.PROCESSING,
            lease_expires_at=t0 - timedelta(minutes=1),
            claimed_by="crashed-worker",
        )
        summary_rec = process_outbox_batch(batch_size=10, now=t0)
        assert summary_rec == {"claimed": 1, "sent": 1, "retried": 0, "failed": 0, "stale": 0}
        r4.refresh_from_db()
        assert r4.status == NotificationOutboxStatus.SENT

        # Invalid CLI argument fails cleanly
        with pytest.raises(CommandError):
            call_command("process_notification_outbox", batch_size=0)

    @pytest.mark.django_db(transaction=True, serialized_rollback=True)
    def test_stale_worker_cannot_overwrite_reclaimed_ownership_even_with_same_worker_id(self):
        """R3-A F-1: Lease expiry + reclaim assigns new claim_token; stale worker success/failure is fenced out."""
        admin = _make_admin("r3a_fence_admin@serco.test")
        profile = _register_business("r3a_fence@serco.test", "Fence Co")
        admin_services.approve_business_application(caller=admin, profile_id=profile.pk)

        t0 = timezone.now()
        # Worker A claims the record
        claimed_a = claim_due_notifications(
            batch_size=10, worker_id="worker-shared-id", lease_seconds=60, now=t0
        )
        assert len(claimed_a) == 1
        rec_a = claimed_a[0]
        assert rec_a.claim_token is not None

        # Lease expires; Worker B (even reusing the same worker_id!) reclaims the record
        t_expired = t0 + timedelta(seconds=120)
        claimed_b = claim_due_notifications(
            batch_size=10, worker_id="worker-shared-id", lease_seconds=300, now=t_expired
        )
        assert len(claimed_b) == 1
        rec_b = claimed_b[0]
        assert rec_b.pk == rec_a.pk
        assert rec_b.claim_token is not None
        assert rec_b.claim_token != rec_a.claim_token

        # Stale Worker A finishes SMTP successfully -> must be fenced out ("stale")
        outcome_a_ok = deliver_notification(rec_a, now=t_expired + timedelta(seconds=5))
        assert outcome_a_ok == "stale"

        db_row = NotificationOutbox.objects.get(pk=rec_a.pk)
        assert db_row.status == NotificationOutboxStatus.PROCESSING
        assert db_row.claim_token == rec_b.claim_token
        assert db_row.attempt_count == 0
        assert db_row.sent_at is None
        assert not AuditLog.objects.filter(
            action="NOTIFICATION_DELIVERY_SENT", target_id=profile.pk
        ).exists()

        # Stale Worker A fails SMTP -> must also be fenced out ("stale") without touching Worker B's state
        with patch(
            "apps.accounts.notification_outbox.send_mail",
            side_effect=OSError("stale-smtp-timeout"),
        ):
            outcome_a_fail = deliver_notification(rec_a, now=t_expired + timedelta(seconds=10))
        assert outcome_a_fail == "stale"

        db_row.refresh_from_db()
        assert db_row.status == NotificationOutboxStatus.PROCESSING
        assert db_row.claim_token == rec_b.claim_token
        assert db_row.attempt_count == 0
        assert db_row.last_error is None
        assert not AuditLog.objects.filter(
            action__in=("NOTIFICATION_DELIVERY_RETRY_SCHEDULED", "NOTIFICATION_DELIVERY_FAILED"),
            target_id=profile.pk,
        ).exists()

        # Current Worker B completes delivery with its valid claim_token -> SENT
        outcome_b = deliver_notification(rec_b, now=t_expired + timedelta(seconds=15))
        assert outcome_b == "sent"
        db_row.refresh_from_db()
        assert db_row.status == NotificationOutboxStatus.SENT
        assert db_row.claim_token is None
        assert db_row.claimed_by is None
        assert db_row.lease_expires_at is None
        assert db_row.attempt_count == 1
        assert AuditLog.objects.filter(
            action="NOTIFICATION_DELIVERY_SENT", target_id=profile.pk
        ).exists()

    @pytest.mark.django_db(transaction=True, serialized_rollback=True)
    def test_audit_write_failure_does_not_revert_outbox_or_abort_batch(self):
        """R3-A F-2: Delivery audit failure never reverts Outbox state or stops subsequent records in batch."""
        admin = _make_admin("r3a_audit_admin@serco.test")
        p1 = _register_business("r3a_aud1@serco.test", "Audit Co 1")
        p2 = _register_business("r3a_aud2@serco.test", "Audit Co 2")
        admin_services.approve_business_application(caller=admin, profile_id=p1.pk)
        admin_services.approve_business_application(caller=admin, profile_id=p2.pk)

        with patch(
            "apps.accounts.services.AuditLog.objects.create",
            side_effect=RuntimeError("simulated-audit-outage"),
        ):
            summary = process_outbox_batch(batch_size=10)

        assert summary == {"claimed": 2, "sent": 2, "retried": 0, "failed": 0, "stale": 0}
        assert NotificationOutbox.objects.get(target_id=p1.pk).status == NotificationOutboxStatus.SENT
        assert NotificationOutbox.objects.get(target_id=p2.pk).status == NotificationOutboxStatus.SENT

    @pytest.mark.django_db(transaction=True, serialized_rollback=True)
    def test_expired_lease_without_reclaim_blocks_sent_retry_and_failed(self):
        """
        R3-A lease enforcement: Even when NO other worker has reclaimed the row yet,
        an expired lease (lease_expires_at <= DB STATEMENT_TIMESTAMP()) must block
        SENT, retry/PENDING, and terminal FAILED transitions at the DB UPDATE boundary.
        """
        from django.db.models.functions import Now

        admin = _make_admin("r3a_exp_admin@serco.test")
        profile = _register_business("r3a_exp@serco.test", "Expire Co")
        admin_services.approve_business_application(caller=admin, profile_id=profile.pk)

        claimed = claim_due_notifications(batch_size=10, worker_id="worker-a", lease_seconds=300)
        assert len(claimed) == 1
        rec_a = claimed[0]
        assert rec_a.claim_token is not None

        # Expire Worker A's lease in DB without any Worker B reclaim
        expired_ts = timezone.now() - timedelta(seconds=1)
        NotificationOutbox.objects.filter(pk=rec_a.pk).update(lease_expires_at=expired_ts)

        # Test A: Expired worker without reclaim cannot mark SENT
        assert deliver_notification(rec_a) == "stale"
        db_row = NotificationOutbox.objects.get(pk=rec_a.pk)
        assert db_row.status == NotificationOutboxStatus.PROCESSING
        assert db_row.claim_token == rec_a.claim_token
        assert db_row.sent_at is None
        assert db_row.attempt_count == 0
        assert not AuditLog.objects.filter(
            action="NOTIFICATION_DELIVERY_SENT", target_id=profile.pk
        ).exists()

        # Test B: Expired worker without reclaim cannot schedule retry
        orig_next = db_row.next_attempt_at
        with patch(
            "apps.accounts.notification_outbox.send_mail",
            side_effect=OSError("smtp-timeout"),
        ):
            assert deliver_notification(rec_a) == "stale"
        db_row.refresh_from_db()
        assert db_row.status == NotificationOutboxStatus.PROCESSING
        assert db_row.attempt_count == 0
        assert db_row.next_attempt_at == orig_next
        assert db_row.last_error is None
        assert not AuditLog.objects.filter(
            action="NOTIFICATION_DELIVERY_RETRY_SCHEDULED", target_id=profile.pk
        ).exists()

        # Test C: Expired worker without reclaim cannot mark terminal FAILED
        rec_a.max_attempts = 1
        NotificationOutbox.objects.filter(pk=rec_a.pk).update(max_attempts=1)
        with patch(
            "apps.accounts.notification_outbox.send_mail",
            side_effect=OSError("smtp-fatal"),
        ):
            assert deliver_notification(rec_a) == "stale"
        db_row.refresh_from_db()
        assert db_row.status == NotificationOutboxStatus.PROCESSING
        assert db_row.attempt_count == 0
        assert db_row.last_error is None
        assert not AuditLog.objects.filter(
            action="NOTIFICATION_DELIVERY_FAILED", target_id=profile.pk
        ).exists()

        # Test D: Exact expiration boundary (lease_expires_at = DB Now() -> <= next STATEMENT_TIMESTAMP())
        NotificationOutbox.objects.filter(pk=rec_a.pk).update(lease_expires_at=Now())
        assert deliver_notification(rec_a) == "stale"

        # Recovery: expired record remains recoverable by a fresh claim and completes cleanly
        reclaimed = claim_due_notifications(batch_size=10, worker_id="worker-b", lease_seconds=300)
        assert len(reclaimed) == 1
        assert reclaimed[0].claim_token != rec_a.claim_token
        assert deliver_notification(reclaimed[0]) == "sent"
        db_row.refresh_from_db()
        assert db_row.status == NotificationOutboxStatus.SENT

    @pytest.mark.django_db(transaction=True, serialized_rollback=True)
    def test_fatal_database_error_propagates_out_of_batch(self):
        """Fatal DB OperationalError during delivery persistence is never silently swallowed."""
        from django.db import OperationalError

        admin = _make_admin("r3a_db_err@serco.test")
        profile = _register_business("r3a_dberr@serco.test", "DB Err Co")
        admin_services.approve_business_application(caller=admin, profile_id=profile.pk)

        claimed = claim_due_notifications(batch_size=10, worker_id="worker-db", lease_seconds=300)
        assert len(claimed) == 1

        with patch.object(
            NotificationOutbox.objects,
            "filter",
            side_effect=OperationalError("connection lost"),
        ):
            with pytest.raises(OperationalError, match="connection lost"):
                deliver_notification(claimed[0])


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
class TestR3OutboxPostgreSQLConcurrency:
    def test_concurrent_workers_cannot_claim_same_outbox_record_postgresql(self):
        """Real 2-connection PostgreSQL SKIP LOCKED concurrency test."""
        assert connection.vendor == "postgresql"
        admin = _make_admin("r3_race_admin@serco.test")
        p1 = _register_business("race_biz_1@serco.test", "Race Co 1")
        admin_services.approve_business_application(caller=admin, profile_id=p1.pk)

        barrier = threading.Barrier(2)
        claimed_ids: list[list[int]] = []
        lock = threading.Lock()

        def _worker(name: str):
            try:
                barrier.wait(timeout=10)
                rows = claim_due_notifications(batch_size=10, worker_id=name)
                with lock:
                    claimed_ids.append([r.pk for r in rows])
            finally:
                connections.close_all()

        t1 = threading.Thread(target=_worker, args=("worker-1",))
        t2 = threading.Thread(target=_worker, args=("worker-2",))
        t1.start()
        t2.start()
        t1.join(timeout=15)
        t2.join(timeout=15)

        flattened = [pk for batch in claimed_ids for pk in batch]
        assert len(flattened) == 1
        assert sorted(len(batch) for batch in claimed_ids) == [0, 1]

    @pytest.mark.parametrize("transition", ["sent", "retry", "failed"])
    def test_lease_expiration_during_row_lock_wait_blocks_sent_retry_and_failed_postgresql(
        self, transition: str
    ):
        """
        Real 2-connection PostgreSQL lock-wait regression test:
        Connection A holds SELECT ... FOR UPDATE without modifying the row while
        Worker B enters deliver_notification() with a valid lease. Connection A
        confirms Worker B is blocked on the row lock via pg_stat_activity, holds
        the lock past lease_expires_at, and commits. Worker B must see the expired
        lease via clock_timestamp() AFTER acquiring the lock, update 0 rows, and
        return 'stale' with zero delivery audit events.
        """
        import time

        assert connection.vendor == "postgresql"
        admin = _make_admin(f"r3_lw_{transition}@serco.test")
        profile = _register_business(f"lw_{transition}@serco.test", f"LockWait {transition}")
        admin_services.approve_business_application(caller=admin, profile_id=profile.pk)

        claimed = claim_due_notifications(batch_size=10, worker_id="worker-lw", lease_seconds=300)
        assert len(claimed) == 1
        rec = claimed[0]
        if transition == "failed":
            rec.max_attempts = 1
            NotificationOutbox.objects.filter(pk=rec.pk).update(max_attempts=1)

        # Set lease to expire 500ms from PostgreSQL's clock_timestamp()
        with connection.cursor() as cur:
            cur.execute(
                "UPDATE notification_outbox SET lease_expires_at = clock_timestamp() + interval '500 milliseconds' WHERE id = %s",
                [rec.pk],
            )

        lock_acquired = threading.Event()
        worker_outcome: dict[str, object] = {}

        def _worker_b():
            try:
                lock_acquired.wait(timeout=5)
                if transition == "sent":
                    worker_outcome["result"] = deliver_notification(rec)
                else:
                    with patch(
                        "apps.accounts.notification_outbox.send_mail",
                        side_effect=OSError(f"smtp-err-{transition}"),
                    ):
                        worker_outcome["result"] = deliver_notification(rec)
            except Exception as exc:  # noqa: BLE001
                worker_outcome["error"] = exc
            finally:
                connections.close_all()

        t = threading.Thread(target=_worker_b)
        t.start()

        lock_wait_observed = False
        with transaction.atomic():
            with connection.cursor() as cur:
                cur.execute(
                    "SELECT id FROM notification_outbox WHERE id = %s FOR UPDATE",
                    [rec.pk],
                )
                lock_acquired.set()

                # Wait up to 3s for Worker B to block on the row lock (pg_locks granted=false),
                # then hold past expiry
                deadline = time.monotonic() + 3.0
                while time.monotonic() < deadline:
                    cur.execute("SELECT count(*) FROM pg_locks WHERE granted = false")
                    if cur.fetchone()[0] >= 1:
                        lock_wait_observed = True
                    cur.execute(
                        "SELECT clock_timestamp() > lease_expires_at FROM notification_outbox WHERE id = %s",
                        [rec.pk],
                    )
                    if lock_wait_observed and cur.fetchone()[0]:
                        break
                    time.sleep(0.05)

        t.join(timeout=10)
        assert "error" not in worker_outcome, f"Worker B raised: {worker_outcome.get('error')}"
        assert lock_wait_observed is True
        assert worker_outcome.get("result") == "stale"

        db_row = NotificationOutbox.objects.get(pk=rec.pk)
        assert db_row.status == NotificationOutboxStatus.PROCESSING
        assert db_row.claim_token == rec.claim_token
        assert db_row.attempt_count == 0
        assert db_row.sent_at is None
        assert db_row.last_error is None
        assert not AuditLog.objects.filter(
            action__in=(
                "NOTIFICATION_DELIVERY_SENT",
                "NOTIFICATION_DELIVERY_RETRY_SCHEDULED",
                "NOTIFICATION_DELIVERY_FAILED",
            ),
            target_id=profile.pk,
        ).exists()
