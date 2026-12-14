"""Accounts, authentication, permissions, and audit log models.

Matches docs/database/database-schema.md v1.2 (Rev 8):
- §3.1 account (Custom User Model, AD-04)
- §3.2 customer_profile
- §3.3 address
- §3.22 refresh_token
- §3.24 session
- §3.25 audit_log
- §3.26 admin_permission
- §3.27 account_token
"""
from __future__ import annotations

from datetime import timedelta
from typing import TYPE_CHECKING

from django.contrib.auth.base_user import AbstractBaseUser
from django.db import models
from django.db.models import F, Q
from django.utils import timezone

from apps.accounts.managers import AccountManager
from common.models import TimestampedModel


class AccountRole(models.TextChoices):
    CUSTOMER = "CUSTOMER", "Customer"
    ADMIN = "ADMIN", "Admin"


class AccountStatus(models.TextChoices):
    ACTIVE = "ACTIVE", "Active"
    SUSPENDED = "SUSPENDED", "Suspended"
    DEACTIVATED = "DEACTIVATED", "Deactivated"
    PENDING_INVITATION = "PENDING_INVITATION", "Pending Invitation"


class CustomerType(models.TextChoices):
    INDIVIDUAL = "INDIVIDUAL", "Individual"
    BUSINESS = "BUSINESS", "Business"


class ApprovalStatus(models.TextChoices):
    NOT_REQUIRED = "NOT_REQUIRED", "Not Required"
    PENDING_REVIEW = "PENDING_REVIEW", "Pending Review"
    APPROVED = "APPROVED", "Approved"
    REJECTED = "REJECTED", "Rejected"


class SessionRevokedReason(models.TextChoices):
    LOGOUT = "LOGOUT", "Logout"
    LOGOUT_ALL = "LOGOUT_ALL", "Logout All"
    SESSION_REVOKED = "SESSION_REVOKED", "Session Revoked"
    REUSE_DETECTED = "REUSE_DETECTED", "Reuse Detected"
    PASSWORD_CHANGED = "PASSWORD_CHANGED", "Password Changed"
    PASSWORD_RESET = "PASSWORD_RESET", "Password Reset"
    EMAIL_CHANGED = "EMAIL_CHANGED", "Email Changed"
    ACCOUNT_SUSPENDED = "ACCOUNT_SUSPENDED", "Account Suspended"
    ACCOUNT_DEACTIVATED = "ACCOUNT_DEACTIVATED", "Account Deactivated"
    ADMIN_REVOKED = "ADMIN_REVOKED", "Admin Revoked"
    IDLE_TIMEOUT = "IDLE_TIMEOUT", "Idle Timeout"
    ABSOLUTE_TIMEOUT = "ABSOLUTE_TIMEOUT", "Absolute Timeout"
    EXPIRED = "EXPIRED", "Expired"


class RefreshTokenRevokedReason(models.TextChoices):
    ROTATED = "ROTATED", "Rotated"
    LOGOUT = "LOGOUT", "Logout"
    LOGOUT_ALL = "LOGOUT_ALL", "Logout All"
    SESSION_REVOKED = "SESSION_REVOKED", "Session Revoked"
    REUSE_DETECTED = "REUSE_DETECTED", "Reuse Detected"
    PASSWORD_CHANGED = "PASSWORD_CHANGED", "Password Changed"
    PASSWORD_RESET = "PASSWORD_RESET", "Password Reset"
    EMAIL_CHANGED = "EMAIL_CHANGED", "Email Changed"
    ACCOUNT_SUSPENDED = "ACCOUNT_SUSPENDED", "Account Suspended"
    ACCOUNT_DEACTIVATED = "ACCOUNT_DEACTIVATED", "Account Deactivated"
    ADMIN_REVOKED = "ADMIN_REVOKED", "Admin Revoked"
    IDLE_TIMEOUT = "IDLE_TIMEOUT", "Idle Timeout"
    ABSOLUTE_TIMEOUT = "ABSOLUTE_TIMEOUT", "Absolute Timeout"
    EXPIRED = "EXPIRED", "Expired"


