import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  fetchAdminPermissions,
  isPermissionConcurrencyConflict,
  isValidStrongEtag,
  replaceAdminPermissions,
  submitAdminPermissionsWithConcurrencyHandling,
} from "../../src/services/adminPermissionsService.js";
import apiClient from "../../src/services/apiClient.js";
import { clearAccessToken, setAccessToken } from "../../src/services/tokenStore.js";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  clearAccessToken();
});
afterAll(() => server.close());

describe("WP-F08 R4: Admin Permissions ETag & Concurrency (API-079 / API-080)", () => {
  it("API-079: uses shared apiClient, attaches auth token, parses JSON, and captures strong ETag", async () => {
    setAccessToken("test-access-token-1");
    let receivedAuth = null;

    server.use(
      http.get("/api/v1/admin/accounts/42/permissions/", ({ request }) => {
        receivedAuth = request.headers.get("authorization");
        return HttpResponse.json(
          {
            baseline: ["orders.manage"],
            allow: ["audit.read"],
            deny: [],
            effective: ["orders.manage", "audit.read"],
          },
          {
            headers: {
              ETag: '"sha256-etag-account-42"',
            },
          }
        );
      })
    );

    const result = await fetchAdminPermissions(42);

    expect(receivedAuth).toBe("Bearer test-access-token-1");
    expect(result).toEqual({
      accountId: 42,
      permissions: {
        baseline: ["orders.manage"],
        allow: ["audit.read"],
        deny: [],
        effective: ["orders.manage", "audit.read"],
      },
      etag: '"sha256-etag-account-42"',
      hasValidEtag: true,
    });
  });

  it("API-079: concurrent requests for different accounts never cross-contaminate captured ETags", async () => {
    server.use(
      http.get("/api/v1/admin/accounts/10/permissions/", async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
        return HttpResponse.json(
          { baseline: [], allow: ["audit.read"], deny: [], effective: ["audit.read"] },
          { headers: { ETag: '"etag-acc-10"' } }
        );
      }),
      http.get("/api/v1/admin/accounts/20/permissions/", () =>
        HttpResponse.json(
          { baseline: [], allow: ["orders.manage"], deny: [], effective: ["orders.manage"] },
          { headers: { ETag: '"etag-acc-20"' } }
        )
      )
    );

    const [res10, res20] = await Promise.all([
      fetchAdminPermissions(10),
      fetchAdminPermissions(20),
    ]);

    expect(res10.accountId).toBe(10);
    expect(res10.etag).toBe('"etag-acc-10"');
    expect(res10.permissions.allow).toEqual(["audit.read"]);

    expect(res20.accountId).toBe(20);
    expect(res20.etag).toBe('"etag-acc-20"');
    expect(res20.permissions.allow).toEqual(["orders.manage"]);
  });

  it("API-079: missing or malformed/weak ETag returns hasValidEtag=false and blocks unsafe PUT", async () => {
    let putCalled = false;

    server.use(
      http.get("/api/v1/admin/accounts/7/permissions/", () =>
        HttpResponse.json({ baseline: [], allow: [], deny: [], effective: [] })
      ),
      http.get("/api/v1/admin/accounts/8/permissions/", () =>
        HttpResponse.json(
          { baseline: [], allow: [], deny: [], effective: [] },
          { headers: { ETag: 'W/"weak-etag"' } }
        )
      ),
      http.put("/api/v1/admin/accounts/:id/permissions/", () => {
        putCalled = true;
        return HttpResponse.json({});
      })
    );

    const missing = await fetchAdminPermissions(7);
    expect(missing.etag).toBeNull();
    expect(missing.hasValidEtag).toBe(false);

    const weak = await fetchAdminPermissions(8);
    expect(weak.etag).toBeNull();
    expect(weak.hasValidEtag).toBe(false);
    expect(isValidStrongEtag('W/"weak-etag"')).toBe(false);
    expect(isValidStrongEtag("unquoted-etag")).toBe(false);
    expect(isValidStrongEtag('"valid-strong-etag"')).toBe(true);

    await expect(
      replaceAdminPermissions(7, {
        permissions: [{ code: "audit.read", effect: "ALLOW" }],
        etag: missing.etag,
      })
    ).rejects.toMatchObject({ code: "ETAG_REQUIRED" });

    expect(putCalled).toBe(false);
  });

  it("API-080: sends exact If-Match header and payload, rejects cross-account ETag, and updates authoritative ETag", async () => {
    let receivedIfMatch = null;
    let receivedBody = null;

    server.use(
      http.put("/api/v1/admin/accounts/42/permissions/", async ({ request }) => {
        receivedIfMatch = request.headers.get("if-match");
        receivedBody = await request.json();
        return HttpResponse.json(
          {
            baseline: ["orders.manage"],
            allow: ["audit.read"],
            deny: ["orders.manage"],
            effective: ["audit.read"],
          },
          { headers: { ETag: '"sha256-etag-v2"' } }
        );
      })
    );

    await expect(
      replaceAdminPermissions(42, {
        permissions: [{ code: "audit.read", effect: "ALLOW" }],
        etag: '"sha256-etag-v1"',
        expectedAccountId: 99,
      })
    ).rejects.toMatchObject({ code: "ETAG_ACCOUNT_MISMATCH" });

    const updated = await replaceAdminPermissions(42, {
      permissions: [
        { code: "audit.read", effect: "ALLOW" },
        { code: "orders.manage", effect: "DENY" },
      ],
      etag: '"sha256-etag-v1"',
      expectedAccountId: 42,
    });

    expect(receivedIfMatch).toBe('"sha256-etag-v1"');
    expect(receivedBody).toEqual({
      permissions: [
        { code: "audit.read", effect: "ALLOW" },
        { code: "orders.manage", effect: "DENY" },
      ],
    });
    expect(updated.etag).toBe('"sha256-etag-v2"');
    expect(updated.refetched).toBe(false);
  });

  it("API-080: refetches API-079 after successful PUT if PUT response omits ETag", async () => {
    let getCalls = 0;

    server.use(
      http.put("/api/v1/admin/accounts/42/permissions/", () =>
        HttpResponse.json({
          baseline: [],
          allow: ["audit.read"],
          deny: [],
          effective: ["audit.read"],
        })
      ),
      http.get("/api/v1/admin/accounts/42/permissions/", () => {
        getCalls += 1;
        return HttpResponse.json(
          { baseline: [], allow: ["audit.read"], deny: [], effective: ["audit.read"] },
          { headers: { ETag: '"sha256-refetched-etag"' } }
        );
      })
    );

    const updated = await replaceAdminPermissions(42, {
      permissions: [{ code: "audit.read", effect: "ALLOW" }],
      etag: '"sha256-old-etag"',
    });

    expect(getCalls).toBe(1);
    expect(updated.etag).toBe('"sha256-refetched-etag"');
    expect(updated.refetched).toBe(true);
  });

  it("Concurrency: 409 ACCOUNT_STATE_CONFLICT never retries stale PUT, refetches latest matrix + ETag, and allows explicit resubmission", async () => {
    let putCalls = 0;
    let getCalls = 0;
    const putIfMatches = [];

    server.use(
      http.put("/api/v1/admin/accounts/42/permissions/", ({ request }) => {
        putCalls += 1;
        const ifMatch = request.headers.get("if-match");
        putIfMatches.push(ifMatch);

        if (ifMatch === '"stale-etag-v1"') {
          return HttpResponse.json(
            {
              error: {
                code: "ACCOUNT_STATE_CONFLICT",
                message: "Permissions were modified by another administrator.",
              },
            },
            { status: 409 }
          );
        }

        return HttpResponse.json(
          {
            baseline: [],
            allow: ["audit.read", "orders.manage"],
            deny: [],
            effective: ["audit.read", "orders.manage"],
          },
          { headers: { ETag: '"fresh-etag-v3"' } }
        );
      }),
      http.get("/api/v1/admin/accounts/42/permissions/", () => {
        getCalls += 1;
        return HttpResponse.json(
          {
            baseline: [],
            allow: ["orders.manage"],
            deny: [],
            effective: ["orders.manage"],
          },
          { headers: { ETag: '"latest-etag-v2"' } }
        );
      })
    );

    const outcome = await submitAdminPermissionsWithConcurrencyHandling(42, {
      permissions: [{ code: "audit.read", effect: "ALLOW" }],
      etag: '"stale-etag-v1"',
      expectedAccountId: 42,
    });

    // Stale PUT must NEVER be retried automatically
    expect(putCalls).toBe(1);
    expect(getCalls).toBe(1);
    expect(outcome.status).toBe("conflict");
    expect(outcome.conflict).toBe(true);
    expect(outcome.requiresExplicitResubmission).toBe(true);
    expect(isPermissionConcurrencyConflict(outcome.error)).toBe(true);
    expect(outcome.latest.etag).toBe('"latest-etag-v2"');
    expect(outcome.latest.permissions.allow).toEqual(["orders.manage"]);

    // Explicit user-initiated resubmission with the latest ETag succeeds
    const resubmit = await submitAdminPermissionsWithConcurrencyHandling(42, {
      permissions: [
        { code: "orders.manage", effect: "ALLOW" },
        { code: "audit.read", effect: "ALLOW" },
      ],
      etag: outcome.latest.etag,
      expectedAccountId: 42,
    });

    expect(putCalls).toBe(2);
    expect(putIfMatches).toEqual(['"stale-etag-v1"', '"latest-etag-v2"']);
    expect(resubmit.status).toBe("saved");
    expect(resubmit.result.etag).toBe('"fresh-etag-v3"');
  });

  it("Concurrency: failed refetch after 409 returns conflict_refresh_failed without falsely reporting success", async () => {
    let putCalls = 0;

    server.use(
      http.put("/api/v1/admin/accounts/42/permissions/", () => {
        putCalls += 1;
        return HttpResponse.json(
          { error: { code: "ACCOUNT_STATE_CONFLICT", message: "Stale ETag." } },
          { status: 409 }
        );
      }),
      http.get("/api/v1/admin/accounts/42/permissions/", () =>
        HttpResponse.json(
          { error: { code: "INTERNAL_ERROR", message: "Backend unavailable." } },
          { status: 500 }
        )
      )
    );

    const outcome = await submitAdminPermissionsWithConcurrencyHandling(42, {
      permissions: [{ code: "audit.read", effect: "ALLOW" }],
      etag: '"stale-etag"',
    });

    expect(putCalls).toBe(1);
    expect(outcome.status).toBe("conflict_refresh_failed");
    expect(outcome.conflict).toBe(true);
    expect(outcome.requiresExplicitResubmission).toBe(true);
    expect(outcome.latest).toBeNull();
    expect(outcome.error.code).toBe("ACCOUNT_STATE_CONFLICT");
    expect(outcome.refreshError.status).toBe(500);
  });

  it("Auth & shared client: 401 TOKEN_EXPIRED refreshes and replays with ETag capture; 403 does not retry; unrelated calls keep unwrapped data", async () => {
    setAccessToken("expired-token");
    let permGetCalls = 0;
    let refreshCalls = 0;
    let forbiddenCalls = 0;

    server.use(
      http.get("/api/v1/admin/accounts/42/permissions/", ({ request }) => {
        permGetCalls += 1;
        if (request.headers.get("authorization") === "Bearer expired-token") {
          return HttpResponse.json(
            { error: { code: "TOKEN_EXPIRED", message: "Access token expired." } },
            { status: 401 }
          );
        }
        return HttpResponse.json(
          { baseline: [], allow: ["audit.read"], deny: [], effective: ["audit.read"] },
          { headers: { ETag: '"etag-after-refresh"' } }
        );
      }),
      http.post("/api/v1/auth/refresh/", () => {
        refreshCalls += 1;
        return HttpResponse.json({ access: "fresh-token" });
      }),
      http.put("/api/v1/admin/accounts/42/permissions/", () => {
        forbiddenCalls += 1;
        return HttpResponse.json(
          { error: { code: "PERMISSION_DENIED", message: "Super Admin required." } },
          { status: 403 }
        );
      }),
      http.get("/api/v1/unrelated-endpoint/", () => HttpResponse.json({ ok: true, count: 3 }))
    );

    // 401 TOKEN_EXPIRED -> single-flight refresh -> replay succeeds and captures ETag
    const fetched = await fetchAdminPermissions(42);
    expect(refreshCalls).toBe(1);
    expect(permGetCalls).toBe(2);
    expect(fetched.etag).toBe('"etag-after-refresh"');

    // 403 does NOT trigger retry loops
    await expect(
      submitAdminPermissionsWithConcurrencyHandling(42, {
        permissions: [{ code: "audit.read", effect: "ALLOW" }],
        etag: fetched.etag,
      })
    ).rejects.toMatchObject({ status: 403, code: "PERMISSION_DENIED" });
    expect(forbiddenCalls).toBe(1);

    // Unrelated apiClient calls still receive unwrapped response.data
    const unrelated = await apiClient.get("/unrelated-endpoint/");
    expect(unrelated).toEqual({ ok: true, count: 3 });
  });
});
