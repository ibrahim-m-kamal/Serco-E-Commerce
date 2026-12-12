import { expect, test } from "@playwright/test";

const MOCK_ACCOUNT = {
  id: "u-fe04-1",
  email: "fallback-buyer@serco.eg",
  full_name: "Fallback Customer",
  role: "CUSTOMER",
  must_change_password: false,
};

async function stubWebLocksUnavailable(context) {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      get: () => undefined,
    });
  });
}

test.describe("WP-F02 FE-04: Browser Web Locks Fallback", () => {
  test("A. authenticates and refreshes cleanly in Chromium when navigator.locks is unavailable", async ({
    context,
  }) => {
    await stubWebLocksUnavailable(context);

    const pageErrors = [];
    await context.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/refresh/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ access: "e2e-fallback-jwt" }),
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

    const page = await context.newPage();
    page.on("pageerror", (err) => pageErrors.push(err.message));

    try {
      await page.goto("/en/");
      const locksType = await page.evaluate(() => typeof navigator.locks);
      expect(locksType).toBe("undefined");

      await expect(page.getByRole("button", { name: "Sign Out" })).toBeVisible();
      expect(pageErrors).toEqual([]);

      const storageKeys = await page.evaluate(() => [
        ...Object.keys(window.localStorage),
        ...Object.keys(window.sessionStorage),
      ]);
      expect(storageKeys.join(",")).not.toMatch(/token|jwt|refresh/i);
    } finally {
      await page.close();
    }
  });

  test("E. two tabs without Web Locks complete safely without promising cross-tab mutual exclusion", async ({
    context,
  }) => {
    await stubWebLocksUnavailable(context);

    let refreshCount = 0;
    await context.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/refresh/")) {
        refreshCount += 1;
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ access: `e2e-fallback-tab-jwt-${refreshCount}` }),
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

      // Each tab issued its own in-tab single-flight refresh; cross-tab mutual exclusion is not guaranteed without Web Locks.
      expect(refreshCount).toBe(2);
    } finally {
      await pageA.close();
      await pageB.close();
    }
  });
});