class AuditTargetType(models.TextChoices):
    ACCOUNT = "ACCOUNT", "Account"
    CUSTOMER_PROFILE = "CUSTOMER_PROFILE", "Customer Profile"
    ADMIN_PERMISSION = "ADMIN_PERMISSION", "Admin Permission"
    SESSION = "SESSION", "Session"
    ACCOUNT_TOKEN = "ACCOUNT_TOKEN", "Account Token"
    PRODUCT = "PRODUCT", "Product"
    CATEGORY = "CATEGORY", "Category"
    INVENTORY = "INVENTORY", "Inventory"
    SALES_ORDER = "SALES_ORDER", "Sales Order"
    INVOICE = "INVOICE", "Invoice"
    QUOTATION = "QUOTATION", "Quotation"
    PAYMENT = "PAYMENT", "Payment"
    REFUND = "REFUND", "Refund"
    STORE_SETTING = "STORE_SETTING", "Store Setting"


class AuditOutcome(models.TextChoices):
    SUCCESS = "SUCCESS", "Success"
    FAILURE = "FAILURE", "Failure"


class PermissionEffect(models.TextChoices):
    ALLOW = "ALLOW", "Allow"
    DENY = "DENY", "Deny"


class AccountTokenPurpose(models.TextChoices):
    PASSWORD_RESET = "PASSWORD_RESET", "Password Reset"
    EMAIL_CHANGE = "EMAIL_CHANGE", "Email Change"
    REACTIVATION = "REACTIVATION", "Reactivation"
    ADMIN_INVITATION = "ADMIN_INVITATION", "Admin Invitation"


class Account(AbstractBaseUser, TimestampedModel):
    """Custom Django User model (table `account`, AD-04).

    Authentication identifier is email + password only (no username field).
    Does not use Django's built-in Groups/Permissions tables (database-schema.md §3.1).
    """

    email = models.EmailField(max_length=254)
    first_name = models.CharField(max_length=100, default="", blank=True)
    last_name = models.CharField(max_length=100, default="", blank=True)
    phone = models.CharField(max_length=20, null=True, blank=True)
    role = models.CharField(
        max_length=10,
        choices=AccountRole.choices,
        default=AccountRole.CUSTOMER,
    )
    is_staff = models.BooleanField(default=False)
    is_superuser = models.BooleanField(default=False)
    status = models.CharField(
        max_length=20,
        choices=AccountStatus.choices,
        default=AccountStatus.ACTIVE,
    )
    token_version = models.IntegerField(default=0)
    date_joined = models.DateTimeField(default=timezone.now)
    password_changed_at = models.DateTimeField(null=True, blank=True)

    objects = AccountManager()

    USERNAME_FIELD = "email"
    EMAIL_FIELD = "email"
    REQUIRED_FIELDS = ["first_name", "last_name"]

    class Meta:
        db_table = "account"
        constraints = [
            models.CheckConstraint(
                condition=Q(role__in=AccountRole.values),
                name="ck_account_role",
            ),
            models.CheckConstraint(
                condition=(Q(role=AccountRole.ADMIN, is_staff=True) | Q(role=AccountRole.CUSTOMER, is_staff=False)),
                name="ck_account_role_staff",
            ),
            models.CheckConstraint(
                condition=(Q(is_superuser=False) | Q(is_staff=True)),
                name="ck_account_superuser_staff",
            ),
            models.CheckConstraint(
                condition=Q(status__in=AccountStatus.values),
                name="ck_account_status",
            ),
            models.CheckConstraint(
                condition=Q(token_version__gte=0),
                name="ck_account_token_version",
            ),
            models.UniqueConstraint(
                fields=["email"],
                name="uq_account_email",
            ),
            models.UniqueConstraint(
                fields=["phone"],
                condition=Q(phone__isnull=False),
                name="uq_account_phone",
            ),
        ]
        indexes = [
            models.Index(fields=["role", "status"], name="ix_account_role_status"),
        ]

    @property
    def is_active(self) -> bool:
        """Derived property for Django auth/admin compatibility; `status` is the sole DB column (AD-04)."""
        return self.status == AccountStatus.ACTIVE

    @is_active.setter
    def is_active(self, value: bool | models.BooleanField[bool, bool]) -> None:
        raise AttributeError(
            "Account.is_active is derived from Account.status (AD-04); update `status` instead."
        )

    @property
    def must_change_password(self) -> bool:
        return self.password_changed_at is None

    def has_perm(self, perm: str, obj=None) -> bool:
        return self.is_active and self.is_superuser

    def has_module_perms(self, app_label: str) -> bool:
        return self.is_active and self.is_superuser

    def save(self, *args, **kwargs):
        if self.email:
            self.email = self.email.strip().lower()
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return self.email


