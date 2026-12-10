"""Add PostgreSQL JSONB check constraints on audit_log (database-schema.md §3.25)."""
from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0001_initial"),
    ]

    operations = [
        migrations.RunSQL(
            sql="""
            ALTER TABLE audit_log
            ADD CONSTRAINT ck_audit_log_values_object
            CHECK (
                (previous_values IS NULL OR jsonb_typeof(previous_values) = 'object')
                AND (new_values IS NULL OR jsonb_typeof(new_values) = 'object')
            );
            """,
            reverse_sql="ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS ck_audit_log_values_object;",
        ),
        migrations.RunSQL(
            sql="""
            ALTER TABLE audit_log
            ADD CONSTRAINT ck_audit_log_no_secrets
            CHECK (
                NOT (coalesce(previous_values, '{}'::jsonb) ?| ARRAY['password','password_hash','token','token_hash','raw_token','secret','api_key'])
                AND NOT (coalesce(new_values, '{}'::jsonb) ?| ARRAY['password','password_hash','token','token_hash','raw_token','secret','api_key'])
            );
            """,
            reverse_sql="ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS ck_audit_log_no_secrets;",
        ),
    ]
