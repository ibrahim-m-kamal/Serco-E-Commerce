import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppProviders } from "../../src/app/providers.jsx";
import CartRoute from "../../src/route-modules/storefront/cart.jsx";
import CheckoutRoute from "../../src/route-modules/customer/checkout.jsx";
import { GUEST_CART_STORAGE_KEY } from "../../src/services/cartService.js";
import { clearAccessToken } from "../../src/services/tokenStore.js";

const server = setupServer();

const CUSTOMER_ACCOUNT = {
  id: 42,
  email: "buyer@serco.eg",
  full_name: "Serco Buyer",
  role: "CUSTOMER",
  must_change_password: false,
};

const SERVER_CART = {
  id: 1,
  currency: "EGP",
  item_count: 2,
  subtotal: "200.00",
  vat_rate: "0.1400",
  vat_amount: "28.00",
  shipping_fee: "50.00",
  total: "278.00",
  lines: [
    {
      id: 11,
      product_id: 101,
      sku: "HAZET-900/20",
      name: "HAZET 1/2 Inch Socket",
      unit_price: "100.00",
      quantity: 2,
      line_total: "200.00",
    },
  ],
};

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  window.localStorage.clear();
  clearAccessToken();
});
afterAll(() => server.close());

beforeEach(() => {
  window.localStorage.clear();
  clearAccessToken();
});

describe("WP-F04: Cart, Safe Guest-Cart Merge & Checkout Integration", () => {
  it("merges guest cart once on authenticated customer load, clears storage, and shows dropped/capped notice", async () => {
    window.localStorage.setItem(
      GUEST_CART_STORAGE_KEY,
      JSON.stringify([
        { product_id: 101, sku: "HAZET-900/20", quantity: 2, name: "HAZET 1/2 Inch Socket", image_url: null },
        { product_id: 999, sku: "OLD-SKU", quantity: 1, name: "Gone", image_url: null },
      ])
    );

    let mergeCalls = 0;
    server.use(
      http.post("/api/v1/auth/refresh/", () => HttpResponse.json({ access: "jwt-cust" })),
      http.get("/api/v1/auth/me/", () => HttpResponse.json(CUSTOMER_ACCOUNT)),
      http.post("/api/v1/cart/merge/", async ({ request }) => {
        mergeCalls += 1;
        const body = await request.json();
        expect(body.items).toEqual([
          { product_id: 101, quantity: 2 },
          { product_id: 999, quantity: 1 },
        ]);
        return HttpResponse.json({
          cart: SERVER_CART,
          dropped: [{ product_id: 999, sku: "OLD-SKU", reason: "PRODUCT_NOT_FOUND" }],
          capped: [],
        });
      })
    );

    render(
      <MemoryRouter initialEntries={["/en/cart"]}>
        <AppProviders locale="en">
          <Routes>
            <Route path="/:lang/cart" element={<CartRoute />} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    expect(await screen.findByTestId("merge-notice-banner")).toBeInTheDocument();
    expect(screen.getByText(/OLD-SKU/)).toBeInTheDocument();
    expect(screen.getByText("HAZET 1/2 Inch Socket")).toBeInTheDocument();
    expect(mergeCalls).toBe(1);
    expect(window.localStorage.getItem(GUEST_CART_STORAGE_KEY)).toBeNull();
  });

  it("preserves guest cart and shows reconciliation banner on uncertain 500 merge failure without blind retry", async () => {
    window.localStorage.setItem(
      GUEST_CART_STORAGE_KEY,
      JSON.stringify([
        { product_id: 101, sku: "HAZET-900/20", quantity: 1, name: "HAZET Socket", image_url: null },
      ])
    );

    let mergeCalls = 0;
    server.use(
      http.post("/api/v1/auth/refresh/", () => HttpResponse.json({ access: "jwt-cust" })),
      http.get("/api/v1/auth/me/", () => HttpResponse.json(CUSTOMER_ACCOUNT)),
      http.post("/api/v1/cart/merge/", () => {
        mergeCalls += 1;
        return HttpResponse.json({ error: { code: "SERVER_ERROR", message: "Timeout" } }, { status: 500 });
      }),
      http.get("/api/v1/cart/", () => HttpResponse.json({ ...SERVER_CART, lines: [], item_count: 0 }))
    );

    render(
      <MemoryRouter initialEntries={["/en/cart"]}>
        <AppProviders locale="en">
          <Routes>
            <Route path="/:lang/cart" element={<CartRoute />} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    expect(await screen.findByTestId("merge-uncertain-banner")).toBeInTheDocument();
    expect(mergeCalls).toBe(1);
    expect(window.localStorage.getItem(GUEST_CART_STORAGE_KEY)).not.toBeNull();
  });

  it("submits checkout with inline delivery (no address_id), handles 409 preserving cart, and shows confirmation on 201", async () => {
    const user = userEvent.setup();
    let orderAttempts = 0;
    let capturedPayload = null;

    server.use(
      http.post("/api/v1/auth/refresh/", () => HttpResponse.json({ access: "jwt-cust" })),
      http.get("/api/v1/auth/me/", () => HttpResponse.json(CUSTOMER_ACCOUNT)),
      http.get("/api/v1/cart/", () => HttpResponse.json(SERVER_CART)),
      http.get("/api/v1/me/addresses/", () => HttpResponse.json({ results: [] })),
      http.post("/api/v1/orders/", async ({ request }) => {
        orderAttempts += 1;
        capturedPayload = await request.json();
        if (orderAttempts === 1) {
          return HttpResponse.json(
            { error: { code: "INSUFFICIENT_STOCK", message: "Only 1 unit left." } },
            { status: 409 }
          );
        }
        return HttpResponse.json(
          {
            order_number: "TH-ORD-2026-000101",
            status: "PENDING_REVIEW",
            payment_status: "UNPAID",
            currency: "EGP",
            total: "278.00",
          },
          { status: 201 }
        );
      })
    );

    render(
      <MemoryRouter initialEntries={["/en/checkout"]}>
        <AppProviders locale="en">
          <Routes>
            <Route path="/:lang/checkout" element={<CheckoutRoute />} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    expect(await screen.findByTestId("checkout-page")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Recipient Name"), "Ali Hassan");
    await user.type(screen.getByLabelText("Phone Number"), "+201111111111");
    await user.type(screen.getByLabelText("Address Line 1"), "10 Nile St");
    await user.type(screen.getByLabelText("City"), "Cairo");
    await user.type(screen.getByLabelText("Governorate"), "Cairo");

    await user.click(screen.getByTestId("place-order-button"));
    expect(await screen.findByTestId("checkout-error")).toHaveTextContent("Only 1 unit left.");
    expect(capturedPayload.address_id).toBeUndefined();
    expect(capturedPayload.delivery.recipient_name).toBe("Ali Hassan");

    // Retry succeeds -> 201 inline confirmation
    await user.click(screen.getByTestId("place-order-button"));
    expect(await screen.findByTestId("order-confirmation")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("confirmed-order-number")).toHaveTextContent("TH-ORD-2026-000101");
      expect(screen.getByTestId("confirmed-order-status")).toHaveTextContent("PENDING_REVIEW");
    });
  });
});