class CustomerProfile(TimestampedModel):
    """Customer-specific half of a customer account (database-schema.md §3.2)."""

    account = models.ForeignKey(
        Account,
        on_delete=models.CASCADE,
        related_name="customer_profiles",
    )
    if TYPE_CHECKING:
        account_id: int
    customer_type = models.CharField(
        max_length=10,
        choices=CustomerType.choices,
        default=CustomerType.INDIVIDUAL,
    )
    company_name = models.CharField(max_length=150, null=True, blank=True)
    tax_registration_number = models.CharField(max_length=30, null=True, blank=True)
    commercial_register_number = models.CharField(max_length=30, null=True, blank=True)
    contact_person_name = models.CharField(max_length=150, null=True, blank=True)
    contact_person_phone = models.CharField(max_length=20, null=True, blank=True)
    contact_person_email = models.EmailField(max_length=254, null=True, blank=True)
    approval_status = models.CharField(
        max_length=20,
        choices=ApprovalStatus.choices,
        default=ApprovalStatus.NOT_REQUIRED,
    )
    reviewed_by = models.ForeignKey(
        Account,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="reviewed_business_profiles",
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)
    rejection_reason = models.TextField(null=True, blank=True)
    preferred_language = models.ForeignKey(
        "localization.Language",
        on_delete=models.RESTRICT,
        db_column="preferred_language_code",
        default="ar",
        related_name="+",
    )

    class Meta:
        db_table = "customer_profile"
        constraints = [
            models.CheckConstraint(
                condition=Q(customer_type__in=CustomerType.values),
                name="ck_customer_profile_type",
            ),
            models.CheckConstraint(
                condition=(
                    Q(
                        customer_type=CustomerType.BUSINESS,
                        company_name__isnull=False,
                        tax_registration_number__isnull=False,
                        commercial_register_number__isnull=False,
                        contact_person_name__isnull=False,
                    )
                    | Q(
                        customer_type=CustomerType.INDIVIDUAL,
                        company_name__isnull=True,
                        tax_registration_number__isnull=True,
                        commercial_register_number__isnull=True,
                        contact_person_name__isnull=True,
                        contact_person_phone__isnull=True,
                        contact_person_email__isnull=True,
                    )
                ),
                name="ck_customer_profile_company_fields",
            ),
            models.CheckConstraint(
                condition=(
                    ~Q(customer_type=CustomerType.BUSINESS)
                    | Q(contact_person_phone__isnull=False)
                    | Q(contact_person_email__isnull=False)
                ),
                name="ck_customer_profile_contact_reachable",
            ),
            models.CheckConstraint(
                condition=Q(approval_status__in=ApprovalStatus.values),
                name="ck_customer_profile_approval_status",
            ),
            models.CheckConstraint(
                condition=(
                    Q(approval_status=ApprovalStatus.NOT_REQUIRED)
                    | Q(customer_type=CustomerType.BUSINESS)
                ),
                name="ck_customer_profile_approval_individual",
            ),
            models.CheckConstraint(
                condition=(
                    Q(
                        approval_status__in=[ApprovalStatus.APPROVED, ApprovalStatus.REJECTED],
                        reviewed_by__isnull=False,
                        reviewed_at__isnull=False,
                    )
                    | Q(approval_status__in=[ApprovalStatus.NOT_REQUIRED, ApprovalStatus.PENDING_REVIEW])
                ),
                name="ck_customer_profile_approval_decided",
            ),
            models.CheckConstraint(
                condition=(
                    ~Q(approval_status=ApprovalStatus.REJECTED)
                    | Q(rejection_reason__isnull=False)
                ),
                name="ck_customer_profile_rejection_reason",
            ),
            models.UniqueConstraint(
                fields=["account"],
                name="uq_customer_profile_account",
            ),
        ]
        indexes = [
            models.Index(fields=["customer_type"], name="ix_customer_profile_type"),
            models.Index(fields=["approval_status", "-updated_at"], name="ix_customer_profile_approval"),
        ]

    def __str__(self) -> str:
        return f"CustomerProfile(account={self.account_id}, type={self.customer_type})"


