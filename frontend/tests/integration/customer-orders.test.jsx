import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppProviders } from "../../src/app/providers.jsx";
import { createQueryClient } from "../../src/app/queryClient.js";
import CustomerLayout from "../../src/route-modules/customer/customer-layout.jsx";
import OrderDetailRoute from "../../src/route-modules/customer/order-detail.jsx";
import OrdersListRoute from "../../src/route-modules/customer/orders.jsx";
import { clearAccessToken } from "../../src/services/tokenStore.js";

const server = setupServer(
  http.get("/api/v1/me/", () =>
    HttpResponse.json({
      customer_type: "INDIVIDUAL",
      approval_status: "NOT_APPLICABLE",
    })
  ),
  http.get("/api/v1/orders/:orderNumber/payments/", () => HttpResponse.json([]))
);

const CUSTOMER_ACCOUNT = {
  id: 42,
  email: "buyer@serco.eg",
  full_name: "Serco Buyer",
  role: "CUSTOMER",
  must_change_password: false,
};

const ORDER_SUMMARY_1 = {
  order_number: "TH-ORD-2026-000001",
  status: "PENDING_REVIEW",
  payment_status: "UNPAID",
  currency: "EGP",
  total: "1500.00",
  item_count: 3,
  placed_at: "2026-12-10T10:00:00Z",
  invoice_number: null,
};

const ORDER_SUMMARY_2 = {
  order_number: "TH-ORD-2026-000002",
  status: "CONFIRMED",
  payment_status: "PAID",
  currency: "EGP",
  total: "3200.00",
  item_count: 5,
  placed_at: "2026-12-11T12:30:00Z",
  invoice_number: "TH-INV-2026-000002",
};

const ORDER_DETAIL_PENDING = {
  ...ORDER_SUMMARY_1,
  subtotal: "1271.93",
  vat_rate: "0.1400",
  vat_amount: "178.07",
  shipping_fee: "50.00",
  lines: [
    {
      sku: "HAZET-900/20",
      name: "HAZET 1/2 Inch Socket",
      unit_price: "423.98",
      quantity: 3,
      line_subtotal: "1271.93",
      line_vat_amount: "178.07",
      line_total: "1450.00",
    },
  ],
  shipping_address: {
    recipient_name: "Ali Hassan",
    phone: "+201111111111",
    line1: "10 Nile St",
    line2: "Apt 4",
    city: "Cairo",
    governorate: "Cairo",
    postal_code: "11511",
    country: "Egypt",
  },
  customer_note: "Call upon arrival",
  reservation_expires_at: "2026-12-12T10:00:00Z",
  confirmed_at: null,
  delivered_at: null,
  cancelled_at: null,
  cancellation_reason: null,
  rejected_at: null,
};

const ADMIN_ACCOUNT = {
  id: 1,
  email: "admin@serco.eg",
  full_name: "Serco Admin",
  role: "ADMIN",
  must_change_password: false,
};

