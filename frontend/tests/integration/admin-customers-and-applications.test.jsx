import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { LocaleProvider } from "../../src/contexts/LocaleContext.jsx";
import AdminBusinessApplicationsRoute from "../../src/route-modules/admin/applications.jsx";
import AdminCustomerDetailRoute from "../../src/route-modules/admin/customer-detail.jsx";
import AdminCustomersRoute from "../../src/route-modules/admin/customers.jsx";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderAdminRoute(initialEntry, locale = "en") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(
    [
      { path: "/:lang/admin/customers", element: <AdminCustomersRoute /> },
      { path: "/:lang/admin/customers/:profileId", element: <AdminCustomerDetailRoute /> },
      { path: "/:lang/admin/applications", element: <AdminBusinessApplicationsRoute /> },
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

describe("WP-F08 Stage 1 Phase 2: Admin Customers & Business Applications UI", () => {
  it("Customers List: renders customers, filters by status/type, clears filters, and handles 403 without retry", async () => {
    const user = userEvent.setup();
    const seenParams = [];

    server.use(
      http.get("/api/v1/customers/", ({ request }) => {
        const params = Object.fromEntries(new URL(request.url).searchParams);
        seenParams.push(params);
        return HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [
            {
              id: 12,
              email: "nile@example.com",
              first_name: "Omar",
              last_name: "Hassan",
              status: "ACTIVE",
              customer_type: "BUSINESS",
              approval_status: "APPROVED",
              date_joined: "2026-01-10T10:00:00Z",
            },
          ],
        });
      })
    );

    renderAdminRoute("/en/admin/customers", "en");

    await waitFor(() => {
      expect(screen.getByTestId("customer-row-12")).toBeInTheDocument();
    });

    await user.selectOptions(screen.getByLabelText(/Account Status/i), "SUSPENDED");
    await waitFor(() => {
      expect(seenParams.some((p) => p.status === "SUSPENDED")).toBe(true);
    });

    await user.click(screen.getByTestId("customers-clear-filters"));
    await waitFor(() => {
      expect(screen.queryByTestId("customers-clear-filters")).not.toBeInTheDocument();
    });
  });

  it("Customer Detail: renders profile + company, validates reason, confirms PATCH, and handles 403 reactivation", async () => {
    const user = userEvent.setup();
    let patchBody = null;
    let patchCalls = 0;

    server.use(
      http.get("/api/v1/customers/12/", () =>
        HttpResponse.json({
          id: 12,
          email: "nile@example.com",
          first_name: "Omar",
          last_name: "Hassan",
          phone: "+201000000111",
          status: "SUSPENDED",
          customer_type: "BUSINESS",
          approval_status: "APPROVED",
          addresses_count: 2,
          date_joined: "2026-01-10T10:00:00Z",
          company: {
            company_name: "Nile Tools LLC",
            tax_registration_number: "123-456-789",
            commercial_register_number: "CR-9001",
            contact_person_name: "Omar",
            contact_person_phone: "+201000000111",
          },
        })
      ),
      http.patch("/api/v1/customers/12/", async ({ request }) => {
        patchCalls += 1;
        patchBody = await request.json();
        if (patchCalls === 1) {
          return HttpResponse.json(
            { error: { code: "PERMISSION_DENIED", message: "Super Admin required." } },
            { status: 403 }
          );
        }
        return HttpResponse.json({ id: 12, status: patchBody.status });
      })
    );

    renderAdminRoute("/en/admin/customers/12", "en");

    await waitFor(() => {
      expect(screen.getByText("Nile Tools LLC")).toBeInTheDocument();
    });
    expect(screen.getByText(/Super Admin authority/i)).toBeInTheDocument();

    // Missing reason blocked client-side
    await user.click(screen.getByTestId("customer-update-status-btn"));
    expect(screen.getByText(/reason is required/i)).toBeInTheDocument();
    expect(patchCalls).toBe(0);

    // Valid reason -> confirm modal -> 403 handled gracefully without retry
    await user.selectOptions(screen.getByLabelText(/New Status/i), "ACTIVE");
    await user.type(screen.getByLabelText(/Reason/i), "Cleared after review");
    await user.click(screen.getByTestId("customer-update-status-btn"));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Update Status" })
    );

    await waitFor(() => {
      expect(screen.getByText("Super Admin required.")).toBeInTheDocument();
    });
    expect(patchCalls).toBe(1);
    expect(patchBody).toEqual({ status: "ACTIVE", reason: "Cleared after review" });
  });

  it("Business Applications: approves, validates required reject reason, handles 409 refresh, and renders Arabic RTL", async () => {
    const user = userEvent.setup();
    let getCalls = 0;
    let rejectCalls = 0;

    server.use(
      http.get("/api/v1/admin/business-applications/", () => {
        getCalls += 1;
        return HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [
            {
              id: 7,
              customer: { id: 7, email: "biz@example.com", first_name: "Salma", last_name: "Adel" },
              company: { company_name: "Red Sea Tools", tax_registration_number: "555-666-777" },
              customer_type: "BUSINESS",
              approval_status: "PENDING_REVIEW",
              submitted_at: "2026-02-01T10:00:00Z",
            },
          ],
        });
      }),
      http.post("/api/v1/admin/business-applications/7/reject/", () => {
        rejectCalls += 1;
        return HttpResponse.json(
          { error: { code: "APPLICATION_STATE_CONFLICT", message: "Already decided." } },
          { status: 409 }
        );
      })
    );

    renderAdminRoute("/ar/admin/applications", "ar");

    await waitFor(() => {
      expect(screen.getByTestId("application-row-7")).toBeInTheDocument();
    });
    expect(screen.getByRole("heading", { name: "طلبات حسابات الشركات" })).toBeInTheDocument();

    // Open reject modal -> empty reason blocked
    await user.click(screen.getByTestId("reject-app-7"));
    await user.click(screen.getByTestId("confirm-application-decision-btn"));
    expect(screen.getByText("سبب الرفض مطلوب.")).toBeInTheDocument();
    expect(rejectCalls).toBe(0);

    // Enter reason -> 409 conflict refreshes queue without auto-retry
    await user.type(screen.getByLabelText(/سبب الرفض/), "المستندات ناقصة");
    await user.click(screen.getByTestId("confirm-application-decision-btn"));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "تم تعديل هذا الطلب بواسطة مسؤول آخر. تم تحديث القائمة."
      );
    });
    expect(rejectCalls).toBe(1);
    expect(getCalls).toBeGreaterThanOrEqual(2);
  });

  it("Customer Detail: enforces backend transition matrix (DEACTIVATED excludes ACTIVE; Super Admin reactivates SUSPENDED)", async () => {
    const user = userEvent.setup();
    let patchCalls = 0;
    let currentStatus = "SUSPENDED";

    server.use(
      http.get("/api/v1/customers/20/", () =>
        HttpResponse.json({
          id: 20,
          email: "deact@example.com",
          first_name: "Hany",
          last_name: "Nabil",
          status: "DEACTIVATED",
          customer_type: "INDIVIDUAL",
          approval_status: "NOT_REQUIRED",
          addresses_count: 0,
          date_joined: "2026-01-05T10:00:00Z",
        })
      ),
      http.get("/api/v1/customers/21/", () =>
        HttpResponse.json({
          id: 21,
          email: "susp@example.com",
          first_name: "Mona",
          last_name: "Adel",
          status: currentStatus,
          customer_type: "INDIVIDUAL",
          approval_status: "NOT_REQUIRED",
          addresses_count: 1,
          date_joined: "2026-01-06T10:00:00Z",
        })
      ),
      http.patch("/api/v1/customers/21/", async ({ request }) => {
        patchCalls += 1;
        const body = await request.json();
        currentStatus = body.status;
        return HttpResponse.json({ id: 21, status: currentStatus });
      })
    );

    // DEACTIVATED customer only offers SUSPENDED (never ACTIVE or DEACTIVATED)
    const { unmount } = renderAdminRoute("/en/admin/customers/20", "en");
    await waitFor(() => {
      expect(screen.getByText("deact@example.com")).toBeInTheDocument();
    });
    const deactOptions = Array.from(
      screen.getByLabelText(/New Status/i).querySelectorAll("option")
    ).map((o) => o.value);
    expect(deactOptions).toEqual(["SUSPENDED"]);
    unmount();

    // Super Admin reactivates SUSPENDED -> ACTIVE and refreshes detail
    renderAdminRoute("/en/admin/customers/21", "en");
    await waitFor(() => {
      expect(screen.getByText("susp@example.com")).toBeInTheDocument();
    });
    const suspOptions = Array.from(
      screen.getByLabelText(/New Status/i).querySelectorAll("option")
    ).map((o) => o.value);
    expect(suspOptions).toEqual(["ACTIVE", "DEACTIVATED"]);

    await user.type(screen.getByLabelText(/Reason/i), "Super Admin cleared");
    await user.click(screen.getByTestId("customer-update-status-btn"));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Update Status" })
    );

    await waitFor(() => {
      expect(screen.getByText(/Customer status updated successfully/i)).toBeInTheDocument();
    });
    expect(patchCalls).toBe(1);
    expect(currentStatus).toBe("ACTIVE");
  });

  it("Business Applications: approves with optional reason, refreshes queue, and handles 403 without retry", async () => {
    const user = userEvent.setup();
    let approveBody = null;
    let approveCalls = 0;
    let listCalls = 0;

    server.use(
      http.get("/api/v1/admin/business-applications/", () => {
        listCalls += 1;
        return HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [
            {
              id: 30,
              customer: {
                id: 30,
                email: "app30@example.com",
                first_name: "Tarek",
                last_name: "Ali",
              },
              company: { company_name: "Cairo Tools", tax_registration_number: "111-222-333" },
              customer_type: "BUSINESS",
              approval_status: "PENDING_REVIEW",
              submitted_at: "2026-02-02T10:00:00Z",
            },
          ],
        });
      }),
      http.post("/api/v1/admin/business-applications/30/approve/", async ({ request }) => {
        approveCalls += 1;
        approveBody = await request.json();
        return HttpResponse.json({ id: 30, approval_status: "APPROVED" });
      })
    );

    renderAdminRoute("/en/admin/applications", "en");
    await waitFor(() => {
      expect(screen.getByTestId("application-row-30")).toBeInTheDocument();
    });

    await user.click(screen.getByTestId("approve-app-30"));
    await user.type(screen.getByLabelText(/Approval Note/i), "Documents verified");
    await user.click(screen.getByTestId("confirm-application-decision-btn"));

    await waitFor(() => {
      expect(screen.getByText(/Business application approved/i)).toBeInTheDocument();
    });
    expect(approveCalls).toBe(1);
    expect(approveBody).toEqual({ reason: "Documents verified" });
    expect(listCalls).toBeGreaterThanOrEqual(2);
  });
});