class Address(TimestampedModel):
    """Saved delivery addresses for a customer (database-schema.md §3.3)."""

    customer = models.ForeignKey(
        CustomerProfile,
        on_delete=models.CASCADE,
        related_name="addresses",
    )
    if TYPE_CHECKING:
        customer_id: int
    label = models.CharField(max_length=50, null=True, blank=True)
    recipient_name = models.CharField(max_length=150)
    phone = models.CharField(max_length=20)
    line1 = models.CharField(max_length=200)
    line2 = models.CharField(max_length=200, null=True, blank=True)
    city = models.CharField(max_length=100)
    governorate = models.CharField(max_length=100)
    postal_code = models.CharField(max_length=20, null=True, blank=True)
    country = models.CharField(max_length=100, default="Egypt")
    is_default = models.BooleanField(default=False)

    class Meta:
        db_table = "address"
        constraints = [
            models.UniqueConstraint(
                fields=["customer"],
                condition=Q(is_default=True),
                name="uq_address_default_per_customer",
            ),
        ]
        indexes = [
            models.Index(fields=["customer"], name="ix_address_customer"),
        ]

    def __str__(self) -> str:
        return f"Address(customer={self.customer_id}, city={self.city})"


class Session(TimestampedModel):
    """One signed-in device session (database-schema.md §3.24)."""

    account = models.ForeignKey(
        Account,
        on_delete=models.CASCADE,
        related_name="sessions",
    )
    if TYPE_CHECKING:
        account_id: int
    started_at = models.DateTimeField(default=timezone.now)
    last_used_at = models.DateTimeField(default=timezone.now)
    idle_expires_at = models.DateTimeField()
    absolute_expires_at = models.DateTimeField()
    device_label = models.CharField(max_length=120, null=True, blank=True)
    user_agent = models.CharField(max_length=255, null=True, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_reason = models.CharField(
        max_length=30,
        choices=SessionRevokedReason.choices,
        null=True,
        blank=True,
    )
    revoked_by = models.ForeignKey(
        Account,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="revoked_sessions",
    )

    class Meta:
        db_table = "session"
        constraints = [
            models.CheckConstraint(
                condition=Q(idle_expires_at__lte=F("absolute_expires_at")),
                name="ck_session_deadlines_ordered",
            ),
            models.CheckConstraint(
                condition=Q(absolute_expires_at__lte=F("started_at") + timedelta(days=7)),
                name="ck_session_absolute_window",
            ),
            models.CheckConstraint(
                condition=Q(idle_expires_at__lte=F("last_used_at") + timedelta(days=1)),
                name="ck_session_idle_window",
            ),
            models.CheckConstraint(
                condition=(
                    Q(revoked_at__isnull=True, revoked_reason__isnull=True)
                    | Q(revoked_at__isnull=False, revoked_reason__isnull=False)
                ),
                name="ck_session_revoked_complete",
            ),
            models.CheckConstraint(
                condition=(
                    Q(revoked_reason__isnull=True)
                    | Q(revoked_reason__in=SessionRevokedReason.values)
                ),
                name="ck_session_revoked_reason",
            ),
            models.CheckConstraint(
                condition=Q(started_at__lte=F("created_at") + timedelta(minutes=1)),
                name="ck_session_started_not_future",
            ),
        ]
        indexes = [
            models.Index(
                fields=["account", "-started_at"],
                condition=Q(revoked_at__isnull=True),
                name="ix_session_account_live",
            ),
            models.Index(
                fields=["absolute_expires_at", "idle_expires_at"],
                name="ix_session_deadline",
            ),
        ]

    def __str__(self) -> str:
        return f"Session(id={self.id}, account={self.account_id})"


class RefreshToken(TimestampedModel):
    """Server-side hashed refresh token rotation chain (database-schema.md §3.22)."""

    session = models.ForeignKey(
        Session,
        on_delete=models.CASCADE,
        related_name="refresh_tokens",
    )
    if TYPE_CHECKING:
        session_id: int
        replaced_by_id: int | None
    token_hash = models.CharField(max_length=64)
    issued_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)
    revoked_reason = models.CharField(
        max_length=30,
        choices=RefreshTokenRevokedReason.choices,
        null=True,
        blank=True,
    )
    replaced_by = models.ForeignKey(
        "self",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="replaces",
    )
    replacement_token_encrypted = models.TextField(null=True, blank=True)
    concurrency_grace_until = models.DateTimeField(null=True, blank=True)
    concurrency_replay_count = models.PositiveSmallIntegerField(default=0)

    class Meta:
        db_table = "refresh_token"
        constraints = [
            models.CheckConstraint(
                condition=Q(token_hash__regex=r"^[0-9a-f]{64}$"),
                name="ck_refresh_token_hash",
            ),
            models.CheckConstraint(
                condition=Q(expires_at__gt=F("issued_at")),
                name="ck_refresh_token_expiry",
            ),
            models.CheckConstraint(
                condition=(
                    Q(revoked_reason__isnull=True)
                    | Q(revoked_reason__in=RefreshTokenRevokedReason.values)
                ),
                name="ck_refresh_token_revoked_reason",
            ),
            models.CheckConstraint(
                condition=(
                    Q(revoked_at__isnull=True, revoked_reason__isnull=True)
                    | Q(revoked_at__isnull=False, revoked_reason__isnull=False)
                ),
                name="ck_refresh_token_revoked_complete",
            ),
            models.CheckConstraint(
                condition=(
                    ~Q(revoked_reason=RefreshTokenRevokedReason.ROTATED)
                    | Q(replaced_by__isnull=False)
                ),
                name="ck_refresh_token_rotated_replaced",
            ),
            models.UniqueConstraint(
                fields=["token_hash"],
                name="uq_refresh_token_hash",
            ),
            models.UniqueConstraint(
                fields=["replaced_by"],
                condition=Q(replaced_by__isnull=False),
                name="uq_refresh_token_replaced",
            ),
        ]
        indexes = [
            models.Index(fields=["session", "expires_at"], name="ix_refresh_token_session"),
        ]

    def __str__(self) -> str:
        return f"RefreshToken(id={self.id}, session={self.session_id})"


