import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";

import { AppProviders } from "../../src/app/providers.jsx";
import { RequireAuth } from "../../src/app/RequireAuth.jsx";
import { useAuth } from "../../src/contexts/AuthContext.jsx";
import ConfirmEmailChangeRoute from "../../src/route-modules/auth/confirm-email-change.jsx";
import ForgotPasswordRoute from "../../src/route-modules/auth/forgot-password.jsx";
import ReactivateRoute from "../../src/route-modules/auth/reactivate.jsx";
import RegisterRoute from "../../src/route-modules/auth/register.jsx";
import ResetPasswordRoute from "../../src/route-modules/auth/reset-password.jsx";
import SignInRoute from "../../src/route-modules/auth/signin.jsx";
import AccountSecurityRoute from "../../src/route-modules/customer/account-security.jsx";
import CustomerLayout from "../../src/route-modules/customer/customer-layout.jsx";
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

const server = setupServer(http.get("/api/v1/cart/", () => HttpResponse.json(DEFAULT_EMPTY_CART)));

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  clearAccessToken();
});
afterAll(() => server.close());

function AuthStatusProbe() {
  const { status, user, isAuthenticated, logout } = useAuth();
  return (
    <div>
      <span data-testid="status">{status}</span>
      <span data-testid="user-email">{user?.email || "none"}</span>
      <span data-testid="is-auth">{String(isAuthenticated)}</span>
      <button type="button" onClick={() => logout()}>
        Do Logout
      </button>
    </div>
  );
}

