import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AppProviders } from "../../src/app/providers.jsx";
import { DataTable } from "../../src/components/common/DataTable.jsx";
import { PriceDisplay } from "../../src/components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../src/components/common/StatusBadge.jsx";
import { ConfirmDialog } from "../../src/components/feedback/ConfirmDialog.jsx";
import { EmptyState } from "../../src/components/feedback/EmptyState.jsx";
import { ErrorState } from "../../src/components/feedback/ErrorState.jsx";
import { PageSkeleton } from "../../src/components/skeletons/Skeletons.jsx";
import { AppButton } from "../../src/components/ui/AppButton.jsx";
import { AppCheckbox, AppRadio, AppSwitch } from "../../src/components/ui/AppChecks.jsx";
import { AppInput } from "../../src/components/ui/AppInput.jsx";
import { AppSelect } from "../../src/components/ui/AppSelect.jsx";
import { AppTextarea } from "../../src/components/ui/AppTextarea.jsx";
import { IconButton } from "../../src/components/ui/IconButton.jsx";
import { useAuth } from "../../src/contexts/AuthContext.jsx";
import { useCart } from "../../src/contexts/CartContext.jsx";
import { useLocale } from "../../src/contexts/LocaleContext.jsx";
import { LOCALE_STORAGE_KEY } from "../../src/localization/localeConfig.js";

function ContextProbe() {
  const auth = useAuth();
  const locale = useLocale();
  const cart = useCart();
  return (
    <div>
      <span data-testid="auth-status">{auth.status}</span>
      <span data-testid="locale-code">{locale.locale}</span>
      <span data-testid="cart-count">{cart.itemCount}</span>
    </div>
  );
}

describe("Global Providers & Design System Components", () => {
  it("provides Auth, Locale, and Cart contexts and sets RTL/LTR on documentElement", () => {
    const { rerender } = render(
      <AppProviders locale="ar" skipInitialRestore>
        <ContextProbe />
      </AppProviders>
    );
    expect(screen.getByTestId("auth-status")).toHaveTextContent("anonymous");
    expect(screen.getByTestId("locale-code")).toHaveTextContent("ar");
    expect(screen.getByTestId("cart-count")).toHaveTextContent("0");
    expect(document.documentElement.lang).toBe("ar");
    expect(document.documentElement.dir).toBe("rtl");
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("ar");

    rerender(
      <AppProviders locale="en" skipInitialRestore>
        <ContextProbe />
      </AppProviders>
    );
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
  });

  it("renders accessible Design System components (buttons, forms, feedback, data, skeletons)", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    render(
      <AppProviders locale="en" skipInitialRestore>
        <AppButton loading>Saving</AppButton>
        <IconButton icon={<span>X</span>} label="Close panel" />
        <AppInput id="email" label="Email" error="Invalid email" required />
        <AppSelect id="lang" label="Language" options={[{ value: "ar", label: "Arabic" }]} />
        <AppCheckbox id="agree" label="Agree" />
        <AppRadio id="r1" name="g" label="Option 1" />
        <AppSwitch id="s1" label="Active" />
        <StatusBadge status="CONFIRMED" />
        <PriceDisplay amount="250.00" currency="EGP" locale="en" />
        <DataTable columns={[{ key: "sku", header: "SKU" }]} rows={[{ id: 1, sku: "HAZET-1" }]} />
        <EmptyState title="Empty" description="Nothing here" />
        <ErrorState title="Failed" message="Try again" onRetry={onRetry} />
        <PageSkeleton />
      </AppProviders>
    );

    expect(screen.getByRole("button", { name: /saving/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Close panel" })).toBeInTheDocument();
    expect(screen.getByLabelText(/email/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("HAZET-1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("links helpText and error via unique aria-describedby IDs including AppTextarea", () => {
    render(
      <AppProviders locale="en" skipInitialRestore>
        <AppInput id="phone" label="Phone" helpText="Include country code" />
        <AppTextarea id="notes" label="Order Notes" error="Notes are required" required />
        <AppInput id="plain" label="Plain Field" />
      </AppProviders>
    );

    const phone = screen.getByLabelText("Phone");
    const phoneDescId = phone.getAttribute("aria-describedby");
    expect(phoneDescId).toBeTruthy();
    expect(document.getElementById(phoneDescId)).toHaveTextContent("Include country code");

    const notes = screen.getByLabelText(/Order Notes/i);
    const notesDescId = notes.getAttribute("aria-describedby");
    expect(notesDescId).toBeTruthy();
    expect(notesDescId).not.toBe(phoneDescId);
    expect(document.getElementById(notesDescId)).toHaveTextContent("Notes are required");
    expect(notes).toHaveAttribute("aria-invalid", "true");

    const plain = screen.getByLabelText("Plain Field");
    expect(plain.getAttribute("aria-describedby")).toBeNull();
  });

  it("dismisses ConfirmDialog when pressing Escape", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onConfirm = vi.fn();

    render(
      <AppProviders locale="en" skipInitialRestore>
        <ConfirmDialog
          show
          title="Delete Item"
          message="Are you sure?"
          onCancel={onCancel}
          onConfirm={onConfirm}
        />
      </AppProviders>
    );

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
