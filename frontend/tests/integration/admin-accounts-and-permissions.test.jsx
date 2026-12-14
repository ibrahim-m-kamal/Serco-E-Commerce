import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { LocaleProvider } from "../../src/contexts/LocaleContext.jsx";
import AdminAccountsRoute from "../../src/route-modules/admin/accounts.jsx";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const BASE_ACCOUNTS = [
  {
    id: 1,
    email: "super@toolhub.eg",
    first_name: "Ibrahim",
    last_name: "Kamal",
    phone: "+201000000001",
    is_superuser: true,
    status: "ACTIVE",
    date_joined: "2026-01-01T09:00:00Z",
    last_login: "2026-02-01T12:00:00Z",
    permission_summary: { allow: [], deny: [] },
  },
  {
    id: 2,
    email: "ops@toolhub.eg",
    first_name: "Ahmed",
    last_name: "Ali",
    phone: null,
    is_superuser: false,
    status: "ACTIVE",
    date_joined: "2026-01-05T09:00:00Z",
    last_login: "2026-02-02T14:00:00Z",
    permission_summary: { allow: ["audit.read"], deny: ["refunds.process"] },
  },
  {
    id: 3,
    email: "pending@toolhub.eg",
    first_name: "Sara",
    last_name: "Nabil",
    phone: null,
    is_superuser: false,
    status: "PENDING_INVITATION",
    date_joined: "2026-02-03T10:00:00Z",
    last_login: null,
    permission_summary: { allow: [], deny: [] },
  },
];

