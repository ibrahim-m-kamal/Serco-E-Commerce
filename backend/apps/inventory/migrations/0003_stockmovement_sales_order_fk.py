"""Non-destructive WP-08 migration: attach FK constraint to existing stock_movement.sales_order_id."""
import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("inventory", "0002_stock_movement_append_only_trigger"),
        ("orders", "0001_initial"),
    ]

    operations = [
        migrations.SeparateDatabaseAndState(
            database_operations=[
                migrations.RunSQL(
                    sql=(
                        "ALTER TABLE stock_movement "
                        "ADD CONSTRAINT fk_stock_movement_sales_order "
                        "FOREIGN KEY (sales_order_id) REFERENCES sales_order(id) "
                        "ON DELETE RESTRICT;"
                    ),
                    reverse_sql=(
                        "ALTER TABLE stock_movement "
                        "DROP CONSTRAINT IF EXISTS fk_stock_movement_sales_order;"
                    ),
                ),
            ],
            state_operations=[
                migrations.RemoveField(
                    model_name="stockmovement",
                    name="sales_order_id",
                ),
                migrations.AddField(
                    model_name="stockmovement",
                    name="sales_order",
                    field=models.ForeignKey(
                        blank=True,
                        db_column="sales_order_id",
                        null=True,
                        on_delete=django.db.models.deletion.RESTRICT,
                        related_name="stock_movements",
                        to="orders.salesorder",
                    ),
                ),
            ],
        ),
    ]
