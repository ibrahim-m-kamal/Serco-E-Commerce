import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppProviders } from "../../src/app/providers.jsx";
import { createQueryClient } from "../../src/app/queryClient.js";
import AdminLayoutRoute from "../../src/route-modules/admin/admin-layout.jsx";
import AdminInventoryRoute from "../../src/route-modules/admin/inventory.jsx";
import { clearAccessToken } from "../../src/services/tokenStore.js";

const server = setupServer();

const ADMIN_ACCOUNT = {
  id: 1,
  email: "admin@serco.eg",
  full_name: "Serco Admin",
  role: "ADMIN",
  is_superuser: false,
  must_change_password: false,
};

function setupAuthHandlers() {
  server.use(
    http.post("/api/v1/auth/refresh/", () => HttpResponse.json({ access: "jwt-admin" })),
    http.get("/api/v1/auth/me/", () => HttpResponse.json(ADMIN_ACCOUNT)),
    http.get("/api/v1/categories/", () =>
      HttpResponse.json({
        count: 1,
        next: null,
        previous: null,
        results: [{ id: 10, name: "Sockets", is_active: true }],
      })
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

function renderInventoryApp({ initialEntries = ["/en/admin/inventory"], locale = "en" } = {}) {
  const client = createTestQueryClient();
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <AppProviders locale={locale} queryClient={client}>
        <Routes>
          <Route path="/:lang/admin" element={<AdminLayoutRoute />}>
            <Route path="inventory" element={<AdminInventoryRoute />} />
          </Route>
          <Route path="/:lang/signin" element={<div data-testid="signin-page">Sign In</div>} />
          <Route
            path="/:lang/forbidden"
            element={<div data-testid="forbidden-page">Forbidden</div>}
          />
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

describe("WP-F06: Admin Inventory Positions, Manual Adjustments & Movement Ledger (API-038..041)", () => {
  it("lists stock positions, validates adjustment modal, handles 409 INSUFFICIENT_STOCK, and submits valid adjustment", async () => {
    const user = userEvent.setup();
    let lastAdjustPayload = null;
    let currentOnHand = 10;

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/inventory/", () =>
        HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [
            {
              sku: "HAZET-900/20",
              product_name: "HAZET Socket",
              quantity_on_hand: currentOnHand,
              quantity_reserved: 2,
              available_quantity: currentOnHand - 2,
              is_low_stock: currentOnHand - 2 <= 5,
            },
          ],
        })
      ),
      http.post("/api/v1/inventory/HAZET-900/20/adjustments/", async ({ request }) => {
        lastAdjustPayload = await request.json();
        if (lastAdjustPayload.quantity_delta < -8) {
          return HttpResponse.json(
            {
              error: {
                code: "INSUFFICIENT_STOCK",
                message: "Cannot reduce stock below reserved quantity.",
              },
            },
            { status: 409 }
          );
        }
        currentOnHand += lastAdjustPayload.quantity_delta;
        return HttpResponse.json(
          {
            sku: "HAZET-900/20",
            quantity_on_hand: currentOnHand,
            quantity_reserved: 2,
            available_quantity: currentOnHand - 2,
          },
          { status: 201 }
        );
      })
    );

    renderInventoryApp();

    expect(await screen.findByTestId("admin-inventory-table")).toBeInTheDocument();
    expect(screen.getByTestId("inventory-row-HAZET-900/20")).toHaveTextContent("HAZET Socket");

    // Open adjustment modal
    await user.click(screen.getByTestId("adjust-stock-HAZET-900/20"));

    // Invalid zero delta + empty reason
    await user.type(await screen.findByLabelText(/Quantity Delta/i), "0");
    await user.click(screen.getByTestId("submit-stock-adjustment"));
    expect(screen.getByText(/non-zero whole number/i)).toBeInTheDocument();
    expect(screen.getByText(/reason is required/i)).toBeInTheDocument();

    // 409 INSUFFICIENT_STOCK
    const deltaInput = screen.getByLabelText(/Quantity Delta/i);
    const reasonInput = screen.getByLabelText(/Reason/i);
    await user.clear(deltaInput);
    await user.type(deltaInput, "-20");
    await user.type(reasonInput, "Damaged batch");
    await user.click(screen.getByTestId("submit-stock-adjustment"));

    expect(await screen.findByTestId("adjust-stock-error")).toHaveTextContent(
      /below reserved quantity/i
    );

    // Valid positive adjustment succeeds and refreshes position row
    await user.clear(deltaInput);
    await user.type(deltaInput, "5");
    await user.click(screen.getByTestId("submit-stock-adjustment"));

    await waitFor(() => {
      expect(screen.getByTestId("inventory-row-HAZET-900/20")).toHaveTextContent("15");
    });
    expect(lastAdjustPayload).toEqual({ quantity_delta: 5, reason: "Damaged batch" });
  });

  it("opens single-SKU recent movements modal (API-039) and displays read-only movement ledger tab (API-041)", async () => {
    const user = userEvent.setup();
    let capturedLedgerParams = null;

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/inventory/", () =>
        HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [
            {
              sku: "HAZET-900/20",
              product_name: "HAZET Socket",
              quantity_on_hand: 10,
              quantity_reserved: 2,
              available_quantity: 8,
              is_low_stock: false,
            },
          ],
        })
      ),
      http.get("/api/v1/inventory/HAZET-900/20/", () =>
        HttpResponse.json({
          sku: "HAZET-900/20",
          quantity_on_hand: 10,
          quantity_reserved: 2,
          available_quantity: 8,
          movements: [
            {
              id: 55,
              movement_type: "ADMIN_ADJUSTMENT",
              quantity_delta: 5,
              quantity_on_hand_after: 10,
              reason: "Initial stock count",
              created_at: "2026-12-13T10:00:00Z",
            },
          ],
        })
      ),
      http.get("/api/v1/inventory/movements/", ({ request }) => {
        capturedLedgerParams = Object.fromEntries(new URL(request.url).searchParams.entries());
        return HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [
            {
              id: 88,
              sku: "HAZET-900/20",
              movement_type: "ORDER_RESERVATION",
              quantity_delta: -2,
              quantity_on_hand_after: 10,
              quantity_reserved_after: 2,
              order_number: "TH-ORD-2026-000100",
              performed_by: { name: "Serco Admin" },
              reason: null,
              created_at: "2026-12-13T11:00:00Z",
            },
          ],
        });
      })
    );

    renderInventoryApp();

    expect(await screen.findByTestId("admin-inventory-table")).toBeInTheDocument();

    // Open single-SKU history modal
    await user.click(screen.getByTestId("history-stock-HAZET-900/20"));
    const historyContent = await screen.findByTestId("sku-history-content");
    expect(historyContent).toHaveTextContent("Initial stock count");
    await user.click(screen.getAllByRole("button", { name: "Close" })[0]);

    // Switch to read-only Movement Ledger tab
    await user.click(screen.getByTestId("inventory-tab-ledger"));
    expect(await screen.findByTestId("admin-ledger-table")).toBeInTheDocument();
    expect(screen.getByTestId("ledger-row-88")).toHaveTextContent("TH-ORD-2026-000100");

    // Filter ledger by movement type
    await user.selectOptions(screen.getByLabelText(/Movement Type/i), "ORDER_RESERVATION");
    await waitFor(() => {
      expect(capturedLedgerParams?.movement_type).toBe("ORDER_RESERVATION");
    });
  });

  it("handles 403 PERMISSION_DENIED on inventory gracefully in Arabic RTL", async () => {
    setupAuthHandlers();
    server.use(
      http.get("/api/v1/inventory/", () =>
        HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "Missing inventory.read." } },
          { status: 403 }
        )
      )
    );

    renderInventoryApp({ initialEntries: ["/ar/admin/inventory"], locale: "ar" });

    expect(await screen.findByTestId("admin-inventory-error")).toHaveTextContent(
      "Missing inventory.read."
    );
    expect(document.documentElement.dir).toBe("rtl");
  });

  it("debounces Movement Ledger product/order filter typing and resets pagination to page 1", async () => {
    const user = userEvent.setup();
    const ledgerRequests = [];

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/inventory/movements/", ({ request }) => {
        const params = Object.fromEntries(new URL(request.url).searchParams.entries());
        ledgerRequests.push(params);
        return HttpResponse.json({
          count: 40,
          next:
            params.page === "1" ? "http://127.0.0.1:8000/api/v1/inventory/movements/?page=2" : null,
          previous:
            params.page === "2" ? "http://127.0.0.1:8000/api/v1/inventory/movements/?page=1" : null,
          results: [
            {
              id: params.page === "2" ? 99 : 88,
              sku: "HAZET-900/20",
              movement_type: "ADMIN_ADJUSTMENT",
              quantity_delta: 3,
              quantity_on_hand_after: 13,
              quantity_reserved_after: 0,
              order_number: null,
              performed_by: { name: "Serco Admin" },
              reason: "Restock",
              created_at: "2026-12-13T11:00:00Z",
            },
          ],
        });
      })
    );

    renderInventoryApp({ initialEntries: ["/en/admin/inventory?tab=ledger"] });

    expect(await screen.findByTestId("admin-ledger-table")).toBeInTheDocument();

    // Advance to page 2 first so we can verify filter change resets pagination to page 1
    await user.click(screen.getByRole("button", { name: /Next/i }));
    await waitFor(() => {
      expect(ledgerRequests.some((r) => r.page === "2")).toBe(true);
    });

    const countBeforeTyping = ledgerRequests.length;
    await user.type(screen.getByLabelText(/Product SKU/i), "HAZET");

    // Typing should not have fired per-character requests immediately
    expect(ledgerRequests.length).toBe(countBeforeTyping);

    // After debounce settles, a single request with final value and page=1 is fired
    await waitFor(
      () => {
        expect(ledgerRequests.length).toBe(countBeforeTyping + 1);
      },
      { timeout: 1500 }
    );
    const finalReq = ledgerRequests[ledgerRequests.length - 1];
    expect(finalReq.product).toBe("HAZET");
    expect(finalReq.page).toBe("1");
    expect(ledgerRequests.some((r) => r.product && r.product !== "HAZET")).toBe(false);
  });
});
