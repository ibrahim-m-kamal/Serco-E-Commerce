import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ar } from "../../src/localization/ar.js";
import { en } from "../../src/localization/en.js";
import routes from "../../src/routes.js";
import {
  adminAccountsQueryKeys,
  createAdminInvitation,
  fetchAdminAccounts,
  invalidateAdminAccountsCache,
  resendAdminInvitation,
  triggerAdminPasswordReset,
  updateAdminAccountStatus,
} from "../../src/services/adminAccountsService.js";
import {
  adminAuditLogQueryKeys,
  fetchAdminAuditLog,
} from "../../src/services/adminAuditLogService.js";
import {
  adminBusinessApplicationsQueryKeys,
  approveAdminBusinessApplication,
  fetchAdminBusinessApplications,
  invalidateAdminBusinessApplicationsCache,
  rejectAdminBusinessApplication,
} from "../../src/services/adminBusinessApplicationsService.js";
import {
  adminCustomersQueryKeys,
  fetchAdminCustomerDetail,
  fetchAdminCustomers,
  invalidateAdminCustomersCache,
  updateAdminCustomerStatus,
} from "../../src/services/adminCustomersService.js";
import {
  adminStoreSettingsQueryKeys,
  fetchAdminStoreSettings,
  invalidateAdminStoreSettingsCache,
  updateAdminStoreSettings,
} from "../../src/services/adminStoreSettingsService.js";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe("WP-F08 Stage 1 Phase 1: Admin Governance Foundation Services, Query Keys, Routes & Localization", () => {
  it("Customers API-070..072: list with filters/pagination, detail, status update, and query keys", async () => {
    let listParams = null;
    let patchBody = null;

    server.use(
      http.get("/api/v1/customers/", ({ request }) => {
        listParams = Object.fromEntries(new URL(request.url).searchParams);
        return HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [{ id: 12, status: "ACTIVE", customer_type: "BUSINESS" }],
        });
      }),
      http.get("/api/v1/customers/12/", () =>
        HttpResponse.json({ id: 12, status: "ACTIVE", addresses_count: 2 })
      ),
      http.patch("/api/v1/customers/12/", async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({ id: 12, status: patchBody.status });
      })
    );

    const list = await fetchAdminCustomers({
      status: "ACTIVE",
      customerType: "BUSINESS",
      search: "Nile",
      page: 2,
      pageSize: 25,
    });
    expect(listParams).toEqual({
      status: "ACTIVE",
      customer_type: "BUSINESS",
      search: "Nile",
      page: "2",
      page_size: "25",
    });
    expect(list.count).toBe(1);

    const detail = await fetchAdminCustomerDetail(12);
    expect(detail.addresses_count).toBe(2);

    const updated = await updateAdminCustomerStatus(12, {
      status: "SUSPENDED",
      reason: "Chargeback risk",
    });
    expect(patchBody).toEqual({ status: "SUSPENDED", reason: "Chargeback risk" });
    expect(updated.status).toBe("SUSPENDED");

    expect(adminCustomersQueryKeys.list({ status: "ACTIVE" })).not.toEqual(
      adminCustomersQueryKeys.list({ status: "SUSPENDED" })
    );
    expect(adminCustomersQueryKeys.detail(12)).not.toEqual(adminCustomersQueryKeys.detail(13));
  });

  it("Business Applications API-073..075: queue, approve, reject, 409 conflict, and 403 no-retry", async () => {
    let approveBody = null;
    let rejectBody = null;
    let forbiddenCalls = 0;

    server.use(
      http.get("/api/v1/admin/business-applications/", () =>
        HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [{ id: 7, approval_status: "PENDING_REVIEW" }],
        })
      ),
      http.post("/api/v1/admin/business-applications/7/approve/", async ({ request }) => {
        approveBody = await request.json();
        return HttpResponse.json({ id: 7, approval_status: "APPROVED" });
      }),
      http.post("/api/v1/admin/business-applications/8/reject/", async ({ request }) => {
        rejectBody = await request.json();
        return HttpResponse.json({ id: 8, approval_status: "REJECTED" });
      }),
      http.post("/api/v1/admin/business-applications/9/approve/", () =>
        HttpResponse.json(
          { error: { code: "APPLICATION_STATE_CONFLICT", message: "Already decided." } },
          { status: 409 }
        )
      ),
      http.post("/api/v1/admin/business-applications/10/approve/", () => {
        forbiddenCalls += 1;
        return HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "Forbidden." } },
          { status: 403 }
        );
      })
    );

    const queue = await fetchAdminBusinessApplications({ approvalStatus: "PENDING_REVIEW" });
    expect(queue.results).toHaveLength(1);

    await approveAdminBusinessApplication(7, { reason: "Verified tax card" });
    expect(approveBody).toEqual({ reason: "Verified tax card" });

    await rejectAdminBusinessApplication(8, { reason: "Missing CR" });
    expect(rejectBody).toEqual({ reason: "Missing CR" });

    await expect(approveAdminBusinessApplication(9)).rejects.toMatchObject({
      status: 409,
      code: "APPLICATION_STATE_CONFLICT",
    });

    await expect(approveAdminBusinessApplication(10)).rejects.toMatchObject({
      status: 403,
      code: "PERMISSION_DENIED",
    });
    expect(forbiddenCalls).toBe(1);

    expect(
      adminBusinessApplicationsQueryKeys.list({ approvalStatus: "PENDING_REVIEW" })
    ).not.toEqual(adminBusinessApplicationsQueryKeys.list({ approvalStatus: "APPROVED" }));
  });

  it("Admin Accounts API-014 & API-076..078 + R2: list, invite, resend, status update, assisted password reset", async () => {
    let listParams = null;
    let statusBody = null;
    let resetCalled = false;

    server.use(
      http.get("/api/v1/admin/accounts/", ({ request }) => {
        listParams = Object.fromEntries(new URL(request.url).searchParams);
        return HttpResponse.json({ count: 1, next: null, previous: null, results: [{ id: 5 }] });
      }),
      http.post("/api/v1/admin/accounts/", () =>
        HttpResponse.json({ id: 6, status: "PENDING_INVITATION" }, { status: 201 })
      ),
      http.post("/api/v1/admin/accounts/6/resend-invitation/", () =>
        HttpResponse.json({ id: 6, status: "PENDING_INVITATION" })
      ),
      http.patch("/api/v1/admin/accounts/5/", async ({ request }) => {
        statusBody = await request.json();
        return HttpResponse.json({ id: 5, status: statusBody.status });
      }),
      http.post("/api/v1/auth/admin/5/password-reset/", () => {
        resetCalled = true;
        return new HttpResponse(null, { status: 202 });
      })
    );

    await fetchAdminAccounts({ status: "ACTIVE", isSuperuser: false });
    expect(listParams).toEqual({ status: "ACTIVE", is_superuser: "false" });

    const invited = await createAdminInvitation({
      email: "op@serco.test",
      first_name: "Op",
      last_name: "User",
    });
    expect(invited.status).toBe("PENDING_INVITATION");

    const resent = await resendAdminInvitation(6);
    expect(resent.id).toBe(6);

    const suspended = await updateAdminAccountStatus(5, { status: "SUSPENDED", reason: "Leave" });
    expect(statusBody).toEqual({ status: "SUSPENDED", reason: "Leave" });
    expect(suspended.status).toBe("SUSPENDED");

    await triggerAdminPasswordReset(5);
    expect(resetCalled).toBe(true);

    expect(adminAccountsQueryKeys.detail(5)).not.toEqual(adminAccountsQueryKeys.detail(6));
  });

  it("Audit Logs API-081: optional filters, no implicit 90-day default, cursor preserved, 403 no-retry", async () => {
    const seenParams = [];
    let forbiddenCalls = 0;

    server.use(
      http.get("/api/v1/admin/audit-log/", ({ request }) => {
        const params = Object.fromEntries(new URL(request.url).searchParams);
        seenParams.push(params);
        if (params.action === "FORBIDDEN_TEST") {
          forbiddenCalls += 1;
          return HttpResponse.json(
            { error: { code: "PERMISSION_DENIED", message: "audit.read required." } },
            { status: 403 }
          );
        }
        return HttpResponse.json({
          next: "http://localhost/api/v1/admin/audit-log/?cursor=c2",
          previous: null,
          results: [{ id: 100, action: "ADMIN_INVITATION_CREATED" }],
        });
      })
    );

    // Unfiltered call sends NO created_after or created_before (no 90-day default)
    const res1 = await fetchAdminAuditLog();
    expect(seenParams[0]).toEqual({});
    expect(res1.next).toContain("cursor=c2");

    // Cursor + optional filters preserved
    await fetchAdminAuditLog({
      actor: 4,
      outcome: "SUCCESS",
      cursor: "c2",
      createdAfter: "2024-01-01T00:00:00Z",
    });
    expect(seenParams[1]).toEqual({
      actor: "4",
      outcome: "SUCCESS",
      cursor: "c2",
      created_after: "2024-01-01T00:00:00Z",
    });

    await expect(fetchAdminAuditLog({ action: "FORBIDDEN_TEST" })).rejects.toMatchObject({
      status: 403,
      code: "PERMISSION_DENIED",
    });
    expect(forbiddenCalls).toBe(1);

    expect(adminAuditLogQueryKeys.list({ cursor: "c1" })).not.toEqual(
      adminAuditLogQueryKeys.list({ cursor: "c2" })
    );
  });

  it("Store Settings API-082..083: GET & PATCH preserve decimal strings and seller object", async () => {
    let patchBody = null;

    server.use(
      http.get("/api/v1/admin/settings/", () =>
        HttpResponse.json({
          vat_rate: "0.1400",
          shipping_fee: "50.00",
          currency: "USD",
          default_language_code: "ar",
          reservation_window_hours: 24,
          seller: { legal_name: "ToolHub LLC" },
        })
      ),
      http.patch("/api/v1/admin/settings/", async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({ ...patchBody });
      })
    );

    const current = await fetchAdminStoreSettings();
    expect(current.currency).toBe("USD");

    await updateAdminStoreSettings({
      vat_rate: "0.1500",
      shipping_fee: "75.50",
      default_language_code: "en",
      reservation_window_hours: 48,
      seller: { legal_name: "ToolHub Industrial" },
    });
    expect(patchBody).toEqual({
      vat_rate: "0.1500",
      shipping_fee: "75.50",
      default_language_code: "en",
      reservation_window_hours: 48,
      seller: { legal_name: "ToolHub Industrial" },
    });

    expect(adminStoreSettingsQueryKeys.singleton()).toEqual(["admin", "settings", "singleton"]);
  });

  it("Routes & Localization: registers all 6 WP-F08 admin routes and symmetric EN/AR nav keys", () => {
    const langRoute = routes.find((r) => r.path === ":lang");
    const adminRoute = langRoute.children.find((r) => r.path === "admin");
    const adminPaths = adminRoute.children.map((r) => r.path);

    for (const expected of [
      "customers",
      "customers/:profileId",
      "applications",
      "accounts",
      "audit-log",
      "settings",
    ]) {
      expect(adminPaths).toContain(expected);
    }
    expect(adminPaths.indexOf("customers")).toBeLessThan(
      adminPaths.indexOf("customers/:profileId")
    );
    expect(adminPaths.indexOf("settings")).toBeLessThan(adminPaths.indexOf("*"));

    // EN/AR symmetry for admin.nav and admin.governancePlaceholder
    expect(Object.keys(en.admin.nav).sort()).toEqual(Object.keys(ar.admin.nav).sort());
    expect(Object.keys(en.admin.governancePlaceholder).sort()).toEqual(
      Object.keys(ar.admin.governancePlaceholder).sort()
    );
  });

  it("Regression: API-014 202 empty body & errors, historical >90d audit range, partial seller patch, and cache invalidation", async () => {
    let auditParams = null;
    let partialSellerBody = null;

    server.use(
      http.post(
        "/api/v1/auth/admin/5/password-reset/",
        () => new HttpResponse(null, { status: 202 })
      ),
      http.post("/api/v1/auth/admin/999/password-reset/", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "Admin not found." } },
          { status: 404 }
        )
      ),
      http.get("/api/v1/admin/audit-log/", ({ request }) => {
        auditParams = Object.fromEntries(new URL(request.url).searchParams);
        return HttpResponse.json({ next: null, previous: null, results: [] });
      }),
      http.patch("/api/v1/admin/settings/", async ({ request }) => {
        partialSellerBody = await request.json();
        return HttpResponse.json(partialSellerBody);
      })
    );

    // API-014 empty-body 202 resolves cleanly; 404 propagates
    const resetRes = await triggerAdminPasswordReset(5);
    expect(resetRes).toBe("");
    await expect(triggerAdminPasswordReset(999)).rejects.toMatchObject({
      status: 404,
      code: "NOT_FOUND",
    });

    // Historical >90-day range is sent unmodified (no 90-day cap)
    await fetchAdminAuditLog({
      createdAfter: "2024-01-01T00:00:00Z",
      createdBefore: "2025-12-31T23:59:59Z",
    });
    expect(auditParams).toEqual({
      created_after: "2024-01-01T00:00:00Z",
      created_before: "2025-12-31T23:59:59Z",
    });

    // Partial nested seller update preserves only provided fields
    await updateAdminStoreSettings({ seller: { phone: "+201000000999" } });
    expect(partialSellerBody).toEqual({ seller: { phone: "+201000000999" } });

    // Client-side guards reject missing required reasons / invalid IDs
    expect(() => updateAdminCustomerStatus(12, { status: "SUSPENDED", reason: "  " })).toThrow();
    expect(() => rejectAdminBusinessApplication(8, { reason: "" })).toThrow();
    expect(() => updateAdminAccountStatus(5, { status: "SUSPENDED", reason: "" })).toThrow();

    // Cache invalidation helpers target exact query keys
    const invalidateQueries = vi.fn().mockResolvedValue(undefined);
    const qc = { invalidateQueries };
    await invalidateAdminCustomersCache(qc, 12);
    await invalidateAdminBusinessApplicationsCache(qc);
    await invalidateAdminAccountsCache(qc, 5);
    await invalidateAdminStoreSettingsCache(qc);

    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: adminCustomersQueryKeys.all });
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: adminCustomersQueryKeys.detail(12),
    });
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: adminBusinessApplicationsQueryKeys.all,
    });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: adminAccountsQueryKeys.all });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: adminAccountsQueryKeys.detail(5) });
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: adminStoreSettingsQueryKeys.all });
  });
});
