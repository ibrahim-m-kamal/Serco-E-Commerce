import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppProviders } from "../../src/app/providers.jsx";
import { createQueryClient } from "../../src/app/queryClient.js";
import QuotationDetailRoute from "../../src/route-modules/customer/quotation-detail.jsx";
import QuotationNewRoute from "../../src/route-modules/customer/quotation-new.jsx";
import QuotationsListRoute from "../../src/route-modules/customer/quotations.jsx";
import CustomerLayout from "../../src/route-modules/customer/customer-layout.jsx";
import { clearAccessToken } from "../../src/services/tokenStore.js";

const DEFAULT_EMPTY_CART = {
  id: 1,
  currency: "EGP",
  item_count: 0,
  subtotal: "0.00",
  vat_rate: "0.1400",
  vat_amount: "0.00",
  shipping_fee: "0.00",
  total: "0.00",
  lines: [],
};

const server = setupServer(http.get("/api/v1/cart/", () => HttpResponse.json(DEFAULT_EMPTY_CART)));

const CUSTOMER_ACCOUNT = {
  id: 42,
  email: "b2b@serco.eg",
  full_name: "Serco B2B Buyer",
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

const APPROVED_BUSINESS_PROFILE = {
  customer_type: "BUSINESS",
  approval_status: "APPROVED",
  company_name: "Delta Industrial",
};

const PENDING_BUSINESS_PROFILE = {
  customer_type: "BUSINESS",
  approval_status: "PENDING",
  company_name: "Pending Co",
};

const INDIVIDUAL_PROFILE = {
  customer_type: "INDIVIDUAL",
  approval_status: "NOT_APPLICABLE",
};

const QUOTATION_SUMMARY_QUOTED = {
  quotation_number: "TH-RFQ-2026-000001",
  status: "QUOTED",
  currency: "EGP",
  submitted_at: "2026-12-10T10:00:00Z",
  valid_until: "2026-12-31",
  quoted_total: "5700.00",
  item_count: 10,
};

const QUOTATION_SUMMARY_SUBMITTED = {
  quotation_number: "TH-RFQ-2026-000002",
  status: "SUBMITTED",
  currency: "EGP",
  submitted_at: "2026-12-11T09:00:00Z",
  valid_until: null,
  quoted_total: null,
  item_count: 4,
};

const QUOTATION_DETAIL_QUOTED = {
  ...QUOTATION_SUMMARY_QUOTED,
  customer_note: "Urgent factory order",
  vat_rate: "0.1400",
  quoted_subtotal: "5000.00",
  quoted_vat_amount: "700.00",
  responded_at: "2026-12-10T14:00:00Z",
  converted_at: null,
  order_number: null,
  admin_note: "INTERNAL_SECRET_ADMIN_NOTE",
  responded_by: { id: 1, name: "INTERNAL_ADMIN_NAME" },
  lines: [
    {
      sku: "HAZET-900/20",
      name: "HAZET 1/2 Inch Socket",
      requested_quantity: 10,
      quoted_unit_price: "500.00",
      quoted_line_total: "5000.00",
    },
  ],
};

function setupAuth({
  account = CUSTOMER_ACCOUNT,
  profile = APPROVED_BUSINESS_PROFILE,
  extra = [],
} = {}) {
  const handlers = [
    http.post("/api/v1/auth/refresh/", () =>
      HttpResponse.json({
        access: "valid-jwt",
        access_expires_at: "2026-12-12T12:15:00Z",
        idle_expires_at: "2026-12-13T12:00:00Z",
        absolute_expires_at: "2026-12-19T12:00:00Z",
      })
    ),
    http.get("/api/v1/auth/me/", () => HttpResponse.json(account)),
    http.get("/api/v1/me/", () => HttpResponse.json(profile)),
    ...extra,
  ];
  server.use(...handlers);
}

function renderApp(
  initialEntry = "/en/quotations",
  locale = "en",
  queryClient = createQueryClient()
) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AppProviders locale={locale} queryClient={queryClient}>
        <Routes>
          <Route path="/:lang" element={<CustomerLayout />}>
            <Route path="quotations" element={<QuotationsListRoute />} />
            <Route path="quotations/new" element={<QuotationNewRoute />} />
            <Route path="quotations/:quotationNumber" element={<QuotationDetailRoute />} />
            <Route
              path="orders/:orderNumber"
              element={<div data-testid="order-detail-stub">Order Detail Stub</div>}
            />
          </Route>
          <Route path="/:lang/signin" element={<div data-testid="signin-stub">Sign In</div>} />
          <Route
            path="/:lang/forbidden"
            element={<div data-testid="forbidden-stub">Forbidden</div>}
          />
        </Routes>
      </AppProviders>
    </MemoryRouter>
  );
}

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
beforeEach(() => {
  clearAccessToken();
});
afterEach(() => {
  server.resetHandlers();
  clearAccessToken();
});
afterAll(() => server.close());