class AuditLog(models.Model):
    """Append-only central audit trail (database-schema.md §3.25; no updated_at)."""

    actor_account = models.ForeignKey(
        Account,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="audit_logs",
    )
    actor_role = models.CharField(max_length=20, null=True, blank=True)
    action = models.CharField(max_length=60)
    target_type = models.CharField(max_length=30, choices=AuditTargetType.choices)
    target_id = models.BigIntegerField(null=True, blank=True)
    target_label = models.CharField(max_length=120, null=True, blank=True)
    outcome = models.CharField(max_length=10, choices=AuditOutcome.choices)
    reason = models.CharField(max_length=500, null=True, blank=True)
    previous_values = models.JSONField(null=True, blank=True)
    new_values = models.JSONField(null=True, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=255, null=True, blank=True)
    request_id = models.UUIDField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "audit_log"
        constraints = [
            models.CheckConstraint(
                condition=Q(action__regex=r"^[A-Z][A-Z0-9_]{2,59}$"),
                name="ck_audit_log_action_format",
            ),
            models.CheckConstraint(
                condition=Q(target_type__in=AuditTargetType.values),
                name="ck_audit_log_target_type",
            ),
            models.CheckConstraint(
                condition=Q(outcome__in=AuditOutcome.values),
                name="ck_audit_log_outcome",
            ),
            models.CheckConstraint(
                condition=(~Q(outcome=AuditOutcome.FAILURE) | Q(new_values__isnull=True)),
                name="ck_audit_log_failure_changed_nothing",
            ),
        ]
        indexes = [
            models.Index(fields=["actor_account", "-created_at"], name="ix_audit_log_actor"),
            models.Index(fields=["target_type", "target_id", "-created_at"], name="ix_audit_log_target"),
            models.Index(fields=["action", "-created_at"], name="ix_audit_log_action"),
            models.Index(
                fields=["-created_at"],
                condition=Q(outcome=AuditOutcome.FAILURE),
                name="ix_audit_log_failures",
            ),
        ]

    def __str__(self) -> str:
        return f"AuditLog(action={self.action}, outcome={self.outcome})"


