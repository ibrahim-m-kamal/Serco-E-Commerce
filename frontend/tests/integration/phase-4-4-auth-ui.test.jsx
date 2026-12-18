import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";
import { vi } from "vitest";

import { AppProviders } from "../../src/app/providers.jsx";
import { AppButton } from "../../src/components/ui/AppButton.jsx";
import { AppInput } from "../../src/components/ui/AppInput.jsx";
import ForgotPasswordRoute from "../../src/route-modules/auth/forgot-password.jsx";
import ReactivateRoute from "../../src/route-modules/auth/reactivate.jsx";
import SignInRoute from "../../src/route-modules/auth/signin.jsx";
import { clearAccessToken } from "../../src/services/tokenStore.js";

const server = setupServer(
  http.post("/api/v1/auth/refresh/", () =>
    HttpResponse.json({ error: { code: "REFRESH_INVALID", message: "No cookie" } }, { status: 401 })
  )
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  clearAccessToken();
});
afterAll(() => server.close());

describe("Phase 4.4: Shared Interaction System & Auth Pages", () => {
  it("AppButton: disabled and loading states block clicks and restore cleanly", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();

    const { rerender } = render(
      <AppProviders locale="en">
        <AppButton disabled onClick={onClick}>
          Submit
        </AppButton>
      </AppProviders>
    );

    const btn = screen.getByRole("button", { name: "Submit" });
    expect(btn).toBeDisabled();
    await user.click(btn);
    expect(onClick).not.toHaveBeenCalled();

    rerender(
      <AppProviders locale="en">
        <AppButton loading onClick={onClick} loadingLabel="Loading...">
          Submit
        </AppButton>
      </AppProviders>
    );
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("aria-busy", "true");
    expect(screen.getByTestId("app-button-spinner")).toBeInTheDocument();
    await user.click(btn);
    expect(onClick).not.toHaveBeenCalled();

    rerender(
      <AppProviders locale="en">
        <AppButton loading={false} onClick={onClick}>
          Submit
        </AppButton>
      </AppProviders>
    );
    expect(btn).toBeEnabled();
    expect(screen.queryByTestId("app-button-spinner")).not.toBeInTheDocument();
    await user.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("AppInput: fixed required asterisk stays visible while typing and after clearing", async () => {
    const user = userEvent.setup();
    render(
      <AppProviders locale="en">
        <AppInput id="test-email" label="Email" required />
      </AppProviders>
    );

    const asterisk = screen.getByTestId("required-field-asterisk");
    expect(asterisk).toHaveTextContent("*");
    expect(asterisk.tagName).toBe("SPAN");

    const input = screen.getByLabelText(/Email/i);
    await user.type(input, "user@hazet.eg");
    expect(screen.getByTestId("required-field-asterisk")).toHaveTextContent("*");

    await user.clear(input);
    expect(screen.getByTestId("required-field-asterisk")).toHaveTextContent("*");
  });

  it("SignInRoute: enables button when both fields are non-empty, defers format errors to submit, and prevents duplicate requests", async () => {
    const user = userEvent.setup();
    let loginCalls = 0;

    server.use(
      http.post("/api/v1/auth/login/", async () => {
        loginCalls += 1;
        await new Promise((r) => setTimeout(r, 80));
        return HttpResponse.json(
          { error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password." } },
          { status: 401 }
        );
      })
    );

    render(
      <MemoryRouter initialEntries={["/en/signin"]}>
        <AppProviders locale="en">
          <Routes>
            <Route path="/:lang/signin" element={<SignInRoute />} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    const submitBtn = screen.getByRole("button", { name: "Sign In" });
    const emailInput = screen.getByLabelText(/Email/i);
    const passwordInput = screen.getByLabelText(/Password/i);

    // 1. Both empty -> disabled, both asterisks visible
    expect(submitBtn).toBeDisabled();
    expect(screen.getAllByTestId("required-field-asterisk")).toHaveLength(2);

    // 2. Filled email + empty password -> disabled
    await user.type(emailInput, "not-an-email");
    expect(submitBtn).toBeDisabled();
    expect(screen.queryByText(/valid email/i)).not.toBeInTheDocument();

    // 3. Empty email + filled password -> disabled
    await user.clear(emailInput);
    await user.type(passwordInput, "Secret123!");
    expect(submitBtn).toBeDisabled();

    // 4. Invalid email + filled password -> ENABLED, still no premature error
    await user.type(emailInput, "not-an-email");
    expect(submitBtn).toBeEnabled();
    expect(screen.queryByText(/valid email/i)).not.toBeInTheDocument();

    // 5. Password visibility toggle preserves value
    const toggleBtn = screen.getByRole("button", { name: "Show password" });
    expect(passwordInput).toHaveAttribute("type", "password");
    await user.click(toggleBtn);
    expect(passwordInput).toHaveAttribute("type", "text");
    expect(passwordInput).toHaveValue("Secret123!");
    expect(screen.getByRole("button", { name: "Hide password" })).toBeInTheDocument();

    // 6. Submitting invalid email shows localized validation error without calling API
    await user.click(submitBtn);
    expect(await screen.findByText(/Please enter a valid email address/i)).toBeInTheDocument();
    expect(loginCalls).toBe(0);

    // 7. Correcting email clears error, and duplicate clicks during loading send only 1 request
    await user.clear(emailInput);
    await user.type(emailInput, "user@hazet.eg");
    await waitFor(() => expect(screen.queryByText(/valid email/i)).not.toBeInTheDocument());

    await user.click(submitBtn);
    await user.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Invalid email or password.");
    });
    expect(loginCalls).toBe(1);
    expect(submitBtn).toBeEnabled();
  });

  it("ForgotPasswordRoute & ReactivateRoute: keep fixed asterisks and existing workflows intact", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/v1/auth/password/reset/", () => new HttpResponse(null, { status: 202 }))
    );

    const { unmount } = render(
      <MemoryRouter initialEntries={["/ar/forgot-password"]}>
        <AppProviders locale="ar">
          <Routes>
            <Route path="/:lang/forgot-password" element={<ForgotPasswordRoute />} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    const forgotBtn = screen.getByRole("button", { name: "نسيت كلمة المرور" });
    expect(forgotBtn).toBeDisabled();
    expect(screen.getByTestId("required-field-asterisk")).toHaveTextContent("*");

    await user.type(screen.getByLabelText(/البريد الإلكتروني/i), "buyer@hazet.eg");
    await waitFor(() => expect(forgotBtn).toBeEnabled());
    await user.click(forgotBtn);
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());
    unmount();

    render(
      <MemoryRouter initialEntries={["/ar/reactivate"]}>
        <AppProviders locale="ar">
          <Routes>
            <Route path="/:lang/reactivate" element={<ReactivateRoute />} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    const reactBtn = screen.getByRole("button", { name: "إرسال رمز إعادة التفعيل" });
    expect(reactBtn).toBeDisabled();
    expect(screen.getAllByTestId("required-field-asterisk")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "إظهار كلمة المرور" })).toBeInTheDocument();
  });
});
