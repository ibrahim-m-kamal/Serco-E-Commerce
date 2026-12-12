import { expect, test } from "@playwright/test";

const IS_LIVE_BACKEND = process.env.E2E_LIVE_BACKEND === "1";

test.describe("WP-F02 FE-05: Live Django + PostgreSQL Auth Integration", () => {
  test.skip(!IS_LIVE_BACKEND, "Opt-in live backend test (set E2E_LIVE_BACKEND=1 to run)");

  test("register, reload session restore, list sessions, and logout against real Django", async ({
    context,
    page,
  }) => {
    const uniqueEmail = process.env.E2E_LIVE_EMAIL || `fe05-live-${Date.now()}@serco.test`;
    const uniquePassword = `LivePass!${Date.now()}Aa`;

    // 1. Register a unique customer through the real UI & Vite /api proxy -> Django.
    await page.goto("/en/register");

    const registerResponsePromise = page.waitForResponse(
      (res) => res.url().includes("/api/v1/auth/register/") && res.request().method() === "POST"
    );

    await page.getByLabel(/First Name/i).fill("Live");
    await page.getByLabel(/Last Name/i).fill("Tester");
    await page.getByLabel(/Email Address/i).fill(uniqueEmail);
    await page.getByLabel(/^Password/i).fill(uniquePassword);
    await page.getByRole("button", { name: "Create Account" }).click();

    const registerRes = await registerResponsePromise;
    expect(registerRes.status()).toBe(201);

    await expect(page.getByRole("button", { name: "Sign Out" })).toBeVisible();

    // Verify genuine HttpOnly th_refresh cookie from Django.
    const cookiesAfterRegister = await context.cookies();
    const refreshCookieBefore = cookiesAfterRegister.find((c) => c.name === "th_refresh");
    expect(refreshCookieBefore).toBeDefined();
    expect(refreshCookieBefore.httpOnly).toBe(true);
    expect(refreshCookieBefore.path).toBe("/api/v1/auth/");
    expect(refreshCookieBefore.sameSite).toBe("Lax");

    // Verify zero tokens in localStorage or sessionStorage.
    const storageKeys = await page.evaluate(() => [
      ...Object.keys(window.localStorage),
      ...Object.keys(window.sessionStorage),
    ]);
    expect(storageKeys.join(",")).not.toMatch(/token|jwt|refresh/i);

    // 2. Reload and verify real POST /auth/refresh/ + GET /auth/me/ restoration & cookie rotation.
    const refreshResponsePromise = page.waitForResponse(
      (res) => res.url().includes("/api/v1/auth/refresh/") && res.request().method() === "POST"
    );
    const meResponsePromise = page.waitForResponse(
      (res) => res.url().includes("/api/v1/auth/me/") && res.request().method() === "GET"
    );

    await page.reload();

    const refreshRes = await refreshResponsePromise;
    const meRes = await meResponsePromise;
    expect(refreshRes.status()).toBe(200);
    expect(meRes.status()).toBe(200);
    await expect(page.getByRole("button", { name: "Sign Out" })).toBeVisible();

    const cookiesAfterReload = await context.cookies();
    const refreshCookieAfter = cookiesAfterReload.find((c) => c.name === "th_refresh");
    expect(refreshCookieAfter).toBeDefined();
    expect(refreshCookieAfter.value).not.toBe(refreshCookieBefore.value);

    // 3. Navigate to Account Security and verify live GET /auth/sessions/ renders current session.
    const sessionsResponsePromise = page.waitForResponse(
      (res) => res.url().includes("/api/v1/auth/sessions/") && res.request().method() === "GET"
    );
    await page.getByRole("link", { name: "Security & Sessions" }).click();

    const sessionsRes = await sessionsResponsePromise;
    expect(sessionsRes.status()).toBe(200);
    await expect(page.getByText("Current device")).toBeVisible();

    // 4. Logout via UI and verify real POST /auth/logout/ + cookie cleared.
    const logoutResponsePromise = page.waitForResponse(
      (res) => res.url().includes("/api/v1/auth/logout/") && res.request().method() === "POST"
    );
    await page.getByRole("button", { name: "Sign Out", exact: true }).click();

    const logoutRes = await logoutResponsePromise;
    expect(logoutRes.status()).toBe(204);
    await expect(page.getByRole("link", { name: "Sign In" })).toBeVisible();

    const cookiesAfterLogout = await context.cookies();
    const refreshCookieFinal = cookiesAfterLogout.find((c) => c.name === "th_refresh");
    expect(!refreshCookieFinal || refreshCookieFinal.value === "").toBe(true);
  });
});
