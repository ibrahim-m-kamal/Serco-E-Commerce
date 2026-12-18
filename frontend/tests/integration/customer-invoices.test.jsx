import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { AppProviders } from "../../src/app/providers.jsx";
import { createQueryClient } from "../../src/app/queryClient.js";
import CustomerLayout from "../../src/route-modules/customer/customer-layout.jsx";
import InvoiceDetailRoute, {
  PDF_OBJECT_URL_REVOKE_DELAY_MS,
} from "../../src/route-modules/customer/invoice-detail.jsx";
import InvoicesListRoute from "../../src/route-modules/customer/invoices.jsx";
import { clearAccessToken } from "../../src/services/tokenStore.js";

const server = setupServer(
  http.get("/api/v1/me/", () =>
    HttpResponse.json({
      customer_type: "INDIVIDUAL",
      approval_status: "NOT_APPLICABLE",
    })
  )
);

const CUSTOMER_ACCOUNT = {
  id: 42,
  email: "buyer@serco.eg",
  full_name: "Serco Buyer",
  role: "CUSTOMER",
  must_change_password: false,
};

const ADMIN_ACCOUNT = {
  id: 1,
  email: "admin@serco.eg",
  full_name: "Serco Admin",
  role: "ADMIN",
  must_change_password: false,
};

const INVOICE_SUMMARY_1 = {
  invoice_number: "TH-INV-2026-000001",
  order_number: "TH-ORD-2026-000001",
  status: "ISSUED",
  currency: "EGP",
  total: "1500.00",
  issued_at: "2026-12-10T12:00:00Z",
};

const INVOICE_SUMMARY_2 = {
  invoice_number: "TH-INV-2026-000002",
  order_number: "TH-ORD-2026-000002",
  status: "VOID",
  currency: "EGP",
  total: "900.00",
  issued_at: "2026-12-11T15:30:00Z",
};

const INVOICE_DETAIL_1 = {
  ...INVOICE_SUMMARY_1,
  subtotal: "1271.93",
  vat_rate: "0.1400",
  vat_amount: "178.07",
  shipping_fee: "50.00",
  billed_to: {
    name: "Delta Industrial Co.",
    tax_registration_number: "123-456-789",
    commercial_register_number: "CR-998877",
    address: "10 Nile St, Cairo, Egypt",
  },
  seller: {
    name: "Serco ToolHub Egypt",
    address: "Industrial Zone, Cairo",
    phone: "+20222223333",
    email: "billing@serco.eg",
  },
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
};

