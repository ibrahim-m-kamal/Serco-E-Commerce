import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { LocaleProvider } from "../../src/contexts/LocaleContext.jsx";
import { ar } from "../../src/localization/ar.js";
import { en } from "../../src/localization/en.js";
import AdminInvoiceDetailRoute from "../../src/route-modules/admin/invoice-detail.jsx";
import AdminInvoicesRoute from "../../src/route-modules/admin/invoices.jsx";
import { clearAccessToken, setAccessToken } from "../../src/services/tokenStore.js";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

function renderAdminInvoices(initialEntry = "/en/admin/invoices", locale = "en") {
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
              <Route path=":lang/admin/invoices" element={<AdminInvoicesRoute />} />
              <Route
                path=":lang/admin/invoices/:invoiceNumber"
                element={<AdminInvoiceDetailRoute />}
              />
            </Routes>
          </LocaleProvider>
        </MemoryRouter>
      </QueryClientProvider>
    ),
  };
}

const SAMPLE_INVOICE_DETAIL = {
  invoice_number: "TH-INV-2026-000101",
  order_number: "TH-ORD-2026-000101",
  status: "ISSUED",
  currency: "USD",
  issued_at: "2026-12-13T10:00:00Z",
  subtotal: "100.00",
  vat_rate: "0.1400",
  vat_amount: "14.00",
  shipping_fee: "10.00",
  total: "124.00",
  billed_to: {
    name: "Acme Industrial Co.",
    tax_registration_number: "TAX-123456",
    commercial_register_number: "CR-987654",
    address: "12 Industrial Zone, Cairo",
  },
  seller: {
    name: "Serco ToolHub",
    address: "Cairo, Egypt",
    phone: "+201000000001",
    email: "billing@serco.eg",
  },
  lines: [
    {
      sku: "HAZ-900",
      name: "Industrial Wrench",
      unit_price: "50.00",
      quantity: 2,
      line_subtotal: "100.00",
      line_vat_amount: "14.00",
      line_total: "114.00",
    },
  ],
};

