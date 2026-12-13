import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";

import { AppProviders } from "../../src/app/providers.jsx";
import AccountSecurityRoute from "../../src/route-modules/customer/account-security.jsx";
import { clearAccessToken, getAccessToken } from "../../src/services/tokenStore.js";

const DEFAULT_EMPTY_CART = {
  id: 1,
  currency: "EGP",
  item_count: 0,
  subtotal: "0.00",
  vat_rate: "0.1400",
  vat_amount: "0.00",
  shipping_fee: "0.00",
  total: "0.00",
  lines: [],
};

const server = setupServer(
  http.get("/api/v1/cart/", () => HttpResponse.json(DEFAULT_EMPTY_CART))
);

const CUSTOMER_ACCOUNT = {
  id: "u-200",
  email: "buyer@serco.eg",
  full_name: "Mona Serco",
  role: "CUSTOMER",
  must_change_password: false,
};

function setupAuthenticatedHandlers(closeHandler) {
  server.use(
    http.post("/api/v1/auth/refresh/", () =>
      HttpResponse.json({
        access: "customer-jwt-token",
        access_expires_at: "2026-12-12T12:15:00Z",
        idle_expires_at: "2026-12-13T12:00:00Z",
        absolute_expires_at: "2026-12-19T12:00:00Z",
      })
    ),
    http.get("/api/v1/auth/me/", () => HttpResponse.json(CUSTOMER_ACCOUNT)),
    http.get("/api/v1/auth/sessions/", () => HttpResponse.json([])),
    closeHandler
  );
}

function renderAccountSecurity(locale = "en") {
  return render(
    <MemoryRouter initialEntries={[`/${locale}/account/security`]}>
      <AppProviders locale={locale}>
        <Routes>
          <Route path={`/${locale}/account/security`} element={<AccountSecurityRoute />} />
          <Route path={`/${locale}/`} element={<div data-testid="home-page">Home</div>} />
          <Route
            path={`/${locale}/signin`}
            element={<div data-testid="signin-page">Sign In</div>}
          />
        </Routes>
      </AppProviders>
    </MemoryRouter>
  );
}

async function submitClosureForm(user, password) {
  const passwordInput = document.getElementById("sec-close-pw");
  await user.clear(passwordInput);
  await user.type(passwordInput, password);
  const submitBtn = screen.getByRole("button", { name: "Confirm Account Closure" });
  await user.click(submitBtn);

  const dialog = await screen.findByRole("dialog");
  const confirmBtn = within(dialog).getByRole("button", { name: "Confirm Account Closure" });
  await user.click(confirmBtn);
}

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  clearAccessToken();
});
afterAll(() => server.close());

describe("WP-F02 FE-02: Account Closure & OBLIGATIONS_PENDING Handling", () => {
  it("sends POST /api/v1/me/close/ with current_password, clears auth, and redirects on 204", async () => {
    const user = userEvent.setup();
    let capturedBody = null;
    let capturedAuth = null;

    setupAuthenticatedHandlers(
      http.post("/api/v1/me/close/", async ({ request }) => {
        capturedBody = await request.json();
        capturedAuth = request.headers.get("authorization");
        return new HttpResponse(null, { status: 204 });
      })
    );

    renderAccountSecurity("en");
    expect(await screen.findByRole("heading", { name: "Close Account" })).toBeInTheDocument();

    await submitClosureForm(user, "MyPassword123!");

    expect(await screen.findByTestId("home-page")).toBeInTheDocument();
    expect(screen.queryByTestId("signin-page")).not.toBeInTheDocument();
    expect(capturedBody).toEqual({ current_password: "MyPassword123!" });
    expect(capturedAuth).toBe("Bearer customer-jwt-token");
    expect(getAccessToken()).toBeNull();
  });

  it("handles 409 OBLIGATIONS_PENDING without clearing auth or redirecting, shows details, and allows retry", async () => {
    const user = userEvent.setup();
    let attempts = 0;

    setupAuthenticatedHandlers(
      http.post("/api/v1/me/close/", () => {
        attempts += 1;
        if (attempts === 1) {
          return HttpResponse.json(
            {
              error: {
                code: "OBLIGATIONS_PENDING",
                message: "Cannot close account while pending orders or unpaid invoices exist.",
                details: { pending_orders: 2, unpaid_invoices: 1 },
              },
            },
            { status: 409 }
          );
        }
        return new HttpResponse(null, { status: 204 });
      })
    );

    renderAccountSecurity("en");
    expect(await screen.findByRole("heading", { name: "Close Account" })).toBeInTheDocument();

    await submitClosureForm(user, "MyPassword123!");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Cannot close account while pending orders or unpaid invoices exist."
    );
    expect(alert).toHaveTextContent('"pending_orders": 2');
    expect(alert).toHaveTextContent('"unpaid_invoices": 1');

    // Auth state and access token remain intact; user stays on Account Security (no logout/redirect).
    expect(getAccessToken()).toBe("customer-jwt-token");
    expect(screen.queryByTestId("signin-page")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Close Account" })).toBeInTheDocument();

    // User retries after resolving obligations and succeeds.
    await submitClosureForm(user, "MyPassword123!");
    expect(await screen.findByTestId("home-page")).toBeInTheDocument();
    expect(screen.queryByTestId("signin-page")).not.toBeInTheDocument();
    expect(attempts).toBe(2);
    expect(getAccessToken()).toBeNull();
  });

  it("does not render OBLIGATIONS_PENDING details for other 409 errors and keeps auth intact", async () => {
    const user = userEvent.setup();

    setupAuthenticatedHandlers(
      http.post("/api/v1/me/close/", () =>
        HttpResponse.json(
          {
            error: {
              code: "ACCOUNT_STATE_CONFLICT",
              message: "Account state conflict occurred.",
              details: { state: "LOCKED" },
            },
          },
          { status: 409 }
        )
      )
    );

    renderAccountSecurity("en");
    expect(await screen.findByRole("heading", { name: "Close Account" })).toBeInTheDocument();

    await submitClosureForm(user, "MyPassword123!");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Account state conflict occurred.");
    expect(alert).not.toHaveTextContent('"state": "LOCKED"');
    expect(getAccessToken()).toBe("customer-jwt-token");
    await waitFor(() => {
      expect(screen.queryByTestId("signin-page")).not.toBeInTheDocument();
    });
  });

  it("navigates to /ar/ public home page after successful closure in Arabic RTL", async () => {
    const user = userEvent.setup();
    setupAuthenticatedHandlers(
      http.post("/api/v1/me/close/", () => new HttpResponse(null, { status: 204 }))
    );

    renderAccountSecurity("ar");
    expect(await screen.findByRole("heading", { name: "إغلاق الحساب" })).toBeInTheDocument();

    const passwordInput = document.getElementById("sec-close-pw");
    await user.type(passwordInput, "MyPassword123!");
    await user.click(screen.getByRole("button", { name: "تأكيد إغلاق الحساب" }));

    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "تأكيد إغلاق الحساب" }));

    expect(await screen.findByTestId("home-page")).toBeInTheDocument();
    expect(screen.queryByTestId("signin-page")).not.toBeInTheDocument();
    expect(getAccessToken()).toBeNull();
  });
});
