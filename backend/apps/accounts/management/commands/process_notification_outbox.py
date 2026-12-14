"""
Django management command to process pending and retryable NotificationOutbox records (WP-F08 R3).

Usage:
    python manage.py process_notification_outbox [--batch-size 50] [--lease-seconds 300]
"""

from __future__ import annotations

from django.core.management.base import BaseCommand, CommandError

from apps.accounts.notification_outbox import (
    DEFAULT_BATCH_SIZE,
    DEFAULT_LEASE_SECONDS,
    process_outbox_batch,
)


class Command(BaseCommand):
    help = "Process due Business Application notification Outbox records."

    def add_arguments(self, parser) -> None:
        parser.add_argument(
            "--batch-size",
            type=int,
            default=DEFAULT_BATCH_SIZE,
            help=f"Maximum number of due notifications to claim per run (default: {DEFAULT_BATCH_SIZE}).",
        )
        parser.add_argument(
            "--lease-seconds",
            type=int,
            default=DEFAULT_LEASE_SECONDS,
            help=f"Processing lease duration in seconds (default: {DEFAULT_LEASE_SECONDS}).",
        )

    def handle(self, *args, **options) -> None:
        batch_size: int = options["batch_size"]
        lease_seconds: int = options["lease_seconds"]

        if batch_size <= 0:
            raise CommandError("--batch-size must be a positive integer.")
        if lease_seconds <= 0:
            raise CommandError("--lease-seconds must be a positive integer.")

        summary = process_outbox_batch(
            batch_size=batch_size,
            lease_seconds=lease_seconds,
        )
        self.stdout.write(
            self.style.SUCCESS(
                "Notification outbox processed: "
                f"claimed={summary['claimed']} "
                f"sent={summary['sent']} "
                f"retried={summary['retried']} "
                f"failed={summary['failed']} "
                f"stale={summary['stale']}"
            )
        )
