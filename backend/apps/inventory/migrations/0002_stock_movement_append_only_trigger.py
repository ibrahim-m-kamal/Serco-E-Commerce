"""PostgreSQL trigger enforcing append-only stock_movement ledger (no UPDATE or DELETE)."""
from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("inventory", "0001_initial"),
    ]

    operations = [
        migrations.RunSQL(
            sql="""
            CREATE OR REPLACE FUNCTION prevent_stock_movement_mutation()
            RETURNS trigger AS $$
            BEGIN
                RAISE EXCEPTION 'stock_movement is append-only and cannot be updated or deleted';
            END;
            $$ LANGUAGE plpgsql;

            CREATE TRIGGER trg_stock_movement_append_only
            BEFORE UPDATE OR DELETE ON stock_movement
            FOR EACH ROW
            EXECUTE FUNCTION prevent_stock_movement_mutation();
            """,
            reverse_sql="""
            DROP TRIGGER IF EXISTS trg_stock_movement_append_only ON stock_movement;
            DROP FUNCTION IF EXISTS prevent_stock_movement_mutation();
            """,
        ),
    ]
