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
import AdminQuotationDetailRoute from "../../src/route-modules/admin/quotation-detail.jsx";
import AdminQuotationsRoute from "../../src/route-modules/admin/quotations.jsx";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderAdminQuotations(initialEntry = "/en/admin/quotations", locale = "en") {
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
              <Route path=":lang/admin/quotations" element={<AdminQuotationsRoute />} />
              <Route
                path=":lang/admin/quotations/:quotationNumber"
                element={<AdminQuotationDetailRoute />}
              />
            </Routes>
          </LocaleProvider>
        </MemoryRouter>
      </QueryClientProvider>
    ),
  };
}

const SAMPLE_QUOTATION = {
  quotation_number: "TH-RFQ-2026-000301",
  status: "SUBMITTED",
  currency: "USD",
  submitted_at: "2026-12-13T10:00:00Z",
  valid_until: null,
  quoted_total: null,
  quoted_subtotal: null,
  quoted_vat_amount: null,
  item_count: 10,
  customer_note: "Need bulk pricing for Q1",
  admin_note: null,
  responded_by: null,
  order_number: null,
  lines: [
    {
      sku: "HAZ-700",
      name: "Torque Wrench Set",
      requested_quantity: 10,
      quoted_unit_price: null,
      quoted_line_total: null,
    },
  ],
};

