import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { LocaleProvider } from "../../src/contexts/LocaleContext.jsx";
import AdminAuditLogRoute from "../../src/route-modules/admin/audit-log.jsx";
import AdminStoreSettingsRoute from "../../src/route-modules/admin/settings.jsx";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderPhase4Route(initialEntry, locale = "en") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(
    [
      { path: "/:lang/admin/audit-log", element: <AdminAuditLogRoute /> },
      { path: "/:lang/admin/settings", element: <AdminStoreSettingsRoute /> },
    ],
    { initialEntries: [initialEntry] }
  );

  return render(
    <QueryClientProvider client={queryClient}>
      <LocaleProvider locale={locale}>
        <RouterProvider router={router} />
      </LocaleProvider>
    </QueryClientProvider>
  );
}

const SAMPLE_SETTINGS = {
  vat_rate: "0.1400",
  shipping_fee: "50.00",
  currency: "USD",
  default_language_code: "ar",
  reservation_window_hours: 48,
  seller: {
    legal_name: "Serco Tools LLC",
    address: "Cairo, Egypt",
    phone: "+201000000000",
    email: "billing@toolhub.eg",
  },
};

describe("WP-F08 Stage 1 Phase 4: Audit Logs & Store Settings UI", () => {
  it("Audit Logs (API-081): loads without forced 90-day filter, sanitizes metadata, validates filters, paginates with cursors, and handles 403 without retry", async () => {
    const user = userEvent.setup();
    const seenParams = [];

    server.use(
      http.get("/api/v1/admin/audit-log/", ({ request }) => {
        const params = Object.fromEntries(new URL(request.url).searchParams);
        seenParams.push(params);
        const isPage2 = params.cursor === "c2";
        return HttpResponse.json({
          next: isPage2 ? null : "http://localhost/api/v1/admin/audit-log/?cursor=c2",
          previous: isPage2 ? "http://localhost/api/v1/admin/audit-log/?cursor=c1" : null,
          results: [
            {
              id: isPage2 ? 102 : 101,
              actor: { id: 1, email: "super@toolhub.eg", name: "Ibrahim Kamal" },
              actor_role: "ADMIN",
              action: isPage2 ? "ADMIN_STATUS_CHANGED" : "SETTINGS_CHANGED",
              target_type: "STORE_SETTING",
              target_id: 1,
              target_label: "StoreSetting #1",
              outcome: "SUCCESS",
              reason: "Quarterly update",
              previous_values: { vat_rate: "0.1400" },
              new_values: {
                vat_rate: "0.1500",
                raw_token: "MUST_NOT_DISPLAY",
                nested: { secret: "NESTED_SECRET_VAL", safe_key: "visible" },
                items: [{ api_key: "ARRAY_API_KEY", ok: true }],
              },
              ip_address: "127.0.0.1",
              created_at: "2026-01-15T10:00:00Z",
            },
          ],
        });
      })
    );

    renderPhase4Route("/en/admin/audit-log", "en");

    await waitFor(() => {
      expect(screen.getByTestId("audit-row-101")).toBeInTheDocument();
    });

    // No forced 90-day filter on initial request
    expect(seenParams[0]).not.toHaveProperty("created_after");
    expect(seenParams[0]).not.toHaveProperty("created_before");

    // Sensitive metadata keys stripped recursively (top-level, nested objects, arrays)
    expect(screen.queryByText(/MUST_NOT_DISPLAY/)).not.toBeInTheDocument();
    expect(screen.queryByText(/NESTED_SECRET_VAL/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ARRAY_API_KEY/)).not.toBeInTheDocument();
    expect(screen.getByText(/0.1500/)).toBeInTheDocument();

    // Cursor pagination: Next -> cursor=c2, then Previous -> cursor=c1
    await user.click(screen.getByRole("button", { name: /Next/i }));
    await waitFor(() => {
      expect(screen.getByTestId("audit-row-102")).toBeInTheDocument();
    });
    expect(seenParams.some((p) => p.cursor === "c2")).toBe(true);

    await user.click(screen.getByRole("button", { name: /Previous/i }));
    await waitFor(() => {
      expect(screen.getByTestId("audit-row-101")).toBeInTheDocument();
    });
    expect(seenParams.some((p) => p.cursor === "c1")).toBe(true);

    // Invalid date range blocked client-side
    await user.type(screen.getByLabelText(/Created After/i), "2026-03-10T10:00");
    await user.type(screen.getByLabelText(/Created Before/i), "2026-03-01T10:00");
    await user.click(screen.getByTestId("audit-apply-filters-btn"));
    expect(screen.getByTestId("audit-filter-error")).toBeInTheDocument();

    // Clear dates, apply action + outcome filter -> resets cursor
    await user.clear(screen.getByLabelText(/Created After/i));
    await user.clear(screen.getByLabelText(/Created Before/i));
    await user.type(screen.getByLabelText(/^Action$/i), "SETTINGS_CHANGED");
    await user.selectOptions(screen.getByLabelText(/^Outcome$/i), "SUCCESS");
    await user.click(screen.getByTestId("audit-apply-filters-btn"));

    await waitFor(() => {
      expect(
        seenParams.some(
          (p) => p.action === "SETTINGS_CHANGED" && p.outcome === "SUCCESS" && !p.cursor
        )
      ).toBe(true);
    });

    // Clear filters
    await user.click(screen.getByTestId("audit-clear-filters-btn"));
    await waitFor(() => {
      expect(screen.queryByTestId("audit-clear-filters-btn")).not.toBeInTheDocument();
    });

    // 403 Permission Denied without retry
    let forbiddenCalls = 0;
    server.use(
      http.get("/api/v1/admin/audit-log/", () => {
        forbiddenCalls += 1;
        return HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "audit.read required." } },
          { status: 403 }
        );
      })
    );
    renderPhase4Route("/en/admin/audit-log", "en");
    await waitFor(() => {
      expect(screen.getByText(/audit\.read/i)).toBeInTheDocument();
    });
    expect(forbiddenCalls).toBe(1);
  });

  it("Store Settings (API-082/083): loads singleton, validates bounds, sends partial PATCH, and handles errors without false success", async () => {
    const user = userEvent.setup();
    let patchBody = null;
    let patchCalls = 0;

    server.use(
      http.get("/api/v1/admin/settings/", () => HttpResponse.json(SAMPLE_SETTINGS)),
      http.patch("/api/v1/admin/settings/", async ({ request }) => {
        patchCalls += 1;
        patchBody = await request.json();
        return HttpResponse.json({
          ...SAMPLE_SETTINGS,
          ...patchBody,
          seller: { ...SAMPLE_SETTINGS.seller, ...(patchBody.seller || {}) },
        });
      })
    );

    renderPhase4Route("/en/admin/settings", "en");

    await waitFor(() => {
      expect(screen.getByLabelText(/VAT Rate/i)).toHaveValue("0.1400");
    });

    // Clean form disables Save
    expect(screen.getByTestId("settings-save-btn")).toBeDisabled();

    // Invalid VAT (> 1), negative shipping, invalid currency, invalid reservation window, invalid seller email
    const vatInput = screen.getByLabelText(/VAT Rate/i);
    const shippingField = screen.getByLabelText(/Default Shipping Fee/i);
    const currencyInput = screen.getByLabelText(/Default Currency/i);
    const resInput = screen.getByLabelText(/Reservation Window/i);
    const sellerEmailInput = screen.getByLabelText(/^Email$/i);

    await user.clear(vatInput);
    await user.type(vatInput, "1.5");
    await user.clear(shippingField);
    await user.type(shippingField, "-5");
    await user.clear(currencyInput);
    await user.type(currencyInput, "US");
    await user.clear(resInput);
    await user.type(resInput, "721");
    await user.clear(sellerEmailInput);
    await user.type(sellerEmailInput, "not-an-email");
    await user.click(screen.getByTestId("settings-save-btn"));

    expect(screen.getByText(/between 0 and 1/i)).toBeInTheDocument();
    expect(screen.getByText(/greater than or equal to 0/i)).toBeInTheDocument();
    expect(screen.getByText(/3 uppercase letters/i)).toBeInTheDocument();
    expect(screen.getByText(/integer between 1 and 720/i)).toBeInTheDocument();
    expect(screen.getByText(/valid seller email/i)).toBeInTheDocument();
    expect(patchCalls).toBe(0);

    // Discard restores server values and disables Save
    await user.click(screen.getByTestId("settings-discard-btn"));
    expect(vatInput).toHaveValue("0.1400");
    expect(screen.getByTestId("settings-save-btn")).toBeDisabled();

    // Valid partial update (VAT + Seller Legal Name)
    await user.clear(vatInput);
    await user.type(vatInput, "0.1500");
    const legalNameInput = screen.getByLabelText(/Legal Name/i);
    await user.clear(legalNameInput);
    await user.type(legalNameInput, "Serco Industrial Tools LLC");
    await user.click(screen.getByTestId("settings-save-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("settings-success-alert")).toBeInTheDocument();
    });
    expect(patchCalls).toBe(1);
    expect(patchBody).toEqual({
      vat_rate: "0.1500",
      seller: { legal_name: "Serco Industrial Tools LLC" },
    });

    // Backend 403 on PATCH shows error and preserves unsaved edits
    server.use(
      http.patch("/api/v1/admin/settings/", () =>
        HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "settings.manage required." } },
          { status: 403 }
        )
      )
    );
    const shippingInput = screen.getByLabelText(/Default Shipping Fee/i);
    await user.clear(shippingInput);
    await user.type(shippingInput, "75.00");
    await user.click(screen.getByTestId("settings-save-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("settings-error-alert")).toHaveTextContent(
        "settings.manage required."
      );
    });
    expect(screen.queryByTestId("settings-success-alert")).not.toBeInTheDocument();
    expect(shippingInput).toHaveValue("75.00");
  });

  it("renders Audit Logs and Store Settings cleanly in Arabic RTL", async () => {
    server.use(
      http.get("/api/v1/admin/audit-log/", () =>
        HttpResponse.json({ next: null, previous: null, results: [] })
      ),
      http.get("/api/v1/admin/settings/", () => HttpResponse.json(SAMPLE_SETTINGS))
    );

    const { unmount } = renderPhase4Route("/ar/admin/audit-log", "ar");
    await waitFor(() => {
      expect(screen.getByText("سجل التدقيق")).toBeInTheDocument();
    });
    unmount();

    renderPhase4Route("/ar/admin/settings", "ar");
    await waitFor(() => {
      expect(screen.getByText("إعدادات المتجر")).toBeInTheDocument();
    });
  });
});
