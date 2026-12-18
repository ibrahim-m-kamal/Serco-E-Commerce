import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";

import { AppProviders } from "../../src/app/providers.jsx";
import AccountOverviewRoute from "../../src/route-modules/customer/account-overview.jsx";
import CustomerLayout from "../../src/route-modules/customer/customer-layout.jsx";
import { clearAccessToken } from "../../src/services/tokenStore.js";

const server = setupServer(
  http.post("/api/v1/auth/refresh/", () =>
    HttpResponse.json({
      access: "cust-jwt",
      access_expires_at: "2026-12-18T12:15:00Z",
    })
  ),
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
  http.get("/api/v1/orders/", () =>
    HttpResponse.json({
      results: [
        {
          order_number: "ORD-2026-0001",
          placed_at: "2026-12-15T10:00:00Z",
          status: "CONFIRMED",
          total: "250.00",
          currency: "USD",
        },
      ],
      next: null,
      previous: null,
    })
  )
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  clearAccessToken();
});
afterAll(() => server.close());

describe("Phase 5: Customer Portal Layout, Sidebar & Overview (B2C vs B2B Separation)", () => {
  it("B2C Customer: renders Sidebar & Overview with real orders and NEVER shows Quotations / RFQ", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("/api/v1/auth/me/", () =>
        HttpResponse.json({
          id: "b2c-1",
          email: "b2c@hazet.eg",
          full_name: "Ahmed B2C",
          role: "CUSTOMER",
          customer_type: "INDIVIDUAL",
          business_approval_status: null,
          must_change_password: false,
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
      <MemoryRouter initialEntries={["/en/account"]}>
        <AppProviders locale="en">
          <Routes>
            <Route path="/:lang" element={<CustomerLayout />}>
              <Route path="account" element={<AccountOverviewRoute />} />
            </Route>
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    expect(await screen.findByTestId("customer-sidebar")).toBeInTheDocument();
    expect(screen.getByTestId("customer-portal-topbar")).toBeInTheDocument();
    expect(screen.getByTestId("customer-topbar-signout")).toBeInTheDocument();
    expect(screen.getByTestId("portal-theme-switcher")).toBeInTheDocument();
    expect(screen.getByTestId("portal-locale-switcher")).toBeInTheDocument();
    expect(screen.queryByTestId("customer-portal-footer")).not.toBeInTheDocument();
    expect(screen.queryByTestId("customer-nav-back-to-store")).not.toBeInTheDocument();
    expect(screen.queryByTestId("customer-sidebar-signout")).not.toBeInTheDocument();
    expect(screen.queryByTestId("header-search-form")).not.toBeInTheDocument();
    expect(screen.getByTestId("customer-nav-overview")).toBeInTheDocument();
    expect(screen.getByTestId("customer-nav-products")).toBeInTheDocument();
    expect(screen.getByTestId("customer-nav-cart")).toBeInTheDocument();
    expect(screen.getByTestId("customer-nav-cart-count")).toHaveTextContent("0");
    expect(screen.getByTestId("customer-nav-orders")).toBeInTheDocument();
    expect(screen.getByTestId("customer-nav-invoices")).toBeInTheDocument();
    expect(screen.getByTestId("customer-nav-security")).toBeInTheDocument();

    // B2C must NEVER see Quotations / RFQ
    expect(screen.queryByTestId("customer-nav-quotations")).not.toBeInTheDocument();
    expect(screen.queryByTestId("overview-quotations-shortcut")).not.toBeInTheDocument();
    expect(screen.queryByTestId("overview-b2b-card")).not.toBeInTheDocument();

    // Real order rendered in Overview
    expect(await screen.findByText("ORD-2026-0001")).toBeInTheDocument();

    // Mobile drawer opens cleanly
    await user.click(screen.getByTestId("customer-mobile-drawer-toggle"));
    expect(await screen.findByTestId("customer-mobile-drawer")).toBeInTheDocument();
  });

  it("B2B Approved Customer: shows Quotations / RFQ in Sidebar & Overview", async () => {
    server.use(
      http.get("/api/v1/auth/me/", () =>
        HttpResponse.json({
          id: "b2b-1",
          email: "b2b@hazet.eg",
          full_name: "Serco Corp",
          role: "CUSTOMER",
          customer_type: "BUSINESS",
          business_approval_status: "APPROVED",
          must_change_password: false,
        })
      ),
      http.get("/api/v1/me/", () =>
        HttpResponse.json({
          customer_type: "BUSINESS",
          approval_status: "APPROVED",
        })
      )
    );

    render(
      <MemoryRouter initialEntries={["/ar/account"]}>
        <AppProviders locale="ar">
          <Routes>
            <Route path="/:lang" element={<CustomerLayout />}>
              <Route path="account" element={<AccountOverviewRoute />} />
            </Route>
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    expect(document.documentElement.dir).toBe("rtl");
    await waitFor(() => {
      expect(screen.getByTestId("customer-nav-quotations")).toBeInTheDocument();
    });
    expect(screen.getByTestId("overview-quotations-shortcut")).toBeInTheDocument();
    expect(screen.getByTestId("overview-b2b-card")).toBeInTheDocument();
  });

  it.each([
    ["PENDING", "Pending Business Approval"],
    ["REJECTED", "Business Application Rejected"],
  ])(
    "B2B %s Customer: receives Customer Portal shell but cannot access Quotations / RFQ",
    async (approvalStatus, expectedStatusLabel) => {
      server.use(
        http.get("/api/v1/auth/me/", () =>
          HttpResponse.json({
            id: `b2b-${approvalStatus.toLowerCase()}`,
            email: `b2b-${approvalStatus.toLowerCase()}@hazet.eg`,
            full_name: "Pending Co",
            role: "CUSTOMER",
            customer_type: "BUSINESS",
            approval_status: approvalStatus,
            must_change_password: false,
          })
        ),
        http.get("/api/v1/me/", () =>
          HttpResponse.json({
            customer_type: "BUSINESS",
            approval_status: approvalStatus,
          })
        )
      );

      render(
        <MemoryRouter initialEntries={["/en/account"]}>
          <AppProviders locale="en">
            <Routes>
              <Route path="/:lang" element={<CustomerLayout />}>
                <Route path="account" element={<AccountOverviewRoute />} />
              </Route>
            </Routes>
          </AppProviders>
        </MemoryRouter>
      );

      expect(await screen.findByTestId("customer-sidebar")).toBeInTheDocument();
      expect(screen.getByTestId("customer-portal-topbar")).toBeInTheDocument();
      expect(await screen.findByText("ORD-2026-0001")).toBeInTheDocument();
      expect(await screen.findByTestId("overview-b2b-card")).toHaveTextContent(expectedStatusLabel);

      expect(screen.queryByTestId("customer-nav-quotations")).not.toBeInTheDocument();
      expect(screen.queryByTestId("overview-quotations-shortcut")).not.toBeInTheDocument();
    }
  );
});
