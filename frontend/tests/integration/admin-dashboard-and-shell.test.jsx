import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppProviders } from "../../src/app/providers.jsx";
import { createQueryClient } from "../../src/app/queryClient.js";
import AdminLayoutRoute from "../../src/route-modules/admin/admin-layout.jsx";
import AdminDashboardRoute from "../../src/route-modules/admin/dashboard.jsx";
import LanguageLayout from "../../src/route-modules/language-layout.jsx";
import NotFoundRoute from "../../src/route-modules/errors/not-found.jsx";
import { clearAccessToken } from "../../src/services/tokenStore.js";

const server = setupServer(
  http.get("/api/v1/cart/", () =>
    HttpResponse.json({ id: 1, currency: "USD", item_count: 0, lines: [] })
  ),
  http.get("/api/v1/me/", () =>
    HttpResponse.json({ customer_type: "INDIVIDUAL", approval_status: "NOT_APPLICABLE" })
  )
);

const ADMIN_ACCOUNT = {
  id: 1,
  email: "admin@serco.eg",
  full_name: "Serco Admin",
  role: "ADMIN",
  is_superuser: false,
  must_change_password: false,
};

const SUPER_ADMIN_ACCOUNT = {
  id: 2,
  email: "super@serco.eg",
  full_name: "Super Admin",
  role: "ADMIN",
  is_superuser: true,
  must_change_password: false,
};

const CUSTOMER_ACCOUNT = {
  id: 42,
  email: "buyer@serco.eg",
  full_name: "Serco Buyer",
  role: "CUSTOMER",
  is_superuser: false,
  must_change_password: false,
};

const DASHBOARD_SUMMARY = {
  pending_orders: 7,
  pending_quotations: 3,
  low_stock_products: 5,
  unpaid_confirmed_orders: 2,
  revenue_current_month: {
    currency: "USD",
    gross_paid: "15400.00",
    refunded: "400.00",
    net: "15000.00",
  },
};

function setupAuthHandlers(account) {
  server.use(
    http.post("/api/v1/auth/refresh/", () => HttpResponse.json({ access: "jwt-token" })),
    http.get("/api/v1/auth/me/", () => HttpResponse.json(account))
  );
}

function setupAnonymousAuthHandlers() {
  server.use(
    http.post("/api/v1/auth/refresh/", () =>
      HttpResponse.json(
        { error: { code: "REFRESH_INVALID", message: "No session." } },
        { status: 401 }
      )
    )
  );
}

function createTestQueryClient() {
  const client = createQueryClient();
  client.setDefaultOptions({
    queries: {
      ...client.getDefaultOptions().queries,
      retryDelay: 0,
    },
  });
  return client;
}

function renderAdminShellApp({ initialEntries = ["/en/admin"], locale = "en" } = {}) {
  const client = createTestQueryClient();
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <AppProviders locale={locale} queryClient={client}>
        <Routes>
          <Route path="/:lang" element={<LanguageLayout />}>
            <Route index element={<div data-testid="home-page">Home</div>} />
            <Route path="signin" element={<div data-testid="signin-page">Sign In</div>} />
            <Route path="forbidden" element={<div data-testid="forbidden-page">Forbidden</div>} />
            <Route path="admin" element={<AdminLayoutRoute />}>
              <Route index element={<AdminDashboardRoute />} />
              <Route path="*" element={<NotFoundRoute />} />
            </Route>
          </Route>
        </Routes>
      </AppProviders>
    </MemoryRouter>
  );
}

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
beforeEach(() => {
  window.localStorage.clear();
  clearAccessToken();
});
afterEach(() => {
  server.resetHandlers();
  window.localStorage.clear();
  clearAccessToken();
});
afterAll(() => server.close());

