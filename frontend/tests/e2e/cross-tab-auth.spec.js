import { expect, test } from "@playwright/test";

const MOCK_ACCOUNT = {
  id: "u-e2e-1",
  email: "e2e-buyer@serco.eg",
  full_name: "E2E Customer",
  role: "CUSTOMER",
  must_change_password: false,
};

async function attachBroadcastSpy(context) {
  await context.addInitScript(() => {
    window.__capturedAuthEvents = [];
    if (typeof window.BroadcastChannel !== "undefined") {
      const ch = new window.BroadcastChannel("toolhub_auth");
      ch.onmessage = (event) => {
        const data = event.data || {};
        window.__capturedAuthEvents.push({
          type: data.type || null,
          keys: Object.keys(data),
          hasSecretField: Boolean(
            data.access || data.access_token || data.refresh || data.refresh_token || data.token
          ),
        });
      };
    }
  });
}

test.describe("WP-F02 FE-03: Real Browser Cross-Tab Authentication", () => {
  test("A. Cross-tab session-change notification syncs Tab B without broadcasting tokens", async ({
    context,
  }) => {
    await attachBroadcastSpy(context);

    let isSignedIn = false;
    await context.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/login/")) {
        isSignedIn = true;
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            access: "e2e-login-jwt",
            account: MOCK_ACCOUNT,
          }),
        });
      }
      if (url.endsWith("/auth/refresh/")) {
        if (!isSignedIn) {
          return route.fulfill({
            status: 401,
            contentType: "application/json",
            body: JSON.stringify({
              error: { code: "REFRESH_INVALID", message: "No session", details: {} },
            }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            access: "e2e-refreshed-jwt",
            access_expires_at: "2026-12-12T12:15:00Z",
            idle_expires_at: "2026-12-13T12:00:00Z",
            absolute_expires_at: "2026-12-19T12:00:00Z",
          }),
        });
      }
      if (url.endsWith("/auth/me/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(MOCK_ACCOUNT),
        });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    const pageA = await context.newPage();
    const pageB = await context.newPage();

    try {
      await pageB.goto("/en/");
      await expect(pageB.getByRole("link", { name: "Sign In" })).toBeVisible();

      await pageA.goto("/en/signin");
      await pageA.getByLabel(/Email Address/i).fill("e2e-buyer@serco.eg");
      await pageA.getByLabel(/^Password/i).fill("Password123!");
      await pageA.getByRole("button", { name: "Sign In" }).click();

      await expect(pageA.getByRole("button", { name: "Sign Out" })).toBeVisible();
      await expect(pageB.getByRole("button", { name: "Sign Out" })).toBeVisible();

      const tabBEvents = await pageB.evaluate(() => window.__capturedAuthEvents);
      expect(tabBEvents.some((e) => e.type === "SESSION_CHANGED")).toBe(true);
      expect(tabBEvents.every((e) => e.hasSecretField === false)).toBe(true);

      const storageKeys = await pageB.evaluate(() => [
        ...Object.keys(window.localStorage),
        ...Object.keys(window.sessionStorage),
      ]);
      expect(storageKeys.join(",")).not.toMatch(/token|jwt|refresh/i);
    } finally {
      await pageA.close();
      await pageB.close();
    }
  });

  test("B. Concurrent cross-tab refresh is serialized by Web Locks API", async ({ context }) => {
    let inFlight = 0;
    let maxConcurrent = 0;
    let refreshSeq = 0;

    await context.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/refresh/")) {
        inFlight += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        refreshSeq += 1;
        const seq = refreshSeq;
        await new Promise((r) => setTimeout(r, 120));
        inFlight -= 1;
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            access: `e2e-rotated-jwt-${seq}`,
            access_expires_at: "2026-12-12T12:15:00Z",
            idle_expires_at: "2026-12-13T12:00:00Z",
            absolute_expires_at: "2026-12-19T12:00:00Z",
          }),
        });
      }
      if (url.endsWith("/auth/me/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(MOCK_ACCOUNT),
        });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    const pageA = await context.newPage();
    const pageB = await context.newPage();

    try {
      await Promise.all([pageA.goto("/en/"), pageB.goto("/en/")]);
      await expect(pageA.getByRole("button", { name: "Sign Out" })).toBeVisible();
      await expect(pageB.getByRole("button", { name: "Sign Out" })).toBeVisible();

      expect(refreshSeq).toBeGreaterThanOrEqual(2);
      expect(maxConcurrent).toBe(1);
    } finally {
      await pageA.close();
      await pageB.close();
    }
  });

  test("C. Cross-tab logout clears Tab B via safe SESSION_CLEARED notification", async ({
    context,
  }) => {
    await attachBroadcastSpy(context);

    await context.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/refresh/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ access: "e2e-active-jwt" }),
        });
      }
      if (url.endsWith("/auth/me/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(MOCK_ACCOUNT),
        });
      }
      if (url.endsWith("/auth/logout/")) {
        return route.fulfill({ status: 204, body: "" });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    const pageA = await context.newPage();
    const pageB = await context.newPage();

    try {
      await pageA.goto("/en/");
      await pageB.goto("/en/");
      await expect(pageA.getByRole("button", { name: "Sign Out" })).toBeVisible();
      await expect(pageB.getByRole("button", { name: "Sign Out" })).toBeVisible();

      await pageA.getByRole("button", { name: "Sign Out" }).click();

      await expect(pageA.getByRole("link", { name: "Sign In" })).toBeVisible();
      await expect(pageB.getByRole("link", { name: "Sign In" })).toBeVisible();

      const tabBEvents = await pageB.evaluate(() => window.__capturedAuthEvents);
      expect(tabBEvents.some((e) => e.type === "SESSION_CLEARED")).toBe(true);
      expect(tabBEvents.every((e) => e.hasSecretField === false)).toBe(true);
    } finally {
      await pageA.close();
      await pageB.close();
    }
  });

  test("D. Revoked refresh session clears both tabs without infinite refresh loop", async ({
    context,
  }) => {
    await attachBroadcastSpy(context);

    let sessionRevoked = false;
    let revokedRefreshAttempts = 0;

    await context.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/refresh/")) {
        if (sessionRevoked) {
          revokedRefreshAttempts += 1;
          return route.fulfill({
            status: 401,
            contentType: "application/json",
            body: JSON.stringify({
              error: { code: "REFRESH_INVALID", message: "Refresh revoked", details: {} },
            }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ access: "e2e-initial-jwt" }),
        });
      }
      if (url.endsWith("/auth/me/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(MOCK_ACCOUNT),
        });
      }
      if (url.endsWith("/auth/sessions/")) {
        return route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "TOKEN_EXPIRED", message: "Expired", details: {} },
          }),
        });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    const pageA = await context.newPage();
    const pageB = await context.newPage();

    try {
      await pageA.goto("/en/");
      await pageB.goto("/en/");
      await expect(pageA.getByRole("button", { name: "Sign Out" })).toBeVisible();
      await expect(pageB.getByRole("button", { name: "Sign Out" })).toBeVisible();

      sessionRevoked = true;
      await pageA.getByRole("link", { name: "Security & Sessions" }).click();

      await expect(pageA.getByRole("link", { name: "Sign In" })).toBeVisible();
      await expect(pageB.getByRole("link", { name: "Sign In" })).toBeVisible();

      // Bounded refresh attempts — no infinite refresh loop.
      expect(revokedRefreshAttempts).toBe(1);

      const tabBEvents = await pageB.evaluate(() => window.__capturedAuthEvents);
      expect(tabBEvents.some((e) => e.type === "SESSION_CLEARED")).toBe(true);
      expect(tabBEvents.every((e) => e.hasSecretField === false)).toBe(true);
    } finally {
      await pageA.close();
      await pageB.close();
    }
  });
});
