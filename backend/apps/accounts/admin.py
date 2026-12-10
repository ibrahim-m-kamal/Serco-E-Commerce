from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin

from apps.accounts.forms import AccountAdminChangeForm, AccountAdminCreationForm
from apps.accounts.models import (
    Account,
    AccountToken,
    Address,
    AdminPermission,
    AuditLog,
    CustomerProfile,
    RefreshToken,
    Session,
)


@admin.register(Account)
class AccountAdmin(BaseUserAdmin):
    form = AccountAdminChangeForm
    add_form = AccountAdminCreationForm

    list_display = ("id", "email", "role", "status", "is_staff", "is_superuser", "date_joined")
    list_filter = ("role", "status", "is_staff", "is_superuser")
    search_fields = ("email", "first_name", "last_name", "phone")
    ordering = ("-date_joined",)
    filter_horizontal = ()

    fieldsets = (
        (None, {"fields": ("email", "password")}),
        ("Personal info", {"fields": ("first_name", "last_name", "phone")}),
        ("Role & status", {"fields": ("role", "is_staff", "is_superuser", "status", "token_version")}),
        ("Important dates", {"fields": ("last_login", "date_joined", "password_changed_at")}),
    )
    add_fieldsets = (
        (
            None,
            {
                "classes": ("wide",),
                "fields": (
                    "email",
                    "first_name",
                    "last_name",
                    "phone",
                    "role",
                    "is_staff",
                    "is_superuser",
                    "status",
                    "password1",
                    "password2",
                ),
            },
        ),
    )


@admin.register(CustomerProfile)
class CustomerProfileAdmin(admin.ModelAdmin):
    list_display = ("id", "account", "customer_type", "approval_status", "preferred_language")
    list_filter = ("customer_type", "approval_status")
    search_fields = ("account__email", "company_name")


@admin.register(Address)
class AddressAdmin(admin.ModelAdmin):
    list_display = ("id", "customer", "city", "governorate", "is_default")


@admin.register(Session)
class SessionAdmin(admin.ModelAdmin):
    list_display = ("id", "account", "started_at", "idle_expires_at", "absolute_expires_at", "revoked_at")


@admin.register(RefreshToken)
class RefreshTokenAdmin(admin.ModelAdmin):
    list_display = ("id", "session", "issued_at", "expires_at", "revoked_at", "revoked_reason")


@admin.register(AuditLog)
class AuditLogAdmin(admin.ModelAdmin):
    list_display = ("id", "action", "target_type", "outcome", "actor_account", "created_at")
    list_filter = ("outcome", "target_type")

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(AdminPermission)
class AdminPermissionAdmin(admin.ModelAdmin):
    list_display = ("id", "account", "permission_code", "effect", "granted_by")


@admin.register(AccountToken)
class AccountTokenAdmin(admin.ModelAdmin):
    list_display = ("id", "account", "purpose", "expires_at", "consumed_at")