class AdminPermission(TimestampedModel):
    """Per-administrator ALLOW/DENY overrides over baseline (database-schema.md §3.26)."""

    account = models.ForeignKey(
        Account,
        on_delete=models.CASCADE,
        related_name="admin_permissions",
    )
    if TYPE_CHECKING:
        account_id: int
    permission_code = models.CharField(max_length=60)
    effect = models.CharField(max_length=5, choices=PermissionEffect.choices)
    granted_by = models.ForeignKey(
        Account,
        on_delete=models.RESTRICT,
        related_name="granted_admin_permissions",
    )
    reason = models.CharField(max_length=500, null=True, blank=True)

    class Meta:
        db_table = "admin_permission"
        constraints = [
            models.CheckConstraint(
                condition=Q(permission_code__regex=r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,2}$"),
                name="ck_admin_permission_code_format",
            ),
            models.CheckConstraint(
                condition=Q(effect__in=PermissionEffect.values),
                name="ck_admin_permission_effect",
            ),
            models.CheckConstraint(
                condition=~Q(granted_by=F("account")),
                name="ck_admin_permission_not_self_grant",
            ),
            models.UniqueConstraint(
                fields=["account", "permission_code"],
                name="uq_admin_permission_account_code",
            ),
        ]
        indexes = [
            models.Index(fields=["permission_code"], name="ix_admin_permission_code"),
        ]

    def __str__(self) -> str:
        return f"AdminPermission(account={self.account_id}, code={self.permission_code}, effect={self.effect})"


class AccountToken(TimestampedModel):
    """Single-use, purpose-bound 15-minute verification tokens (database-schema.md §3.27)."""

    account = models.ForeignKey(
        Account,
        on_delete=models.CASCADE,
        related_name="account_tokens",
    )
    if TYPE_CHECKING:
        account_id: int
    purpose = models.CharField(max_length=20, choices=AccountTokenPurpose.choices)
    token_hash = models.CharField(max_length=64)
    payload = models.CharField(max_length=254, null=True, blank=True)
    expires_at = models.DateTimeField()
    consumed_at = models.DateTimeField(null=True, blank=True)
    requested_by = models.ForeignKey(
        Account,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="requested_account_tokens",
    )
    requested_ip = models.GenericIPAddressField(null=True, blank=True)

    class Meta:
        db_table = "account_token"
        constraints = [
            models.CheckConstraint(
                condition=Q(token_hash__regex=r"^[0-9a-f]{64}$"),
                name="ck_account_token_hash",
            ),
            models.CheckConstraint(
                condition=Q(purpose__in=AccountTokenPurpose.values),
                name="ck_account_token_purpose",
            ),
            models.CheckConstraint(
                condition=Q(expires_at__gt=F("created_at")),
                name="ck_account_token_expiry",
            ),
            models.CheckConstraint(
                condition=(
                    Q(
                        purpose=AccountTokenPurpose.ADMIN_INVITATION,
                        expires_at__lte=F("created_at") + timedelta(hours=24),
                    )
                    | (
                        ~Q(purpose=AccountTokenPurpose.ADMIN_INVITATION)
                        & Q(expires_at__lte=F("created_at") + timedelta(minutes=15))
                    )
                ),
                name="ck_account_token_short_lived",
            ),
            models.CheckConstraint(
                condition=(
                    ~Q(purpose=AccountTokenPurpose.EMAIL_CHANGE)
                    | Q(payload__isnull=False)
                ),
                name="ck_account_token_payload",
            ),
            models.UniqueConstraint(
                fields=["token_hash"],
                name="uq_account_token_hash",
            ),
        ]
        indexes = [
            models.Index(
                fields=["account", "purpose", "-created_at"],
                name="ix_account_token_account_purpose",
            ),
            models.Index(fields=["expires_at"], name="ix_account_token_expiry"),
        ]

    def __str__(self) -> str:
        return f"AccountToken(account={self.account_id}, purpose={self.purpose})"