function setupAuthHandlers(account = CUSTOMER_ACCOUNT, accessToken = "jwt-cust") {
  server.use(
    http.post("/api/v1/auth/refresh/", () => HttpResponse.json({ access: accessToken })),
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

function renderInvoicesApp({
  initialEntries = ["/en/invoices"],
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
                  <Route path="invoices" element={<InvoicesListRoute />} />
                  <Route path="invoices/:invoiceNumber" element={<InvoiceDetailRoute />} />
                  <Route
                    path="orders/:orderNumber"
                    element={<div data-testid="order-detail-stub">Order Detail Page</div>}
                  />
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
                <Route path="/:lang/invoices" element={<InvoicesListRoute />} />
                <Route path="/:lang/invoices/:invoiceNumber" element={<InvoiceDetailRoute />} />
                <Route
                  path="/:lang/orders/:orderNumber"
                  element={<div data-testid="order-detail-stub">Order Detail Page</div>}
                />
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
  vi.restoreAllMocks();
});
afterAll(() => server.close());

beforeEach(() => {
  window.localStorage.clear();
  clearAccessToken();
});

describe("WP-F05-3: Customer Invoices List (/:lang/invoices)", () => {
  it("renders loading state, displays invoices, supports page-number pagination, filtering, ordering, and navigates to details", async () => {
    const user = userEvent.setup();
    const capturedParams = [];
    let releaseFirst;
    const firstGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/invoices/", async ({ request }) => {
        const params = Object.fromEntries(new URL(request.url).searchParams.entries());
        capturedParams.push(params);

        if (capturedParams.length === 1) {
          await firstGate;
        }

        if (params.page === "2") {
          return HttpResponse.json({
            count: 2,
            next: null,
            previous: "http://127.0.0.1:8000/api/v1/invoices/?page=1",
            results: [INVOICE_SUMMARY_2],
          });
        }

        return HttpResponse.json({
          count: 2,
          next: "http://127.0.0.1:8000/api/v1/invoices/?page=2",
          previous: null,
          results: [INVOICE_SUMMARY_1],
        });
      }),
      http.get("/api/v1/invoices/TH-INV-2026-000001/", () => HttpResponse.json(INVOICE_DETAIL_1))
    );

    renderInvoicesApp();

    expect(await screen.findByTestId("invoices-loading")).toBeInTheDocument();
    releaseFirst();

    expect(await screen.findByTestId("invoice-row-TH-INV-2026-000001")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Invoices pagination" })).toBeInTheDocument();
    expect(screen.getByTestId("invoices-page-indicator")).toHaveTextContent("Page 1");

    // Page 2 via page-number pagination
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByTestId("invoice-row-TH-INV-2026-000002")).toBeInTheDocument();
    expect(screen.getByTestId("invoices-page-indicator")).toHaveTextContent("Page 2");
    expect(capturedParams[capturedParams.length - 1].page).toBe("2");

    // Previous returns to page 1
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByTestId("invoice-row-TH-INV-2026-000001")).toBeInTheDocument();

    // Filter by status=ISSUED & sort by -total resets page to 1
    await user.selectOptions(screen.getByLabelText("Filter by Status"), "ISSUED");
    await waitFor(() => expect(capturedParams[capturedParams.length - 1].status).toBe("ISSUED"));
    await user.selectOptions(screen.getByLabelText("Sort by"), "-total");
    await waitFor(() => {
      const last = capturedParams[capturedParams.length - 1];
      expect(last.status).toBe("ISSUED");
      expect(last.ordering).toBe("-total");
      expect(last.page).toBe("1");
    });

    // Open invoice details
    await user.click(screen.getByTestId("invoice-link-TH-INV-2026-000001"));
    expect(await screen.findByTestId("invoice-detail-page")).toBeInTheDocument();
    expect(screen.getByTestId("invoice-detail-number")).toHaveTextContent("TH-INV-2026-000001");
  });

  it("renders empty state and API error state with Retry recovery", async () => {
    const user = userEvent.setup();
    let attempts = 0;

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/invoices/", () => {
        attempts += 1;
        if (attempts <= 2) {
          return HttpResponse.json(
            { error: { code: "SERVER_ERROR", message: "Billing temporarily down." } },
            { status: 500 }
          );
        }
        return HttpResponse.json({ count: 0, next: null, previous: null, results: [] });
      })
    );

    renderInvoicesApp();

    expect(await screen.findByTestId("invoices-error")).toHaveTextContent(
      "Billing temporarily down."
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("invoices-empty")).toHaveTextContent("No invoices yet");
  });

  it("enforces customer-only route access and nav-invoices-link visibility", async () => {
    // 1. Guest visiting /en/invoices -> redirect to /en/signin, nav hidden
    setupAnonymousAuthHandlers();
    const guestList = renderInvoicesApp({ initialEntries: ["/en/invoices"], withLayout: true });
    expect(await screen.findByTestId("signin-page")).toBeInTheDocument();
    expect(screen.queryByTestId("customer-nav-invoices")).not.toBeInTheDocument();
    guestList.unmount();

    // 2. Guest visiting /en/invoices/:invoiceNumber -> redirect to /en/signin
    const guestDetail = renderInvoicesApp({ initialEntries: ["/en/invoices/TH-INV-2026-000001"] });
    expect(await screen.findByTestId("signin-page")).toBeInTheDocument();
    guestDetail.unmount();

    // 3. ADMIN visiting /en/invoices -> redirect to /en/forbidden, nav hidden
    server.resetHandlers();
    setupAuthHandlers(ADMIN_ACCOUNT);
    const adminList = renderInvoicesApp({ initialEntries: ["/en/invoices"], withLayout: true });
    expect(await screen.findByTestId("forbidden-page")).toBeInTheDocument();
    expect(screen.queryByTestId("customer-nav-invoices")).not.toBeInTheDocument();
    adminList.unmount();

    // 4. ADMIN visiting /en/invoices/:invoiceNumber -> redirect to /en/forbidden
    const adminDetail = renderInvoicesApp({ initialEntries: ["/en/invoices/TH-INV-2026-000001"] });
    expect(await screen.findByTestId("forbidden-page")).toBeInTheDocument();
    adminDetail.unmount();

    // 5. CUSTOMER sees customer-nav-invoices in CustomerLayout Sidebar
    server.resetHandlers();
    setupAuthHandlers(CUSTOMER_ACCOUNT);
    server.use(
      http.get("/api/v1/invoices/", () =>
        HttpResponse.json({ count: 1, next: null, previous: null, results: [INVOICE_SUMMARY_1] })
      )
    );
    const customerView = renderInvoicesApp({ initialEntries: ["/en/invoices"], withLayout: true });
    expect(await screen.findByTestId("invoice-row-TH-INV-2026-000001")).toBeInTheDocument();
    expect(screen.getByTestId("customer-layout")).toBeInTheDocument();
    expect(screen.getByTestId("customer-sidebar")).toBeInTheDocument();
    expect(screen.getByTestId("customer-nav-invoices")).toHaveAttribute("href", "/en/invoices");
    customerView.unmount();
  });

  it("supports Arabic RTL rendering and localized pagination aria-label", async () => {
    setupAuthHandlers();
    server.use(
      http.get("/api/v1/invoices/", () =>
        HttpResponse.json({
          count: 2,
          next: "http://127.0.0.1:8000/api/v1/invoices/?page=2",
          previous: null,
          results: [INVOICE_SUMMARY_1],
        })
      )
    );

    renderInvoicesApp({ initialEntries: ["/ar/invoices"], locale: "ar" });

    expect(await screen.findByRole("heading", { name: "فواتيري" })).toBeInTheDocument();
    expect(await screen.findByTestId("invoice-row-TH-INV-2026-000001")).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "التنقل بين صفحات الفواتير" })
    ).toBeInTheDocument();
    expect(document.documentElement.dir).toBe("rtl");
  });
});

