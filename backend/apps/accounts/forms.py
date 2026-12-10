"""Django Admin forms for the custom Account model (development-only per AD-43, CR-004)."""
from django import forms
from django.contrib.auth.forms import ReadOnlyPasswordHashField
from django.utils import timezone

from apps.accounts.models import Account, AccountRole


class AccountAdminCreationForm(forms.ModelForm):
    """Creates an Account in dev Django Admin with validated, hashed password."""

    password1 = forms.CharField(label="Password", widget=forms.PasswordInput)
    password2 = forms.CharField(label="Password confirmation", widget=forms.PasswordInput)

    class Meta:
        model = Account
        fields = ("email", "first_name", "last_name", "phone", "role", "is_staff", "is_superuser", "status")

    def clean_password2(self):
        p1 = self.cleaned_data.get("password1")
        p2 = self.cleaned_data.get("password2")
        if p1 and p2 and p1 != p2:
            raise forms.ValidationError("Passwords do not match.")
        return p2

    def clean(self):
        super().clean()
        cleaned = self.cleaned_data
        role = cleaned.get("role")
        is_staff = cleaned.get("is_staff")
        is_superuser = cleaned.get("is_superuser")
        if role == AccountRole.CUSTOMER and (is_staff or is_superuser):
            raise forms.ValidationError("Customer accounts cannot have is_staff or is_superuser.")
        if role == AccountRole.ADMIN and not is_staff:
            raise forms.ValidationError("Admin accounts must have is_staff=True.")
        if is_superuser and not is_staff:
            raise forms.ValidationError("Super Admin accounts must have is_staff=True.")
        return cleaned

    def save(self, commit=True):
        account = super().save(commit=False)
        account.set_password(self.cleaned_data["password1"])
        if account.password_changed_at is None:
            account.password_changed_at = timezone.now()
        if commit:
            account.save()
        return account


class AccountAdminChangeForm(forms.ModelForm):
    """Edits an Account in dev Django Admin without ever displaying raw passwords."""

    password = ReadOnlyPasswordHashField(
        label="Password",
        help_text="Raw passwords are not stored. Password changes use Django's hashing helpers.",
    )

    class Meta:
        model = Account
        fields = (
            "email",
            "password",
            "first_name",
            "last_name",
            "phone",
            "role",
            "is_staff",
            "is_superuser",
            "status",
            "token_version",
            "password_changed_at",
        )