describe("WP-F05-4: Authorization, Eligibility & Navigation Visibility", () => {
  it("redirects unauthenticated users to signin and ADMIN users to forbidden", async () => {
    server.use(
      http.post("/api/v1/auth/refresh/", () =>
        HttpResponse.json(
          { error: { code: "AUTHENTICATION_FAILED", message: "No session" } },
          { status: 401 }
        )
      )
    );
    const { unmount } = renderApp("/en/quotations");
    expect(await screen.findByTestId("signin-stub")).toBeInTheDocument();
    unmount();

    setupAuth({ account: ADMIN_ACCOUNT });
    renderApp("/en/quotations");
    expect(await screen.findByTestId("forbidden-stub")).toBeInTheDocument();
  });

  it("shows Quotations nav link ONLY for BUSINESS + APPROVED customers and hides it for INDIVIDUAL or PENDING", async () => {
    setupAuth({
      profile: APPROVED_BUSINESS_PROFILE,
      extra: [
        http.get("/api/v1/quotations/", () =>
          HttpResponse.json({ next: null, previous: null, results: [] })
        ),
      ],
    });
    const { unmount } = renderApp("/en/quotations");
    expect(await screen.findByTestId("customer-nav-quotations")).toBeInTheDocument();
    expect(await screen.findByTestId("new-quotation-button")).toBeInTheDocument();
    unmount();

    setupAuth({
      profile: INDIVIDUAL_PROFILE,
      extra: [
        http.get("/api/v1/quotations/", () =>
          HttpResponse.json({ next: null, previous: null, results: [] })
        ),
      ],
    });
    const { unmount: unmount2 } = renderApp("/en/quotations");
    expect(await screen.findByTestId("quotations-eligibility-alert")).toBeInTheDocument();
    expect(screen.queryByTestId("customer-nav-quotations")).not.toBeInTheDocument();
    expect(screen.queryByTestId("new-quotation-button")).not.toBeInTheDocument();
    unmount2();

    setupAuth({ profile: PENDING_BUSINESS_PROFILE });
    renderApp("/en/quotations/new");
    expect(await screen.findByTestId("quotation-new-ineligible")).toBeInTheDocument();
    expect(screen.queryByTestId("quotation-create-form")).not.toBeInTheDocument();
    expect(screen.queryByTestId("customer-nav-quotations")).not.toBeInTheDocument();
  });

  it("does not prematurely render New Quotation or Convert actions while eligibility is loading", async () => {
    let resolveProfile;
    server.use(
      http.post("/api/v1/auth/refresh/", () =>
        HttpResponse.json({
          access: "valid-jwt",
          access_expires_at: "2026-12-12T12:15:00Z",
          idle_expires_at: "2026-12-13T12:00:00Z",
          absolute_expires_at: "2026-12-19T12:00:00Z",
        })
      ),
      http.get("/api/v1/auth/me/", () => HttpResponse.json(CUSTOMER_ACCOUNT)),
      http.get(
        "/api/v1/me/",
        () =>
          new Promise((resolve) => {
            resolveProfile = () => resolve(HttpResponse.json(APPROVED_BUSINESS_PROFILE));
          })
      ),
      http.get("/api/v1/quotations/TH-RFQ-2026-000001/", () =>
        HttpResponse.json(QUOTATION_DETAIL_QUOTED)
      )
    );

    renderApp("/en/quotations/TH-RFQ-2026-000001");
    try {
      expect(await screen.findByTestId("quotation-detail-page")).toBeInTheDocument();
      expect(screen.queryByTestId("convert-quotation-button")).not.toBeInTheDocument();
      expect(typeof resolveProfile).toBe("function");
      resolveProfile();
      expect(await screen.findByTestId("convert-quotation-button")).toBeInTheDocument();
    } finally {
      resolveProfile?.();
    }
  });
});