class NotificationEventType(models.TextChoices):
    BUSINESS_APPLICATION_APPROVED = (
        "BUSINESS_APPLICATION_APPROVED",
        "Business Application Approved",
    )
    BUSINESS_APPLICATION_REJECTED = (
        "BUSINESS_APPLICATION_REJECTED",
        "Business Application Rejected",
    )


class NotificationOutboxStatus(models.TextChoices):
    PENDING = "PENDING", "Pending"
    PROCESSING = "PROCESSING", "Processing"
    SENT = "SENT", "Sent"
    FAILED = "FAILED", "Failed"


class NotificationOutbox(TimestampedModel):
    """Durable database-backed Outbox for transactional customer notifications (WP-F08 R3)."""

    event_type = models.CharField(
        max_length=50,
        choices=NotificationEventType.choices,
    )
    dedupe_key = models.CharField(max_length=128)
    target_type = models.CharField(max_length=40, default=AuditTargetType.CUSTOMER_PROFILE)
    target_id = models.BigIntegerField()
    recipient_email = models.EmailField(max_length=254)
    language = models.CharField(max_length=10, default="en")
    payload = models.JSONField(default=dict)
    status = models.CharField(
        max_length=16,
        choices=NotificationOutboxStatus.choices,
        default=NotificationOutboxStatus.PENDING,
    )
    attempt_count = models.PositiveSmallIntegerField(default=0)
    max_attempts = models.PositiveSmallIntegerField(default=5)
    next_attempt_at = models.DateTimeField(default=timezone.now)
    lease_expires_at = models.DateTimeField(null=True, blank=True)
    claimed_by = models.CharField(max_length=120, null=True, blank=True)
    claim_token = models.UUIDField(null=True, blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    last_error = models.CharField(max_length=500, null=True, blank=True)

    class Meta:
        db_table = "notification_outbox"
        constraints = [
            models.UniqueConstraint(
                fields=["dedupe_key"],
                name="uq_notification_outbox_dedupe_key",
            ),
            models.CheckConstraint(
                condition=Q(event_type__in=NotificationEventType.values),
                name="ck_notif_outbox_event_type",
            ),
            models.CheckConstraint(
                condition=Q(status__in=NotificationOutboxStatus.values),
                name="ck_notif_outbox_status",
            ),
            models.CheckConstraint(
                condition=Q(attempt_count__gte=0),
                name="ck_notif_outbox_attempts",
            ),
            models.CheckConstraint(
                condition=Q(max_attempts__gte=1),
                name="ck_notif_outbox_max_attempts",
            ),
        ]
        indexes = [
            models.Index(
                fields=["status", "next_attempt_at"],
                name="ix_notif_outbox_due",
            ),
            models.Index(
                fields=["status", "lease_expires_at"],
                name="ix_notif_outbox_lease",
            ),
            models.Index(
                fields=["target_type", "target_id"],
                name="ix_notif_outbox_target",
            ),
        ]

    def __str__(self) -> str:
        return f"NotificationOutbox(id={self.id}, event={self.event_type}, status={self.status})"
