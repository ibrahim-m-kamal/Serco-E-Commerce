"""Store settings singleton model (docs/database/database-schema.md §3.21)."""
from decimal import Decimal
from typing import TYPE_CHECKING

from django.db import models
from django.db.models import Q

from common.models import TimestampedModel


class StoreSetting(TimestampedModel):
    """Singleton row of application-wide commercial settings (id = 1)."""

    id = models.SmallIntegerField(primary_key=True, default=1)
    vat_rate = models.DecimalField(max_digits=5, decimal_places=4, default=Decimal("0.1400"))
    shipping_fee = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    currency = models.CharField(max_length=3, default="EGP")
    default_language = models.ForeignKey(
        "localization.Language",
        on_delete=models.RESTRICT,
        db_column="default_language_code",
        default="ar",
        related_name="+",
    )
    if TYPE_CHECKING:
        default_language_id: str
    reservation_window_hours = models.SmallIntegerField(default=48)
    seller_legal_name = models.CharField(max_length=200)
    seller_address = models.TextField()
    seller_phone = models.CharField(max_length=20)
    seller_email = models.EmailField(max_length=254)

    class Meta:
        db_table = "store_setting"
        constraints = [
            models.CheckConstraint(
                condition=Q(id=1),
                name="ck_store_setting_singleton",
            ),
            models.CheckConstraint(
                condition=Q(vat_rate__gte=Decimal("0.0000"), vat_rate__lte=Decimal("1.0000")),
                name="ck_store_setting_vat_rate",
            ),
            models.CheckConstraint(
                condition=Q(shipping_fee__gte=Decimal("0.00")),
                name="ck_store_setting_shipping_fee",
            ),
            models.CheckConstraint(
                condition=Q(currency__regex=r"^[A-Z]{3}$"),
                name="ck_store_setting_currency",
            ),
            models.CheckConstraint(
                condition=Q(reservation_window_hours__gte=1, reservation_window_hours__lte=720),
                name="ck_store_setting_reservation_window",
            ),
        ]

    def __str__(self) -> str:
        return f"StoreSetting(currency={self.currency}, default_language={self.default_language_id})"
