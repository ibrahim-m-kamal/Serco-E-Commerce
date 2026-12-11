"""Management command: expire QUOTED quotations whose valid_until date has passed."""
from django.core.management.base import BaseCommand

from apps.quotations.services import expire_lapsed


class Command(BaseCommand):
    help = "Mark QUOTED quotations with valid_until < today as EXPIRED."

    def handle(self, *args, **options):
        count = expire_lapsed()
        self.stdout.write(self.style.SUCCESS(f"Expired {count} quotation(s)."))