describe("WP-F07 Stage 4: Admin Invoices Management & PDF Download", () => {
  it("lists invoices with DefaultPagination, filters, sorting, EN/AR status parity, and handles 403 without retry", async () => {
    const user = userEvent.setup();
    const seenParams = [];

    server.use(
      http.get("/api/v1/invoices/", ({ request }) => {
        const u = new URL(request.url);
        seenParams.push(Object.fromEntries(u.searchParams));
        const page = u.searchParams.get("page") || "1";
        return HttpResponse.json({
          count: 2,
          next: page === "1" ? "http://localhost/api/v1/invoices/?page=2" : null,
          previous: page === "2" ? "http://localhost/api/v1/invoices/?page=1" : null,
          results: [
            {
              invoice_number: page === "1" ? "TH-INV-P1" : "TH-INV-P2",
              order_number: "TH-ORD-1",
              status: "ISSUED",
              currency: "USD",
              total: "124.00",
              issued_at: "2026-12-13T10:00:00Z",
            },
          ],
        });
      })
    );

    renderAdminInvoices("/en/admin/invoices");
    expect(await screen.findByTestId("admin-invoice-row-TH-INV-P1")).toBeInTheDocument();
    expect(screen.getAllByText("Issued").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("admin.invoices.statuses.ISSUED")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("admin-invoices-next-page"));
    expect(await screen.findByTestId("admin-invoice-row-TH-INV-P2")).toBeInTheDocument();
    expect(seenParams[seenParams.length - 1].page).toBe("2");

    await user.selectOptions(screen.getByTestId("admin-invoices-status-filter"), "VOID");
    await waitFor(() => {
      const last = seenParams[seenParams.length - 1];
      expect(last.status).toBe("VOID");
      expect(last.page).toBe("1");
    });

    // 403 without retry
    let forbiddenCalls = 0;
    server.use(
      http.get("/api/v1/invoices/", () => {
        forbiddenCalls += 1;
        return HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "Forbidden" } },
          { status: 403 }
        );
      })
    );
    renderAdminInvoices("/en/admin/invoices");
    expect(await screen.findByTestId("admin-invoices-forbidden")).toBeInTheDocument();
    expect(forbiddenCalls).toBe(1);

    // EN/AR status parity
    expect(Object.keys(en.admin.invoices.statuses).sort()).toEqual(["ISSUED", "VOID"]);
    expect(Object.keys(ar.admin.invoices.statuses).sort()).toEqual(["ISSUED", "VOID"]);
  });

  it("renders Invoice Details, downloads authenticated PDF with duplicate-click prevention & cleanup, and handles errors and Arabic RTL", async () => {
    const user = userEvent.setup();
    let pdfCalls = 0;
    let releasePdf;

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const createObjectURL = vi.fn(() => "blob:http://localhost/inv-pdf");
    const revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    server.use(
      http.get("/api/v1/invoices/TH-INV-2026-000101/", () =>
        HttpResponse.json(SAMPLE_INVOICE_DETAIL)
      ),
      http.get("/api/v1/invoices/TH-INV-2026-000101/pdf/", async ({ request }) => {
        pdfCalls += 1;
        expect(request.headers.get("accept")).toContain("application/pdf");
        await new Promise((resolve) => {
          releasePdf = resolve;
        });
        return new HttpResponse(new Uint8Array([37, 80, 68, 70]), {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": 'inline; filename="TH-INV-2026-000101.pdf"',
          },
        });
      }),
      http.get("/api/v1/invoices/TH-INV-404/", () =>
        HttpResponse.json({ error: { code: "NOT_FOUND", message: "Not found" } }, { status: 404 })
      )
    );

    const r1 = renderAdminInvoices("/en/admin/invoices/TH-INV-2026-000101");
    expect(await screen.findByText("Acme Industrial Co.")).toBeInTheDocument();
    expect(screen.getByText("Industrial Wrench")).toBeInTheDocument();
    expect(screen.getByText("$124.00")).toBeInTheDocument();

    const dlBtn = screen.getByTestId("admin-invoice-download-pdf-btn");
    await user.click(dlBtn);
    await waitFor(() => expect(pdfCalls).toBe(1));
    // Duplicate click while pending blocked
    await user.click(dlBtn);
    expect(pdfCalls).toBe(1);

    releasePdf();
    await waitFor(
      () => expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/inv-pdf"),
      { timeout: 2500 }
    );
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    r1.unmount();

    // PDF download error handling
    server.use(
      http.get("/api/v1/invoices/TH-INV-2026-000101/pdf/", () =>
        HttpResponse.json(
          { error: { code: "SERVER_ERROR", message: "PDF generation failed." } },
          { status: 500 }
        )
      )
    );
    const r2 = renderAdminInvoices("/ar/admin/invoices/TH-INV-2026-000101", "ar");
    expect(await screen.findByText("صادرة")).toBeInTheDocument();
    expect(document.documentElement.dir).toBe("rtl");
    await user.click(screen.getByTestId("admin-invoice-download-pdf-btn"));
    expect(await screen.findByTestId("admin-invoice-pdf-error")).toBeInTheDocument();
    r2.unmount();

    // 404
    renderAdminInvoices("/en/admin/invoices/TH-INV-404");
    expect(await screen.findByText("Invoice not found")).toBeInTheDocument();

    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  });

  it("handles Invoice List empty state, sorting interaction with page reset, and Invoice Detail 403 without retry", async () => {
    const user = userEvent.setup();
    const seenParams = [];

    // A. Empty state
    server.use(
      http.get("/api/v1/invoices/", () =>
        HttpResponse.json({ count: 0, next: null, previous: null, results: [] })
      )
    );
    const rEmpty = renderAdminInvoices("/en/admin/invoices");
    expect(await screen.findByText("No invoices found")).toBeInTheDocument();
    expect(screen.queryByText("admin.invoices.emptyTitle")).not.toBeInTheDocument();
    rEmpty.unmount();

    // C. Sorting interaction resets page to 1 and sends supported ordering
    server.use(
      http.get("/api/v1/invoices/", ({ request }) => {
        const u = new URL(request.url);
        seenParams.push(Object.fromEntries(u.searchParams));
        return HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [
            {
              invoice_number: "TH-INV-SORT-1",
              order_number: "TH-ORD-1",
              status: "ISSUED",
              currency: "USD",
              total: "124.00",
              issued_at: "2026-12-13T10:00:00Z",
            },
          ],
        });
      })
    );
    const rSort = renderAdminInvoices("/en/admin/invoices?page=2");
    expect(await screen.findByTestId("admin-invoice-row-TH-INV-SORT-1")).toBeInTheDocument();
    await user.selectOptions(screen.getByTestId("admin-invoices-sort"), "total");
    await waitFor(() => {
      const last = seenParams[seenParams.length - 1];
      expect(last.ordering).toBe("total");
      expect(last.page).toBe("1");
    });
    rSort.unmount();

    // B. Invoice Detail 403 without retry
    let detail403Calls = 0;
    server.use(
      http.get("/api/v1/invoices/TH-INV-403/", () => {
        detail403Calls += 1;
        return HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "Missing invoices.read permission." } },
          { status: 403 }
        );
      })
    );
    renderAdminInvoices("/en/admin/invoices/TH-INV-403");
    expect(await screen.findByTestId("admin-invoice-detail-forbidden")).toBeInTheDocument();
    expect(screen.queryByTestId("admin-invoice-lines-table")).not.toBeInTheDocument();
    expect(detail403Calls).toBe(1);
  });

  it("displays vat_rate in EN/AR, sends Bearer Authorization header for PDF, verifies download filename, and defers Object URL revocation", async () => {
    const user = userEvent.setup();
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const createObjectURL = vi.fn(() => "blob:http://localhost/deferred-pdf");
    const revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    let capturedAuthHeader = null;
    let capturedSearch = null;
    let capturedFilename = null;
    let clickCount = 0;

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName, options) => {
      const el = origCreateElement(tagName, options);
      if (String(tagName).toLowerCase() === "a") {
        vi.spyOn(el, "click").mockImplementation(() => {
          clickCount += 1;
          capturedFilename = el.download;
        });
      }
      return el;
    });

    const scheduledCallbacks = [];
    const origSetTimeout = window.setTimeout;
    vi.spyOn(window, "setTimeout").mockImplementation((fn, delay) => {
      if (delay === 1000) {
        scheduledCallbacks.push(fn);
        return 9999;
      }
      return origSetTimeout(fn, delay);
    });

    setAccessToken("test-admin-jwt-token");
    try {
      server.use(
        http.get("/api/v1/invoices/TH-INV-2026-000101/", () =>
          HttpResponse.json(SAMPLE_INVOICE_DETAIL)
        ),
        http.get("/api/v1/invoices/TH-INV-2026-000101/pdf/", ({ request }) => {
          capturedAuthHeader = request.headers.get("authorization");
          capturedSearch = new URL(request.url).search;
          return new HttpResponse(new Uint8Array([37, 80, 68, 70]), {
            status: 200,
            headers: { "Content-Type": "application/pdf" },
          });
        })
      );

      // EN vat_rate + PDF Auth header + filename + deferred revocation
      const rEn = renderAdminInvoices("/en/admin/invoices/TH-INV-2026-000101", "en");
      expect(await screen.findByTestId("admin-invoice-vat-rate")).toHaveTextContent(
        "VAT Rate:0.1400"
      );

      await user.click(screen.getByTestId("admin-invoice-download-pdf-btn"));
      await waitFor(() => expect(clickCount).toBe(1));
      expect(capturedAuthHeader).toBe("Bearer test-admin-jwt-token");
      expect(capturedSearch).not.toContain("test-admin-jwt-token");
      expect(capturedFilename).toBe("TH-INV-2026-000101.pdf");
      // Revocation must NOT have run synchronously
      expect(revokeObjectURL).not.toHaveBeenCalled();
      expect(scheduledCallbacks.length).toBeGreaterThanOrEqual(1);
      // Execute deferred revocation timer
      scheduledCallbacks.forEach((fn) => fn());
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/deferred-pdf");
      rEn.unmount();

      // AR vat_rate
      renderAdminInvoices("/ar/admin/invoices/TH-INV-2026-000101", "ar");
      expect(await screen.findByTestId("admin-invoice-vat-rate")).toHaveTextContent(
        "نسبة الضريبة:0.1400"
      );
    } finally {
      clearAccessToken();
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });
});
