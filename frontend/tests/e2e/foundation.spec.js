import { expect, test } from "@playwright/test";

test("root redirects to /ar/ with RTL, switches to /en/ with LTR, and returns 404 on unknown route", async ({
  page,
}) => {
  await page.route("**/api/v1/auth/refresh/", async (route) => {
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: "REFRESH_INVALID", message: "No active session", details: {} },
      }),
    });
  });

  await page.goto("/");
  await expect(page).toHaveURL(/\/ar\/$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

  await page.getByTestId("locale-switcher").click();
  await expect(page).toHaveURL(/\/en\/$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

  const res404 = await page.goto("/en/does-not-exist");
  expect(res404.status()).toBe(404);
});