describe("WP-F06: Admin Shell Access Control, Navigation & Dashboard", () => {
  it("redirects unauthenticated visitors from /:lang/admin to /:lang/signin", async () => {
    setupAnonymousAuthHandlers();
    renderAdminShellApp({ initialEntries: ["/en/admin"], locale: "en" });

    expect(await screen.findByTestId("signin-page")).toBeInTheDocument();
    expect(screen.queryByTestId("nav-admin-link")).not.toBeInTheDocument();
  });

  it("redirects authenticated CUSTOMER users to /:lang/forbidden and hides the Admin Panel nav link", async () => {
    setupAuthHandlers(CUSTOMER_ACCOUNT);
    renderAdminShellApp({ initialEntries: ["/en/admin"], locale: "en" });

    expect(await screen.findByTestId("forbidden-page")).toBeInTheDocument();
    expect(screen.queryByTestId("nav-admin-link")).not.toBeInTheDocument();
  });

  it("renders Admin Panel link, sidebar shell, responsive toggle, and live KPIs for ADMIN", async () => {
    const user = userEvent.setup();
    setupAuthHandlers(ADMIN_ACCOUNT);
    server.use(
      http.get("/api/v1/admin/dashboard/summary/", () => HttpResponse.json(DASHBOARD_SUMMARY))
    );

    renderAdminShellApp({ initialEntries: ["/en/admin"], locale: "en" });

    expect(await screen.findByTestId("admin-dashboard-page")).toBeInTheDocument();
    expect(screen.getByTestId("nav-admin-link")).toHaveAttribute("href", "/en/admin");
    expect(screen.getByTestId("admin-nav-dashboard")).toBeInTheDocument();
    expect(screen.getByTestId("admin-nav-products")).toBeInTheDocument();
    expect(screen.getByTestId("admin-nav-categories")).toBeInTheDocument();
    expect(screen.getByTestId("admin-nav-inventory")).toBeInTheDocument();

    expect(screen.getByTestId("kpi-pending-orders")).toHaveTextContent("7");
    expect(screen.getByTestId("kpi-pending-quotations")).toHaveTextContent("3");
    expect(screen.getByTestId("kpi-low-stock-products")).toHaveTextContent("5");
    expect(screen.getByTestId("kpi-unpaid-confirmed-orders")).toHaveTextContent("2");
    expect(screen.getByTestId("dashboard-revenue-card")).toHaveTextContent("USD");
    expect(screen.getByTestId("revenue-net")).toHaveTextContent("15,000");

    const toggle = screen.getByTestId("admin-mobile-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it("grants access to SUPER_ADMIN and renders Arabic RTL correctly", async () => {
    setupAuthHandlers(SUPER_ADMIN_ACCOUNT);
    server.use(
      http.get("/api/v1/admin/dashboard/summary/", () => HttpResponse.json(DASHBOARD_SUMMARY))
    );

    renderAdminShellApp({ initialEntries: ["/ar/admin"], locale: "ar" });

    expect(await screen.findByTestId("admin-dashboard-page")).toBeInTheDocument();
    expect(document.documentElement.dir).toBe("rtl");
    expect(screen.getByTestId("nav-admin-link")).toHaveAttribute("href", "/ar/admin");
  });

  it("handles 403 PERMISSION_DENIED gracefully on dashboard without retry loop", async () => {
    let calls = 0;
    setupAuthHandlers(ADMIN_ACCOUNT);
    server.use(
      http.get("/api/v1/admin/dashboard/summary/", () => {
        calls += 1;
        return HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "Missing dashboard.read permission." } },
          { status: 403 }
        );
      })
    );

    renderAdminShellApp({ initialEntries: ["/en/admin"], locale: "en" });

    const errorEl = await screen.findByTestId("admin-dashboard-error");
    expect(errorEl).toHaveTextContent("Permission Required");
    expect(errorEl).toHaveTextContent("Missing dashboard.read permission.");
    expect(calls).toBe(1);
  });

  it("handles server 500 error with retry recovery and renders 404 for unknown admin subpaths", async () => {
    const user = userEvent.setup();
    let attempt = 0;
    setupAuthHandlers(ADMIN_ACCOUNT);
    server.use(
      http.get("/api/v1/admin/dashboard/summary/", () => {
        attempt += 1;
        if (attempt <= 2) {
          return HttpResponse.json(
            { error: { code: "SERVER_ERROR", message: "Backend error" } },
            { status: 500 }
          );
        }
        return HttpResponse.json(DASHBOARD_SUMMARY);
      })
    );

    renderAdminShellApp({ initialEntries: ["/en/admin"], locale: "en" });

    expect(await screen.findByTestId("admin-dashboard-error")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(screen.getByTestId("admin-dashboard-page")).toBeInTheDocument();
    });
  });

  it("renders NotFoundRoute for unknown /en/admin/nonexistent subpaths", async () => {
    setupAuthHandlers(ADMIN_ACCOUNT);
    renderAdminShellApp({ initialEntries: ["/en/admin/nonexistent"], locale: "en" });

    expect(await screen.findByTestId("admin-layout")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/not found/i);
  });
});
