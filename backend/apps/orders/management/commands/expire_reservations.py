"""Management command: release expired PENDING_REVIEW order stock reservations."""
from django.core.management.base import BaseCommand

from apps.orders.services import expire_reservations


class Command(BaseCommand):
    help = "Cancel PENDING_REVIEW orders whose stock reservation window has elapsed."

    def handle(self, *args, **options):
        count = expire_reservations()
        self.stdout.write(self.style.SUCCESS(f"Expired {count} order reservation(s)."))
