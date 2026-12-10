"""Create PostgreSQL sequence for TH-ORD-YYYY-NNNNNN order numbers."""
from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ("orders", "0001_initial"),
    ]

    operations = [
        migrations.RunSQL(
            sql="CREATE SEQUENCE IF NOT EXISTS sales_order_number_seq START 1;",
            reverse_sql="DROP SEQUENCE IF EXISTS sales_order_number_seq;",
        ),
    ]
