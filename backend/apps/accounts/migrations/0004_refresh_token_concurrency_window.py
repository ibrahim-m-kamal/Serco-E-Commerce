"""Add narrowly bounded concurrency-coalescing fields to RefreshToken (BE-01)."""

from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0003_explicit_unique_constraints"),
    ]

    operations = [
        migrations.AddField(
            model_name="refreshtoken",
            name="replacement_token_encrypted",
            field=models.TextField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="refreshtoken",
            name="concurrency_grace_until",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="refreshtoken",
            name="concurrency_replay_count",
            field=models.PositiveSmallIntegerField(default=0),
        ),
    ]