describe("WP-F05-3: Customer Invoice Details & Authenticated PDF Download", () => {
  it("renders read-only invoice details, billed-to/seller metadata, and navigates to associated order", async () => {
    const user = userEvent.setup();
    let requestedInvoice = null;
    let requestedLang = null;

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/invoices/:invoiceNumber/", ({ params, request }) => {
        requestedInvoice = params.invoiceNumber;
        requestedLang = new URL(request.url).searchParams.get("lang");
        return HttpResponse.json(INVOICE_DETAIL_1);
      })
    );

    renderInvoicesApp({ initialEntries: ["/en/invoices/TH-INV-2026-000001"] });

    expect(await screen.findByTestId("invoice-detail-page")).toBeInTheDocument();
    expect(requestedInvoice).toBe("TH-INV-2026-000001");
    expect(requestedLang).toBe("en");

    expect(screen.getByText("HAZET 1/2 Inch Socket")).toBeInTheDocument();
    expect(screen.getByTestId("invoice-billed-to")).toHaveTextContent("Delta Industrial Co.");
    expect(screen.getByTestId("invoice-billed-to")).toHaveTextContent("123-456-789");
    expect(screen.getByTestId("invoice-seller")).toHaveTextContent("Serco ToolHub Egypt");
    expect(screen.getByTestId("invoice-totals-card")).toHaveTextContent("TH-ORD-2026-000001");

    // Navigate to associated order details page
    await user.click(screen.getByTestId("invoice-view-order-link"));
    expect(await screen.findByTestId("order-detail-stub")).toBeInTheDocument();
  });

  it("handles 404 Not Found, 403 Permission Denied, and 500 Server Error states", async () => {
    setupAuthHandlers();
    server.use(
      http.get("/api/v1/invoices/TH-INV-404/", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "Invoice not found." } },
          { status: 404 }
        )
      ),
      http.get("/api/v1/invoices/TH-INV-403/", () =>
        HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "Forbidden invoice." } },
          { status: 403 }
        )
      ),
      http.get("/api/v1/invoices/TH-INV-500/", () =>
        HttpResponse.json(
          { error: { code: "SERVER_ERROR", message: "Invoice server error." } },
          { status: 500 }
        )
      )
    );

    const view404 = renderInvoicesApp({ initialEntries: ["/en/invoices/TH-INV-404"] });
    expect(await screen.findByTestId("invoice-detail-error")).toHaveTextContent(
      "Invoice not found."
    );
    view404.unmount();

    const view403 = renderInvoicesApp({ initialEntries: ["/en/invoices/TH-INV-403"] });
    expect(await screen.findByTestId("invoice-detail-error")).toHaveTextContent(
      "Forbidden invoice."
    );
    view403.unmount();

    const view500 = renderInvoicesApp({ initialEntries: ["/en/invoices/TH-INV-500"] });
    expect(await screen.findByTestId("invoice-detail-error")).toHaveTextContent(
      "Invoice server error."
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    view500.unmount();
  });

  it("downloads authenticated PDF via Blob, prevents concurrent clicks, revokes Object URL, and refreshes expired token", async () => {
    const user = userEvent.setup();
    let pdfCalls = 0;
    let refreshCalls = 0;
    const capturedPdfHeaders = [];
    const capturedPdfSearch = [];
    let releasePdf;
    const pdfGate = new Promise((resolve) => {
      releasePdf = resolve;
    });

    const createObjectURLSpy = vi
      .spyOn(window.URL, "createObjectURL")
      .mockReturnValue("blob:http://localhost/mock-invoice-pdf");
    const revokeObjectURLSpy = vi.spyOn(window.URL, "revokeObjectURL").mockImplementation(() => {});
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    server.use(
      http.post("/api/v1/auth/refresh/", () => {
        refreshCalls += 1;
        return HttpResponse.json({
          access: refreshCalls === 1 ? "expired-jwt-token" : "fresh-jwt-token",
        });
      }),
      http.get("/api/v1/auth/me/", () => HttpResponse.json(CUSTOMER_ACCOUNT)),
      http.get("/api/v1/cart/", () =>
        HttpResponse.json({ id: 1, currency: "EGP", item_count: 0, lines: [] })
      ),
      http.get("/api/v1/invoices/TH-INV-2026-000001/", () => HttpResponse.json(INVOICE_DETAIL_1)),
      http.get("/api/v1/invoices/TH-INV-2026-000001/pdf/", async ({ request }) => {
        pdfCalls += 1;
        const auth = request.headers.get("authorization");
        capturedPdfHeaders.push({
          auth,
          accept: request.headers.get("accept"),
        });
        capturedPdfSearch.push(new URL(request.url).search);

        if (auth === "Bearer expired-jwt-token") {
          await pdfGate;
          return HttpResponse.json(
            { error: { code: "TOKEN_EXPIRED", message: "Access token expired." } },
            { status: 401 }
          );
        }

        return new HttpResponse(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      })
    );

    renderInvoicesApp({ initialEntries: ["/en/invoices/TH-INV-2026-000001"] });

    const downloadBtn = await screen.findByTestId("download-invoice-pdf-button");
    await user.click(downloadBtn);
    await waitFor(() => expect(downloadBtn).toBeDisabled());
    // Second click while in-flight must be ignored
    await user.click(downloadBtn);
    expect(pdfCalls).toBe(1);

    releasePdf();

    expect(await screen.findByTestId("invoice-pdf-feedback")).toHaveTextContent(
      "Invoice PDF download started."
    );
    expect(pdfCalls).toBe(2);
    expect(capturedPdfHeaders).toEqual([
      { auth: "Bearer expired-jwt-token", accept: "application/pdf" },
      { auth: "Bearer fresh-jwt-token", accept: "application/pdf" },
    ]);
    expect(capturedPdfSearch.every((s) => !s.includes("jwt"))).toBe(true);
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    // Must NOT revoke synchronously in the same tick as anchor.click()
    expect(revokeObjectURLSpy).not.toHaveBeenCalled();

    // Deferred cleanup revokes the Object URL after the scheduled delay
    await waitFor(
      () => {
        expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
        expect(revokeObjectURLSpy).toHaveBeenCalledWith("blob:http://localhost/mock-invoice-pdf");
      },
      { timeout: PDF_OBJECT_URL_REVOKE_DELAY_MS + 1000 }
    );
  });

  it("displays normalized error feedback when PDF download fails", async () => {
    const user = userEvent.setup();

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/invoices/TH-INV-2026-000001/", () => HttpResponse.json(INVOICE_DETAIL_1)),
      http.get("/api/v1/invoices/TH-INV-2026-000001/pdf/", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "PDF unavailable for this invoice." } },
          { status: 404 }
        )
      )
    );

    renderInvoicesApp({ initialEntries: ["/en/invoices/TH-INV-2026-000001"] });

    await user.click(await screen.findByTestId("download-invoice-pdf-button"));
    expect(await screen.findByTestId("invoice-pdf-feedback")).toHaveTextContent(
      "PDF unavailable for this invoice."
    );
  });

  it("rejects non-PDF HTTP 200 Blob (text/html) and empty Blob without creating an Object URL", async () => {
    const user = userEvent.setup();
    const createObjectURLSpy = vi
      .spyOn(window.URL, "createObjectURL")
      .mockReturnValue("blob:http://localhost/should-not-happen");
    let mode = "html";

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/invoices/TH-INV-2026-000001/", () => HttpResponse.json(INVOICE_DETAIL_1)),
      http.get("/api/v1/invoices/TH-INV-2026-000001/pdf/", () => {
        if (mode === "html") {
          return new HttpResponse("<html><body>Proxy error</body></html>", {
            status: 200,
            headers: { "Content-Type": "text/html" },
          });
        }
        return new HttpResponse(new Uint8Array([]), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      })
    );

    renderInvoicesApp({ initialEntries: ["/en/invoices/TH-INV-2026-000001"] });

    const btn = await screen.findByTestId("download-invoice-pdf-button");
    await user.click(btn);
    expect(await screen.findByTestId("invoice-pdf-feedback")).toHaveTextContent(
      "Unable to download the invoice PDF. Please try again."
    );
    expect(createObjectURLSpy).not.toHaveBeenCalled();

    mode = "empty";
    await user.click(btn);
    expect(await screen.findByTestId("invoice-pdf-feedback")).toHaveTextContent(
      "Unable to download the invoice PDF. Please try again."
    );
    expect(createObjectURLSpy).not.toHaveBeenCalled();
  });

  it("accepts a non-empty PDF Blob when runtime omits MIME type and lets deferred revocation complete once after unmount", async () => {
    const user = userEvent.setup();
    const createObjectURLSpy = vi
      .spyOn(window.URL, "createObjectURL")
      .mockReturnValue("blob:http://localhost/empty-mime-pdf");
    const revokeObjectURLSpy = vi.spyOn(window.URL, "revokeObjectURL").mockImplementation(() => {});
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/invoices/TH-INV-2026-000001/", () => HttpResponse.json(INVOICE_DETAIL_1)),
      http.get(
        "/api/v1/invoices/TH-INV-2026-000001/pdf/",
        () =>
          new HttpResponse(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
            status: 200,
            headers: { "Content-Type": "" },
          })
      )
    );

    const view = renderInvoicesApp({ initialEntries: ["/en/invoices/TH-INV-2026-000001"] });

    await user.click(await screen.findByTestId("download-invoice-pdf-button"));
    expect(await screen.findByTestId("invoice-pdf-feedback")).toHaveTextContent(
      "Invoice PDF download started."
    );
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURLSpy).not.toHaveBeenCalled();

    // Unmounting before delay expires must NOT immediately revoke an already-initiated download URL
    view.unmount();
    expect(revokeObjectURLSpy).not.toHaveBeenCalled();

    // The scheduled 1000ms timer still executes naturally after unmount and revokes exactly once
    await waitFor(
      () => {
        expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
        expect(revokeObjectURLSpy).toHaveBeenCalledWith("blob:http://localhost/empty-mime-pdf");
      },
      { timeout: PDF_OBJECT_URL_REVOKE_DELAY_MS + 1000 }
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
  });

  it("skips DOM download and state updates when component unmounts while PDF request is pending", async () => {
    const user = userEvent.setup();
    let releasePdf;
    const pdfGate = new Promise((resolve) => {
      releasePdf = resolve;
    });

    const createObjectURLSpy = vi
      .spyOn(window.URL, "createObjectURL")
      .mockReturnValue("blob:http://localhost/unmounted-pdf");
    const revokeObjectURLSpy = vi.spyOn(window.URL, "revokeObjectURL").mockImplementation(() => {});
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/invoices/TH-INV-2026-000001/", () => HttpResponse.json(INVOICE_DETAIL_1)),
      http.get("/api/v1/invoices/TH-INV-2026-000001/pdf/", async () => {
        await pdfGate;
        return new HttpResponse(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });
      })
    );

    const view = renderInvoicesApp({ initialEntries: ["/en/invoices/TH-INV-2026-000001"] });
    const btn = await screen.findByTestId("download-invoice-pdf-button");
    await user.click(btn);
    await waitFor(() => expect(btn).toBeDisabled());

    // Unmount while PDF request is still in-flight
    view.unmount();
    releasePdf();
    await Promise.resolve();

    expect(createObjectURLSpy).not.toHaveBeenCalled();
    expect(anchorClickSpy).not.toHaveBeenCalled();
    expect(revokeObjectURLSpy).not.toHaveBeenCalled();
  });

  it("handles network failures on invoice detail and PDF download cleanly without leaving download stuck", async () => {
    const user = userEvent.setup();

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/invoices/TH-INV-NET-DETAIL/", () => HttpResponse.error()),
      http.get("/api/v1/invoices/TH-INV-2026-000001/", () => HttpResponse.json(INVOICE_DETAIL_1)),
      http.get("/api/v1/invoices/TH-INV-2026-000001/pdf/", () => HttpResponse.error())
    );

    const detailNetView = renderInvoicesApp({
      initialEntries: ["/en/invoices/TH-INV-NET-DETAIL"],
    });
    expect(await screen.findByTestId("invoice-detail-error")).toHaveTextContent(
      "Unable to reach the server. Please check your connection."
    );
    detailNetView.unmount();

    const pdfNetView = renderInvoicesApp({
      initialEntries: ["/en/invoices/TH-INV-2026-000001"],
    });
    const btn = await screen.findByTestId("download-invoice-pdf-button");
    await user.click(btn);
    expect(await screen.findByTestId("invoice-pdf-feedback")).toHaveTextContent(
      "Unable to reach the server. Please check your connection."
    );
    expect(btn).not.toBeDisabled();
    pdfNetView.unmount();
  });

  it("normalizes malformed URL query parameters (?page=0&status=BOGUS&ordering=BOGUS) to safe defaults", async () => {
    const capturedParams = [];

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/invoices/", ({ request }) => {
        capturedParams.push(Object.fromEntries(new URL(request.url).searchParams.entries()));
        return HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [INVOICE_SUMMARY_1],
        });
      })
    );

    renderInvoicesApp({
      initialEntries: ["/en/invoices?page=0&status=BOGUS&ordering=BOGUS"],
    });

    expect(await screen.findByTestId("invoice-row-TH-INV-2026-000001")).toBeInTheDocument();
    expect(capturedParams).toEqual([{ ordering: "-issued_at", page: "1" }]);
  });
});
