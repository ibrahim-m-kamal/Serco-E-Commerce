import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { LocaleProvider } from "../../src/contexts/LocaleContext.jsx";
import { ar } from "../../src/localization/ar.js";
import { en } from "../../src/localization/en.js";
import AdminOrderDetailRoute from "../../src/route-modules/admin/order-detail.jsx";
import AdminOrdersRoute from "../../src/route-modules/admin/orders.jsx";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderAdminOrders(initialEntry = "/en/admin/orders", locale = "en") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <LocaleProvider locale={locale}>
            <Routes>
              <Route path=":lang/admin/orders" element={<AdminOrdersRoute />} />
              <Route path=":lang/admin/orders/:orderNumber" element={<AdminOrderDetailRoute />} />
            </Routes>
          </LocaleProvider>
        </MemoryRouter>
      </QueryClientProvider>
    ),
  };
}

const SAMPLE_ORDER_DETAIL = {
  order_number: "TH-ORD-2026-000501",
  status: "PENDING_REVIEW",
  payment_status: "UNPAID",
  currency: "USD",
  subtotal: "100.00",
  vat_rate: "0.1400",
  vat_amount: "14.00",
  shipping_fee: "10.00",
  total: "124.00",
  item_count: 2,
  placed_at: "2026-12-13T10:00:00Z",
  invoice_number: null,
  customer_note: "Deliver before 5pm",
  admin_note: "Priority B2B",
  lines: [
    {
      sku: "HAZ-900",
      name: "Industrial Wrench",
      quantity: 2,
      unit_price: "50.00",
      line_total: "100.00",
    },
  ],
  shipping_address: {
    recipient_name: "Ahmed Ali",
    phone: "+201000000000",
    line1: "12 Industrial Zone",
    city: "Cairo",
    governorate: "Cairo",
    country: "Egypt",
  },
};