describe("WP-F02 AuthContext Lifecycle, Route Guards & Auth Forms", () => {
  it("restores authenticated session on startup via POST /auth/refresh/ then GET /auth/me/", async () => {
    server.use(
      http.post("/api/v1/auth/refresh/", () =>
        HttpResponse.json({
          access: "restored-jwt",
          access_expires_at: "2026-12-12T12:15:00Z",
          idle_expires_at: "2026-12-13T12:00:00Z",
          absolute_expires_at: "2026-12-19T12:00:00Z",
        })
      ),
      http.get("/api/v1/auth/me/", ({ request }) => {
        expect(request.headers.get("authorization")).toBe("Bearer restored-jwt");
        return HttpResponse.json({
          id: "u-1",
          email: "customer@serco.eg",
          full_name: "Ahmed Serco",
          role: "CUSTOMER",
          must_change_password: false,
        });
      }),
      http.post("/api/v1/auth/logout/", () => new HttpResponse(null, { status: 204 }))
    );

    const user = userEvent.setup();
    render(
      <AppProviders locale="en">
        <AuthStatusProbe />
      </AppProviders>
    );

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("authenticated");
    });
    expect(screen.getByTestId("user-email")).toHaveTextContent("customer@serco.eg");
    expect(getAccessToken()).toBe("restored-jwt");

    await user.click(screen.getByRole("button", { name: "Do Logout" }));
    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("anonymous");
    });
    expect(getAccessToken()).toBeNull();
  });

  it("falls back cleanly to anonymous when startup refresh returns 401 REFRESH_INVALID", async () => {
    server.use(
      http.post("/api/v1/auth/refresh/", () =>
        HttpResponse.json(
          { error: { code: "REFRESH_INVALID", message: "No cookie", details: {} } },
          { status: 401 }
        )
      )
    );

    render(
      <AppProviders locale="ar">
        <AuthStatusProbe />
      </AppProviders>
    );

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("anonymous");
    });
    expect(screen.getByTestId("is-auth")).toHaveTextContent("false");
  });

  it("submits SignIn form, shows error on invalid credentials, and redirects on success", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/v1/auth/login/", async ({ request }) => {
        const body = await request.json();
        if (body.password === "wrong") {
          return HttpResponse.json(
            {
              error: {
                code: "INVALID_CREDENTIALS",
                message: "Invalid email or password",
                details: {},
              },
            },
            { status: 401 }
          );
        }
        return HttpResponse.json({
          access: "login-jwt",
          account: { id: "u-2", email: body.email, role: "CUSTOMER", must_change_password: false },
        });
      }),
      http.get("/api/v1/cart/", () =>
        HttpResponse.json({
          id: 1,
          currency: "USD",
          item_count: 0,
          subtotal: "0.00",
          vat_rate: "0.1400",
          vat_amount: "0.00",
          shipping_fee: "0.00",
          total: "0.00",
          lines: [],
        })
      ),
      http.get("/api/v1/me/", () =>
        HttpResponse.json({
          customer_type: "INDIVIDUAL",
          approval_status: null,
        })
      )
    );

    render(
      <MemoryRouter initialEntries={["/en/signin"]}>
        <AppProviders locale="en" skipInitialRestore>
          <Routes>
            <Route path="/en/signin" element={<SignInRoute />} />
            <Route path="/:lang" element={<CustomerLayout />}>
              <Route
                path="account"
                element={<div data-testid="customer-overview-target">Account Overview</div>}
              />
            </Route>
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    await user.type(screen.getByLabelText(/email/i), "buyer@serco.eg");
    await user.type(screen.getByLabelText(/password/i), "wrong");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password");

    await user.clear(screen.getByLabelText(/password/i));
    await user.type(screen.getByLabelText(/password/i), "CorrectPass123!");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByTestId("customer-layout")).toBeInTheDocument();
    expect(screen.getByTestId("customer-sidebar")).toBeInTheDocument();
    expect(screen.getByTestId("customer-overview-target")).toBeInTheDocument();
    expect(getAccessToken()).toBe("login-jwt");
  });

  it("renders ForgotPassword flow in Arabic RTL with localized validation", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/v1/auth/password/reset/", () =>
        HttpResponse.json({
          detail: "If an account with that email exists, a password reset link has been sent.",
        })
      )
    );

    render(
      <MemoryRouter initialEntries={["/ar/forgot-password"]}>
        <AppProviders locale="ar" skipInitialRestore>
          <Routes>
            <Route path="/ar/forgot-password" element={<ForgotPasswordRoute />} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    expect(document.documentElement.dir).toBe("rtl");
    expect(screen.getByRole("button", { name: /نسيت كلمة المرور/i })).toBeDisabled();
    await user.type(screen.getByLabelText(/البريد الإلكتروني/i), "not-an-email");
    expect(await screen.findByText(/يرجى إدخال بريد إلكتروني صحيح/i)).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/البريد الإلكتروني/i));

    await user.type(screen.getByLabelText(/البريد الإلكتروني/i), "someone@serco.eg");
    await user.click(screen.getByRole("button", { name: /نسيت كلمة المرور/i }));

    expect(await screen.findByRole("status")).toBeInTheDocument();
  });

  it("redirects unauthenticated users from RequireAuth to localized signin without redirect loop", () => {
    render(
      <MemoryRouter initialEntries={["/en/account/security"]}>
        <AppProviders locale="en" skipInitialRestore>
          <Routes>
            <Route path="/en/account/security" element={<AccountSecurityRoute />} />
            <Route path="/en/signin" element={<div data-testid="signin-target">Sign In</div>} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    expect(screen.getByTestId("signin-target")).toBeInTheDocument();
  });

  it("redirects unauthenticated Arabic users from RequireAuth to /ar/signin", () => {
    render(
      <MemoryRouter initialEntries={["/ar/account/security"]}>
        <AppProviders locale="ar" skipInitialRestore>
          <Routes>
            <Route path="/ar/account/security" element={<AccountSecurityRoute />} />
            <Route
              path="/ar/signin"
              element={<div data-testid="ar-signin-target">تسجيل الدخول</div>}
            />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    expect(screen.getByTestId("ar-signin-target")).toBeInTheDocument();
  });

  it("enforces mustChangePassword lifecycle: redirect to security, change password, clear auth, require relogin", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/v1/auth/login/", () =>
        HttpResponse.json({
          access: "temp-admin-jwt",
          account: {
            id: "a-1",
            email: "admin@serco.eg",
            role: "ADMIN",
            must_change_password: true,
          },
        })
      ),
      http.post("/api/v1/auth/password/change/", () => new HttpResponse(null, { status: 204 }))
    );

    render(
      <MemoryRouter initialEntries={["/en/signin"]}>
        <AppProviders locale="en" skipInitialRestore>
          <Routes>
            <Route path="/en/signin" element={<SignInRoute />} />
            <Route path="/en/account/security" element={<AccountSecurityRoute />} />
            <Route
              path="/en/protected"
              element={
                <RequireAuth>
                  <div>Blocked Page</div>
                </RequireAuth>
              }
            />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    await user.type(screen.getByLabelText(/email/i), "admin@serco.eg");
    await user.type(screen.getByLabelText(/password/i), "TempPass123!");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    // Redirected to account/security with mandatory banner and without sessions/email sections.
    expect(await screen.findByText(/must change your temporary password/i)).toBeInTheDocument();
    expect(screen.queryByText(/active sessions/i)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/current password/i), "TempPass123!");
    await user.type(screen.getByLabelText(/new password/i), "StrongNewPass123!");
    await user.click(screen.getByRole("button", { name: /change password/i }));

    // After password change, token is cleared and user is back on Sign In.
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /sign in/i })).toBeInTheDocument();
    });
    expect(getAccessToken()).toBeNull();
  });

  it("handles RegisterRoute field error mapping and ResetPasswordRoute / ConfirmEmailChangeRoute / ReactivateRoute flows", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/v1/auth/register/", () =>
        HttpResponse.json(
          { error: { code: "EMAIL_ALREADY_REGISTERED", message: "Email taken", details: {} } },
          { status: 409 }
        )
      ),
      http.post(
        "/api/v1/auth/password/reset/confirm/",
        () => new HttpResponse(null, { status: 204 })
      ),
      http.post(
        "/api/v1/auth/email/change/confirm/",
        () => new HttpResponse(null, { status: 204 })
      ),
      http.post("/api/v1/auth/reactivate/", () => HttpResponse.json({ detail: "ok" }))
    );

    // 1. RegisterRoute error mapping
    const { unmount } = render(
      <MemoryRouter initialEntries={["/en/register"]}>
        <AppProviders locale="en" skipInitialRestore>
          <Routes>
            <Route path="/en/register" element={<RegisterRoute />} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );
    await user.type(screen.getByLabelText(/first name/i), "Ali");
    await user.type(screen.getByLabelText(/last name/i), "Hassan");
    await user.type(screen.getByLabelText(/email/i), "taken@serco.eg");
    await user.type(screen.getByLabelText(/^password/i), "Password123!");
    await user.type(screen.getByLabelText(/confirm password/i), "Password123!");
    await user.click(screen.getByRole("button", { name: /create account/i }));
    expect(await screen.findByText("Email taken")).toBeInTheDocument();
    unmount();

    // 2. ResetPasswordRoute success
    const r2 = render(
      <MemoryRouter initialEntries={["/en/reset-password/tok-123"]}>
        <AppProviders locale="en" skipInitialRestore>
          <Routes>
            <Route path="/en/reset-password/:token" element={<ResetPasswordRoute />} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );
    await user.type(screen.getByLabelText(/new password/i), "NewStrong123!");
    await user.type(screen.getByLabelText(/confirm password/i), "NewStrong123!");
    await user.click(screen.getByRole("button", { name: /reset password/i }));
    expect(await screen.findByRole("status")).toBeInTheDocument();
    r2.unmount();

    // 3. ConfirmEmailChangeRoute success
    const r3 = render(
      <MemoryRouter initialEntries={["/en/confirm-email-change/em-tok"]}>
        <AppProviders locale="en" skipInitialRestore>
          <Routes>
            <Route path="/en/confirm-email-change/:token" element={<ConfirmEmailChangeRoute />} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );
    expect(await screen.findByRole("status")).toBeInTheDocument();
    r3.unmount();

    // 4. ReactivateRoute two-step flow
    render(
      <MemoryRouter initialEntries={["/en/reactivate"]}>
        <AppProviders locale="en" skipInitialRestore>
          <Routes>
            <Route path="/en/reactivate" element={<ReactivateRoute />} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );
    await user.type(screen.getByLabelText(/email/i), "closed@serco.eg");
    await user.type(screen.getByLabelText(/^password/i), "Password123!");
    await user.click(screen.getByRole("button", { name: /send reactivation token/i }));
    await user.type(await screen.findByLabelText(/verification token/i), "react-tok-1");
    await user.click(screen.getByRole("button", { name: /confirm reactivation/i }));
    expect(await screen.findByRole("status")).toBeInTheDocument();
  });
});