describe("WP-F07 Stage 3: Admin Quotations Management", () => {
  it("lists quotations with DefaultPagination, filters, sorting, EN/AR status labels, and handles 403 without retry", async () => {
    const user = userEvent.setup();
    const seenParams = [];

    server.use(
      http.get("/api/v1/quotations/", ({ request }) => {
        const u = new URL(request.url);
        seenParams.push(Object.fromEntries(u.searchParams));
        const page = u.searchParams.get("page") || "1";
        return HttpResponse.json({
          count: 2,
          next: page === "1" ? "http://localhost/api/v1/quotations/?page=2" : null,
          previous: page === "2" ? "http://localhost/api/v1/quotations/?page=1" : null,
          results: [
            {
              quotation_number: page === "1" ? "TH-RFQ-P1" : "TH-RFQ-P2",
              status: "SUBMITTED",
              currency: "USD",
              submitted_at: "2026-12-13T10:00:00Z",
              valid_until: null,
              quoted_total: null,
              item_count: 10,
            },
          ],
        });
      })
    );

    renderAdminQuotations("/en/admin/quotations");
    expect(await screen.findByTestId("admin-quotation-row-TH-RFQ-P1")).toBeInTheDocument();
    expect(screen.getAllByText("Submitted").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("admin.quotations.statuses.SUBMITTED")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("admin-quotations-next-page"));
    expect(await screen.findByTestId("admin-quotation-row-TH-RFQ-P2")).toBeInTheDocument();
    expect(seenParams[seenParams.length - 1].page).toBe("2");

    await user.selectOptions(screen.getByTestId("admin-quotations-status-filter"), "QUOTED");
    await waitFor(() => {
      const last = seenParams[seenParams.length - 1];
      expect(last.status).toBe("QUOTED");
      expect(last.page).toBe("1");
    });

    // 403 without retry
    let forbiddenCalls = 0;
    server.use(
      http.get("/api/v1/quotations/", () => {
        forbiddenCalls += 1;
        return HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "Forbidden" } },
          { status: 403 }
        );
      })
    );
    renderAdminQuotations("/en/admin/quotations");
    expect(await screen.findByTestId("admin-quotations-forbidden")).toBeInTheDocument();
    expect(forbiddenCalls).toBe(1);

    // EN/AR parity for all 7 backend QuotationStatus values
    const allStatuses = [
      "SUBMITTED",
      "UNDER_REVIEW",
      "QUOTED",
      "CONVERTED",
      "REJECTED",
      "EXPIRED",
      "CANCELLED",
    ];
    expect(Object.keys(en.admin.quotations.statuses).sort()).toEqual([...allStatuses].sort());
    expect(Object.keys(ar.admin.quotations.statuses).sort()).toEqual([...allStatuses].sort());
  });

  it("responds to a quotation with exact API-057 payload, validates fields, prevents duplicate submit, and handles 404", async () => {
    const user = userEvent.setup();
    let currentQuotation = { ...SAMPLE_QUOTATION };
    let respondCount = 0;
    let respondPayload = null;
    let releaseRespond;

    server.use(
      http.get("/api/v1/quotations/TH-RFQ-2026-000301/", () => HttpResponse.json(currentQuotation)),
      http.post("/api/v1/quotations/TH-RFQ-2026-000301/respond/", async ({ request }) => {
        respondCount += 1;
        respondPayload = await request.json();
        await new Promise((resolve) => {
          releaseRespond = resolve;
        });
        currentQuotation = {
          ...currentQuotation,
          status: "QUOTED",
          valid_until: respondPayload.valid_until,
          admin_note: respondPayload.admin_note,
          quoted_subtotal: "250.00",
          quoted_vat_amount: "35.00",
          quoted_total: "285.00",
        };
        return HttpResponse.json(currentQuotation);
      }),
      http.get("/api/v1/quotations/TH-RFQ-404/", () =>
        HttpResponse.json({ error: { code: "NOT_FOUND", message: "Not found" } }, { status: 404 })
      )
    );

    renderAdminQuotations("/en/admin/quotations/TH-RFQ-2026-000301");
    expect((await screen.findAllByText("Torque Wrench Set")).length).toBeGreaterThanOrEqual(1);

    // Missing valid_until blocked
    await user.click(screen.getByTestId("admin-quotation-respond-submit-btn"));
    expect(await screen.findByTestId("admin-quotation-respond-error")).toBeInTheDocument();
    expect(respondCount).toBe(0);

    // Fill valid_until, invalid price blocked
    await user.type(screen.getByTestId("admin-quotation-valid-until-input"), "2026-12-31");
    await user.type(screen.getByTestId("admin-quote-price-HAZ-700"), "-5");
    await user.click(screen.getByTestId("admin-quotation-respond-submit-btn"));
    expect(await screen.findByTestId("admin-quotation-respond-error")).toBeInTheDocument();
    expect(respondCount).toBe(0);

    // Valid price + admin_note + duplicate submit guard
    await user.clear(screen.getByTestId("admin-quote-price-HAZ-700"));
    await user.type(screen.getByTestId("admin-quote-price-HAZ-700"), "25.00");
    await user.type(screen.getByTestId("admin-quotation-admin-note-input"), "Q1 wholesale rate");
    await user.click(screen.getByTestId("admin-quotation-respond-submit-btn"));
    await waitFor(() => expect(respondCount).toBe(1));
    await user.click(screen.getByTestId("admin-quotation-respond-submit-btn"));
    expect(respondCount).toBe(1);

    releaseRespond();
    expect(await screen.findByTestId("admin-quotation-action-success")).toBeInTheDocument();
    expect(respondPayload).toEqual({
      lines: [{ sku: "HAZ-700", quoted_unit_price: "25.00" }],
      valid_until: "2026-12-31",
      admin_note: "Q1 wholesale rate",
    });
    expect(respondPayload).not.toHaveProperty("shipping_fee");
    expect(respondPayload.lines[0]).not.toHaveProperty("id");
    expect(await screen.findByText("Quoted")).toBeInTheDocument();

    // 404
    renderAdminQuotations("/en/admin/quotations/TH-RFQ-404");
    expect(await screen.findByText("Quotation not found")).toBeInTheDocument();
  });

  it("rejects a quotation with required reason validation, prevents duplicate submit, and handles HTTP 409 recovery", async () => {
    const user = userEvent.setup();
    let currentQuotation = { ...SAMPLE_QUOTATION, quotation_number: "TH-RFQ-REJ" };
    let rejectCount = 0;
    let rejectPayload = null;
    let releaseReject;

    server.use(
      http.get("/api/v1/quotations/TH-RFQ-REJ/", () => HttpResponse.json(currentQuotation)),
      http.post("/api/v1/quotations/TH-RFQ-REJ/reject/", async ({ request }) => {
        rejectCount += 1;
        rejectPayload = await request.json();
        await new Promise((resolve) => {
          releaseReject = resolve;
        });
        currentQuotation = { ...currentQuotation, status: "REJECTED" };
        return HttpResponse.json(currentQuotation);
      })
    );

    const r1 = renderAdminQuotations("/en/admin/quotations/TH-RFQ-REJ");
    await user.click(await screen.findByTestId("admin-quotation-reject-btn"));
    await user.click(screen.getByTestId("admin-quotation-reject-submit-btn"));
    expect(await screen.findByTestId("admin-quotation-reject-error")).toBeInTheDocument();
    expect(rejectCount).toBe(0);

    await user.type(screen.getByTestId("admin-quotation-reject-reason-input"), "Discontinued SKU");
    await user.click(screen.getByTestId("admin-quotation-reject-submit-btn"));
    await waitFor(() => expect(rejectCount).toBe(1));
    await user.click(screen.getByTestId("admin-quotation-reject-submit-btn"));
    expect(rejectCount).toBe(1);

    releaseReject();
    expect(await screen.findByTestId("admin-quotation-action-success")).toBeInTheDocument();
    expect(rejectPayload).toEqual({ reason: "Discontinued SKU" });
    expect(await screen.findByText("Rejected")).toBeInTheDocument();
    r1.unmount();

    // HTTP 409 recovery on Respond -> refetches updated quotation state
    let get409Count = 0;
    let respond409Count = 0;
    server.use(
      http.get("/api/v1/quotations/TH-RFQ-409/", () => {
        get409Count += 1;
        return HttpResponse.json({
          ...SAMPLE_QUOTATION,
          quotation_number: "TH-RFQ-409",
          status: get409Count > 1 ? "QUOTED" : "SUBMITTED",
        });
      }),
      http.post("/api/v1/quotations/TH-RFQ-409/respond/", () => {
        respond409Count += 1;
        return HttpResponse.json(
          {
            error: {
              code: "QUOTATION_STATE_CONFLICT",
              message: "Already quoted by another admin.",
            },
          },
          { status: 409 }
        );
      })
    );

    renderAdminQuotations("/en/admin/quotations/TH-RFQ-409");
    await user.type(await screen.findByTestId("admin-quotation-valid-until-input"), "2026-12-31");
    await user.type(screen.getByTestId("admin-quote-price-HAZ-700"), "25.00");
    await user.click(screen.getByTestId("admin-quotation-respond-submit-btn"));
    expect(await screen.findByTestId("admin-quotation-respond-error")).toHaveTextContent(
      "Already quoted by another admin."
    );
    expect(screen.queryByTestId("admin-quotation-action-success")).not.toBeInTheDocument();
    expect(respond409Count).toBe(1);
    await waitFor(() => expect(get409Count).toBeGreaterThanOrEqual(2));
    expect(await screen.findByText("Quoted")).toBeInTheDocument();
  });

  it("handles Reject HTTP 409 recovery with automatic refetch and no retry", async () => {
    const user = userEvent.setup();
    let getRej409Count = 0;
    let reject409Count = 0;

    server.use(
      http.get("/api/v1/quotations/TH-RFQ-REJ-409/", () => {
        getRej409Count += 1;
        return HttpResponse.json({
          ...SAMPLE_QUOTATION,
          quotation_number: "TH-RFQ-REJ-409",
          status: getRej409Count > 1 ? "QUOTED" : "SUBMITTED",
        });
      }),
      http.post("/api/v1/quotations/TH-RFQ-REJ-409/reject/", () => {
        reject409Count += 1;
        return HttpResponse.json(
          { error: { code: "QUOTATION_STATE_CONFLICT", message: "Quotation is already quoted." } },
          { status: 409 }
        );
      })
    );

    renderAdminQuotations("/en/admin/quotations/TH-RFQ-REJ-409");
    await user.click(await screen.findByTestId("admin-quotation-reject-btn"));
    await user.type(screen.getByTestId("admin-quotation-reject-reason-input"), "Late reject");
    await user.click(screen.getByTestId("admin-quotation-reject-submit-btn"));

    expect(await screen.findByTestId("admin-quotation-reject-error")).toHaveTextContent(
      "Quotation is already quoted."
    );
    expect(screen.queryByTestId("admin-quotation-action-success")).not.toBeInTheDocument();
    expect(reject409Count).toBe(1);
    await waitFor(() => expect(getRej409Count).toBeGreaterThanOrEqual(2));
    expect(await screen.findByText("Quoted")).toBeInTheDocument();
  });

  it("handles Respond HTTP 400 and Reject HTTP 400 validation errors with recovery and no retry", async () => {
    const user = userEvent.setup();
    let respond400Count = 0;
    let respond400Payload = null;
    let reject400Count = 0;
    let reject400Payload = null;

    server.use(
      http.get("/api/v1/quotations/TH-RFQ-400/", () =>
        HttpResponse.json({ ...SAMPLE_QUOTATION, quotation_number: "TH-RFQ-400" })
      ),
      http.post("/api/v1/quotations/TH-RFQ-400/respond/", async ({ request }) => {
        respond400Count += 1;
        respond400Payload = await request.json();
        return HttpResponse.json(
          { error: { code: "VALIDATION_ERROR", message: "valid_until must be in the future." } },
          { status: 400 }
        );
      }),
      http.post("/api/v1/quotations/TH-RFQ-400/reject/", async ({ request }) => {
        reject400Count += 1;
        reject400Payload = await request.json();
        return HttpResponse.json(
          { error: { code: "VALIDATION_ERROR", message: "Reason is invalid." } },
          { status: 400 }
        );
      })
    );

    renderAdminQuotations("/en/admin/quotations/TH-RFQ-400");
    await user.type(await screen.findByTestId("admin-quotation-valid-until-input"), "2020-01-01");
    await user.type(screen.getByTestId("admin-quote-price-HAZ-700"), "25.00");
    await user.click(screen.getByTestId("admin-quotation-respond-submit-btn"));

    expect(await screen.findByTestId("admin-quotation-respond-error")).toHaveTextContent(
      "valid_until must be in the future."
    );
    expect(screen.queryByTestId("admin-quotation-action-success")).not.toBeInTheDocument();
    expect(respond400Count).toBe(1);
    expect(respond400Payload).toEqual({
      lines: [{ sku: "HAZ-700", quoted_unit_price: "25.00" }],
      valid_until: "2020-01-01",
    });
    expect(screen.getByTestId("admin-quotation-respond-submit-btn")).not.toBeDisabled();

    // Reject 400
    await user.click(screen.getByTestId("admin-quotation-reject-btn"));
    await user.type(screen.getByTestId("admin-quotation-reject-reason-input"), "Bad reason");
    await user.click(screen.getByTestId("admin-quotation-reject-submit-btn"));
    expect(await screen.findByTestId("admin-quotation-reject-error")).toHaveTextContent(
      "Reason is invalid."
    );
    expect(screen.queryByTestId("admin-quotation-action-success")).not.toBeInTheDocument();
    expect(reject400Count).toBe(1);
    expect(reject400Payload).toEqual({ reason: "Bad reason" });
    expect(screen.getByTestId("admin-quotation-reject-submit-btn")).not.toBeDisabled();
  });

  it("renders and executes Quotation Details, Respond validation, and Reject validation in Arabic RTL", async () => {
    const user = userEvent.setup();
    let currentQuotation = { ...SAMPLE_QUOTATION, quotation_number: "TH-RFQ-AR" };

    server.use(
      http.get("/api/v1/quotations/TH-RFQ-AR/", () => HttpResponse.json(currentQuotation)),
      http.post("/api/v1/quotations/TH-RFQ-AR/respond/", async ({ request }) => {
        const body = await request.json();
        currentQuotation = { ...currentQuotation, status: "QUOTED", valid_until: body.valid_until };
        return HttpResponse.json(currentQuotation);
      })
    );

    renderAdminQuotations("/ar/admin/quotations/TH-RFQ-AR", "ar");
    expect(await screen.findByText("مُقدّم")).toBeInTheDocument();
    expect(document.documentElement.dir).toBe("rtl");
    expect(screen.queryByText("admin.quotations.statuses.SUBMITTED")).not.toBeInTheDocument();

    // Arabic Respond validation
    await user.click(screen.getByTestId("admin-quotation-respond-submit-btn"));
    expect(await screen.findByTestId("admin-quotation-respond-error")).toHaveTextContent(
      "تاريخ الصلاحية مطلوب."
    );

    // Arabic Reject validation
    await user.click(screen.getByTestId("admin-quotation-reject-btn"));
    await user.click(screen.getByTestId("admin-quotation-reject-submit-btn"));
    expect(await screen.findByTestId("admin-quotation-reject-error")).toHaveTextContent(
      "سبب الرفض مطلوب."
    );
    await user.click(screen.getByRole("button", { name: ar.common.cancel }));

    // Complete Respond in Arabic
    await user.type(screen.getByTestId("admin-quotation-valid-until-input"), "2026-12-31");
    await user.type(screen.getByTestId("admin-quote-price-HAZ-700"), "30.00");
    await user.click(screen.getByTestId("admin-quotation-respond-submit-btn"));
    expect(await screen.findByTestId("admin-quotation-action-success")).toHaveTextContent(
      "تم إرسال رد عرض السعر بنجاح."
    );
    expect(await screen.findByText("تم التسعير")).toBeInTheDocument();
  });
});