function renderAccountsRoute(initialEntry = "/en/admin/accounts", locale = "en") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(
    [{ path: "/:lang/admin/accounts", element: <AdminAccountsRoute /> }],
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

describe("WP-F08 Stage 1 Phase 3: Admin Accounts & Permissions Governance UI", () => {
  it("API-076: lists admin accounts, filters by status and is_superuser, clears filters, and handles 403 without retry", async () => {
    const user = userEvent.setup();
    const seenParams = [];

    server.use(
      http.get("/api/v1/admin/accounts/", ({ request }) => {
        const params = Object.fromEntries(new URL(request.url).searchParams);
        seenParams.push(params);
        return HttpResponse.json({
          count: BASE_ACCOUNTS.length,
          next: null,
          previous: null,
          results: BASE_ACCOUNTS,
        });
      })
    );

    renderAccountsRoute("/en/admin/accounts", "en");

    await waitFor(() => {
      expect(screen.getByTestId("admin-account-row-2")).toBeInTheDocument();
    });

    // Resend button ONLY shown for PENDING_INVITATION (id=3)
    expect(screen.queryByTestId("resend-invite-btn-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("resend-invite-btn-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("resend-invite-btn-3")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Account Status/i), "PENDING_INVITATION");
    await waitFor(() => {
      expect(seenParams.some((p) => p.status === "PENDING_INVITATION")).toBe(true);
    });

    await user.selectOptions(screen.getByLabelText(/Admin Level/i), "true");
    await waitFor(() => {
      expect(seenParams.some((p) => p.is_superuser === "true")).toBe(true);
    });

    await user.click(screen.getByTestId("accounts-clear-filters"));
    await waitFor(() => {
      expect(screen.queryByTestId("accounts-clear-filters")).not.toBeInTheDocument();
    });

    // 403 Forbidden without retry
    let forbiddenCalls = 0;
    server.use(
      http.get("/api/v1/admin/accounts/", () => {
        forbiddenCalls += 1;
        return HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "Super Admin required." } },
          { status: 403 }
        );
      })
    );

    renderAccountsRoute("/en/admin/accounts", "en");
    await waitFor(() => {
      expect(screen.getByText(/Super Admin permission is required/i)).toBeInTheDocument();
    });
    expect(forbiddenCalls).toBe(1);
  });

  it("API-077 & R2 Resend: invites an admin without password/is_superuser and resends pending invitation", async () => {
    const user = userEvent.setup();
    let invitePayload = null;
    let resendCalls = 0;

    server.use(
      http.get("/api/v1/admin/accounts/", () =>
        HttpResponse.json({
          count: BASE_ACCOUNTS.length,
          next: null,
          previous: null,
          results: BASE_ACCOUNTS,
        })
      ),
      http.post("/api/v1/admin/accounts/", async ({ request }) => {
        invitePayload = await request.json();
        return HttpResponse.json(
          {
            id: 4,
            ...invitePayload,
            is_superuser: false,
            status: "PENDING_INVITATION",
          },
          { status: 201 }
        );
      }),
      http.post("/api/v1/admin/accounts/3/resend-invitation/", () => {
        resendCalls += 1;
        return HttpResponse.json({ id: 3, status: "PENDING_INVITATION" });
      })
    );

    renderAccountsRoute("/en/admin/accounts", "en");
    await waitFor(() => {
      expect(screen.getByTestId("invite-admin-btn")).toBeInTheDocument();
    });

    // Open invite modal & verify required validation
    await user.click(screen.getByTestId("invite-admin-btn"));
    await user.click(screen.getByTestId("invite-admin-submit"));
    expect(screen.getByTestId("invite-error-alert")).toBeInTheDocument();
    expect(invitePayload).toBeNull();

    // Fill form and submit
    await user.type(screen.getByLabelText(/Email Address/i), "newadmin@toolhub.eg");
    await user.type(screen.getByLabelText(/First Name/i), "Mona");
    await user.type(screen.getByLabelText(/Last Name/i), "Tarek");
    await user.click(screen.getByTestId("invite-admin-submit"));

    await waitFor(() => {
      expect(screen.getByTestId("accounts-success-alert")).toBeInTheDocument();
    });
    expect(invitePayload).toEqual({
      email: "newadmin@toolhub.eg",
      first_name: "Mona",
      last_name: "Tarek",
    });
    expect(invitePayload).not.toHaveProperty("password");
    expect(invitePayload).not.toHaveProperty("is_superuser");
    expect(invitePayload).not.toHaveProperty("role");

    // Resend invitation for pending account #3
    await user.click(screen.getByTestId("resend-invite-btn-3"));
    await user.click(screen.getByTestId("resend-invite-confirm"));

    await waitFor(() => {
      expect(resendCalls).toBe(1);
    });
  });

  it("API-078 & API-014: enforces required reason on status change, handles 409 self-target, and triggers 202 password reset", async () => {
    const user = userEvent.setup();
    let patchBody = null;
    let patchCalls = 0;
    let resetCalls = 0;

    server.use(
      http.get("/api/v1/admin/accounts/", () =>
        HttpResponse.json({
          count: BASE_ACCOUNTS.length,
          next: null,
          previous: null,
          results: BASE_ACCOUNTS,
        })
      ),
      http.patch("/api/v1/admin/accounts/1/", async ({ request }) => {
        patchCalls += 1;
        patchBody = await request.json();
        return HttpResponse.json(
          { error: { code: "SELF_TARGET_FORBIDDEN", message: "Cannot suspend your own account." } },
          { status: 409 }
        );
      }),
      http.post("/api/v1/auth/admin/2/password-reset/", () => {
        resetCalls += 1;
        return new HttpResponse(null, { status: 202 });
      })
    );

    renderAccountsRoute("/en/admin/accounts", "en");
    await waitFor(() => {
      expect(screen.getByTestId("suspend-admin-btn-1")).toBeInTheDocument();
    });

    // Suspend without reason is blocked client-side
    await user.click(screen.getByTestId("suspend-admin-btn-1"));
    await user.click(screen.getByTestId("admin-status-confirm"));
    expect(screen.getByText(/reason is required/i)).toBeInTheDocument();
    expect(patchCalls).toBe(0);

    // Provide reason -> 409 SELF_TARGET_FORBIDDEN displayed without false success
    await user.type(screen.getByLabelText(/Reason \(Required\)/i), "Security review");
    await user.click(screen.getByTestId("admin-status-confirm"));

    await waitFor(() => {
      expect(screen.getByTestId("accounts-error-alert")).toHaveTextContent(
        "Cannot suspend your own account."
      );
    });
    expect(patchBody).toEqual({ status: "SUSPENDED", reason: "Security review" });
    expect(patchCalls).toBe(1);

    // API-014 Assisted Password Reset -> 202 empty body
    await user.click(screen.getByTestId("reset-password-btn-2"));
    await user.click(screen.getByTestId("reset-password-confirm"));

    await waitFor(() => {
      expect(resetCalls).toBe(1);
      expect(screen.getByTestId("accounts-success-alert")).toHaveTextContent(
        /Password reset request accepted/i
      );
    });
  });

  it("API-079/080 & R4 ETag concurrency: handles 409 ACCOUNT_STATE_CONFLICT without auto-retry and allows explicit resubmission with new ETag", async () => {
    const user = userEvent.setup();
    let getPermCalls = 0;
    const putHeaders = [];
    const putBodies = [];

    server.use(
      http.get("/api/v1/admin/accounts/", () =>
        HttpResponse.json({
          count: BASE_ACCOUNTS.length,
          next: null,
          previous: null,
          results: BASE_ACCOUNTS,
        })
      ),
      http.get("/api/v1/admin/accounts/2/permissions/", () => {
        getPermCalls += 1;
        if (getPermCalls === 1) {
          return HttpResponse.json(
            {
              baseline: ["orders.manage", "refunds.process"],
              allow: ["audit.read"],
              deny: ["refunds.process"],
              effective: ["orders.manage", "audit.read"],
            },
            { headers: { ETag: '"etag-v1"' } }
          );
        }
        return HttpResponse.json(
          {
            baseline: ["orders.manage", "refunds.process"],
            allow: ["audit.read"],
            deny: [],
            effective: ["orders.manage", "refunds.process", "audit.read"],
          },
          { headers: { ETag: '"etag-v2"' } }
        );
      }),
      http.put("/api/v1/admin/accounts/2/permissions/", async ({ request }) => {
        const ifMatch = request.headers.get("if-match");
        const body = await request.json();
        putHeaders.push(ifMatch);
        putBodies.push(body);

        if (ifMatch === '"etag-v1"') {
          return HttpResponse.json(
            { error: { code: "ACCOUNT_STATE_CONFLICT", message: "Stale ETag." } },
            { status: 409 }
          );
        }

        return HttpResponse.json(
          {
            baseline: ["orders.manage", "refunds.process"],
            allow: ["audit.read"],
            deny: ["orders.manage"],
            effective: ["refunds.process", "audit.read"],
          },
          { headers: { ETag: '"etag-v3"' } }
        );
      })
    );

    renderAccountsRoute("/en/admin/accounts", "en");
    await waitFor(() => {
      expect(screen.getByTestId("manage-permissions-btn-2")).toBeInTheDocument();
    });

    await user.click(screen.getByTestId("manage-permissions-btn-2"));

    await waitFor(() => {
      expect(screen.getByTestId("permission-row-orders.manage")).toBeInTheDocument();
    });

    // Change orders.manage to DENY and click Save -> triggers 409 conflict
    const ordersRow = screen.getByTestId("permission-row-orders.manage");
    await user.selectOptions(within(ordersRow).getByRole("combobox"), "DENY");
    await user.click(screen.getByTestId("permissions-save-btn"));

    // Must NOT auto-retry PUT; must refetch latest matrix and show conflict alert
    await waitFor(() => {
      expect(screen.getByTestId("permissions-conflict-alert")).toBeInTheDocument();
    });
    expect(putHeaders).toEqual(['"etag-v1"']);
    expect(getPermCalls).toBe(2);

    // Explicitly re-apply DENY on orders.manage and click Save again -> sends etag-v2
    await user.selectOptions(within(ordersRow).getByRole("combobox"), "DENY");
    await user.click(screen.getByTestId("permissions-save-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("accounts-success-alert")).toHaveTextContent(
        /Admin permissions updated successfully/i
      );
    });
    expect(putHeaders).toEqual(['"etag-v1"', '"etag-v2"']);
    expect(putBodies[1].permissions).toEqual(
      expect.arrayContaining([
        { code: "audit.read", effect: "ALLOW" },
        { code: "orders.manage", effect: "DENY" },
      ])
    );
  });

  it("renders Arabic RTL localization cleanly", async () => {
    server.use(
      http.get("/api/v1/admin/accounts/", () =>
        HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [BASE_ACCOUNTS[0]],
        })
      )
    );

    renderAccountsRoute("/ar/admin/accounts", "ar");

    await waitFor(() => {
      expect(screen.getByText("حسابات المشرفين والصلاحيات")).toBeInTheDocument();
    });
    expect(screen.getByTestId("invite-admin-btn")).toHaveTextContent("دعوة مشرف");
  });

  it("Security & ETag Isolation: isolates ETags across accounts, blocks save when ETag is missing, and renders Super Admin permissions read-only", async () => {
    const user = userEvent.setup();
    const putCalls = [];

    const twoAdmins = [
      BASE_ACCOUNTS[0], // id=1 Super Admin
      BASE_ACCOUNTS[1], // id=2 Regular Admin A
      {
        ...BASE_ACCOUNTS[1],
        id: 4,
        email: "ops2@toolhub.eg",
        first_name: "Khaled",
        last_name: "Samir",
      }, // id=4 Regular Admin B
    ];

    server.use(
      http.get("/api/v1/admin/accounts/", () =>
        HttpResponse.json({ count: 3, next: null, previous: null, results: twoAdmins })
      ),
      http.get("/api/v1/admin/accounts/1/permissions/", () =>
        HttpResponse.json(
          { baseline: ["orders.manage"], allow: [], deny: [], effective: ["orders.manage"] },
          { headers: { ETag: '"etag-super"' } }
        )
      ),
      http.get("/api/v1/admin/accounts/2/permissions/", () =>
        HttpResponse.json(
          { baseline: ["orders.manage"], allow: [], deny: [], effective: ["orders.manage"] },
          { headers: { ETag: '"etag-admin-2"' } }
        )
      ),
      http.get("/api/v1/admin/accounts/4/permissions/", () =>
        HttpResponse.json(
          { baseline: ["orders.manage"], allow: [], deny: [], effective: ["orders.manage"] },
          { headers: { ETag: '"etag-admin-4"' } }
        )
      ),
      http.put("/api/v1/admin/accounts/:id/permissions/", async ({ params, request }) => {
        putCalls.push({
          id: params.id,
          ifMatch: request.headers.get("if-match"),
          body: await request.json(),
        });
        return HttpResponse.json(
          {
            baseline: ["orders.manage"],
            allow: ["audit.read"],
            deny: [],
            effective: ["orders.manage", "audit.read"],
          },
          { headers: { ETag: '"etag-admin-4-v2"' } }
        );
      })
    );

    renderAccountsRoute("/en/admin/accounts", "en");
    await waitFor(() => {
      expect(screen.getByTestId("manage-permissions-btn-1")).toBeInTheDocument();
    });

    // 1. Super Admin permissions are read-only (no Save button)
    await user.click(screen.getByTestId("manage-permissions-btn-1"));
    await waitFor(() => {
      expect(screen.getByTestId("permissions-superuser-notice")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("permissions-save-btn")).not.toBeInTheDocument();
    await user.click(
      within(screen.getByTestId("permissions-modal-body")).getByRole("button", { name: /^Close$/i })
    );

    // 2. Load Admin #2 (etag-admin-2), close, then load Admin #4 (etag-admin-4) and save -> must use etag-admin-4
    await user.click(screen.getByTestId("manage-permissions-btn-2"));
    await waitFor(() => {
      expect(screen.getByTestId("permissions-save-btn")).toBeEnabled();
    });
    await user.click(
      within(screen.getByTestId("permissions-modal-body")).getByRole("button", { name: /^Close$/i })
    );

    await user.click(screen.getByTestId("manage-permissions-btn-4"));
    await waitFor(() => {
      expect(screen.getByTestId("permissions-save-btn")).toBeEnabled();
    });
    const auditRow = screen.getByTestId("permission-row-audit.read");
    await user.selectOptions(within(auditRow).getByRole("combobox"), "ALLOW");
    await user.click(screen.getByTestId("permissions-save-btn"));

    await waitFor(() => {
      expect(putCalls).toHaveLength(1);
    });
    expect(putCalls[0]).toEqual({
      id: "4",
      ifMatch: '"etag-admin-4"',
      body: { permissions: [{ code: "audit.read", effect: "ALLOW" }] },
    });

    // 3. Missing ETag blocks save and shows alert
    server.use(
      http.get("/api/v1/admin/accounts/2/permissions/", () =>
        HttpResponse.json({
          baseline: ["orders.manage"],
          allow: [],
          deny: [],
          effective: ["orders.manage"],
        })
      )
    );
    await user.click(screen.getByTestId("manage-permissions-btn-2"));
    await waitFor(() => {
      expect(screen.getByTestId("permissions-etag-missing-alert")).toBeInTheDocument();
    });
    expect(screen.getByTestId("permissions-save-btn")).toBeDisabled();
  });

  it("Lifecycle & API-014 safety: hides Reset Password for SUSPENDED/PENDING_INVITATION, supports Reinstate, and shows error on API-014 403 without false success", async () => {
    const user = userEvent.setup();
    let patchBody = null;

    const mixedAccounts = [
      BASE_ACCOUNTS[1], // id=2 ACTIVE
      BASE_ACCOUNTS[2], // id=3 PENDING_INVITATION
      {
        ...BASE_ACCOUNTS[1],
        id: 5,
        email: "suspended@toolhub.eg",
        status: "SUSPENDED",
      },
    ];

    server.use(
      http.get("/api/v1/admin/accounts/", () =>
        HttpResponse.json({ count: 3, next: null, previous: null, results: mixedAccounts })
      ),
      http.patch("/api/v1/admin/accounts/5/", async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({ ...mixedAccounts[2], status: "ACTIVE" });
      }),
      http.post("/api/v1/auth/admin/2/password-reset/", () =>
        HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "Super Admin required." } },
          { status: 403 }
        )
      )
    );

    renderAccountsRoute("/en/admin/accounts", "en");
    await waitFor(() => {
      expect(screen.getByTestId("admin-account-row-5")).toBeInTheDocument();
    });

    // Reset Password button is shown ONLY for ACTIVE (id=2), NOT for PENDING_INVITATION (3) or SUSPENDED (5)
    expect(screen.getByTestId("reset-password-btn-2")).toBeInTheDocument();
    expect(screen.queryByTestId("reset-password-btn-3")).not.toBeInTheDocument();
    expect(screen.queryByTestId("reset-password-btn-5")).not.toBeInTheDocument();

    // Reinstate SUSPENDED account #5
    await user.click(screen.getByTestId("reinstate-admin-btn-5"));
    await user.type(screen.getByLabelText(/Reason \(Required\)/i), "Cleared after review");
    await user.click(screen.getByTestId("admin-status-confirm"));

    await waitFor(() => {
      expect(screen.getByTestId("accounts-success-alert")).toHaveTextContent(
        /Admin account reinstated/i
      );
    });
    expect(patchBody).toEqual({ status: "ACTIVE", reason: "Cleared after review" });

    // API-014 403 shows error alert without false success
    await user.click(screen.getByTestId("reset-password-btn-2"));
    await user.click(screen.getByTestId("reset-password-confirm"));

    await waitFor(() => {
      expect(screen.getByTestId("accounts-error-alert")).toHaveTextContent("Super Admin required.");
    });
    expect(screen.queryByTestId("accounts-success-alert")).not.toBeInTheDocument();
  });
});
