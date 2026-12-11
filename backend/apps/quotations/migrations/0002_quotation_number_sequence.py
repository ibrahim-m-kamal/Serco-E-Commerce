"""Create PostgreSQL sequence for TH-RFQ-YYYY-NNNNNN quotation numbers."""
from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ("quotations", "0001_initial"),
    ]

    operations = [
        migrations.RunSQL(
            sql="CREATE SEQUENCE IF NOT EXISTS quotation_number_seq START 1;",
            reverse_sql="DROP SEQUENCE IF EXISTS quotation_number_seq;",
        ),
    ]