describe("WP-F05-4: Quotations List (/:lang/quotations)", () => {
  it("handles status filtering, ordering, cursor pagination, error retry, and Arabic RTL", async () => {
    const user = userEvent.setup();
    const seenParams = [];
    let failCount = 0;

    setupAuth({
      extra: [
        http.get("/api/v1/quotations/", ({ request }) => {
          const url = new URL(request.url);
          seenParams.push({
            status: url.searchParams.get("status"),
            ordering: url.searchParams.get("ordering"),
            cursor: url.searchParams.get("cursor"),
          });
          if (failCount < 2) {
            failCount += 1;
            return HttpResponse.json(
              { error: { code: "SERVER_ERROR", message: "Temporary outage" } },
              { status: 500 }
            );
          }
          if (url.searchParams.get("cursor") === "next-tok") {
            return HttpResponse.json({
              next: null,
              previous: "http://localhost/api/v1/quotations/?cursor=prev-tok",
              results: [QUOTATION_SUMMARY_SUBMITTED],
            });
          }
          return HttpResponse.json({
            next: "http://localhost/api/v1/quotations/?cursor=next-tok",
            previous: null,
            results: [QUOTATION_SUMMARY_QUOTED],
          });
        }),
      ],
    });

    const { unmount } = renderApp("/en/quotations");
    expect(
      await screen.findByTestId("quotations-error", {}, { timeout: 4000 })
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByTestId("quotation-row-TH-RFQ-2026-000001")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByTestId("quotation-row-TH-RFQ-2026-000002")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Status"), "QUOTED");
    await waitFor(() => {
      const last = seenParams[seenParams.length - 1];
      expect(last.status).toBe("QUOTED");
      expect(last.cursor).toBeNull();
    });

    await user.selectOptions(screen.getByLabelText("Sort by"), "valid_until");
    await waitFor(() => {
      const last = seenParams[seenParams.length - 1];
      expect(last.ordering).toBe("valid_until");
    });
    unmount();

    renderApp("/ar/quotations", "ar");
    expect(await screen.findByText("عروض أسعار الشركات (RFQ)")).toBeInTheDocument();
    expect(await screen.findByTestId("quotation-row-TH-RFQ-2026-000001")).toBeInTheDocument();
    expect(await screen.findByTestId("customer-nav-quotations")).toBeInTheDocument();
    expect(document.documentElement.getAttribute("dir")).toBe("rtl");
  });
});

describe("WP-F05-4: Create Quotation / RFQ (/:lang/quotations/new)", () => {
  it("supports debounced catalog search, manual SKU lookup, duplicate prevention, validation, and creation", async () => {
    const user = userEvent.setup();
    const submittedPayloads = [];

    setupAuth({
      extra: [
        http.get("/api/v1/products/", ({ request }) => {
          const search = new URL(request.url).searchParams.get("search");
          if (search === "HAZ") {
            return HttpResponse.json({
              next: null,
              previous: null,
              results: [{ id: 101, sku: "HAZET-900/20", name: "HAZET 1/2 Inch Socket" }],
            });
          }
          return HttpResponse.json({ next: null, previous: null, results: [] });
        }),
        http.get("/api/v1/products/BOSCH-100/", () =>
          HttpResponse.json({ id: 102, sku: "BOSCH-100", name: "Bosch Angle Grinder" })
        ),
        http.get("/api/v1/products/UNKNOWN-999/", () =>
          HttpResponse.json(
            { error: { code: "NOT_FOUND", message: "Product not found." } },
            { status: 404 }
          )
        ),
        http.post("/api/v1/quotations/", async ({ request }) => {
          const body = await request.json();
          submittedPayloads.push(body);
          return HttpResponse.json(
            {
              ...QUOTATION_DETAIL_QUOTED,
              quotation_number: "TH-RFQ-2026-000099",
              status: "SUBMITTED",
            },
            { status: 201 }
          );
        }),
        http.get("/api/v1/quotations/TH-RFQ-2026-000099/", () =>
          HttpResponse.json({
            ...QUOTATION_DETAIL_QUOTED,
            quotation_number: "TH-RFQ-2026-000099",
            status: "SUBMITTED",
          })
        ),
      ],
    });

    renderApp("/en/quotations/new");
    expect(await screen.findByTestId("quotation-new-page")).toBeInTheDocument();

    // Empty submit blocked
    await user.click(screen.getByTestId("submit-rfq-button"));
    expect(await screen.findByTestId("quotation-form-error")).toHaveTextContent(
      "Add at least one product line"
    );

    // Search < 3 chars shows hint and does not search
    const searchInput = screen.getByTestId("rfq-product-search-input");
    await user.type(searchInput, "HA");
    expect(screen.getByText(/at least 3 characters/i)).toBeInTheDocument();
    expect(screen.queryByTestId("rfq-search-results")).not.toBeInTheDocument();

    // Search >= 3 chars triggers debounced search and allows selecting product
    await user.type(searchInput, "Z");
    const selectBtn = await screen.findByTestId("select-product-HAZET-900/20");
    await user.click(selectBtn);
    expect(screen.getByTestId("rfq-line-HAZET-900/20")).toBeInTheDocument();

    // Manual SKU unknown shows error and does not add
    const manualInput = screen.getByTestId("rfq-manual-sku-input");
    await user.type(manualInput, "UNKNOWN-999");
    await user.click(screen.getByTestId("rfq-manual-sku-lookup-btn"));
    expect(
      await screen.findByText("Product SKU was not found in the catalog.")
    ).toBeInTheDocument();
    expect(screen.queryByTestId("rfq-line-UNKNOWN-999")).not.toBeInTheDocument();

    // Manual SKU duplicate prevented
    await user.clear(manualInput);
    await user.type(manualInput, "HAZET-900/20");
    await user.click(screen.getByTestId("rfq-manual-sku-lookup-btn"));
    expect(await screen.findByText(/Duplicate SKU detected/i)).toBeInTheDocument();

    // Manual SKU valid lookup adds second line
    await user.clear(manualInput);
    await user.type(manualInput, "BOSCH-100");
    await user.click(screen.getByTestId("rfq-manual-sku-lookup-btn"));
    expect(await screen.findByTestId("rfq-line-BOSCH-100")).toBeInTheDocument();

    // Remove second line and update quantity
    await user.click(screen.getByTestId("rfq-remove-BOSCH-100"));
    expect(screen.queryByTestId("rfq-line-BOSCH-100")).not.toBeInTheDocument();

    const qtyInput = screen.getByTestId("rfq-qty-HAZET-900/20");
    await user.clear(qtyInput);
    await user.type(qtyInput, "0");
    await user.click(screen.getByTestId("submit-rfq-button"));
    expect(await screen.findByTestId("quotation-form-error")).toHaveTextContent(
      /positive whole number/i
    );

    await user.clear(qtyInput);
    await user.type(qtyInput, "15");
    await user.type(screen.getByTestId("rfq-customer-note-input"), "Deliver next week");
    await user.click(screen.getByTestId("submit-rfq-button"));

    expect(await screen.findByTestId("quotation-detail-number")).toHaveTextContent(
      "TH-RFQ-2026-000099"
    );
    expect(submittedPayloads).toEqual([
      {
        lines: [{ sku: "HAZET-900/20", requested_quantity: 15 }],
        customer_note: "Deliver next week",
      },
    ]);
  });
});

describe("WP-F05-4: Quotation Detail, Convert & Cancel (/:lang/quotations/:quotationNumber)", () => {
  it("renders customer-visible details, hides admin-only fields, and converts QUOTED RFQ to order", async () => {
    const user = userEvent.setup();
    setupAuth({
      extra: [
        http.get("/api/v1/quotations/TH-RFQ-2026-000001/", () =>
          HttpResponse.json(QUOTATION_DETAIL_QUOTED)
        ),
        http.post("/api/v1/quotations/TH-RFQ-2026-000001/convert/", () =>
          HttpResponse.json(
            {
              order: { order_number: "TH-ORD-2026-000777" },
              invoice: null,
              refunds: [],
            },
            { status: 201 }
          )
        ),
      ],
    });

    renderApp("/en/quotations/TH-RFQ-2026-000001");
    expect(await screen.findByTestId("quotation-detail-number")).toHaveTextContent(
      "TH-RFQ-2026-000001"
    );
    expect(screen.getByText("Urgent factory order")).toBeInTheDocument();
    expect(screen.getByTestId("quotation-totals-card")).toHaveTextContent("VAT (14%)");
    expect(screen.getByTestId("quotation-totals-card")).not.toHaveTextContent("14.000000000000002");
    // Admin-only fields must never be displayed
    expect(screen.queryByText("INTERNAL_SECRET_ADMIN_NOTE")).not.toBeInTheDocument();
    expect(screen.queryByText("INTERNAL_ADMIN_NAME")).not.toBeInTheDocument();

    await user.click(await screen.findByTestId("convert-quotation-button"));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Convert to Order" }));

    expect(await screen.findByTestId("order-detail-stub")).toBeInTheDocument();
  });

  it("handles QUOTATION_EXPIRED and INSUFFICIENT_STOCK errors on conversion", async () => {
    const user = userEvent.setup();
    let currentQuotation = { ...QUOTATION_DETAIL_QUOTED };
    let convertCall = 0;

    setupAuth({
      extra: [
        http.get("/api/v1/quotations/TH-RFQ-2026-000001/", () =>
          HttpResponse.json(currentQuotation)
        ),
        http.post("/api/v1/quotations/TH-RFQ-2026-000001/convert/", () => {
          convertCall += 1;
          if (convertCall === 1) {
            return HttpResponse.json(
              { error: { code: "INSUFFICIENT_STOCK", message: "Not enough stock" } },
              { status: 409 }
            );
          }
          currentQuotation = { ...currentQuotation, status: "EXPIRED" };
          return HttpResponse.json(
            { error: { code: "QUOTATION_EXPIRED", message: "Quotation has expired" } },
            { status: 409 }
          );
        }),
      ],
    });

    renderApp("/en/quotations/TH-RFQ-2026-000001");
    await user.click(await screen.findByTestId("convert-quotation-button"));
    let dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Convert to Order" }));
    expect(await screen.findByTestId("quotation-action-feedback")).toHaveTextContent(
      "Not enough stock"
    );

    await user.click(await screen.findByTestId("convert-quotation-button"));
    dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Convert to Order" }));
    expect(await screen.findByTestId("quotation-action-feedback")).toHaveTextContent(
      "Quotation has expired"
    );
    await waitFor(() => {
      expect(screen.queryByTestId("convert-quotation-button")).not.toBeInTheDocument();
    });
  });

  it("validates cancel reason and cancels a QUOTED quotation", async () => {
    const user = userEvent.setup();
    let currentQuotation = { ...QUOTATION_DETAIL_QUOTED };

    setupAuth({
      extra: [
        http.get("/api/v1/quotations/TH-RFQ-2026-000001/", () =>
          HttpResponse.json(currentQuotation)
        ),
        http.post("/api/v1/quotations/TH-RFQ-2026-000001/cancel/", async ({ request }) => {
          const body = await request.json();
          expect(body).toEqual({ reason: "No longer needed" });
          currentQuotation = { ...currentQuotation, status: "CANCELLED" };
          return HttpResponse.json(currentQuotation, { status: 200 });
        }),
      ],
    });

    renderApp("/en/quotations/TH-RFQ-2026-000001");
    await user.click(await screen.findByTestId("cancel-quotation-button"));
    await user.click(screen.getByTestId("confirm-cancel-quotation-button"));
    expect(await screen.findByText("Cancellation reason is required.")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Cancellation Reason/i), "No longer needed");
    await user.click(screen.getByTestId("confirm-cancel-quotation-button"));

    expect(await screen.findByTestId("quotation-action-feedback")).toHaveTextContent(
      "Quotation cancelled successfully."
    );
    await waitFor(() => {
      expect(screen.queryByTestId("cancel-quotation-button")).not.toBeInTheDocument();
    });
  });

  it("blocks BUSINESS + REJECTED and isolates cached eligibility across user sessions in the same QueryClient", async () => {
    const sharedClient = createQueryClient();

    setupAuth({
      account: CUSTOMER_ACCOUNT,
      profile: APPROVED_BUSINESS_PROFILE,
      extra: [
        http.get("/api/v1/quotations/", () =>
          HttpResponse.json({ next: null, previous: null, results: [] })
        ),
      ],
    });
    const { unmount } = renderApp("/en/quotations", "en", sharedClient);
    expect(await screen.findByTestId("customer-nav-quotations")).toBeInTheDocument();
    unmount();

    // Switch to a different user (INDIVIDUAL) sharing the same QueryClient
    clearAccessToken();
    setupAuth({
      account: { ...CUSTOMER_ACCOUNT, id: 99, email: "ind@serco.eg" },
      profile: INDIVIDUAL_PROFILE,
      extra: [
        http.get("/api/v1/quotations/", () =>
          HttpResponse.json({ next: null, previous: null, results: [] })
        ),
      ],
    });
    const { unmount: unmount2 } = renderApp("/en/quotations", "en", sharedClient);
    expect(await screen.findByTestId("quotations-eligibility-alert")).toBeInTheDocument();
    expect(screen.queryByTestId("customer-nav-quotations")).not.toBeInTheDocument();
    unmount2();

    // BUSINESS + REJECTED is also ineligible
    clearAccessToken();
    setupAuth({
      account: { ...CUSTOMER_ACCOUNT, id: 100, email: "rej@serco.eg" },
      profile: { customer_type: "BUSINESS", approval_status: "REJECTED" },
    });
    renderApp("/en/quotations/new", "en", sharedClient);
    expect(await screen.findByTestId("quotation-new-ineligible")).toBeInTheDocument();
    expect(screen.queryByTestId("customer-nav-quotations")).not.toBeInTheDocument();
  });

  it("does not flash stale debounced search results when input changes from HAZ -> HA -> HAB", async () => {
    const user = userEvent.setup();
    setupAuth({
      extra: [
        http.get("/api/v1/products/", ({ request }) => {
          const search = new URL(request.url).searchParams.get("search");
          if (search === "HAZ") {
            return HttpResponse.json({
              next: null,
              previous: null,
              results: [{ id: 101, sku: "HAZET-900/20", name: "HAZET Socket" }],
            });
          }
          if (search === "HAB") {
            return HttpResponse.json({
              next: null,
              previous: null,
              results: [{ id: 103, sku: "HAB-500", name: "HAB Precision Wrench" }],
            });
          }
          return HttpResponse.json({ next: null, previous: null, results: [] });
        }),
      ],
    });

    renderApp("/en/quotations/new");
    const searchInput = await screen.findByTestId("rfq-product-search-input");
    await user.type(searchInput, "HAZ");
    expect(await screen.findByTestId("select-product-HAZET-900/20")).toBeInTheDocument();

    // Delete back to HA -> stale HAZ results immediately cleared
    await user.type(searchInput, "{Backspace}");
    expect(screen.queryByTestId("select-product-HAZET-900/20")).not.toBeInTheDocument();

    // Type B -> HAB: stale HAZ results must NOT flash before HAB debounce resolves
    await user.type(searchInput, "B");
    expect(screen.queryByTestId("select-product-HAZET-900/20")).not.toBeInTheDocument();
    expect(await screen.findByTestId("select-product-HAB-500")).toBeInTheDocument();
  });

  it("preserves user input on 403 BUSINESS_NOT_APPROVED and 400 VALIDATION_ERROR during RFQ creation", async () => {
    const user = userEvent.setup();
    let postAttempt = 0;

    setupAuth({
      extra: [
        http.get("/api/v1/products/BOSCH-100/", () =>
          HttpResponse.json({ id: 102, sku: "BOSCH-100", name: "Bosch Angle Grinder" })
        ),
        http.post("/api/v1/quotations/", () => {
          postAttempt += 1;
          if (postAttempt === 1) {
            return HttpResponse.json(
              { error: { code: "BUSINESS_NOT_APPROVED", message: "Business approval required." } },
              { status: 403 }
            );
          }
          return HttpResponse.json(
            { error: { code: "VALIDATION_ERROR", message: "Invalid line item." } },
            { status: 400 }
          );
        }),
      ],
    });

    renderApp("/en/quotations/new");
    await user.type(await screen.findByTestId("rfq-manual-sku-input"), "BOSCH-100");
    await user.click(screen.getByTestId("rfq-manual-sku-lookup-btn"));
    expect(await screen.findByTestId("rfq-line-BOSCH-100")).toBeInTheDocument();
    await user.type(screen.getByTestId("rfq-customer-note-input"), "Keep this note");

    await user.click(screen.getByTestId("submit-rfq-button"));
    expect(await screen.findByTestId("quotation-form-error")).toHaveTextContent(
      "Business approval required."
    );
    expect(screen.getByTestId("rfq-line-BOSCH-100")).toBeInTheDocument();
    expect(screen.getByTestId("rfq-customer-note-input")).toHaveValue("Keep this note");

    await user.click(screen.getByTestId("submit-rfq-button"));
    expect(await screen.findByTestId("quotation-form-error")).toHaveTextContent(
      "Invalid line item."
    );
    expect(screen.getByTestId("rfq-line-BOSCH-100")).toBeInTheDocument();
    expect(screen.getByTestId("rfq-customer-note-input")).toHaveValue("Keep this note");
  });

  it("rejects >2000 char cancel reason, handles 409 conflict, and prevents duplicate convert/cancel requests", async () => {
    const user = userEvent.setup();
    let cancelCalls = 0;
    let convertCalls = 0;
    let resolveConvert;

    setupAuth({
      extra: [
        http.get("/api/v1/quotations/TH-RFQ-2026-000001/", () =>
          HttpResponse.json(QUOTATION_DETAIL_QUOTED)
        ),
        http.post("/api/v1/quotations/TH-RFQ-2026-000001/cancel/", () => {
          cancelCalls += 1;
          return HttpResponse.json(
            { error: { code: "QUOTATION_STATE_CONFLICT", message: "Already processed." } },
            { status: 409 }
          );
        }),
        http.post(
          "/api/v1/quotations/TH-RFQ-2026-000001/convert/",
          () =>
            new Promise((resolve) => {
              convertCalls += 1;
              resolveConvert = () =>
                resolve(
                  HttpResponse.json(
                    { order: { order_number: "TH-ORD-2026-000888" }, invoice: null, refunds: [] },
                    { status: 201 }
                  )
                );
            })
        ),
      ],
    });

    renderApp("/en/quotations/TH-RFQ-2026-000001");
    await user.click(await screen.findByTestId("cancel-quotation-button"));
    const reasonInput = screen.getByLabelText(/Cancellation Reason/i);
    await user.click(reasonInput);
    await user.paste("x".repeat(2001));
    await user.click(screen.getByTestId("confirm-cancel-quotation-button"));
    expect(await screen.findByText(/2000 characters or fewer/i)).toBeInTheDocument();
    expect(cancelCalls).toBe(0);

    await user.clear(reasonInput);
    await user.type(reasonInput, "Valid reason");
    await user.click(screen.getByTestId("confirm-cancel-quotation-button"));
    expect(await screen.findByTestId("quotation-action-feedback")).toHaveTextContent(
      "Already processed."
    );
    expect(cancelCalls).toBe(1);

    // Duplicate convert prevention while pending
    await user.click(await screen.findByTestId("convert-quotation-button"));
    const dialog = await screen.findByRole("dialog");
    const confirmBtn = within(dialog).getByRole("button", { name: "Convert to Order" });
    await user.click(confirmBtn);
    await user.click(confirmBtn);
    expect(convertCalls).toBe(1);
    resolveConvert();
    expect(await screen.findByTestId("order-detail-stub")).toBeInTheDocument();
  });

  it("handles detail 404, 500 with retry, and displays linked order on CONVERTED quotation", async () => {
    const user = userEvent.setup();
    let fail500Count = 0;

    setupAuth({
      extra: [
        http.get("/api/v1/quotations/MISSING-1/", () =>
          HttpResponse.json(
            { error: { code: "NOT_FOUND", message: "Quotation not found." } },
            { status: 404 }
          )
        ),
        http.get("/api/v1/quotations/TH-RFQ-2026-000005/", () => {
          if (fail500Count < 2) {
            fail500Count += 1;
            return HttpResponse.json(
              { error: { code: "SERVER_ERROR", message: "Backend unavailable" } },
              { status: 500 }
            );
          }
          return HttpResponse.json({
            ...QUOTATION_DETAIL_QUOTED,
            quotation_number: "TH-RFQ-2026-000005",
            status: "CONVERTED",
            converted_at: "2026-12-12T10:00:00Z",
            order_number: "TH-ORD-2026-000555",
          });
        }),
      ],
    });

    const { unmount } = renderApp("/en/quotations/MISSING-1");
    expect(await screen.findByTestId("quotation-detail-error")).toHaveTextContent(
      "Quotation not found."
    );
    unmount();

    renderApp("/en/quotations/TH-RFQ-2026-000005");
    expect(
      await screen.findByTestId("quotation-detail-error", {}, { timeout: 4000 })
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    const orderLink = await screen.findByTestId("quotation-linked-order-link");
    expect(orderLink).toHaveTextContent("TH-ORD-2026-000555");
    expect(orderLink).toHaveAttribute("href", "/en/orders/TH-ORD-2026-000555");
  });

  it("prevents duplicate cancellation requests while the first cancel request is pending", async () => {
    const user = userEvent.setup();
    let currentQuotation = {
      ...QUOTATION_DETAIL_QUOTED,
      quotation_number: "TH-RFQ-2026-000009",
      status: "SUBMITTED",
    };
    let cancelCalls = 0;
    let cancelStarted = false;
    let resolveCancel;

    setupAuth({
      extra: [
        http.get("/api/v1/quotations/TH-RFQ-2026-000009/", () =>
          HttpResponse.json(currentQuotation)
        ),
        http.post(
          "/api/v1/quotations/TH-RFQ-2026-000009/cancel/",
          () =>
            new Promise((resolve) => {
              cancelCalls += 1;
              resolveCancel = () => {
                currentQuotation = { ...currentQuotation, status: "CANCELLED" };
                resolve(HttpResponse.json(currentQuotation, { status: 200 }));
              };
              cancelStarted = true;
            })
        ),
      ],
    });

    renderApp("/en/quotations/TH-RFQ-2026-000009");
    try {
      await user.click(await screen.findByTestId("cancel-quotation-button"));
      await user.type(screen.getByLabelText(/Cancellation Reason/i), "Duplicate submit guard test");

      const confirmBtn = screen.getByTestId("confirm-cancel-quotation-button");
      await user.click(confirmBtn);
      await waitFor(() => {
        expect(cancelStarted).toBe(true);
      });

      // Attempt a second submission while the first request is still pending
      await user.click(confirmBtn);
      expect(cancelCalls).toBe(1);

      expect(typeof resolveCancel).toBe("function");
      resolveCancel();

      expect(await screen.findByTestId("quotation-action-feedback")).toHaveTextContent(
        "Quotation cancelled successfully."
      );
      await waitFor(() => {
        expect(screen.queryByTestId("cancel-quotation-button")).not.toBeInTheDocument();
      });
    } finally {
      resolveCancel?.();
    }
  });
});
