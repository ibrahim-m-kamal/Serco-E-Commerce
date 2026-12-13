import { expect, test } from "@playwright/test";

const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="100%" height="100%" fill="#e9ecef"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#212529" font-size="18">ToolHub</text></svg>`;

const CATEGORIES_EN = {
  count: 2,
  next: null,
  previous: null,
  results: [
    { id: 1, name: "Sockets & Ratchets", description: "Industrial socket sets", is_active: true },
    { id: 2, name: "Torque Wrenches", description: "Precision torque tools", is_active: true },
  ],
};

const CATEGORIES_AR = {
  count: 2,
  next: null,
  previous: null,
  results: [
    { id: 1, name: "اللقم والمفاتيح", description: "أطقم لقم صناعية", is_active: true },
    { id: 2, name: "مفاتيح العزم", description: "أدوات عزم دقيقة", is_active: true },
  ],
};

function makeProductSocket(lang, { authenticated = false } = {}) {
  const base = {
    id: 101,
    sku: "HAZET-900/20",
    name: lang === "ar" ? "لقمة هازت 20 مم" : "HAZET 1/2 Inch Socket",
    short_description: lang === "ar" ? "لقمة صلب كروم فاناديوم" : "Chrome-vanadium steel socket",
    description:
      lang === "ar"
        ? "مواصفات صناعية كاملة للقمة هازت 900/20."
        : "Full industrial specification for HAZET 900/20 socket.",
    category: { id: 1, name: lang === "ar" ? "اللقم والمفاتيح" : "Sockets & Ratchets" },
    primary_image: {
      id: 1,
      url: "http://127.0.0.1:8000/media/products/hazet-900-20.svg",
      alt_text: "HAZET Socket Primary",
      is_primary: true,
      display_order: 0,
    },
    images: [
      {
        id: 1,
        url: "http://127.0.0.1:8000/media/products/hazet-900-20.svg",
        alt_text: "HAZET Socket Primary",
        is_primary: true,
        display_order: 0,
      },
      {
        id: 2,
        url: "http://127.0.0.1:8000/media/products/hazet-900-20-side.svg",
        alt_text: "HAZET Socket Side",
        is_primary: false,
        display_order: 1,
      },
    ],
    availability: "IN_STOCK",
  };
  if (authenticated) {
    return { ...base, price: "1450.00", currency: "EGP", available_quantity: 12 };
  }
  return base;
}

function makeProductWrench(lang, { authenticated = false } = {}) {
  const base = {
    id: 102,
    sku: "HAZET-5122-3CT",
    name: lang === "ar" ? "مفتاح عزم هازت" : "HAZET Torque Wrench",
    short_description: lang === "ar" ? "مفتاح عزم 40-200 نيوتن" : "40-200 Nm torque wrench",
    description:
      lang === "ar" ? "مفتاح عزم دقيق للاستخدام الصناعي." : "Precision industrial torque wrench.",
    category: { id: 2, name: lang === "ar" ? "مفاتيح العزم" : "Torque Wrenches" },
    primary_image: {
      id: 3,
      url: "http://127.0.0.1:8000/media/products/hazet-wrench.svg",
      alt_text: "HAZET Torque Wrench",
      is_primary: true,
      display_order: 0,
    },
    images: [
      {
        id: 3,
        url: "http://127.0.0.1:8000/media/products/hazet-wrench.svg",
        alt_text: "HAZET Torque Wrench",
        is_primary: true,
        display_order: 0,
      },
    ],
    availability: "OUT_OF_STOCK",
  };
  if (authenticated) {
    return { ...base, price: "6200.00", currency: "EGP", available_quantity: 0 };
  }
  return base;
}

