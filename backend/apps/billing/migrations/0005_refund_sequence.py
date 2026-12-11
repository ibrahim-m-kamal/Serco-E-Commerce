"""PostgreSQL sequence for TH-RFD-YYYY-NNNNNN refund numbers."""
from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("billing", "0004_payment_refund_payment_ix_payment_order_and_more"),
    ]

    operations = [
        migrations.RunSQL(
            sql="CREATE SEQUENCE IF NOT EXISTS refund_number_seq START WITH 1 INCREMENT BY 1;",
            reverse_sql="DROP SEQUENCE IF EXISTS refund_number_seq;",
        ),
    ]
