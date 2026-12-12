"""
WP-F02 BE-01: PostgreSQL Refresh Token Concurrency, AES-GCM & Replay Detection Tests.

Uses TransactionTestCase with independent database connections and threading.Barrier
to genuinely reproduce competing PostgreSQL transactions.
"""

from __future__ import annotations

import base64
import threading
from datetime import timedelta
from unittest.mock import patch

import pytest
from django.db import close_old_connections, connection
from django.test import TransactionTestCase, override_settings
from django.utils import timezone

from apps.accounts import auth_services
from apps.accounts.models import (
    Account,
    AccountRole,
    AccountStatus,
    RefreshToken,
    Session,
    SessionRevokedReason,
)
from common.exceptions import ToolHubDomainError


@pytest.mark.postgres_integration
class TestRefreshTokenConcurrencyBE01(TransactionTestCase):
    serialized_rollback = True

    def _create_account_and_session(self, email: str = "be01@serco.eg"):
        Account.objects.create_user(
            email=email,
            password="StrongPassword123!",
            role=AccountRole.CUSTOMER,
            status=AccountStatus.ACTIVE,
        )
        return auth_services.sign_in(
            email=email,
            password="StrongPassword123!",
            ip_address="127.0.0.1",
            user_agent="BE01Test",
        )

    def _run_concurrent_refreshes(self, raw_token: str, workers: int):
        barrier = threading.Barrier(workers)
        results = []
        errors = []

        def worker():
            close_old_connections()
            try:
                barrier.wait(timeout=5)
                results.append(auth_services.rotate_refresh_token(raw_refresh_token=raw_token))
            except Exception as exc:  # noqa: BLE001
                errors.append(exc)
            finally:
                connection.close()

        threads = [threading.Thread(target=worker) for _ in range(workers)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=10)
        return results, errors

    def test_a_two_concurrent_refreshes_converge_without_false_reuse_detected(self):
        for iteration in range(5):
            login_res = self._create_account_and_session(email=f"be01-2tab-{iteration}@serco.eg")
            raw_t1 = login_res.raw_refresh_token
            results, errors = self._run_concurrent_refreshes(raw_t1, workers=2)

            self.assertEqual(errors, [], f"Iteration {iteration} errors: {errors}")
            self.assertEqual(len(results), 2)
            self.assertEqual(results[0].raw_refresh_token, results[1].raw_refresh_token)
            self.assertNotEqual(results[0].raw_refresh_token, raw_t1)

            session = Session.objects.get(pk=login_res.session.pk)
            self.assertIsNone(session.revoked_at)
            self.assertEqual(
                RefreshToken.objects.filter(session=session, revoked_at__isnull=True).count(), 1
            )
            # Converged T2 remains usable.
            next_res = auth_services.rotate_refresh_token(
                raw_refresh_token=results[0].raw_refresh_token
            )
            self.assertNotEqual(next_res.raw_refresh_token, results[0].raw_refresh_token)

    def test_b_three_concurrent_refreshes_converge_within_bounded_policy(self):
        login_res = self._create_account_and_session(email="be01-3tab@serco.eg")
        raw_t1 = login_res.raw_refresh_token
        results, errors = self._run_concurrent_refreshes(raw_t1, workers=3)

        self.assertEqual(errors, [])
        self.assertEqual(len(results), 3)
        self.assertEqual({r.raw_refresh_token for r in results}, {results[0].raw_refresh_token})
        session = Session.objects.get(pk=login_res.session.pk)
        self.assertIsNone(session.revoked_at)
        self.assertEqual(
            RefreshToken.objects.filter(session=session, revoked_at__isnull=True).count(), 1
        )

    @override_settings(REFRESH_CONCURRENCY_MAX_REPLAYS=2)
    def test_c_exceeding_replay_bound_triggers_reuse_detected_and_scrubs_blob(self):
        login_res = self._create_account_and_session(email="be01-bound@serco.eg")
        raw_t1 = login_res.raw_refresh_token

        r1 = auth_services.rotate_refresh_token(raw_refresh_token=raw_t1)
        r2 = auth_services.rotate_refresh_token(raw_refresh_token=raw_t1)
        r3 = auth_services.rotate_refresh_token(raw_refresh_token=raw_t1)
        self.assertEqual({r1.raw_refresh_token, r2.raw_refresh_token, r3.raw_refresh_token}, {r1.raw_refresh_token})

        old_row = RefreshToken.objects.get(token_hash=auth_services._hash_token(raw_t1))
        self.assertIsNone(old_row.replacement_token_encrypted)

        # Next presentation exceeds bound -> REUSE_DETECTED.
        with self.assertRaises(ToolHubDomainError) as ctx:
            auth_services.rotate_refresh_token(raw_refresh_token=raw_t1)
        self.assertEqual(ctx.exception.error_code, "REFRESH_INVALID")

        session = Session.objects.get(pk=login_res.session.pk)
        self.assertEqual(session.revoked_reason, SessionRevokedReason.REUSE_DETECTED)
        self.assertEqual(
            RefreshToken.objects.filter(session=session, revoked_at__isnull=True).count(), 0
        )

    def test_d_and_e_replay_inside_vs_after_grace_window(self):
        login_res = self._create_account_and_session(email="be01-window@serco.eg")
        raw_t1 = login_res.raw_refresh_token
        r1 = auth_services.rotate_refresh_token(raw_refresh_token=raw_t1)
        # Inside grace window: coalesces.
        r2 = auth_services.rotate_refresh_token(raw_refresh_token=raw_t1)
        self.assertEqual(r1.raw_refresh_token, r2.raw_refresh_token)

        # Expire grace window -> genuine replay triggers REUSE_DETECTED.
        RefreshToken.objects.filter(token_hash=auth_services._hash_token(raw_t1)).update(
            concurrency_grace_until=timezone.now() - timedelta(seconds=1)
        )
        with self.assertRaises(ToolHubDomainError) as ctx:
            auth_services.rotate_refresh_token(raw_refresh_token=raw_t1)
        self.assertEqual(ctx.exception.error_code, "REFRESH_INVALID")
        self.assertEqual(
            Session.objects.get(pk=login_res.session.pk).revoked_reason,
            SessionRevokedReason.REUSE_DETECTED,
        )

    def test_f_old_predecessor_cannot_recover_after_replacement_rotates(self):
        login_res = self._create_account_and_session(email="be01-rotated-t2@serco.eg")
        raw_t1 = login_res.raw_refresh_token
        r1 = auth_services.rotate_refresh_token(raw_refresh_token=raw_t1)
        # Rotate T2 -> T3.
        auth_services.rotate_refresh_token(raw_refresh_token=r1.raw_refresh_token)

        # Presenting T1 now must fail with REUSE_DETECTED even if still inside 5s window.
        with self.assertRaises(ToolHubDomainError) as ctx:
            auth_services.rotate_refresh_token(raw_refresh_token=raw_t1)
        self.assertEqual(ctx.exception.error_code, "REFRESH_INVALID")
        self.assertEqual(
            Session.objects.get(pk=login_res.session.pk).revoked_reason,
            SessionRevokedReason.REUSE_DETECTED,
        )

    def test_g_concurrent_refresh_versus_logout_never_resurrects_session(self):
        login_res = self._create_account_and_session(email="be01-race-logout@serco.eg")
        raw_t1 = login_res.raw_refresh_token
        barrier = threading.Barrier(2)
        refresh_errors = []

        def refresh_worker():
            close_old_connections()
            try:
                barrier.wait(timeout=5)
                auth_services.rotate_refresh_token(raw_refresh_token=raw_t1)
            except Exception as exc:  # noqa: BLE001
                refresh_errors.append(exc)
            finally:
                connection.close()

        def logout_worker():
            close_old_connections()
            try:
                barrier.wait(timeout=5)
                auth_services.revoke_session_by_refresh_token(raw_refresh_token=raw_t1)
            finally:
                connection.close()

        t1 = threading.Thread(target=refresh_worker)
        t2 = threading.Thread(target=logout_worker)
        t1.start()
        t2.start()
        t1.join(timeout=10)
        t2.join(timeout=10)

        session = Session.objects.get(pk=login_res.session.pk)
        self.assertIsNotNone(session.revoked_at)

    def test_h_rotation_never_extends_absolute_lifetime(self):
        login_res = self._create_account_and_session(email="be01-abs@serco.eg")
        original_abs = login_res.session.absolute_expires_at
        r1 = auth_services.rotate_refresh_token(raw_refresh_token=login_res.raw_refresh_token)
        self.assertEqual(r1.session.absolute_expires_at, original_abs)

    def test_i_rollback_leaves_no_partial_rotation_state(self):
        login_res = self._create_account_and_session(email="be01-rollback@serco.eg")
        raw_t1 = login_res.raw_refresh_token

        with patch.object(auth_services, "mint_access_token", side_effect=RuntimeError("boom")):
            with self.assertRaises(RuntimeError):
                auth_services.rotate_refresh_token(raw_refresh_token=raw_t1)

        old_row = RefreshToken.objects.get(token_hash=auth_services._hash_token(raw_t1))
        self.assertIsNone(old_row.revoked_at)
        self.assertIsNone(old_row.replaced_by_id)
        self.assertIsNone(old_row.replacement_token_encrypted)

    def test_j_aesgcm_security_properties(self):
        raw_token = "sample-secret-refresh-token-value"
        blob = auth_services._encrypt_replacement_token(
            raw_token, session_id=10, predecessor_token_id=20
        )
        # Never plaintext.
        self.assertNotIn(raw_token, blob)
        self.assertTrue(blob.startswith("v2:"))

        # Round-trip succeeds with matching AAD.
        self.assertEqual(
            auth_services._decrypt_replacement_token(
                blob, session_id=10, predecessor_token_id=20
            ),
            raw_token,
        )
        # AAD mismatch rejected.
        self.assertIsNone(
            auth_services._decrypt_replacement_token(blob, session_id=11, predecessor_token_id=20)
        )
        self.assertIsNone(
            auth_services._decrypt_replacement_token(blob, session_id=10, predecessor_token_id=21)
        )
        # Wrong key rejected.
        with override_settings(SECRET_KEY="completely-different-secret-key"):
            self.assertIsNone(
                auth_services._decrypt_replacement_token(
                    blob, session_id=10, predecessor_token_id=20
                )
            )
        # Modified ciphertext / nonce rejected.
        raw_bytes = bytearray(base64.urlsafe_b64decode(blob[3:].encode("ascii")))
        raw_bytes[-1] ^= 0xFF
        tampered_ct = "v2:" + base64.urlsafe_b64encode(bytes(raw_bytes)).decode("ascii")
        self.assertIsNone(
            auth_services._decrypt_replacement_token(
                tampered_ct, session_id=10, predecessor_token_id=20
            )
        )
        # Malformed / truncated input rejected.
        self.assertIsNone(
            auth_services._decrypt_replacement_token("v2:short", session_id=10, predecessor_token_id=20)
        )
        self.assertIsNone(
            auth_services._decrypt_replacement_token("invalid", session_id=10, predecessor_token_id=20)
        )
