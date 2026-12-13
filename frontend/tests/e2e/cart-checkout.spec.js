import { expect, test } from "@playwright/test";

const PRODUCT = {
  id: 101,
  sku: "HAZET-900/20",
  name: "HAZET 1/2 Inch Socket",
  short_description: "Chrome-vanadium steel socket",
  description: "Industrial specification.",
  category: { id: 1, name: "Sockets & Ratchets" },
  availability: "IN_STOCK",
  primary_image: null,
  images: [],
};

const CUSTOMER = {
  id: 42,
  email: "buyer@serco.eg",
  full_name: "Serco Buyer",
  role: "CUSTOMER",
  must_change_password: false,
};

const SERVER_CART = {
  id: 1,
  currency: "EGP",
  item_count: 2,
  subtotal: "200.00",
  vat_rate: "0.1400",
  vat_amount: "28.00",
  shipping_fee: "50.00",
  total: "278.00",
  lines: [
    {
      id: 11,
      product_id: 101,
      sku: "HAZET-900/20",
      name: "HAZET 1/2 Inch Socket",
      unit_price: "100.00",
      quantity: 2,
      line_total: "200.00",
    },
  ],
};

test.describe("WP-F04: Guest Cart, Merge & Checkout E2E", () => {
  test("guest adds on ProductDetail, persists across reload, merges on sign-in, and completes checkout", async ({
    page,
  }) => {
    let loggedIn = false;
    let merged = false;

    await page.route("**/api/v1/**", async (route) => {
      const url = route.request().url();
      const method = route.request().method();

      if (url.endsWith("/auth/refresh/")) {
        if (!loggedIn) {
          return route.fulfill({
            status: 401,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "REFRESH_INVALID", message: "No session", details: {} } }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ access: "e2e-cust-jwt" }),
        });
      }
      if (url.endsWith("/auth/me/")) {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(CUSTOMER) });
      }
      if (url.endsWith("/auth/login/")) {
        loggedIn = true;
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ access: "e2e-cust-jwt", account: CUSTOMER }),
        });
      }
      if (url.includes("/products/HAZET-900/20/")) {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(PRODUCT) });
      }
      if (url.endsWith("/cart/merge/") && method === "POST") {
        merged = true;
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ cart: SERVER_CART, dropped: [], capped: [] }),
        });
      }
      if (url.endsWith("/cart/") && method === "GET") {
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(SERVER_CART) });
      }
      if (url.endsWith("/me/addresses/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            results: [
              {
                id: 5,
                label: "Office",
                recipient_name: "Serco Buyer",
                phone: "+201111111111",
                line1: "10 Nile St",
                city: "Cairo",
                governorate: "Cairo",
                country: "Egypt",
                is_default: true,
              },
            ],
          }),
        });
      }
      if (url.endsWith("/orders/") && method === "POST") {
        const body = route.request().postDataJSON();
        expect(body.address_id).toBe(5);
        expect(body.delivery).toBeUndefined();
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            order_number: "TH-ORD-2026-000555",
            status: "PENDING_REVIEW",
            payment_status: "UNPAID",
            currency: "EGP",
            total: "278.00",
          }),
        });
      }
      return route.fulfill({ status: 404, body: "{}" });
    });

    await page.goto("/en/products/HAZET-900/20");
    await expect(page.getByTestId("add-to-cart-button")).toBeVisible();
    await page.getByTestId("product-detail-qty").fill("2");
    await page.getByTestId("add-to-cart-button").click();
    await expect(page.getByTestId("nav-cart-count")).toHaveText("2");

    // Reload persists guest cart
    await page.reload();
    await expect(page.getByTestId("nav-cart-count")).toHaveText("2");

    // Navigate to cart -> Sign in to Checkout
    await page.getByTestId("nav-cart-link").click();
    await expect(page.getByTestId("cart-page")).toBeVisible();
    await page.getByTestId("cart-signin-checkout").click();
    await expect(page).toHaveURL(/\/en\/signin$/);

    await page.getByLabel(/Email Address/i).fill("buyer@serco.eg");
    await page.getByLabel(/^Password/i).fill("StrongPass123!");
    await page.getByRole("button", { name: "Sign In" }).click();

    await expect(page).toHaveURL(/\/en\/$/);
    await expect(page.getByTestId("nav-cart-count")).toHaveText("2");
    expect(merged).toBe(true);

    await page.getByTestId("nav-cart-link").click();
    await expect(page.getByTestId("cart-page")).toBeVisible();
    await page.getByTestId("proceed-to-checkout").click();
    await expect(page).toHaveURL(/\/en\/checkout$/);
    await expect(page.getByTestId("checkout-page")).toBeVisible();

    await page.getByTestId("place-order-button").click();
    await expect(page.getByTestId("order-confirmation")).toBeVisible();
    await expect(page.getByTestId("confirmed-order-number")).toHaveText("TH-ORD-2026-000555");
  });
});
