import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

import { ar } from "../../src/localization/ar.js";
import { en } from "../../src/localization/en.js";
import apiClient, { setApiClientLocale } from "../../src/services/apiClient.js";
import { fetchMyProfile } from "../../src/services/authService.js";
import {
  ALLOWED_INVOICE_ORDERINGS,
  ALLOWED_INVOICE_STATUSES,
  ALLOWED_PAYMENT_OUTCOMES,
  billingQueryKeys,
  CUSTOMER_PAYMENT_METHOD,
  fetchInvoiceByNumber,
  fetchInvoicePdf,
  fetchInvoices,
  fetchOrderPayments,
  fetchPaymentRefunds,
  submitSimulatedCardPayment,
} from "../../src/services/billingService.js";
import {
  ALLOWED_ORDER_ORDERINGS,
  cancelOrder,
  createMyAddress,
  fetchOrderByNumber,
  fetchOrders,
  listMyAddresses,
  orderQueryKeys,
  placeOrder,
} from "../../src/services/orderService.js";
import {
  ALLOWED_QUOTATION_ORDERINGS,
  ALLOWED_QUOTATION_STATUSES,
  cancelQuotation,
  convertQuotationToOrder,
  createQuotation,
  fetchQuotationByNumber,
  fetchQuotationEligibility,
  fetchQuotations,
  isApprovedBusinessProfile,
  quotationQueryKeys,
  validateQuotationLines,
} from "../../src/services/quotationService.js";
import { clearAccessToken, setAccessToken } from "../../src/services/tokenStore.js";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  clearAccessToken();
  setApiClientLocale("ar");
});
afterAll(() => server.close());

function collectKeyPaths(obj, prefix = "") {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return collectKeyPaths(value, path);
    }
    return [path];
  });
}

describe("WP-F05-1: Order Services (API-048, API-049, API-052 + WP-F04 preservation)", () => {
  it("fetches customer orders with cursor pagination and never forwards admin-only status filters", async () => {
    let capturedParams = null;

    server.use(
      http.get("/api/v1/orders/", ({ request }) => {
        const url = new URL(request.url);
        capturedParams = Object.fromEntries(url.searchParams.entries());
        return HttpResponse.json({
          next: "http://127.0.0.1:8000/api/v1/orders/?cursor=ord-cursor-2",
          previous: null,
          results: [
            {
              order_number: "TH-ORD-2026-000001",
              status: "PENDING_REVIEW",
              payment_status: "UNPAID",
              currency: "EGP",
              total: "1500.00",
              item_count: 2,
              placed_at: "2026-12-13T01:00:00Z",
              invoice_number: null,
            },
          ],
        });
      })
    );

    expect(ALLOWED_ORDER_ORDERINGS).toEqual(["placed_at", "-placed_at", "id", "-id"]);

    const res = await fetchOrders({
      ordering: "-id",
      cursor: "ord-cursor-1",
      pageSize: 10,
      status: "CONFIRMED",
      payment_status: "PAID",
    });

    expect(capturedParams).toEqual({
      ordering: "-id",
      cursor: "ord-cursor-1",
      page_size: "10",
    });
    expect(capturedParams.status).toBeUndefined();
    expect(capturedParams.payment_status).toBeUndefined();
    expect(res.nextCursor).toBe("ord-cursor-2");
    expect(res.previousCursor).toBeNull();
    expect(res.results).toHaveLength(1);
    expect(orderQueryKeys.list({ ordering: "-id", cursor: "ord-cursor-1" })).toEqual([
      "orders",
      "list",
      { ordering: "-id", cursor: "ord-cursor-1", pageSize: null },
    ]);

    // Unsupported customer ordering (-total / total) is dropped by fetchOrders & normalized in query keys
    await fetchOrders({ ordering: "-total" });
    expect(capturedParams.ordering).toBeUndefined();
    expect(orderQueryKeys.list({ ordering: "-total" })).toEqual([
      "orders",
      "list",
      { ordering: "-placed_at", cursor: null, pageSize: null },
    ]);
  });

  it("fetches order detail with language header and cancels order with exact { reason } payload", async () => {
    let capturedLang = null;
    let capturedCancelBody = null;

    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000001/", ({ request }) => {
        capturedLang = request.headers.get("accept-language");
        return HttpResponse.json({
          order_number: "TH-ORD-2026-000001",
          status: "PENDING_REVIEW",
          payment_status: "UNPAID",
          currency: "EGP",
          total: "1500.00",
          lines: [],
        });
      }),
      http.post("/api/v1/orders/TH-ORD-2026-000001/cancel/", async ({ request }) => {
        capturedCancelBody = await request.json();
        return HttpResponse.json({
          order: { order_number: "TH-ORD-2026-000001", status: "CANCELLED" },
          invoice: null,
          refunds: [],
        });
      })
    );

    const detail = await fetchOrderByNumber("TH-ORD-2026-000001", { lang: "ar" });
    expect(capturedLang).toBe("ar");
    expect(detail.order_number).toBe("TH-ORD-2026-000001");
    expect(orderQueryKeys.detail("TH-ORD-2026-000001", "ar")).toEqual([
      "orders",
      "detail",
      "TH-ORD-2026-000001",
      { lang: "ar" },
    ]);

    expect(() => cancelOrder("TH-ORD-2026-000001", { reason: "   " })).toThrow(/required/i);
    expect(() => cancelOrder("TH-ORD-2026-000001", { reason: "a".repeat(2001) })).toThrow(/2000/);

    const cancelled = await cancelOrder("TH-ORD-2026-000001", {
      reason: "  Ordered wrong size  ",
      extra_field: "ignored",
    });
    expect(capturedCancelBody).toEqual({ reason: "Ordered wrong size" });
    expect(cancelled.order.status).toBe("CANCELLED");

    // Preserve WP-F04 exports
    expect(typeof listMyAddresses).toBe("function");
    expect(typeof createMyAddress).toBe("function");
    expect(typeof placeOrder).toBe("function");
  });
});

