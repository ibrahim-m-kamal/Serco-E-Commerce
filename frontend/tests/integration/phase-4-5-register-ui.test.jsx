import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";

import { AppProviders } from "../../src/app/providers.jsx";
import RegisterRoute from "../../src/route-modules/auth/register.jsx";
import { clearAccessToken } from "../../src/services/tokenStore.js";
import { evaluatePasswordPolicy } from "../../src/utils/passwordPolicy.js";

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

describe("Phase 4.5: Password Policy, Checklist & Register Page", () => {
  it("evaluatePasswordPolicy enforces all 5 rules strictly (English letters only)", () => {
    expect(evaluatePasswordPolicy("")).toEqual({
      minLength: false,
      lowercase: false,
      uppercase: false,
      number: false,
      special: false,
      isValid: false,
    });
    expect(evaluatePasswordPolicy("Ab1!567").minLength).toBe(false);
    expect(evaluatePasswordPolicy("Ab1!567").isValid).toBe(false);

    expect(evaluatePasswordPolicy("Abcdef1!").isValid).toBe(true);
    expect(evaluatePasswordPolicy("ABCDEF1!").lowercase).toBe(false);
    expect(evaluatePasswordPolicy("abcdef1!").uppercase).toBe(false);
    expect(evaluatePasswordPolicy("Abcdefg!").number).toBe(false);
    expect(evaluatePasswordPolicy("Abcdef12").special).toBe(false);

    // Non-English letters must NOT satisfy English lowercase/uppercase rules
    const arabicResult = evaluatePasswordPolicy("أبتثجحخ1!");
    expect(arabicResult.lowercase).toBe(false);
    expect(arabicResult.uppercase).toBe(false);
    expect(arabicResult.isValid).toBe(false);
  });

  it("RegisterRoute: live checklist, button enablement, confirm password exact match, and duplicate-click prevention", async () => {
    const user = userEvent.setup();
    let registerCalls = 0;

    server.use(
      http.post("/api/v1/auth/register/", async ({ request }) => {
        registerCalls += 1;
        const body = await request.json();
        expect(body.confirm_password).toBeUndefined();
        await new Promise((r) => setTimeout(r, 80));
        return HttpResponse.json(
          {
            access: "new-jwt",
            access_expires_at: "2026-12-12T12:15:00Z",
            account: {
              id: "u-new",
              email: body.email,
              full_name: `${body.first_name} ${body.last_name}`,
              role: "CUSTOMER",
              must_change_password: false,
            },
          },
          { status: 201 }
        );
      })
    );

    render(
      <MemoryRouter initialEntries={["/en/register"]}>
        <AppProviders locale="en">
          <Routes>
            <Route path="/:lang/register" element={<RegisterRoute />} />
            <Route path="/:lang/" element={<div data-testid="home-after-reg">Home</div>} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    const submitBtn = screen.getByRole("button", { name: "Create Account" });
    expect(submitBtn).toBeDisabled();

    // All 5 checklist items initially unsatisfied
    expect(screen.getByTestId("pw-rule-minLength")).toHaveAttribute("data-satisfied", "false");
    expect(screen.getByTestId("pw-rule-lowercase")).toHaveAttribute("data-satisfied", "false");
    expect(screen.getByTestId("pw-rule-uppercase")).toHaveAttribute("data-satisfied", "false");
    expect(screen.getByTestId("pw-rule-number")).toHaveAttribute("data-satisfied", "false");
    expect(screen.getByTestId("pw-rule-special")).toHaveAttribute("data-satisfied", "false");

    await user.type(screen.getByLabelText(/First Name/i), "Ahmed");
    await user.type(screen.getByLabelText(/Last Name/i), "Serco");
    await user.type(screen.getByLabelText(/Email/i), "bad-email");
    await user.type(screen.getByLabelText(/^Password/i), "weak");
    expect(submitBtn).toBeDisabled();

    // Fill confirm password with mismatch -> button ENABLES (all required non-empty)
    await user.type(screen.getByLabelText(/Confirm Password/i), "different");
    expect(submitBtn).toBeEnabled();

    // Submit with invalid email + weak password + mismatch -> blocked by Zod, 0 API calls
    await user.click(submitBtn);
    expect(await screen.findByText(/Please enter a valid email address/i)).toBeInTheDocument();
    expect(screen.getByText(/Passwords do not match/i)).toBeInTheDocument();
    expect(registerCalls).toBe(0);

    // Fix email & enter strong password -> all 5 checklist rules turn satisfied
    await user.clear(screen.getByLabelText(/Email/i));
    await user.type(screen.getByLabelText(/Email/i), "ahmed@hazet.eg");
    await user.clear(screen.getByLabelText(/^Password/i));
    await user.type(screen.getByLabelText(/^Password/i), "Hazet2026!");

    expect(screen.getByTestId("pw-rule-minLength")).toHaveAttribute("data-satisfied", "true");
    expect(screen.getByTestId("pw-rule-lowercase")).toHaveAttribute("data-satisfied", "true");
    expect(screen.getByTestId("pw-rule-uppercase")).toHaveAttribute("data-satisfied", "true");
    expect(screen.getByTestId("pw-rule-number")).toHaveAttribute("data-satisfied", "true");
    expect(screen.getByTestId("pw-rule-special")).toHaveAttribute("data-satisfied", "true");

    // Trailing space in confirm password must still mismatch (exact comparison)
    await user.clear(screen.getByLabelText(/Confirm Password/i));
    await user.type(screen.getByLabelText(/Confirm Password/i), "Hazet2026! ");
    await user.click(submitBtn);
    expect(registerCalls).toBe(0);

    // Exact match -> submits once even on double click
    await user.clear(screen.getByLabelText(/Confirm Password/i));
    await user.type(screen.getByLabelText(/Confirm Password/i), "Hazet2026!");
    await waitFor(() =>
      expect(screen.queryByText(/Passwords do not match/i)).not.toBeInTheDocument()
    );

    await user.click(submitBtn);
    await user.click(submitBtn);

    await waitFor(() => expect(screen.getByTestId("home-after-reg")).toBeInTheDocument());
    expect(registerCalls).toBe(1);
  }, 15000);

  it("RegisterRoute: renders Arabic RTL checklist and both password visibility toggles", async () => {
    render(
      <MemoryRouter initialEntries={["/ar/register"]}>
        <AppProviders locale="ar">
          <Routes>
            <Route path="/:lang/register" element={<RegisterRoute />} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    expect(document.documentElement.dir).toBe("rtl");
    expect(screen.getByText("8 أحرف على الأقل")).toBeInTheDocument();
    expect(screen.getByText("حرف إنجليزي صغير")).toBeInTheDocument();
    expect(screen.getByText("حرف إنجليزي كبير")).toBeInTheDocument();
    expect(screen.getByText("رقم واحد على الأقل")).toBeInTheDocument();
    expect(screen.getByText("علامة مميزة واحدة على الأقل")).toBeInTheDocument();
    expect(screen.getAllByTestId("password-visibility-toggle")).toHaveLength(2);
  });
});
