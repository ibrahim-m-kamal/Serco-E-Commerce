import { expect, test } from "@playwright/test";

const CUSTOMER_ACCOUNT = {
  id: "u-fe06-1",
  email: "customer@serco.eg",
  full_name: "Serco Customer",
  role: "CUSTOMER",
  must_change_password: false,
};

const ADMIN_MUST_CHANGE_ACCOUNT = {
  id: "a-fe06-1",
  email: "admin@serco.eg",
  full_name: "Serco Admin",
  role: "ADMIN",
  must_change_password: true,
};

test.describe("WP-F02 FE-06: Frontend Authentication E2E Journeys", () => {
  test("1. Protected route redirects to signin, shows invalid credentials error, and authenticates on valid login", async ({
    page,
  }) => {
    let loginAttempts = 0;

    await page.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/refresh/")) {
        return route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "REFRESH_INVALID", message: "No active session", details: {} },
          }),
        });
      }
      if (url.endsWith("/auth/login/")) {
        loginAttempts += 1;
        const body = route.request().postDataJSON();
        expect(route.request().headers()["x-requested-with"]).toBe("XMLHttpRequest");
        if (body.password === "WrongPass!") {
          return route.fulfill({
            status: 401,
            contentType: "application/json",
            body: JSON.stringify({
              error: {
                code: "INVALID_CREDENTIALS",
                message: "Invalid email or password.",
                details: {},
              },
            }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            access: "fe06-login-jwt",
            account: CUSTOMER_ACCOUNT,
          }),
        });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/en/account/security");
    await expect(page.getByRole("heading", { name: "Account Security & Sessions" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Sign In" })).toBeVisible();
    await page.getByRole("link", { name: "Sign In" }).click();
    await expect(page).toHaveURL(/\/en\/signin$/);

    await page.getByLabel(/Email Address/i).fill("customer@serco.eg");
    await page.getByLabel(/^Password/i).fill("WrongPass!");
    await page.getByRole("button", { name: "Sign In" }).click();

    await expect(page.getByRole("alert")).toContainText("Invalid email or password.");

    await page.getByLabel(/^Password/i).fill("ValidPass123!");
    await page.getByRole("button", { name: "Sign In" }).click();

    await expect(page).toHaveURL(/\/en\/$/);
    await expect(page.getByRole("button", { name: "Sign Out", exact: true })).toBeVisible();
    expect(loginAttempts).toBe(2);
  });

  test("2. Mandatory password change enforces account security screen, clears auth, and redirects to signin", async ({
    page,
  }) => {
    let capturedChangePayload = null;
    let capturedAuthHeader = null;

    await page.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/refresh/")) {
        return route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "REFRESH_INVALID", message: "No session", details: {} },
          }),
        });
      }
      if (url.endsWith("/auth/login/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            access: "fe06-temp-admin-jwt",
            account: ADMIN_MUST_CHANGE_ACCOUNT,
          }),
        });
      }
      if (url.endsWith("/auth/password/change/")) {
        capturedChangePayload = route.request().postDataJSON();
        capturedAuthHeader = route.request().headers().authorization;
        return route.fulfill({ status: 204, body: "" });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/en/signin");
    await page.getByLabel(/Email Address/i).fill("admin@serco.eg");
    await page.getByLabel(/^Password/i).fill("TempPass123!");
    await page.getByRole("button", { name: "Sign In" }).click();

    await expect(page).toHaveURL(/\/en\/account\/security$/);
    await expect(
      page.getByText("You must change your temporary password before accessing other pages.")
    ).toBeVisible();
    await expect(page.getByText("Active Sessions")).toHaveCount(0);

    await page.getByLabel(/Current Password/i).fill("TempPass123!");
    await page.getByLabel(/New Password/i).fill("NewStrongPass123!");
    await page.getByRole("button", { name: "Change Password" }).click();

    await expect(page.getByRole("link", { name: "Sign In" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Account Security & Sessions" })).toHaveCount(0);
    expect(capturedChangePayload).toEqual({
      current_password: "TempPass123!",
      new_password: "NewStrongPass123!",
    });
    expect(capturedAuthHeader).toBe("Bearer fe06-temp-admin-jwt");
  });

  test("3. Expired access token refreshes once and replays sessions request with refreshed Bearer token", async ({
    page,
  }) => {
    let refreshCount = 0;
    let sessionsAttempts = 0;

    await page.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/refresh/")) {
        refreshCount += 1;
        expect(route.request().headers()["x-requested-with"]).toBe("XMLHttpRequest");
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            access: refreshCount === 1 ? "fe06-expired-jwt" : "fe06-refreshed-jwt",
          }),
        });
      }
      if (url.endsWith("/auth/me/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(CUSTOMER_ACCOUNT),
        });
      }
      if (url.endsWith("/auth/sessions/")) {
        sessionsAttempts += 1;
        const auth = route.request().headers().authorization;
        if (auth === "Bearer fe06-refreshed-jwt") {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify([
              {
                id: 77,
                device_label: "Refreshed Browser Session",
                is_current: true,
                last_used_at: "2026-12-12T05:00:00Z",
              },
            ]),
          });
        }
        return route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "TOKEN_EXPIRED", message: "Access token expired", details: {} },
          }),
        });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/en/account/security");
    await expect(page.getByText("Refreshed Browser Session")).toBeVisible();
    expect(sessionsAttempts).toBe(2);
    expect(refreshCount).toBe(2); // 1 startup restore + 1 replay refresh
  });

  test("4. Logout All Devices calls POST /auth/logout-all/ with Bearer header and clears auth", async ({
    page,
  }) => {
    let logoutAllCalled = false;
    let logoutAllAuth = null;

    await page.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/refresh/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ access: "fe06-active-jwt" }),
        });
      }
      if (url.endsWith("/auth/me/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(CUSTOMER_ACCOUNT),
        });
      }
      if (url.endsWith("/auth/sessions/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([
            {
              id: 1,
              device_label: "Desktop Chrome",
              is_current: true,
              last_used_at: "2026-12-12T05:00:00Z",
            },
          ]),
        });
      }
      if (url.endsWith("/auth/logout-all/")) {
        logoutAllCalled = true;
        expect(route.request().method()).toBe("POST");
        logoutAllAuth = route.request().headers().authorization;
        return route.fulfill({ status: 204, body: "" });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/en/account/security");
    await expect(page.getByText("Desktop Chrome")).toBeVisible();

    await page.getByRole("button", { name: "Sign Out of All Devices" }).click();

    await expect(page.getByRole("link", { name: "Sign In" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Account Security & Sessions" })).toHaveCount(0);
    expect(logoutAllCalled).toBe(true);
    expect(logoutAllAuth).toBe("Bearer fe06-active-jwt");
  });

  test("5. Account closure handles 409 OBLIGATIONS_PENDING, preserves auth, and retries to /en/ home", async ({
    page,
  }) => {
    let closeAttempts = 0;

    await page.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/refresh/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ access: "fe06-close-jwt" }),
        });
      }
      if (url.endsWith("/auth/me/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(CUSTOMER_ACCOUNT),
        });
      }
      if (url.endsWith("/auth/sessions/")) {
        return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
      }
      if (url.endsWith("/me/close/")) {
        closeAttempts += 1;
        expect(route.request().postDataJSON()).toEqual({ current_password: "MyPassword123!" });
        if (closeAttempts === 1) {
          return route.fulfill({
            status: 409,
            contentType: "application/json",
            body: JSON.stringify({
              error: {
                code: "OBLIGATIONS_PENDING",
                message: "Outstanding obligations prevent account closure.",
                details: { pending_orders: 1, unpaid_invoices: 1 },
              },
            }),
          });
        }
        return route.fulfill({ status: 204, body: "" });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/en/account/security");
    await expect(page.getByRole("heading", { name: "Close Account" })).toBeVisible();

    await page.locator("#sec-close-pw").fill("MyPassword123!");
    await page
      .locator("#main-content")
      .getByRole("button", { name: "Confirm Account Closure" })
      .click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirm Account Closure" }).click();

    await expect(page.getByRole("alert")).toContainText(
      "Outstanding obligations prevent account closure."
    );
    await expect(page.getByRole("alert")).toContainText('"pending_orders": 1');
    await expect(page.getByRole("button", { name: "Sign Out", exact: true })).toBeVisible();

    // Retry after obligations resolved -> 204 -> clears auth and leaves Account Security.
    await page
      .locator("#main-content")
      .getByRole("button", { name: "Confirm Account Closure" })
      .click();
    await page.getByRole("dialog").getByRole("button", { name: "Confirm Account Closure" }).click();

    await expect(page.getByRole("link", { name: "Sign In" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Close Account" })).toHaveCount(0);
    expect(closeAttempts).toBe(2);
  });

  test("6. Password recovery submits neutral forgot-password request and confirms reset token", async ({
    page,
  }) => {
    let forgotPayload = null;
    let resetPayload = null;

    await page.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/refresh/")) {
        return route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "REFRESH_INVALID", message: "No session" } }),
        });
      }
      if (url.endsWith("/auth/password/reset/")) {
        forgotPayload = route.request().postDataJSON();
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ detail: "Neutral response" }),
        });
      }
      if (url.endsWith("/auth/password/reset/confirm/")) {
        resetPayload = route.request().postDataJSON();
        return route.fulfill({ status: 204, body: "" });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/en/forgot-password");
    await page.getByLabel(/Email Address/i).fill("recover@serco.eg");
    await page.getByRole("button", { name: "Forgot Password" }).click();

    await expect(page.getByRole("status")).toContainText(
      "If an account exists for that email address, a password reset link has been sent."
    );
    expect(forgotPayload).toEqual({ email: "recover@serco.eg" });

    await page.goto("/en/reset-password/mock-reset-token-99");
    await page.getByLabel(/New Password/i).fill("RecoveredPass123!");
    await page.getByLabel(/Confirm Password/i).fill("RecoveredPass123!");
    await page.getByRole("button", { name: "Reset Password" }).click();

    await expect(page.getByRole("status")).toContainText("Your password has been reset.");
    expect(resetPayload).toEqual({
      token: "mock-reset-token-99",
      new_password: "RecoveredPass123!",
    });
  });

  test("7. Email change confirmation submits POST /auth/email/change/confirm/ with token and shows success", async ({
    page,
  }) => {
    let confirmPayload = null;

    await page.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/refresh/")) {
        return route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "REFRESH_INVALID", message: "No session" } }),
        });
      }
      if (url.endsWith("/auth/email/change/confirm/")) {
        confirmPayload = route.request().postDataJSON();
        return route.fulfill({ status: 204, body: "" });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/en/confirm-email-change/mock-email-token-42");

    await expect(page.getByRole("status")).toContainText(
      "Email address updated and all sessions revoked. Please sign in again."
    );
    expect(confirmPayload).toEqual({ token: "mock-email-token-42" });
  });

  test("8. Account reactivation completes two-step confirm:false then confirm:true with token", async ({
    page,
  }) => {
    const payloads = [];

    await page.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/refresh/")) {
        return route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "REFRESH_INVALID", message: "No session" } }),
        });
      }
      if (url.endsWith("/auth/reactivate/")) {
        payloads.push(route.request().postDataJSON());
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ detail: "ok" }),
        });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/en/reactivate");
    await page.getByLabel(/Email Address/i).fill("closed@serco.eg");
    await page.getByLabel(/^Password/i).fill("ClosedPass123!");
    await page.getByRole("button", { name: "Send Reactivation Token" }).click();

    await page.getByLabel(/Verification Token/i).fill("react-tok-777");
    await page.getByRole("button", { name: "Confirm Reactivation" }).click();

    await expect(page.getByRole("status")).toContainText(
      "Your account has been reactivated. You can now sign in."
    );
    expect(payloads).toEqual([
      { email: "closed@serco.eg", password: "ClosedPass123!", confirm: false },
      {
        email: "closed@serco.eg",
        password: "ClosedPass123!",
        confirm: true,
        token: "react-tok-777",
      },
    ]);
  });

  test("9. Arabic RTL /ar/signin renders dir=rtl, Arabic labels, and localized Arabic validation errors", async ({
    page,
  }) => {
    await page.route("**/api/v1/**", async (route) => {
      if (route.request().url().endsWith("/auth/refresh/")) {
        return route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "REFRESH_INVALID", message: "No session" } }),
        });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/ar/signin");
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { name: "تسجيل الدخول" })).toBeVisible();
    await expect(page.getByLabel(/البريد الإلكتروني/i)).toBeVisible();
    await expect(page.getByLabel(/كلمة المرور/i)).toBeVisible();

    await page.getByRole("button", { name: "تسجيل الدخول" }).click();

    await expect(page.getByText("يرجى إدخال بريد إلكتروني صحيح.")).toBeVisible();
    await expect(page.getByText("كلمة المرور مطلوبة.")).toBeVisible();
  });
});