describe("WP-F05-1: Billing Services (Invoices, Authenticated PDF, Payments & Refunds)", () => {
  it("fetches invoices with page-number pagination, invoice detail, and authenticated PDF blob", async () => {
    let capturedListParams = null;
    let capturedPdfAuth = null;
    let capturedPdfAccept = null;
    let capturedPdfSearch = null;

    setAccessToken("jwt-secret-in-memory");

    server.use(
      http.get("/api/v1/invoices/", ({ request }) => {
        const url = new URL(request.url);
        capturedListParams = Object.fromEntries(url.searchParams.entries());
        return HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [
            {
              invoice_number: "TH-INV-2026-000001",
              order_number: "TH-ORD-2026-000001",
              status: "ISSUED",
              currency: "EGP",
              total: "1500.00",
              issued_at: "2026-12-13T02:00:00Z",
            },
          ],
        });
      }),
      http.get("/api/v1/invoices/TH-INV-2026-000001/", () =>
        HttpResponse.json({
          invoice_number: "TH-INV-2026-000001",
          order_number: "TH-ORD-2026-000001",
          status: "ISSUED",
          currency: "EGP",
          total: "1500.00",
          lines: [],
        })
      ),
      http.get("/api/v1/invoices/TH-INV-2026-000001/pdf/", ({ request }) => {
        const url = new URL(request.url);
        capturedPdfAuth = request.headers.get("authorization");
        capturedPdfAccept = request.headers.get("accept");
        capturedPdfSearch = url.search;
        return new HttpResponse(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      })
    );

    expect(ALLOWED_INVOICE_STATUSES).toEqual(["ISSUED", "VOID"]);
    expect(ALLOWED_INVOICE_ORDERINGS).toEqual([
      "issued_at",
      "-issued_at",
      "total",
      "-total",
      "id",
      "-id",
    ]);

    const list = await fetchInvoices({
      status: "ISSUED",
      ordering: "-issued_at",
      page: 2,
      pageSize: 15,
    });
    expect(capturedListParams).toEqual({
      status: "ISSUED",
      ordering: "-issued_at",
      page: "2",
      page_size: "15",
    });
    expect(list.count).toBe(1);
    expect(list.results).toHaveLength(1);

    const detail = await fetchInvoiceByNumber("TH-INV-2026-000001", { lang: "en" });
    expect(detail.invoice_number).toBe("TH-INV-2026-000001");

    const pdfBlob = await fetchInvoicePdf("TH-INV-2026-000001", { lang: "en" });
    expect(capturedPdfAuth).toBe("Bearer jwt-secret-in-memory");
    expect(capturedPdfAccept).toBe("application/pdf");
    expect(capturedPdfSearch).toBe("?lang=en");
    expect(capturedPdfSearch).not.toContain("jwt");
    expect(pdfBlob).toBeInstanceOf(Blob);

    expect(billingQueryKeys.invoiceDetail("TH-INV-2026-000001", "en")).toEqual([
      "billing",
      "invoices",
      "detail",
      "TH-INV-2026-000001",
      { lang: "en" },
    ]);
  });

  it("handles payment history, strict COMPLETED/FAILED simulated payloads, and refund bare arrays", async () => {
    const paymentBodies = [];

    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000001/payments/", () =>
        HttpResponse.json([
          {
            id: 7,
            method: "SIMULATED_CARD",
            status: "COMPLETED",
            amount: "1500.00",
            refunded_amount: "0.00",
            currency: "EGP",
            reference: "SIM-ABC123",
          },
        ])
      ),
      http.post("/api/v1/orders/TH-ORD-2026-000001/payments/", async ({ request }) => {
        const body = await request.json();
        paymentBodies.push(body);
        return HttpResponse.json(
          {
            id: 8,
            method: body.method,
            status: body.outcome,
            amount: "1500.00",
            refunded_amount: "0.00",
            currency: "EGP",
          },
          { status: 201 }
        );
      }),
      http.get("/api/v1/payments/7/refunds/", () =>
        HttpResponse.json([
          {
            refund_number: "TH-RFD-2026-000001",
            payment_id: 7,
            amount: "500.00",
            currency: "EGP",
            status: "COMPLETED",
            reason: "Partial return",
          },
        ])
      )
    );

    expect(CUSTOMER_PAYMENT_METHOD).toBe("SIMULATED_CARD");
    expect(ALLOWED_PAYMENT_OUTCOMES).toEqual(["COMPLETED", "FAILED"]);

    const payments = await fetchOrderPayments("TH-ORD-2026-000001");
    expect(Array.isArray(payments)).toBe(true);
    expect(payments).toHaveLength(1);

    // Primary COMPLETED action — arbitrary card fields MUST NOT be forwarded
    await submitSimulatedCardPayment("TH-ORD-2026-000001", {
      card_number: "4111111111111111",
      cvv: "123",
      expiry: "12/30",
      card_token: "tok_bad",
      method: "CASH_ON_DELIVERY",
    });

    // Optional FAILED demo action
    await submitSimulatedCardPayment("TH-ORD-2026-000001", {
      outcome: "FAILED",
      card_number: "4000000000000002",
    });

    expect(paymentBodies).toEqual([
      { method: "SIMULATED_CARD", outcome: "COMPLETED" },
      { method: "SIMULATED_CARD", outcome: "FAILED" },
    ]);

    expect(() => submitSimulatedCardPayment("TH-ORD-2026-000001", { outcome: "PENDING" })).toThrow(
      /Invalid payment outcome/i
    );

    const refunds = await fetchPaymentRefunds(7);
    expect(Array.isArray(refunds)).toBe(true);
    expect(refunds[0].refund_number).toBe("TH-RFD-2026-000001");
    await expect(fetchPaymentRefunds(0)).rejects.toThrow(/positive integer/i);
  });

  it("CR-F05-01: parses Blob JSON errors, triggers single-flight JWT refresh on 401 TOKEN_EXPIRED, and handles non-JSON 500 safely", async () => {
    let refreshCalls = 0;
    let pdfCalls = 0;
    let orderCalls = 0;
    const seenPdfAuthHeaders = [];

    setAccessToken("expired-access-token");

    server.use(
      http.post("/api/v1/auth/refresh/", () => {
        refreshCalls += 1;
        return HttpResponse.json({ access: "fresh-access-token" }, { status: 200 });
      }),
      http.get("/api/v1/invoices/TH-INV-2026-000001/pdf/", ({ request }) => {
        pdfCalls += 1;
        const auth = request.headers.get("authorization");
        seenPdfAuthHeaders.push(auth);
        if (auth === "Bearer expired-access-token") {
          return HttpResponse.json(
            {
              error: {
                code: "TOKEN_EXPIRED",
                message: "Access token has expired.",
                details: {},
              },
            },
            { status: 401 }
          );
        }
        return new HttpResponse(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      }),
      http.get("/api/v1/orders/TH-ORD-2026-000001/", ({ request }) => {
        orderCalls += 1;
        if (request.headers.get("authorization") === "Bearer expired-access-token") {
          return HttpResponse.json(
            {
              error: {
                code: "TOKEN_EXPIRED",
                message: "Access token has expired.",
                details: {},
              },
            },
            { status: 401 }
          );
        }
        return HttpResponse.json({
          order_number: "TH-ORD-2026-000001",
          status: "CONFIRMED",
        });
      }),
      http.get("/api/v1/invoices/TH-INV-404/pdf/", () =>
        HttpResponse.json(
          {
            error: {
              code: "NOT_FOUND",
              message: "Invoice not found.",
              details: {},
            },
          },
          { status: 404 }
        )
      ),
      http.get("/api/v1/invoices/TH-INV-403/pdf/", () =>
        HttpResponse.json(
          {
            error: {
              code: "PERMISSION_DENIED",
              message: "Access denied.",
              details: {},
            },
          },
          { status: 403 }
        )
      ),
      http.get(
        "/api/v1/invoices/TH-INV-500/pdf/",
        () =>
          new HttpResponse("Internal Server Error (plain text)", {
            status: 500,
            headers: { "Content-Type": "text/plain" },
          })
      )
    );

    // Concurrent PDF + JSON requests on expired token must share a single refresh call
    const [pdfBlob, orderDetail] = await Promise.all([
      fetchInvoicePdf("TH-INV-2026-000001", { lang: "en" }),
      fetchOrderByNumber("TH-ORD-2026-000001", { lang: "en" }),
    ]);

    expect(refreshCalls).toBe(1);
    expect(pdfCalls).toBe(2);
    expect(orderCalls).toBe(2);
    expect(seenPdfAuthHeaders).toEqual([
      "Bearer expired-access-token",
      "Bearer fresh-access-token",
    ]);
    expect(pdfBlob).toBeInstanceOf(Blob);
    expect(orderDetail.order_number).toBe("TH-ORD-2026-000001");

    // 404 NOT_FOUND Blob JSON envelope preserves code & message
    await expect(fetchInvoicePdf("TH-INV-404")).rejects.toMatchObject({
      status: 404,
      code: "NOT_FOUND",
      message: "Invoice not found.",
    });

    // 403 PERMISSION_DENIED Blob JSON envelope preserves code & message
    await expect(fetchInvoicePdf("TH-INV-403")).rejects.toMatchObject({
      status: 403,
      code: "PERMISSION_DENIED",
      message: "Access denied.",
    });

    // 500 non-JSON plain-text Blob degrades safely without throwing JSON parse error
    await expect(fetchInvoicePdf("TH-INV-500")).rejects.toMatchObject({
      status: 500,
      code: "SERVER_ERROR",
    });
  });

  it("CR-F05-02: rejects boolean, float, zero, negative, and non-numeric paymentId before any HTTP request", async () => {
    let refundCalls = 0;

    server.use(
      http.get("/api/v1/payments/:id/refunds/", () => {
        refundCalls += 1;
        return HttpResponse.json([{ refund_number: "TH-RFD-2026-000007", payment_id: 7 }]);
      })
    );

    const invalidIds = [
      true,
      false,
      1.5,
      -1,
      0,
      "abc",
      "7.5",
      "0",
      "-7",
      "",
      NaN,
      Infinity,
      null,
      undefined,
    ];
    for (const invalidId of invalidIds) {
      await expect(fetchPaymentRefunds(invalidId)).rejects.toThrow(/positive integer/i);
    }
    expect(refundCalls).toBe(0);

    const fromNumber = await fetchPaymentRefunds(7);
    const fromNumericString = await fetchPaymentRefunds("7");
    expect(refundCalls).toBe(2);
    expect(fromNumber[0].refund_number).toBe("TH-RFD-2026-000007");
    expect(fromNumericString[0].refund_number).toBe("TH-RFD-2026-000007");
  });

  it("CR-F05-03: preserves explicit per-request Accept-Language headers over global apiClient locale", async () => {
    const captured = [];

    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000001/", ({ request }) => {
        const url = new URL(request.url);
        captured.push({
          acceptLanguage: request.headers.get("accept-language"),
          langQuery: url.searchParams.get("lang"),
        });
        return HttpResponse.json({ order_number: "TH-ORD-2026-000001" });
      }),
      http.get("/api/v1/ping-lang/", ({ request }) => {
        captured.push({
          acceptLanguage: request.headers.get("accept-language"),
        });
        return HttpResponse.json({ ok: true });
      })
    );

    setApiClientLocale("ar");
    await apiClient.get("/ping-lang/");
    await apiClient.get("/ping-lang/", { headers: { "Accept-Language": "en" } });
    await fetchOrderByNumber("TH-ORD-2026-000001", { lang: "en" });

    setApiClientLocale("en");
    await apiClient.get("/ping-lang/");
    await apiClient.get("/ping-lang/", { headers: { "Accept-Language": "ar" } });
    await fetchOrderByNumber("TH-ORD-2026-000001", { lang: "ar" });

    expect(captured).toEqual([
      { acceptLanguage: "ar" },
      { acceptLanguage: "en" },
      { acceptLanguage: "en", langQuery: "en" },
      { acceptLanguage: "en" },
      { acceptLanguage: "ar" },
      { acceptLanguage: "ar", langQuery: "ar" },
    ]);
  });
});