function setupAuthHandlers(account = CUSTOMER_ACCOUNT) {
  server.use(
    http.post("/api/v1/auth/refresh/", () => HttpResponse.json({ access: "jwt-cust" })),
    http.get("/api/v1/auth/me/", () => HttpResponse.json(account)),
    http.get("/api/v1/cart/", () =>
      HttpResponse.json({ id: 1, currency: "EGP", item_count: 0, lines: [] })
    )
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

function renderOrdersApp({
  initialEntries = ["/en/orders"],
  locale = "en",
  queryClient,
  withLayout = false,
} = {}) {
  const client = queryClient || createTestQueryClient();
  return {
    queryClient: client,
    ...render(
      <MemoryRouter initialEntries={initialEntries}>
        <AppProviders locale={locale} queryClient={client}>
          <Routes>
            {withLayout ? (
              <>
                <Route path="/:lang" element={<CustomerLayout />}>
                  <Route path="orders" element={<OrdersListRoute />} />
                  <Route path="orders/:orderNumber" element={<OrderDetailRoute />} />
                </Route>
                <Route
                  path="/:lang/signin"
                  element={<div data-testid="signin-page">Sign In</div>}
                />
                <Route
                  path="/:lang/forbidden"
                  element={<div data-testid="forbidden-page">Forbidden</div>}
                />
              </>
            ) : (
              <>
                <Route path="/:lang/orders" element={<OrdersListRoute />} />
                <Route path="/:lang/orders/:orderNumber" element={<OrderDetailRoute />} />
                <Route
                  path="/:lang/signin"
                  element={<div data-testid="signin-page">Sign In</div>}
                />
                <Route
                  path="/:lang/forbidden"
                  element={<div data-testid="forbidden-page">Forbidden</div>}
                />
              </>
            )}
          </Routes>
        </AppProviders>
      </MemoryRouter>
    ),
  };
}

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

describe("WP-F05-2: Customer Orders List (/:lang/orders)", () => {
  it("renders loading state, displays orders without status/payment_status filters, paginates with real cursors, and navigates to details", async () => {
    const user = userEvent.setup();
    const capturedRequests = [];
    let releaseFirstPage;
    const firstPageGate = new Promise((resolve) => {
      releaseFirstPage = resolve;
    });

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/orders/", async ({ request }) => {
        const url = new URL(request.url);
        const params = Object.fromEntries(url.searchParams.entries());
        capturedRequests.push(params);

        if (!params.cursor && capturedRequests.length === 1) {
          await firstPageGate;
          return HttpResponse.json({
            next: "http://127.0.0.1:8000/api/v1/orders/?cursor=cursor-page-2",
            previous: null,
            results: [ORDER_SUMMARY_1],
          });
        }
        if (params.cursor === "cursor-page-2") {
          return HttpResponse.json({
            next: null,
            previous: "http://127.0.0.1:8000/api/v1/orders/?cursor=cursor-page-1",
            results: [ORDER_SUMMARY_2],
          });
        }
        return HttpResponse.json({
          next: "http://127.0.0.1:8000/api/v1/orders/?cursor=cursor-page-2",
          previous: null,
          results: [ORDER_SUMMARY_1],
        });
      }),
      http.get("/api/v1/orders/TH-ORD-2026-000002/", () =>
        HttpResponse.json({
          ...ORDER_DETAIL_PENDING,
          ...ORDER_SUMMARY_2,
        })
      )
    );

    renderOrdersApp();

    expect(await screen.findByTestId("orders-loading")).toBeInTheDocument();
    releaseFirstPage();

    expect(await screen.findByTestId("order-row-TH-ORD-2026-000001")).toBeInTheDocument();
    expect(screen.getByText("Pending Review")).toBeInTheDocument();
    expect(screen.getByText("Unpaid")).toBeInTheDocument();

    // No unsupported status/payment_status query params sent
    expect(capturedRequests[0].status).toBeUndefined();
    expect(capturedRequests[0].payment_status).toBeUndefined();

    // Cursor pagination: Next uses exact backend cursor & localized aria-label
    expect(screen.getByRole("navigation", { name: "Orders pagination" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByTestId("order-row-TH-ORD-2026-000002")).toBeInTheDocument();
    expect(capturedRequests.some((p) => p.cursor === "cursor-page-2")).toBe(true);

    // Previous cursor navigation returns to page 1 using backend previousCursor
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByTestId("order-row-TH-ORD-2026-000001")).toBeInTheDocument();
    expect(capturedRequests.some((p) => p.cursor === "cursor-page-1")).toBe(true);

    // Navigate back to page 2 and then to order details page
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByTestId("order-row-TH-ORD-2026-000002")).toBeInTheDocument();
    await user.click(screen.getByTestId("order-link-TH-ORD-2026-000002"));
    expect(await screen.findByTestId("order-detail-page")).toBeInTheDocument();
    expect(screen.getByTestId("order-detail-number")).toHaveTextContent("TH-ORD-2026-000002");
  });

  it("exposes only the 4 approved sort options, resets cursor on ordering change, and preserves ordering across pages", async () => {
    const user = userEvent.setup();
    const capturedRequests = [];

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/orders/", ({ request }) => {
        const params = Object.fromEntries(new URL(request.url).searchParams.entries());
        capturedRequests.push(params);
        if (params.cursor === "c-next") {
          return HttpResponse.json({
            next: null,
            previous: "http://127.0.0.1:8000/api/v1/orders/?cursor=c-prev",
            results: [ORDER_SUMMARY_2],
          });
        }
        return HttpResponse.json({
          next: "http://127.0.0.1:8000/api/v1/orders/?cursor=c-next",
          previous: null,
          results: [ORDER_SUMMARY_1],
        });
      })
    );

    renderOrdersApp();
    await screen.findByTestId("order-row-TH-ORD-2026-000001");

    const sortSelect = screen.getByLabelText("Sort by");
    const optionValues = Array.from(sortSelect.options).map((o) => o.value);
    expect(optionValues).toEqual(["-placed_at", "placed_at", "-id", "id"]);
    expect(optionValues).not.toContain("total");
    expect(optionValues).not.toContain("-total");

    // Advance to page 2 first
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByTestId("order-row-TH-ORD-2026-000002");

    // Changing ordering resets cursor and sends new ordering
    await user.selectOptions(sortSelect, "id");
    await screen.findByTestId("order-row-TH-ORD-2026-000001");
    const afterSortChange = capturedRequests[capturedRequests.length - 1];
    expect(afterSortChange.ordering).toBe("id");
    expect(afterSortChange.cursor).toBeUndefined();

    // Moving to Next preserves `ordering=id`
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByTestId("order-row-TH-ORD-2026-000002");
    const afterNextWithSort = capturedRequests[capturedRequests.length - 1];
    expect(afterNextWithSort.ordering).toBe("id");
    expect(afterNextWithSort.cursor).toBe("c-next");
  });

  it("enforces auth/role redirects and customer-only nav-orders-link visibility", async () => {
    // 1. Unauthenticated visiting /en/orders -> redirects to /en/signin, nav link hidden
    setupAnonymousAuthHandlers();
    const guestListView = renderOrdersApp({ initialEntries: ["/en/orders"], withLayout: true });
    expect(await screen.findByTestId("signin-page")).toBeInTheDocument();
    expect(screen.queryByTestId("customer-nav-orders")).not.toBeInTheDocument();
    guestListView.unmount();

    // 2. Unauthenticated visiting /en/orders/:orderNumber -> redirects to /en/signin
    const guestDetailView = renderOrdersApp({
      initialEntries: ["/en/orders/TH-ORD-2026-000001"],
    });
    expect(await screen.findByTestId("signin-page")).toBeInTheDocument();
    guestDetailView.unmount();

    // 3. Authenticated ADMIN visiting /en/orders -> redirects to /en/forbidden, nav link hidden
    server.resetHandlers();
    setupAuthHandlers(ADMIN_ACCOUNT);
    const adminListView = renderOrdersApp({ initialEntries: ["/en/orders"], withLayout: true });
    expect(await screen.findByTestId("forbidden-page")).toBeInTheDocument();
    expect(screen.queryByTestId("customer-nav-orders")).not.toBeInTheDocument();
    adminListView.unmount();

    // 4. Authenticated ADMIN visiting /en/orders/:orderNumber -> redirects to /en/forbidden
    const adminDetailView = renderOrdersApp({
      initialEntries: ["/en/orders/TH-ORD-2026-000001"],
    });
    expect(await screen.findByTestId("forbidden-page")).toBeInTheDocument();
    adminDetailView.unmount();

    // 5. Authenticated CUSTOMER sees customer-nav-orders in CustomerLayout Sidebar
    server.resetHandlers();
    setupAuthHandlers(CUSTOMER_ACCOUNT);
    server.use(
      http.get("/api/v1/orders/", () =>
        HttpResponse.json({ next: null, previous: null, results: [ORDER_SUMMARY_1] })
      )
    );
    const customerView = renderOrdersApp({ initialEntries: ["/en/orders"], withLayout: true });
    expect(await screen.findByTestId("order-row-TH-ORD-2026-000001")).toBeInTheDocument();
    expect(screen.getByTestId("customer-layout")).toBeInTheDocument();
    expect(screen.getByTestId("customer-sidebar")).toBeInTheDocument();
    expect(screen.getByTestId("customer-nav-orders")).toHaveAttribute("href", "/en/orders");
    customerView.unmount();
  });

  it("renders empty state when customer has no orders", async () => {
    setupAuthHandlers();
    server.use(
      http.get("/api/v1/orders/", () =>
        HttpResponse.json({ next: null, previous: null, results: [] })
      )
    );

    renderOrdersApp();

    expect(await screen.findByTestId("orders-empty")).toBeInTheDocument();
    expect(screen.getByText("No orders yet")).toBeInTheDocument();
  });

  it("renders API error state and recovers cleanly on Retry", async () => {
    const user = userEvent.setup();
    let attempts = 0;

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/orders/", () => {
        attempts += 1;
        if (attempts <= 2) {
          return HttpResponse.json(
            { error: { code: "SERVER_ERROR", message: "Orders service unavailable." } },
            { status: 500 }
          );
        }
        return HttpResponse.json({
          next: null,
          previous: null,
          results: [ORDER_SUMMARY_1],
        });
      })
    );

    renderOrdersApp();

    expect(await screen.findByTestId("orders-error")).toBeInTheDocument();
    expect(screen.getByText("Orders service unavailable.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("order-row-TH-ORD-2026-000001")).toBeInTheDocument();
  });

  it("supports Arabic RTL rendering and localized pagination aria-label on the Orders List page", async () => {
    setupAuthHandlers();
    server.use(
      http.get("/api/v1/orders/", () =>
        HttpResponse.json({
          next: "http://127.0.0.1:8000/api/v1/orders/?cursor=ar-next",
          previous: null,
          results: [ORDER_SUMMARY_1],
        })
      )
    );

    renderOrdersApp({ initialEntries: ["/ar/orders"], locale: "ar" });

    expect(await screen.findByRole("heading", { name: "طلباتي" })).toBeInTheDocument();
    expect(await screen.findByText("قيد المراجعة")).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "التنقل بين صفحات الطلبات" })
    ).toBeInTheDocument();
    expect(document.documentElement.dir).toBe("rtl");
  });
});

