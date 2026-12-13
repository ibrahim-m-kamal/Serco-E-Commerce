import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ar } from "../../src/localization/ar.js";
import { en } from "../../src/localization/en.js";
import routes from "../../src/routes.js";
import {
  adminBillingQueryKeys,
  fetchAdminInvoiceByNumber,
  fetchAdminInvoicePdf,
  fetchAdminInvoices,
  fetchAdminOrderPayments,
  fetchAdminPaymentRefunds,
  invalidateAdminBillingCaches,
  processAdminRefund,
  recordAdminManualPayment,
  requestAdminRefund,
} from "../../src/services/adminBillingService.js";
import { adminDashboardQueryKeys } from "../../src/services/adminDashboardService.js";
import { adminInventoryQueryKeys } from "../../src/services/adminInventoryService.js";
import {
  adminOrdersQueryKeys,
  cancelAdminOrder,
  confirmAdminOrder,
  deliverAdminOrder,
  fetchAdminOrderByNumber,
  fetchAdminOrders,
  invalidateAdminOrderCaches,
  rejectAdminOrder,
} from "../../src/services/adminOrdersService.js";
import {
  adminQuotationsQueryKeys,
  fetchAdminQuotationByNumber,
  fetchAdminQuotations,
  invalidateAdminQuotationCaches,
  rejectAdminQuotation,
  respondAdminQuotation,
} from "../../src/services/adminQuotationsService.js";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe("WP-F07 Stage 1: Admin Operations Services, Cache, Localization & Routes", () => {
  it("Admin Orders API-048..053: page-number pagination, detail, confirm, reject, cancel, deliver", async () => {
    const calls = [];
    server.use(
      http.get("/api/v1/orders/", ({ request }) => {
        const u = new URL(request.url);
        calls.push({ method: "GET", path: u.pathname, params: Object.fromEntries(u.searchParams) });
        return HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [{ order_number: "TH-ORD-1", status: "PENDING_REVIEW" }],
        });
      }),
      http.get("/api/v1/orders/TH-ORD-1/", () =>
        HttpResponse.json({ order_number: "TH-ORD-1", status: "PENDING_REVIEW" })
      ),
      http.post("/api/v1/orders/TH-ORD-1/confirm/", () =>
        HttpResponse.json({ order_number: "TH-ORD-1", status: "CONFIRMED" })
      ),
      http.post("/api/v1/orders/TH-ORD-1/reject/", async ({ request }) => {
        const body = await request.json();
        calls.push({ method: "POST", action: "reject", body });
        return HttpResponse.json({ order_number: "TH-ORD-1", status: "REJECTED" });
      }),
      http.post("/api/v1/orders/TH-ORD-1/cancel/", async ({ request }) => {
        const body = await request.json();
        calls.push({ method: "POST", action: "cancel", body });
        return HttpResponse.json({ order_number: "TH-ORD-1", status: "CANCELLED" });
      }),
      http.post("/api/v1/orders/TH-ORD-1/deliver/", () =>
        HttpResponse.json({ order_number: "TH-ORD-1", status: "DELIVERED" })
      )
    );

    const list = await fetchAdminOrders({
      status: "PENDING_REVIEW",
      paymentStatus: "UNPAID",
      ordering: "-placed_at",
      page: 2,
      pageSize: 20,
    });
    expect(list.count).toBe(1);
    expect(calls[0].params).toEqual({
      status: "PENDING_REVIEW",
      payment_status: "UNPAID",
      ordering: "-placed_at",
      page: "2",
      page_size: "20",
    });

    const detail = await fetchAdminOrderByNumber("TH-ORD-1", { lang: "en" });
    expect(detail.order_number).toBe("TH-ORD-1");

    expect((await confirmAdminOrder("TH-ORD-1")).status).toBe("CONFIRMED");
    expect((await rejectAdminOrder("TH-ORD-1", { reason: "Out of stock" })).status).toBe(
      "REJECTED"
    );
    expect((await cancelAdminOrder("TH-ORD-1", { reason: "Customer requested" })).status).toBe(
      "CANCELLED"
    );
    expect((await deliverAdminOrder("TH-ORD-1")).status).toBe("DELIVERED");
    expect(calls.find((c) => c.action === "reject").body).toEqual({ reason: "Out of stock" });
    expect(calls.find((c) => c.action === "cancel").body).toEqual({ reason: "Customer requested" });

    // Verify all 6 supported orderings are sent and unsupported status/payment_status orderings are omitted
    for (const ord of ["placed_at", "-placed_at", "total", "-total", "id", "-id"]) {
      await fetchAdminOrders({ ordering: ord });
      expect(calls[calls.length - 1].params.ordering).toBe(ord);
    }
    for (const unsupported of ["status", "-status", "payment_status", "-payment_status"]) {
      await fetchAdminOrders({ ordering: unsupported });
      expect(calls[calls.length - 1].params.ordering).toBeUndefined();
    }
  });

  it("Admin Quotations API-055..057 & API-060: list, detail, respond, reject", async () => {
    let respondBody = null;
    let rejectBody = null;
    server.use(
      http.get("/api/v1/quotations/", ({ request }) => {
        const u = new URL(request.url);
        expect(u.searchParams.get("status")).toBe("SUBMITTED");
        expect(u.searchParams.get("page")).toBe("1");
        return HttpResponse.json({ count: 1, next: null, previous: null, results: [] });
      }),
      http.get("/api/v1/quotations/TH-RFQ-1/", () =>
        HttpResponse.json({ quotation_number: "TH-RFQ-1", status: "SUBMITTED" })
      ),
      http.post("/api/v1/quotations/TH-RFQ-1/respond/", async ({ request }) => {
        respondBody = await request.json();
        return HttpResponse.json({ quotation_number: "TH-RFQ-1", status: "QUOTED" });
      }),
      http.post("/api/v1/quotations/TH-RFQ-1/reject/", async ({ request }) => {
        rejectBody = await request.json();
        return HttpResponse.json({ quotation_number: "TH-RFQ-1", status: "REJECTED" });
      })
    );

    const list = await fetchAdminQuotations({ status: "SUBMITTED", page: 1 });
    expect(list.count).toBe(1);
    expect((await fetchAdminQuotationByNumber("TH-RFQ-1")).quotation_number).toBe("TH-RFQ-1");

    await respondAdminQuotation("TH-RFQ-1", {
      lines: [{ sku: "HAZ-100", quoted_unit_price: "25.00" }],
      validUntil: "2026-12-31",
      adminNote: "Bulk discount applied",
    });
    expect(respondBody).toEqual({
      lines: [{ sku: "HAZ-100", quoted_unit_price: "25.00" }],
      valid_until: "2026-12-31",
      admin_note: "Bulk discount applied",
    });
    expect(respondBody).not.toHaveProperty("shipping_fee");
    expect(respondBody.lines[0]).not.toHaveProperty("id");

    expect(() =>
      respondAdminQuotation("TH-RFQ-1", {
        lines: [{ sku: "HAZ-100", quoted_unit_price: "25.00" }],
      })
    ).toThrow(/valid until/i);

    await rejectAdminQuotation("TH-RFQ-1", { reason: "Cannot fulfill" });
    expect(rejectBody).toEqual({ reason: "Cannot fulfill" });
  });

  it("Admin Billing API-061..068: invoices, PDF delegation, manual payment, refund request & process, and 403 handling", async () => {
    let manualPayBody = null;
    let refundReqBody = null;
    let refundProcBody = null;

    server.use(
      http.get("/api/v1/invoices/", () =>
        HttpResponse.json({ count: 1, next: null, previous: null, results: [] })
      ),
      http.get("/api/v1/invoices/TH-INV-1/", () =>
        HttpResponse.json({ invoice_number: "TH-INV-1", status: "ISSUED" })
      ),
      http.get("/api/v1/invoices/TH-INV-1/pdf/", ({ request }) => {
        expect(request.headers.get("accept")).toContain("application/pdf");
        return new HttpResponse(new Uint8Array([37, 80, 68, 70]), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }),
      http.get("/api/v1/orders/TH-ORD-1/payments/", () => HttpResponse.json([{ id: 10 }])),
      http.post("/api/v1/orders/TH-ORD-1/payments/", async ({ request }) => {
        manualPayBody = await request.json();
        return HttpResponse.json({ id: 11, method: "BANK_TRANSFER" }, { status: 201 });
      }),
      http.get("/api/v1/payments/10/refunds/", () =>
        HttpResponse.json([{ refund_number: "TH-RFD-1" }])
      ),
      http.post("/api/v1/payments/10/refunds/", async ({ request }) => {
        refundReqBody = await request.json();
        return HttpResponse.json({ refund_number: "TH-RFD-2", status: "PENDING" }, { status: 201 });
      }),
      http.post("/api/v1/refunds/TH-RFD-2/process/", async ({ request }) => {
        refundProcBody = await request.json();
        return HttpResponse.json({ refund_number: "TH-RFD-2", status: "COMPLETED" });
      }),
      http.post("/api/v1/refunds/TH-RFD-403/process/", () =>
        HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "Missing refunds.process permission." } },
          { status: 403 }
        )
      )
    );

    expect((await fetchAdminInvoices({ status: "ISSUED", page: 1 })).count).toBe(1);
    expect((await fetchAdminInvoiceByNumber("TH-INV-1")).invoice_number).toBe("TH-INV-1");
    const pdfBlob = await fetchAdminInvoicePdf("TH-INV-1", { lang: "en" });
    expect(pdfBlob).toBeTruthy();

    expect(await fetchAdminOrderPayments("TH-ORD-1")).toHaveLength(1);
    await recordAdminManualPayment("TH-ORD-1", {
      method: "BANK_TRANSFER",
      outcome: "COMPLETED",
      reference: "SHOULD-NOT-BE-SENT",
      paidAt: "2026-12-13T00:00:00Z",
    });
    expect(manualPayBody).toEqual({ method: "BANK_TRANSFER", outcome: "COMPLETED" });
    expect(manualPayBody).not.toHaveProperty("reference");
    expect(manualPayBody).not.toHaveProperty("paid_at");

    expect(await fetchAdminPaymentRefunds(10)).toHaveLength(1);
    await requestAdminRefund(10, {
      amount: "10.00",
      reason: "Damaged item",
      idempotencyKey: "rfd-key-1",
    });
    expect(refundReqBody).toEqual({
      amount: "10.00",
      reason: "Damaged item",
      idempotency_key: "rfd-key-1",
    });

    await processAdminRefund("TH-RFD-2", { decision: "COMPLETE", internalNote: "Approved" });
    expect(refundProcBody).toEqual({ decision: "COMPLETE", internal_note: "Approved" });

    await expect(processAdminRefund("TH-RFD-403", { decision: "COMPLETE" })).rejects.toMatchObject({
      status: 403,
    });
  });

  it("Query keys and cache invalidation helpers target Orders, Quotations, Billing, Dashboard, and Inventory", async () => {
    const queryClient = { invalidateQueries: vi.fn(() => Promise.resolve()) };

    await invalidateAdminOrderCaches(queryClient);
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: adminOrdersQueryKeys.all,
    });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: adminDashboardQueryKeys.all,
    });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: adminInventoryQueryKeys.all,
    });

    queryClient.invalidateQueries.mockClear();
    await invalidateAdminQuotationCaches(queryClient);
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: adminQuotationsQueryKeys.all,
    });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: adminDashboardQueryKeys.all,
    });

    queryClient.invalidateQueries.mockClear();
    await invalidateAdminBillingCaches(queryClient);
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: adminBillingQueryKeys.all,
    });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: adminOrdersQueryKeys.all,
    });
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: adminDashboardQueryKeys.all,
    });
  });

  it("Localization parity for EN and AR admin WP-F07 keys and route configuration (no global refunds route)", () => {
    for (const section of ["nav", "orders", "quotations", "invoices"]) {
      expect(Object.keys(en.admin[section]).sort()).toEqual(Object.keys(ar.admin[section]).sort());
    }

    const langRoute = routes.find((r) => r.path === ":lang");
    const adminRoute = langRoute.children.find((r) => r.path === "admin");
    const adminPaths = adminRoute.children.map((r) => r.path).filter(Boolean);

    expect(adminPaths).toEqual(
      expect.arrayContaining([
        "orders",
        "orders/:orderNumber",
        "quotations",
        "quotations/:quotationNumber",
        "invoices",
        "invoices/:invoiceNumber",
      ])
    );
    expect(adminPaths).not.toContain("refunds");
  });
});