describe("WP-F05-1: Quotation Services (API-054..056, API-058..059 + API-016 reuse)", () => {
  it("validates RFQ lines strictly, rejects duplicates/invalid quantities, and preserves manual slash SKUs", async () => {
    let rfqCalls = 0;
    let capturedBody = null;

    server.use(
      http.post("/api/v1/quotations/", async ({ request }) => {
        rfqCalls += 1;
        capturedBody = await request.json();
        return HttpResponse.json(
          {
            quotation_number: "TH-RFQ-2026-000001",
            status: "SUBMITTED",
            currency: "EGP",
            lines: capturedBody.lines,
          },
          { status: 201 }
        );
      })
    );

    // Client-side validation rejects BEFORE hitting network
    expect(() => validateQuotationLines([])).toThrow(/at least one/i);
    expect(() =>
      createQuotation({
        lines: [
          { sku: "HAZET-900/20", requested_quantity: 5 },
          { sku: "HAZET-900/20", requested_quantity: 2 },
        ],
      })
    ).toThrow(/Duplicate SKU/i);
    expect(() =>
      createQuotation({ lines: [{ sku: "HAZET-900/20", requested_quantity: 0 }] })
    ).toThrow(/positive integer/i);
    expect(() =>
      createQuotation({ lines: [{ sku: "HAZET-900/20", requested_quantity: -3 }] })
    ).toThrow(/positive integer/i);
    expect(() =>
      createQuotation({ lines: [{ sku: "HAZET-900/20", requested_quantity: 1.5 }] })
    ).toThrow(/positive integer/i);
    expect(() =>
      createQuotation({ lines: [{ sku: "HAZET-900/20", requested_quantity: true }] })
    ).toThrow(/positive integer/i);
    expect(() =>
      createQuotation({
        lines: [{ sku: "HAZET-900/20", requested_quantity: Number.MAX_SAFE_INTEGER + 1 }],
      })
    ).toThrow(/positive integer/i);
    expect(() =>
      createQuotation({ lines: [{ sku: "HAZET-900/20", requested_quantity: Infinity }] })
    ).toThrow(/positive integer/i);
    expect(() =>
      createQuotation({ lines: [{ sku: "HAZET-900/20", requested_quantity: NaN }] })
    ).toThrow(/positive integer/i);
    expect(rfqCalls).toBe(0);

    // validateQuotationLines boundary checks: accepts 1 and Number.MAX_SAFE_INTEGER; rejects unsafe/non-finite/non-positive
    expect(validateQuotationLines([{ sku: "HAZET-900/20", requested_quantity: 1 }])).toEqual([
      { sku: "HAZET-900/20", requested_quantity: 1 },
    ]);
    expect(
      validateQuotationLines([{ sku: "HAZET-900/20", requested_quantity: Number.MAX_SAFE_INTEGER }])
    ).toEqual([{ sku: "HAZET-900/20", requested_quantity: Number.MAX_SAFE_INTEGER }]);
    for (const invalidQty of [Number.MAX_SAFE_INTEGER + 1, Infinity, -Infinity, NaN, 1.5, 0, -1]) {
      expect(() =>
        validateQuotationLines([{ sku: "HAZET-900/20", requested_quantity: invalidQty }])
      ).toThrow(/positive integer/i);
    }

    // Valid RFQ preserves slash-containing manual SKU and strips extra line fields
    const created = await createQuotation({
      lines: [{ sku: "  HAZET-900/20  ", requested_quantity: 10, product_id: 999 }],
      customer_note: "  Need delivery next week  ",
    });
    expect(rfqCalls).toBe(1);
    expect(capturedBody).toEqual({
      lines: [{ sku: "HAZET-900/20", requested_quantity: 10 }],
      customer_note: "Need delivery next week",
    });
    expect(created.quotation_number).toBe("TH-RFQ-2026-000001");
  });

  it("handles quotation cursor pagination, detail, convert ({}), cancel ({ reason }), and profile eligibility", async () => {
    let capturedListParams = null;
    let capturedConvertBody = null;
    let capturedCancelBody = null;

    server.use(
      http.get("/api/v1/quotations/", ({ request }) => {
        const url = new URL(request.url);
        capturedListParams = Object.fromEntries(url.searchParams.entries());
        return HttpResponse.json({
          next: "http://127.0.0.1:8000/api/v1/quotations/?cursor=rfq-cursor-2",
          previous: null,
          results: [{ quotation_number: "TH-RFQ-2026-000001", status: "QUOTED" }],
        });
      }),
      http.get("/api/v1/quotations/TH-RFQ-2026-000001/", () =>
        HttpResponse.json({ quotation_number: "TH-RFQ-2026-000001", status: "QUOTED", lines: [] })
      ),
      http.post("/api/v1/quotations/TH-RFQ-2026-000001/convert/", async ({ request }) => {
        capturedConvertBody = await request.json();
        return HttpResponse.json(
          {
            order: { order_number: "TH-ORD-2026-000009", status: "PENDING_REVIEW" },
            invoice: null,
            refunds: [],
          },
          { status: 201 }
        );
      }),
      http.post("/api/v1/quotations/TH-RFQ-2026-000001/cancel/", async ({ request }) => {
        capturedCancelBody = await request.json();
        return HttpResponse.json({ quotation_number: "TH-RFQ-2026-000001", status: "CANCELLED" });
      }),
      http.get("/api/v1/me/", () =>
        HttpResponse.json({
          id: 42,
          customer_type: "BUSINESS",
          approval_status: "APPROVED",
          company_name: "Delta Tools Co.",
        })
      )
    );

    expect(ALLOWED_QUOTATION_ORDERINGS).toEqual([
      "submitted_at",
      "-submitted_at",
      "valid_until",
      "-valid_until",
      "id",
      "-id",
    ]);
    expect(ALLOWED_QUOTATION_STATUSES).toContain("QUOTED");

    const list = await fetchQuotations({
      status: "QUOTED",
      ordering: "-valid_until",
      cursor: "rfq-cursor-1",
      pageSize: 10,
    });
    expect(capturedListParams).toEqual({
      status: "QUOTED",
      ordering: "-valid_until",
      cursor: "rfq-cursor-1",
      page_size: "10",
    });
    expect(list.nextCursor).toBe("rfq-cursor-2");
    expect(quotationQueryKeys.list({ status: "QUOTED", ordering: "-valid_until" })).toEqual([
      "quotations",
      "list",
      { status: "QUOTED", ordering: "-valid_until", cursor: null, pageSize: null },
    ]);

    const detail = await fetchQuotationByNumber("TH-RFQ-2026-000001", { lang: "ar" });
    expect(detail.quotation_number).toBe("TH-RFQ-2026-000001");

    const converted = await convertQuotationToOrder("TH-RFQ-2026-000001");
    expect(capturedConvertBody).toEqual({});
    expect(converted.order.order_number).toBe("TH-ORD-2026-000009");

    let cancelCalls = 0;
    server.use(
      http.post("/api/v1/quotations/TH-RFQ-2026-000001/cancel/", async ({ request }) => {
        cancelCalls += 1;
        capturedCancelBody = await request.json();
        return HttpResponse.json({ quotation_number: "TH-RFQ-2026-000001", status: "CANCELLED" });
      })
    );

    expect(() => cancelQuotation("TH-RFQ-2026-000001", { reason: "" })).toThrow(/required/i);
    expect(() => cancelQuotation("TH-RFQ-2026-000001", { reason: "x".repeat(2001) })).toThrow(
      /2000/
    );
    expect(cancelCalls).toBe(0);
    const cancelled = await cancelQuotation("TH-RFQ-2026-000001", { reason: "Project postponed" });
    expect(cancelCalls).toBe(1);
    expect(capturedCancelBody).toEqual({ reason: "Project postponed" });
    expect(cancelled.status).toBe("CANCELLED");

    // Query-key normalization drops invalid ordering/status values consistently with HTTP params
    expect(orderQueryKeys.list({ ordering: "invalid_field" })).toEqual([
      "orders",
      "list",
      { ordering: "-placed_at", cursor: null, pageSize: null },
    ]);
    expect(billingQueryKeys.invoiceList({ status: "BOGUS", ordering: "invalid_field" })).toEqual([
      "billing",
      "invoices",
      "list",
      { status: null, ordering: "-issued_at", page: 1, pageSize: null },
    ]);
    expect(quotationQueryKeys.list({ status: "BOGUS", ordering: "invalid_field" })).toEqual([
      "quotations",
      "list",
      { status: null, ordering: "-submitted_at", cursor: null, pageSize: null },
    ]);

    // Reuses authService.fetchMyProfile (API-016)
    expect(typeof fetchMyProfile).toBe("function");
    const eligibility = await fetchQuotationEligibility();
    expect(eligibility.isEligible).toBe(true);
    expect(eligibility.customerType).toBe("BUSINESS");
    expect(eligibility.approvalStatus).toBe("APPROVED");

    expect(
      isApprovedBusinessProfile({ customer_type: "INDIVIDUAL", approval_status: "NONE" })
    ).toBe(false);
    expect(
      isApprovedBusinessProfile({ customer_type: "BUSINESS", approval_status: "PENDING" })
    ).toBe(false);
  });
});

describe("WP-F05-1: Bilingual Localization Structural Consistency", () => {
  it("contains all WP-F05 sections with identical key structure across English and Arabic", () => {
    const enKeys = collectKeyPaths(en).sort();
    const arKeys = collectKeyPaths(ar).sort();
    expect(enKeys).toEqual(arKeys);

    expect(en.nav.orders).toBeTruthy();
    expect(en.nav.invoices).toBeTruthy();
    expect(en.nav.quotations).toBeTruthy();
    expect(ar.nav.orders).toBeTruthy();
    expect(ar.nav.invoices).toBeTruthy();
    expect(ar.nav.quotations).toBeTruthy();

    for (const section of ["orders", "invoices", "payments", "quotations"]) {
      expect(en[section]).toBeDefined();
      expect(ar[section]).toBeDefined();
      for (const path of collectKeyPaths(en[section], section)) {
        const parts = path.split(".");
        const enVal = parts.reduce((acc, k) => acc[k], en);
        const arVal = parts.reduce((acc, k) => acc[k], ar);
        expect(typeof enVal).toBe("string");
        expect(enVal.trim().length).toBeGreaterThan(0);
        expect(typeof arVal).toBe("string");
        expect(arVal.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