describe("WP-F05-2: Customer Order Details & Cancellation (/:lang/orders/:orderNumber)", () => {
  it("renders confirmed order details fields, passes route orderNumber to API, and navigates back to orders list", async () => {
    const user = userEvent.setup();
    let requestedOrderNumber = null;
    let requestedLang = null;

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/orders/:orderNumber/", ({ params, request }) => {
        requestedOrderNumber = params.orderNumber;
        requestedLang = new URL(request.url).searchParams.get("lang");
        return HttpResponse.json({
          ...ORDER_DETAIL_PENDING,
          status: "CONFIRMED",
          payment_status: "PAID",
          invoice_number: "TH-INV-2026-000001",
          confirmed_at: "2026-12-10T11:00:00Z",
        });
      }),
      http.get("/api/v1/orders/", () =>
        HttpResponse.json({ next: null, previous: null, results: [ORDER_SUMMARY_1] })
      )
    );

    renderOrdersApp({ initialEntries: ["/en/orders/TH-ORD-2026-000001"] });

    expect(await screen.findByTestId("order-detail-page")).toBeInTheDocument();
    expect(requestedOrderNumber).toBe("TH-ORD-2026-000001");
    expect(requestedLang).toBe("en");

    expect(screen.getByTestId("order-detail-number")).toHaveTextContent("TH-ORD-2026-000001");
    expect(screen.getByText("HAZET 1/2 Inch Socket")).toBeInTheDocument();
    expect(screen.getByText("HAZET-900/20")).toBeInTheDocument();
    expect(screen.getByTestId("order-shipping-address")).toHaveTextContent("Ali Hassan");
    expect(screen.getByTestId("order-customer-note")).toHaveTextContent("Call upon arrival");
    expect(screen.getByTestId("order-timeline-card")).toHaveTextContent("TH-INV-2026-000001");

    // Cancellation button MUST be hidden for CONFIRMED status
    expect(screen.queryByTestId("cancel-order-button")).not.toBeInTheDocument();

    // Navigate back to orders list
    await user.click(screen.getByTestId("back-to-orders-link"));
    expect(await screen.findByTestId("orders-list-page")).toBeInTheDocument();
  });

  it("handles 404 Not Found, 403 Permission Denied, and 500 Server Error states cleanly", async () => {
    setupAuthHandlers();
    server.use(
      http.get("/api/v1/orders/TH-ORD-404/", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "Order not found." } },
          { status: 404 }
        )
      ),
      http.get("/api/v1/orders/TH-ORD-403/", () =>
        HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "Forbidden order." } },
          { status: 403 }
        )
      ),
      http.get("/api/v1/orders/TH-ORD-500/", () =>
        HttpResponse.json(
          { error: { code: "SERVER_ERROR", message: "Database failure." } },
          { status: 500 }
        )
      )
    );

    const view404 = renderOrdersApp({ initialEntries: ["/en/orders/TH-ORD-404"] });
    expect(await screen.findByTestId("order-detail-error")).toHaveTextContent("Order not found.");
    view404.unmount();

    const view403 = renderOrdersApp({ initialEntries: ["/en/orders/TH-ORD-403"] });
    expect(await screen.findByTestId("order-detail-error")).toHaveTextContent("Forbidden order.");
    view403.unmount();

    const view500 = renderOrdersApp({ initialEntries: ["/en/orders/TH-ORD-500"] });
    expect(await screen.findByTestId("order-detail-error")).toHaveTextContent("Database failure.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    view500.unmount();
  });

  it("validates cancellation reason (required & max 2000), prevents duplicate submits, sends exact { reason }, and invalidates detail & list queries", async () => {
    const user = userEvent.setup();
    let cancelCalls = 0;
    let capturedCancelBody = null;
    let orderStatus = "PENDING_REVIEW";
    let cancellationReason = null;
    let releaseCancel;
    const cancelGate = new Promise((resolve) => {
      releaseCancel = resolve;
    });

    const queryClient = createQueryClient();
    queryClient.setQueryData(
      ["orders", "list", { ordering: "-placed_at", cursor: null, pageSize: null }],
      {
        next: null,
        previous: null,
        nextCursor: null,
        previousCursor: null,
        results: [ORDER_SUMMARY_1],
      }
    );

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000001/", () =>
        HttpResponse.json({
          ...ORDER_DETAIL_PENDING,
          status: orderStatus,
          cancellation_reason: cancellationReason,
          cancelled_at: orderStatus === "CANCELLED" ? "2026-12-12T14:00:00Z" : null,
        })
      ),
      http.post("/api/v1/orders/TH-ORD-2026-000001/cancel/", async ({ request }) => {
        cancelCalls += 1;
        capturedCancelBody = await request.json();
        await cancelGate;
        orderStatus = "CANCELLED";
        cancellationReason = capturedCancelBody.reason;
        return HttpResponse.json({
          order: {
            ...ORDER_DETAIL_PENDING,
            status: "CANCELLED",
            cancellation_reason: cancellationReason,
          },
          invoice: null,
          refunds: [],
        });
      })
    );

    renderOrdersApp({
      initialEntries: ["/en/orders/TH-ORD-2026-000001"],
      queryClient,
    });

    const cancelBtn = await screen.findByTestId("cancel-order-button");
    await user.click(cancelBtn);

    // Required reason validation (empty submit -> 0 HTTP requests)
    await user.click(screen.getByTestId("confirm-cancel-order-button"));
    expect(await screen.findByText("Cancellation reason is required.")).toBeInTheDocument();
    expect(cancelCalls).toBe(0);

    // Max 2000-character validation aligned with trimmed length (whitespace around 2000 chars counts as 2000)
    const textarea = screen.getByLabelText(/Cancellation Reason/i);
    fireEvent.change(textarea, { target: { value: `  ${"x".repeat(2000)}  ` } });
    expect(screen.getByTestId("cancel-reason-char-count")).toHaveTextContent("2000 / 2000");

    fireEvent.change(textarea, { target: { value: `  ${"x".repeat(2001)}  ` } });
    expect(screen.getByTestId("cancel-reason-char-count")).toHaveTextContent("2001 / 2000");
    await user.click(screen.getByTestId("confirm-cancel-order-button"));
    expect(
      await screen.findByText("Cancellation reason must be 2000 characters or fewer.")
    ).toBeInTheDocument();
    expect(cancelCalls).toBe(0);

    // Valid reason + duplicate submission prevention while pending (trimmed count = 15)
    fireEvent.change(textarea, { target: { value: "  Changed my mind  " } });
    expect(screen.getByTestId("cancel-reason-char-count")).toHaveTextContent("15 / 2000");

    const confirmBtn = screen.getByTestId("confirm-cancel-order-button");
    await user.click(confirmBtn);
    await waitFor(() => expect(confirmBtn).toBeDisabled());
    await user.click(confirmBtn);

    // Must NOT optimistically mark as cancelled before backend confirms
    expect(screen.getByText("Pending Review")).toBeInTheDocument();
    expect(cancelCalls).toBe(1);

    releaseCancel();

    expect(await screen.findByTestId("cancel-order-feedback")).toHaveTextContent(
      "Order cancelled successfully."
    );
    expect(capturedCancelBody).toEqual({ reason: "Changed my mind" });

    // Refreshed detail shows CANCELLED status, reason, and hides cancel button
    await waitFor(() => {
      expect(screen.getByText("Cancelled")).toBeInTheDocument();
      expect(screen.getByTestId("order-cancellation-reason")).toHaveTextContent("Changed my mind");
      expect(screen.queryByTestId("cancel-order-button")).not.toBeInTheDocument();
    });

    // Cached orders list query was marked invalidated
    const listState = queryClient.getQueryState([
      "orders",
      "list",
      { ordering: "-placed_at", cursor: null, pageSize: null },
    ]);
    expect(listState?.isInvalidated).toBe(true);
  });

  it("handles backend 409 ORDER_STATE_CONFLICT by showing error and refreshing stale eligibility", async () => {
    const user = userEvent.setup();
    let orderStatus = "PENDING_REVIEW";

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000001/", () =>
        HttpResponse.json({
          ...ORDER_DETAIL_PENDING,
          status: orderStatus,
        })
      ),
      http.post("/api/v1/orders/TH-ORD-2026-000001/cancel/", () => {
        orderStatus = "CONFIRMED";
        return HttpResponse.json(
          {
            error: {
              code: "ORDER_STATE_CONFLICT",
              message: "Order has already been confirmed and cannot be cancelled.",
            },
          },
          { status: 409 }
        );
      })
    );

    renderOrdersApp({ initialEntries: ["/en/orders/TH-ORD-2026-000001"] });

    await user.click(await screen.findByTestId("cancel-order-button"));
    fireEvent.change(screen.getByLabelText(/Cancellation Reason/i), {
      target: { value: "Too late" },
    });
    await user.click(screen.getByTestId("confirm-cancel-order-button"));

    expect(await screen.findByTestId("cancel-order-feedback")).toHaveTextContent(
      "Order has already been confirmed and cannot be cancelled."
    );

    // Stale eligibility refreshed -> order now shows Confirmed and Cancel button is hidden
    await waitFor(() => {
      expect(screen.getByText("Confirmed")).toBeInTheDocument();
      expect(screen.queryByTestId("cancel-order-button")).not.toBeInTheDocument();
    });
  });

  it("handles backend 403 PERMISSION_DENIED on concurrent admin confirmation by refreshing order details and hiding cancel action", async () => {
    const user = userEvent.setup();
    let orderStatus = "PENDING_REVIEW";

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000001/", () =>
        HttpResponse.json({
          ...ORDER_DETAIL_PENDING,
          status: orderStatus,
        })
      ),
      http.post("/api/v1/orders/TH-ORD-2026-000001/cancel/", () => {
        orderStatus = "CONFIRMED";
        return HttpResponse.json(
          {
            error: {
              code: "PERMISSION_DENIED",
              message: "Only an administrator can cancel a confirmed order.",
            },
          },
          { status: 403 }
        );
      })
    );

    renderOrdersApp({ initialEntries: ["/en/orders/TH-ORD-2026-000001"] });

    await user.click(await screen.findByTestId("cancel-order-button"));
    fireEvent.change(screen.getByLabelText(/Cancellation Reason/i), {
      target: { value: "Cancelling now" },
    });
    await user.click(screen.getByTestId("confirm-cancel-order-button"));

    expect(await screen.findByTestId("cancel-order-feedback")).toHaveTextContent(
      "Only an administrator can cancel a confirmed order."
    );

    await waitFor(() => {
      expect(screen.getByText("Confirmed")).toBeInTheDocument();
      expect(screen.queryByTestId("cancel-order-button")).not.toBeInTheDocument();
    });
  });
});
