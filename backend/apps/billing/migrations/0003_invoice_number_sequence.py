"""Create PostgreSQL sequence for TH-INV-YYYY-NNNNNN invoice numbers."""
from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ("billing", "0002_initial"),
    ]

    operations = [
        migrations.RunSQL(
            sql="CREATE SEQUENCE IF NOT EXISTS invoice_number_seq START 1;",
            reverse_sql="DROP SEQUENCE IF EXISTS invoice_number_seq;",
        ),
    ]