describe("WP-F07 Stage 2: Admin Orders List, Order Details, Payments & Refunds", () => {
  it("lists orders with filters, supported sorting, page-number pagination, and handles 403 without retry", async () => {
    const user = userEvent.setup();
    const seenParams = [];

    server.use(
      http.get("/api/v1/orders/", ({ request }) => {
        const u = new URL(request.url);
        seenParams.push(Object.fromEntries(u.searchParams));
        const page = u.searchParams.get("page") || "1";
        return HttpResponse.json({
          count: 2,
          next: page === "1" ? "http://localhost/api/v1/orders/?page=2" : null,
          previous: page === "2" ? "http://localhost/api/v1/orders/?page=1" : null,
          results: [
            {
              order_number: page === "1" ? "TH-ORD-P1" : "TH-ORD-P2",
              status: "PENDING_REVIEW",
              payment_status: "UNPAID",
              currency: "USD",
              total: "124.00",
              item_count: 2,
              placed_at: "2026-12-13T10:00:00Z",
              invoice_number: null,
            },
          ],
        });
      })
    );

    renderAdminOrders("/en/admin/orders");
    expect(await screen.findByTestId("admin-order-row-TH-ORD-P1")).toBeInTheDocument();
    expect(screen.getAllByText("Pending Review").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Unpaid").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("orders.statuses.PENDING_REVIEW")).not.toBeInTheDocument();
    expect(screen.queryByText("orders.paymentStatuses.UNPAID")).not.toBeInTheDocument();

    // Go to page 2
    await user.click(screen.getByTestId("admin-orders-next-page"));
    expect(await screen.findByTestId("admin-order-row-TH-ORD-P2")).toBeInTheDocument();
    expect(seenParams[seenParams.length - 1].page).toBe("2");

    // Change filter -> resets to page 1
    await user.selectOptions(screen.getByTestId("admin-orders-status-filter"), "CONFIRMED");
    await waitFor(() => {
      const last = seenParams[seenParams.length - 1];
      expect(last.status).toBe("CONFIRMED");
      expect(last.page).toBe("1");
    });

    // 403 handling
    let forbiddenCalls = 0;
    server.use(
      http.get("/api/v1/orders/", () => {
        forbiddenCalls += 1;
        return HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "Forbidden" } },
          { status: 403 }
        );
      })
    );
    renderAdminOrders("/en/admin/orders");
    expect(await screen.findByTestId("admin-orders-forbidden")).toBeInTheDocument();
    expect(forbiddenCalls).toBe(1);
  });

  it("executes Confirm and Reject order actions with required reason validation and handles 404", async () => {
    const user = userEvent.setup();
    let currentOrder = { ...SAMPLE_ORDER_DETAIL };
    let rejectPayload = null;

    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000501/", () => HttpResponse.json(currentOrder)),
      http.get("/api/v1/orders/TH-ORD-2026-000501/payments/", () => HttpResponse.json([])),
      http.post("/api/v1/orders/TH-ORD-2026-000501/reject/", async ({ request }) => {
        rejectPayload = await request.json();
        currentOrder = {
          ...currentOrder,
          status: "REJECTED",
          cancellation_reason: rejectPayload.reason,
        };
        return HttpResponse.json(currentOrder);
      }),
      http.get("/api/v1/orders/TH-MISSING/", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "Order not found." } },
          { status: 404 }
        )
      )
    );

    renderAdminOrders("/en/admin/orders/TH-ORD-2026-000501");
    expect(await screen.findByText("Industrial Wrench")).toBeInTheDocument();
    expect(screen.getByText("Pending Review")).toBeInTheDocument();
    expect(screen.getByText("Unpaid")).toBeInTheDocument();
    expect(screen.queryByText("orders.statuses.PENDING_REVIEW")).not.toBeInTheDocument();
    expect(screen.queryByText("orders.paymentStatuses.UNPAID")).not.toBeInTheDocument();

    // Verify complete EN/AR parity for all backend OrderStatus & OrderPaymentStatus values
    const orderStatuses = ["PENDING_REVIEW", "CONFIRMED", "DELIVERED", "CANCELLED", "REJECTED"];
    const paymentStatuses = ["UNPAID", "PAID", "PARTIALLY_REFUNDED", "REFUNDED"];
    expect(Object.keys(en.admin.orders.statuses).sort()).toEqual([...orderStatuses].sort());
    expect(Object.keys(ar.admin.orders.statuses).sort()).toEqual([...orderStatuses].sort());
    expect(Object.keys(en.admin.orders.paymentStatuses).sort()).toEqual(
      [...paymentStatuses].sort()
    );
    expect(Object.keys(ar.admin.orders.paymentStatuses).sort()).toEqual(
      [...paymentStatuses].sort()
    );
    expect(screen.getByTestId("admin-order-confirm-btn")).toBeInTheDocument();
    expect(screen.getByTestId("admin-order-reject-btn")).toBeInTheDocument();

    // Open Reject modal and test required reason validation
    await user.click(screen.getByTestId("admin-order-reject-btn"));
    await user.click(screen.getByTestId("admin-order-reason-submit-btn"));
    expect(await screen.findByTestId("admin-order-reason-error")).toBeInTheDocument();

    await user.type(screen.getByTestId("admin-order-reason-input"), "Stock discrepancy");
    await user.click(screen.getByTestId("admin-order-reason-submit-btn"));
    expect(await screen.findByTestId("admin-order-action-success")).toBeInTheDocument();
    expect(rejectPayload).toEqual({ reason: "Stock discrepancy" });

    // 404 Not Found
    renderAdminOrders("/en/admin/orders/TH-MISSING");
    expect(await screen.findByText("Order not found")).toBeInTheDocument();
  });

  it("records manual payment with exact { method, outcome }, initiates refund with idempotency_key, and processes refund", async () => {
    const user = userEvent.setup();
    let orderState = { ...SAMPLE_ORDER_DETAIL, status: "CONFIRMED", payment_status: "UNPAID" };
    let paymentsState = [];
    let refundsState = [];
    let capturedPayBody = null;
    let capturedRefundReq = null;
    let capturedRefundProc = null;

    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000501/", () => HttpResponse.json(orderState)),
      http.get("/api/v1/orders/TH-ORD-2026-000501/payments/", () =>
        HttpResponse.json(paymentsState)
      ),
      http.post("/api/v1/orders/TH-ORD-2026-000501/payments/", async ({ request }) => {
        capturedPayBody = await request.json();
        orderState = { ...orderState, payment_status: "PAID" };
        paymentsState = [
          {
            id: 42,
            method: capturedPayBody.method,
            status: "COMPLETED",
            amount: "124.00",
            refunded_amount: "0.00",
            currency: "USD",
            created_at: "2026-12-13T11:00:00Z",
          },
        ];
        return HttpResponse.json(paymentsState[0], { status: 201 });
      }),
      http.get("/api/v1/payments/42/refunds/", () => HttpResponse.json(refundsState)),
      http.post("/api/v1/payments/42/refunds/", async ({ request }) => {
        capturedRefundReq = await request.json();
        refundsState = [
          {
            refund_number: "TH-RFD-2026-000099",
            payment_id: 42,
            amount: capturedRefundReq.amount,
            currency: "USD",
            status: "PENDING",
            reason: capturedRefundReq.reason || "",
          },
        ];
        return HttpResponse.json(refundsState[0], { status: 201 });
      }),
      http.post("/api/v1/refunds/TH-RFD-2026-000099/process/", async ({ request }) => {
        capturedRefundProc = await request.json();
        refundsState = [{ ...refundsState[0], status: "COMPLETED" }];
        return HttpResponse.json(refundsState[0]);
      })
    );

    renderAdminOrders("/en/admin/orders/TH-ORD-2026-000501");
    expect(await screen.findByTestId("admin-manual-payment-form")).toBeInTheDocument();

    // 1. Record Manual Payment
    await user.selectOptions(screen.getByTestId("admin-payment-method-select"), "CASH_ON_DELIVERY");
    await user.click(screen.getByTestId("admin-record-payment-btn"));
    expect(await screen.findByTestId("admin-payment-card-42")).toBeInTheDocument();
    expect(capturedPayBody).toEqual({ method: "CASH_ON_DELIVERY", outcome: "COMPLETED" });

    // 2. Initiate Refund
    await user.click(screen.getByTestId("admin-initiate-refund-btn-42"));
    await user.type(screen.getByTestId("admin-refund-amount-input"), "50.00");
    await user.type(screen.getByTestId("admin-refund-reason-input"), "Partial return");
    await user.click(screen.getByTestId("admin-submit-refund-btn"));
    expect(await screen.findByTestId("admin-refund-row-TH-RFD-2026-000099")).toBeInTheDocument();
    expect(capturedRefundReq).toMatchObject({
      amount: "50.00",
      reason: "Partial return",
    });
    expect(typeof capturedRefundReq.idempotency_key).toBe("string");
    expect(capturedRefundReq.idempotency_key.length).toBeGreaterThan(5);

    // 3. Process Refund (validate failure_reason required for FAIL, then COMPLETE)
    await user.click(screen.getByTestId("admin-process-refund-btn-TH-RFD-2026-000099"));
    await user.selectOptions(screen.getByTestId("admin-refund-decision-select"), "FAIL");
    await user.click(screen.getByTestId("admin-submit-process-refund-btn"));
    expect(await screen.findByTestId("admin-process-refund-error")).toBeInTheDocument();

    await user.selectOptions(screen.getByTestId("admin-refund-decision-select"), "COMPLETE");
    await user.click(screen.getByTestId("admin-submit-process-refund-btn"));
    await waitFor(() => {
      expect(capturedRefundProc).toEqual({ decision: "COMPLETE" });
    });
  });

  it("Confirms a PENDING_REVIEW order via ConfirmDialog, invalidates cache, and prevents duplicate submission while pending", async () => {
    const user = userEvent.setup();
    let currentOrder = { ...SAMPLE_ORDER_DETAIL, status: "PENDING_REVIEW" };
    let confirmCount = 0;
    let confirmPayload = null;
    let releaseConfirm;

    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000501/", () => HttpResponse.json(currentOrder)),
      http.get("/api/v1/orders/TH-ORD-2026-000501/payments/", () => HttpResponse.json([])),
      http.post("/api/v1/orders/TH-ORD-2026-000501/confirm/", async ({ request }) => {
        confirmCount += 1;
        confirmPayload = await request.json();
        await new Promise((resolve) => {
          releaseConfirm = resolve;
        });
        currentOrder = { ...currentOrder, status: "CONFIRMED" };
        return HttpResponse.json(currentOrder);
      })
    );

    renderAdminOrders("/en/admin/orders/TH-ORD-2026-000501");
    await user.click(await screen.findByTestId("admin-order-confirm-btn"));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Are you sure you want to confirm this order and commit inventory?"
    );
    const confirmBtns = screen.getAllByRole("button", { name: "Confirm Order" });
    const modalConfirmBtn = confirmBtns[confirmBtns.length - 1];

    await user.click(modalConfirmBtn);
    await waitFor(() => expect(confirmCount).toBe(1));
    // Attempt duplicate click while pending
    await user.click(modalConfirmBtn);
    expect(confirmCount).toBe(1);

    releaseConfirm();
    expect(await screen.findByTestId("admin-order-action-success")).toBeInTheDocument();
    expect(confirmPayload).toEqual({});
    expect(await screen.findByText("Confirmed")).toBeInTheDocument();
  });

  it("Marks a CONFIRMED order as Delivered via ConfirmDialog, invalidates cache, and prevents duplicate submission while pending", async () => {
    const user = userEvent.setup();
    let currentOrder = { ...SAMPLE_ORDER_DETAIL, status: "CONFIRMED" };
    let deliverCount = 0;
    let deliverPayload = null;
    let releaseDeliver;

    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000501/", () => HttpResponse.json(currentOrder)),
      http.get("/api/v1/orders/TH-ORD-2026-000501/payments/", () => HttpResponse.json([])),
      http.post("/api/v1/orders/TH-ORD-2026-000501/deliver/", async ({ request }) => {
        deliverCount += 1;
        deliverPayload = await request.json();
        await new Promise((resolve) => {
          releaseDeliver = resolve;
        });
        currentOrder = { ...currentOrder, status: "DELIVERED" };
        return HttpResponse.json(currentOrder);
      })
    );

    renderAdminOrders("/en/admin/orders/TH-ORD-2026-000501");
    await user.click(await screen.findByTestId("admin-order-deliver-btn"));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Confirm that this order has been delivered to the customer.");
    const deliverBtns = screen.getAllByRole("button", { name: "Mark Delivered" });
    const modalDeliverBtn = deliverBtns[deliverBtns.length - 1];

    await user.click(modalDeliverBtn);
    await waitFor(() => expect(deliverCount).toBe(1));
    await user.click(modalDeliverBtn);
    expect(deliverCount).toBe(1);

    releaseDeliver();
    expect(await screen.findByTestId("admin-order-action-success")).toBeInTheDocument();
    expect(deliverPayload).toEqual({});
    expect(await screen.findByText("Delivered")).toBeInTheDocument();
  });

  it("Cancels an eligible order with required reason validation, invalidates cache, and prevents duplicate submission while pending", async () => {
    const user = userEvent.setup();
    let currentOrder = { ...SAMPLE_ORDER_DETAIL, status: "CONFIRMED" };
    let cancelCount = 0;
    let cancelPayload = null;
    let releaseCancel;

    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000501/", () => HttpResponse.json(currentOrder)),
      http.get("/api/v1/orders/TH-ORD-2026-000501/payments/", () => HttpResponse.json([])),
      http.post("/api/v1/orders/TH-ORD-2026-000501/cancel/", async ({ request }) => {
        cancelCount += 1;
        cancelPayload = await request.json();
        await new Promise((resolve) => {
          releaseCancel = resolve;
        });
        currentOrder = {
          ...currentOrder,
          status: "CANCELLED",
          cancellation_reason: cancelPayload.reason,
        };
        return HttpResponse.json(currentOrder);
      })
    );

    renderAdminOrders("/en/admin/orders/TH-ORD-2026-000501");
    await user.click(await screen.findByTestId("admin-order-cancel-btn"));

    // Empty reason blocked
    await user.click(screen.getByTestId("admin-order-reason-submit-btn"));
    expect(await screen.findByTestId("admin-order-reason-error")).toBeInTheDocument();
    expect(cancelCount).toBe(0);

    await user.type(screen.getByTestId("admin-order-reason-input"), "Customer requested cancel");
    await user.click(screen.getByTestId("admin-order-reason-submit-btn"));
    await waitFor(() => expect(cancelCount).toBe(1));
    // Attempt duplicate click while pending
    await user.click(screen.getByTestId("admin-order-reason-submit-btn"));
    expect(cancelCount).toBe(1);

    releaseCancel();
    expect(await screen.findByTestId("admin-order-action-success")).toBeInTheDocument();
    expect(cancelPayload).toEqual({ reason: "Customer requested cancel" });
    expect(await screen.findByText("Cancelled")).toBeInTheDocument();
  });

  it("handles HTTP 409 ORDER_STATE_CONFLICT cleanly for Confirm, Deliver, and Cancel, invalidating and refetching stale order state", async () => {
    const user = userEvent.setup();
    let confirm409Count = 0;
    let deliver409Count = 0;
    let cancel409Count = 0;
    let getConfirmOrderCount = 0;
    let getDeliverOrderCount = 0;
    let getCancelOrderCount = 0;

    // 1. Confirm 409 -> refetches updated order state (CONFIRMED)
    server.use(
      http.get("/api/v1/orders/TH-ORD-409-C/", () => {
        getConfirmOrderCount += 1;
        return HttpResponse.json({
          ...SAMPLE_ORDER_DETAIL,
          order_number: "TH-ORD-409-C",
          status: getConfirmOrderCount > 1 ? "CONFIRMED" : "PENDING_REVIEW",
        });
      }),
      http.get("/api/v1/orders/TH-ORD-409-C/payments/", () => HttpResponse.json([])),
      http.post("/api/v1/orders/TH-ORD-409-C/confirm/", () => {
        confirm409Count += 1;
        return HttpResponse.json(
          { error: { code: "ORDER_STATE_CONFLICT", message: "Order is no longer pending." } },
          { status: 409 }
        );
      })
    );
    const r1 = renderAdminOrders("/en/admin/orders/TH-ORD-409-C");
    await user.click(await screen.findByTestId("admin-order-confirm-btn"));
    const cBtns = screen.getAllByRole("button", { name: "Confirm Order" });
    await user.click(cBtns[cBtns.length - 1]);
    expect(await screen.findByTestId("admin-order-action-error")).toHaveTextContent(
      "Order is no longer pending."
    );
    expect(screen.queryByTestId("admin-order-action-success")).not.toBeInTheDocument();
    expect(confirm409Count).toBe(1);
    await waitFor(() => expect(getConfirmOrderCount).toBeGreaterThanOrEqual(2));
    expect(await screen.findByText("Confirmed")).toBeInTheDocument();
    r1.unmount();

    // 2. Deliver 409 -> refetches updated order state (DELIVERED)
    server.use(
      http.get("/api/v1/orders/TH-ORD-409-D/", () => {
        getDeliverOrderCount += 1;
        return HttpResponse.json({
          ...SAMPLE_ORDER_DETAIL,
          order_number: "TH-ORD-409-D",
          status: getDeliverOrderCount > 1 ? "DELIVERED" : "CONFIRMED",
        });
      }),
      http.get("/api/v1/orders/TH-ORD-409-D/payments/", () => HttpResponse.json([])),
      http.post("/api/v1/orders/TH-ORD-409-D/deliver/", () => {
        deliver409Count += 1;
        return HttpResponse.json(
          { error: { code: "ORDER_STATE_CONFLICT", message: "Order cannot be delivered." } },
          { status: 409 }
        );
      })
    );
    const r2 = renderAdminOrders("/en/admin/orders/TH-ORD-409-D");
    await user.click(await screen.findByTestId("admin-order-deliver-btn"));
    const dBtns = screen.getAllByRole("button", { name: "Mark Delivered" });
    await user.click(dBtns[dBtns.length - 1]);
    expect(await screen.findByTestId("admin-order-action-error")).toHaveTextContent(
      "Order cannot be delivered."
    );
    expect(screen.queryByTestId("admin-order-action-success")).not.toBeInTheDocument();
    expect(deliver409Count).toBe(1);
    await waitFor(() => expect(getDeliverOrderCount).toBeGreaterThanOrEqual(2));
    expect(await screen.findByText("Delivered")).toBeInTheDocument();
    r2.unmount();

    // 3. Cancel 409 -> refetches updated order state (DELIVERED)
    server.use(
      http.get("/api/v1/orders/TH-ORD-409-X/", () => {
        getCancelOrderCount += 1;
        return HttpResponse.json({
          ...SAMPLE_ORDER_DETAIL,
          order_number: "TH-ORD-409-X",
          status: getCancelOrderCount > 1 ? "DELIVERED" : "CONFIRMED",
        });
      }),
      http.get("/api/v1/orders/TH-ORD-409-X/payments/", () => HttpResponse.json([])),
      http.post("/api/v1/orders/TH-ORD-409-X/cancel/", () => {
        cancel409Count += 1;
        return HttpResponse.json(
          { error: { code: "ORDER_STATE_CONFLICT", message: "Order cannot be cancelled." } },
          { status: 409 }
        );
      })
    );
    renderAdminOrders("/en/admin/orders/TH-ORD-409-X");
    await user.click(await screen.findByTestId("admin-order-cancel-btn"));
    await user.type(screen.getByTestId("admin-order-reason-input"), "Late cancel attempt");
    await user.click(screen.getByTestId("admin-order-reason-submit-btn"));
    expect(await screen.findByTestId("admin-order-reason-error")).toHaveTextContent(
      "Order cannot be cancelled."
    );
    expect(screen.queryByTestId("admin-order-action-success")).not.toBeInTheDocument();
    expect(cancel409Count).toBe(1);
    await waitFor(() => expect(getCancelOrderCount).toBeGreaterThanOrEqual(2));
    expect(await screen.findByText("Delivered")).toBeInTheDocument();
  });
});