async function setupStorefrontMocks(page, { authenticated = false, mode = "normal" } = {}) {
  const seenProductQueries = [];

  await page.route("**/media/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: SAMPLE_SVG,
    })
  );

  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;
    const lang = url.searchParams.get("lang") || req.headers()["accept-language"] || "en";

    if (pathname.endsWith("/auth/refresh/")) {
      if (authenticated) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            access: "e2e-customer-jwt",
            access_expires_at: "2026-12-13T12:15:00Z",
            idle_expires_at: "2026-12-14T12:00:00Z",
            absolute_expires_at: "2026-12-20T12:00:00Z",
          }),
        });
      }
      return route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "REFRESH_INVALID", message: "No active session", details: {} },
        }),
      });
    }

    if (pathname.endsWith("/auth/me/")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "u-e2e-1",
          email: "buyer@serco.eg",
          full_name: "Serco Buyer",
          role: "CUSTOMER",
          must_change_password: false,
        }),
      });
    }

    if (pathname.endsWith("/categories/")) {
      if (mode === "error") {
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "INTERNAL_ERROR", message: "Categories service error", details: {} },
          }),
        });
      }
      if (mode === "empty") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ count: 0, next: null, previous: null, results: [] }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(lang === "ar" ? CATEGORIES_AR : CATEGORIES_EN),
      });
    }

    if (pathname.endsWith("/products/")) {
      const params = Object.fromEntries(url.searchParams.entries());
      seenProductQueries.push(params);

      if (mode === "error") {
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "INTERNAL_ERROR", message: "Products service error", details: {} },
          }),
        });
      }
      if (mode === "empty") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ next: null, previous: null, results: [] }),
        });
      }

      const hasAuth = authenticated && Boolean(req.headers()["authorization"]);
      const socket = makeProductSocket(lang, { authenticated: hasAuth });
      const wrench = makeProductWrench(lang, { authenticated: hasAuth });

      if (params.cursor === "cursor-page-2") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            next: null,
            previous: "http://127.0.0.1:8000/api/v1/products/?cursor=cursor-page-1",
            results: [wrench],
          }),
        });
      }
      if (params.category === "2") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ next: null, previous: null, results: [wrench] }),
        });
      }
      if (params.search === "HAZET") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ next: null, previous: null, results: [socket] }),
        });
      }

      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          next: "http://127.0.0.1:8000/api/v1/products/?cursor=cursor-page-2",
          previous: null,
          results: [socket],
        }),
      });
    }

    if (pathname.includes("/products/HAZET-900/20/")) {
      const hasAuth = authenticated && Boolean(req.headers()["authorization"]);
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(makeProductSocket(lang, { authenticated: hasAuth })),
      });
    }

    if (pathname.includes("/products/MISSING-SKU/")) {
      return route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "NOT_FOUND", message: "Product not found.", details: {} },
        }),
      });
    }

    return route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found", details: {} } }),
    });
  });

  return { seenProductQueries };
}

