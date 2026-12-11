"""Non-destructive WP-09 migration: attach FK constraint to existing sales_order.quotation_id."""
import django.db.models.deletion
from django.db import migrations, models
from django.db.models import Q


class Migration(migrations.Migration):

    dependencies = [
        ("orders", "0002_order_number_sequence"),
        ("quotations", "0001_initial"),
    ]

    operations = [
        migrations.SeparateDatabaseAndState(
            database_operations=[
                migrations.RunSQL(
                    sql=(
                        "ALTER TABLE sales_order "
                        "ADD CONSTRAINT fk_sales_order_quotation "
                        "FOREIGN KEY (quotation_id) REFERENCES quotation(id) "
                        "ON DELETE RESTRICT;"
                    ),
                    reverse_sql=(
                        "ALTER TABLE sales_order "
                        "DROP CONSTRAINT IF EXISTS fk_sales_order_quotation;"
                    ),
                ),
            ],
            state_operations=[
                migrations.RemoveConstraint(
                    model_name="salesorder",
                    name="uq_sales_order_quotation",
                ),
                migrations.RemoveField(
                    model_name="salesorder",
                    name="quotation_id",
                ),
                migrations.AddField(
                    model_name="salesorder",
                    name="quotation",
                    field=models.OneToOneField(
                        blank=True,
                        db_column="quotation_id",
                        null=True,
                        on_delete=django.db.models.deletion.RESTRICT,
                        related_name="sales_order",
                        to="quotations.quotation",
                    ),
                ),
                migrations.AddConstraint(
                    model_name="salesorder",
                    constraint=models.UniqueConstraint(
                        condition=Q(quotation__isnull=False),
                        fields=("quotation",),
                        name="uq_sales_order_quotation",
                    ),
                ),
            ],
        ),
    ]