test.describe("WP-F03-4: Public Storefront & Product Catalog E2E", () => {
  test("1. Root redirects to /ar/ RTL, switches to /en/ LTR, and navigates from homepage to category and product detail", async ({
    page,
  }) => {
    await setupStorefrontMocks(page);

    await page.goto("/");
    await expect(page).toHaveURL(/\/ar\/$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByTestId("home-categories-grid")).toContainText("اللقم والمفاتيح");
    await expect(page.getByTestId("product-grid")).toContainText("لقمة هازت 20 مم");

    // Switch to English LTR
    await page.getByTestId("locale-switcher").click();
    await expect(page).toHaveURL(/\/en\/$/);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.getByTestId("home-categories-grid")).toContainText("Torque Wrenches");

    // Category navigation from homepage
    await page.getByTestId("home-categories-grid").getByText("Torque Wrenches").click();
    await expect(page).toHaveURL(/\/en\/products\?category=2/);
    await expect(page.getByTestId("product-grid")).toContainText("HAZET Torque Wrench");

    // Return home and navigate to slash-SKU product details
    await page.goto("/en/");
    await page.getByTestId("product-grid").getByText("HAZET 1/2 Inch Socket").click();
    await expect(page).toHaveURL(/\/en\/products\/HAZET-900\/20$/);
    await expect(page.getByTestId("product-sku")).toContainText("HAZET-900/20");
    await expect(page.getByTestId("guest-price-notice")).toBeVisible();
    await expect(page.getByTestId("price-display")).toHaveCount(0);
    await expect(page.getByTestId("product-available-qty")).toHaveCount(0);
  });

  test("2. Catalog search validation, valid search, category filter, sorting, cursor pagination, and locale switch preserving query params", async ({
    page,
  }) => {
    const { seenProductQueries } = await setupStorefrontMocks(page);

    await page.goto("/en/products");
    await expect(page.getByTestId("product-grid")).toContainText("HAZET 1/2 Inch Socket");

    // Cursor pagination Next -> Previous
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page).toHaveURL(/cursor=cursor-page-2/);
    await expect(page.getByTestId("product-grid")).toContainText("HAZET Torque Wrench");

    await page.getByRole("button", { name: "Previous" }).click();
    await expect(page).toHaveURL(/cursor=cursor-page-1/);
    await expect(page.getByTestId("product-grid")).toContainText("HAZET 1/2 Inch Socket");

    // Invalid short search (<3 chars) shows validation hint and does not send search
    const beforeCount = seenProductQueries.length;
    await page.getByLabel("Search").fill("ab");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.getByText("Please enter at least 3 characters to search.")).toBeVisible();
    expect(seenProductQueries.length).toBe(beforeCount);

    // Valid search submits and clears cursor
    await page.getByLabel("Search").fill("HAZET");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/search=HAZET/);
    await expect(page).not.toHaveURL(/cursor=/);

    // Category filter and sorting
    await page.getByLabel("Category").selectOption("2");
    await expect(page).toHaveURL(/category=2/);
    await page.getByLabel("Sort by").selectOption("-created_at");
    await expect(page).toHaveURL(/ordering=-created_at/);

    // Locale switch preserves catalog query parameters
    await page.getByTestId("locale-switcher").click();
    await expect(page).toHaveURL(/\/ar\/products\?.*category=2/);
    await expect(page).toHaveURL(/ordering=-created_at/);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  });

  test("3. Product details missing SKU 404 and authenticated price/inventory visibility", async ({
    page,
  }) => {
    await setupStorefrontMocks(page, { authenticated: false });
    await page.goto("/en/products/MISSING-SKU");
    await expect(page.getByTestId("product-not-found")).toBeVisible();
    await expect(page.getByText("Product not found.")).toBeVisible();

    // Authenticated customer sees price and available_quantity
    await page.unrouteAll();
    await setupStorefrontMocks(page, { authenticated: true });
    await page.goto("/en/products/HAZET-900/20");
    await expect(page.getByTestId("price-display")).toBeVisible();
    await expect(page.getByTestId("product-available-qty")).toContainText("12");
  });

  test("4. Empty and error states render cleanly on storefront routes", async ({ page }) => {
    await setupStorefrontMocks(page, { mode: "empty" });
    await page.goto("/en/products");
    await expect(page.getByText("No products match your current filters.")).toBeVisible();

    await page.unrouteAll();
    await setupStorefrontMocks(page, { mode: "error" });
    await page.goto("/en/products");
    await expect(page.getByRole("alert")).toContainText("Products service error");
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  test("5. Responsive desktop & mobile layout has zero horizontal overflow, valid images, and no console errors", async ({
    page,
  }) => {
    const consoleErrors = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => consoleErrors.push(String(err)));

    await setupStorefrontMocks(page);

    const viewports = [
      { name: "desktop", width: 1280, height: 800 },
      { name: "mobile", width: 375, height: 812 },
    ];
    const urls = ["/ar/", "/en/", "/ar/products", "/en/products", "/en/products/HAZET-900/20"];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const url of urls) {
        await page.goto(url);
        await page.waitForLoadState("networkidle");

        const hasOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth + 1
        );
        expect(hasOverflow, `Horizontal overflow on ${url} at ${vp.name}`).toBe(false);

        const brokenImages = await page.evaluate(() =>
          Array.from(document.querySelectorAll("img"))
            .filter((img) => img.offsetParent !== null && (!img.complete || img.naturalWidth === 0))
            .map((img) => img.src)
        );
        expect(brokenImages, `Broken images on ${url} at ${vp.name}`).toEqual([]);
      }
    }

    // Filter out expected 401 refresh console noise (only fail on unexpected page/runtime errors)
    const criticalErrors = consoleErrors.filter(
      (msg) => !msg.includes("401") && !msg.includes("status of 401")
    );
    expect(criticalErrors).toEqual([]);
  });
});
