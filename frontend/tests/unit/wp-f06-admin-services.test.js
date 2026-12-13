import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { ar } from "../../src/localization/ar.js";
import { en } from "../../src/localization/en.js";
import { setApiClientLocale } from "../../src/services/apiClient.js";
import {
  adminCatalogQueryKeys,
  createCategory,
  createProduct,
  deleteProductImage,
  encodeSkuPath,
  fetchAdminCategories,
  fetchAdminProductBySku,
  fetchAdminProducts,
  fetchCategoryBilingual,
  MAX_PRODUCT_IMAGE_BYTES,
  NEW_PRODUCT_CURRENCY,
  updateCategory,
  updateProduct,
  updateProductImage,
  uploadProductImage,
  validateProductImageFile,
} from "../../src/services/adminCatalogService.js";
import {
  adminDashboardQueryKeys,
  fetchAdminDashboardSummary,
} from "../../src/services/adminDashboardService.js";
import {
  adjustInventory,
  adminInventoryQueryKeys,
  fetchAdminInventory,
  fetchInventoryBySku,
  fetchStockMovements,
  MAX_ADJUSTMENT_REASON_LENGTH,
  MOVEMENT_TYPES,
} from "../../src/services/adminInventoryService.js";
import { clearAccessToken, setAccessToken } from "../../src/services/tokenStore.js";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  clearAccessToken();
  setApiClientLocale("ar");
});
afterAll(() => server.close());

function collectKeyPaths(obj, prefix = "") {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return collectKeyPaths(value, path);
    }
    return [path];
  });
}

describe("WP-F06: Admin Dashboard Service (API-069)", () => {
  it("fetches admin dashboard summary and exposes stable query keys", async () => {
    setAccessToken("admin-jwt");
    let capturedAuth = null;

    server.use(
      http.get("/api/v1/admin/dashboard/summary/", ({ request }) => {
        capturedAuth = request.headers.get("authorization");
        return HttpResponse.json({
          pending_orders: 4,
          pending_quotations: 2,
          low_stock_products: 3,
          unpaid_confirmed_orders: 1,
          revenue_current_month: {
            currency: "USD",
            gross_paid: "12500.00",
            refunded: "500.00",
            net: "12000.00",
          },
        });
      })
    );

    const data = await fetchAdminDashboardSummary();
    expect(capturedAuth).toBe("Bearer admin-jwt");
    expect(data.pending_orders).toBe(4);
    expect(data.revenue_current_month.net).toBe("12000.00");
    expect(adminDashboardQueryKeys.summary()).toEqual(["admin", "dashboard", "summary"]);
  });
});

describe("WP-F06: Admin Catalog Service — Categories (API-027..030)", () => {
  it("lists categories with page pagination and is_active filter", async () => {
    let capturedParams = null;

    server.use(
      http.get("/api/v1/categories/", ({ request }) => {
        const url = new URL(request.url);
        capturedParams = Object.fromEntries(url.searchParams.entries());
        return HttpResponse.json({
          count: 2,
          next: "http://127.0.0.1:8000/api/v1/categories/?page=2",
          previous: null,
          results: [{ id: 1, name: "Hand Tools", description: "Pro tools", is_active: true }],
        });
      })
    );

    const res = await fetchAdminCategories({ isActive: true, page: 1, pageSize: 20, lang: "en" });
    expect(capturedParams).toEqual({
      is_active: "true",
      page: "1",
      page_size: "20",
      lang: "en",
    });
    expect(res.count).toBe(2);
    expect(res.results).toHaveLength(1);
  });

  it("fetches Arabic and English category representations in parallel (Decision 4) and handles partial failures", async () => {
    const requestedLangs = [];

    server.use(
      http.get("/api/v1/categories/7/", ({ request }) => {
        const lang = new URL(request.url).searchParams.get("lang");
        requestedLangs.push(lang);
        if (lang === "ar") {
          return HttpResponse.json({
            id: 7,
            name: "عدد يدوية",
            description: "وصف عربي",
            is_active: true,
          });
        }
        return HttpResponse.json({
          id: 7,
          name: "Hand Tools",
          description: "English description",
          is_active: true,
        });
      })
    );

    const both = await fetchCategoryBilingual(7);
    expect(requestedLangs.sort()).toEqual(["ar", "en"]);
    expect(both.ar).toEqual({ name: "عدد يدوية", description: "وصف عربي" });
    expect(both.en).toEqual({ name: "Hand Tools", description: "English description" });
    expect(both.partialErrors).toEqual({ ar: null, en: null });

    // Partial failure: English fails while Arabic succeeds
    server.use(
      http.get("/api/v1/categories/7/", ({ request }) => {
        const lang = new URL(request.url).searchParams.get("lang");
        if (lang === "ar") {
          return HttpResponse.json({ id: 7, name: "عدد يدوية", description: "", is_active: true });
        }
        return HttpResponse.json(
          { error: { code: "SERVER_ERROR", message: "EN failed" } },
          { status: 500 }
        );
      })
    );

    const partial = await fetchCategoryBilingual(7);
    expect(partial.ar).toEqual({ name: "عدد يدوية", description: "" });
    expect(partial.en).toBeNull();
    expect(partial.partialErrors.ar).toBeNull();
    expect(partial.partialErrors.en).toBeTruthy();
  });

  it("creates and updates categories with normalized translations", async () => {
    let createBody = null;
    let patchBody = null;

    server.use(
      http.post("/api/v1/categories/", async ({ request }) => {
        createBody = await request.json();
        return HttpResponse.json({ id: 9, name: "Sockets", is_active: true }, { status: 201 });
      }),
      http.patch("/api/v1/categories/9/", async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({ id: 9, name: "Sockets Updated", is_active: false });
      })
    );

    await createCategory({
      is_active: true,
      translations: [
        { language_code: "ar", name: " لقَم ", description: " " },
        { language_code: "en", name: "Sockets", description: "Socket sets" },
      ],
    });
    expect(createBody).toEqual({
      is_active: true,
      translations: [
        { language_code: "ar", name: "لقَم", description: null },
        { language_code: "en", name: "Sockets", description: "Socket sets" },
      ],
    });

    await updateCategory(9, { is_active: false });
    expect(patchBody).toEqual({ is_active: false });
  });
});

describe("WP-F06: Admin Catalog Service — Products & Images (API-031..037)", () => {
  it("lists products with cursor pagination, enforces 3-char search min, and encodes slash SKUs", async () => {
    let capturedParams = null;

    server.use(
      http.get("/api/v1/products/", ({ request }) => {
        const url = new URL(request.url);
        capturedParams = Object.fromEntries(url.searchParams.entries());
        return HttpResponse.json({
          next: "http://127.0.0.1:8000/api/v1/products/?cursor=next-cur",
          previous: null,
          results: [
            {
              sku: "HAZET-900/20",
              name: "HAZET Socket",
              price: "120.00",
              currency: "USD",
              primary_image: "/media/products/hazet.jpg",
            },
          ],
        });
      })
    );

    const res = await fetchAdminProducts({
      search: "ha", // < 3 chars -> dropped
      isActive: false,
      ordering: "-price",
      cursor: "cur-1",
      lang: "en",
    });

    expect(capturedParams).toEqual({
      is_active: "false",
      ordering: "-price",
      cursor: "cur-1",
      lang: "en",
    });
    expect(res.nextCursor).toBe("next-cur");
    expect(encodeSkuPath("HAZET-900/20")).toBe("HAZET-900/20");
    expect(adminCatalogQueryKeys.productDetail("HAZET-900/20", "en")).toEqual([
      "admin",
      "catalog",
      "products",
      "detail",
      "HAZET-900/20",
      { lang: "en" },
    ]);
  });

  it("enforces fixed USD currency on product creation (Decision 5) and supports slash-SKU detail & update", async () => {
    let createBody = null;
    let patchBody = null;
    let detailPath = null;

    server.use(
      http.post("/api/v1/products/", async ({ request }) => {
        createBody = await request.json();
        return HttpResponse.json(
          { sku: createBody.sku, price: createBody.price, currency: "USD", images: [] },
          { status: 201 }
        );
      }),
      http.get("/api/v1/products/HAZET-900/20/", ({ request }) => {
        detailPath = new URL(request.url).pathname;
        return HttpResponse.json({
          sku: "HAZET-900/20",
          price: "450.00",
          currency: "EGP",
          is_active: true,
          translations: [{ language_code: "ar", name: "لقمة", description: null }],
          images: [],
        });
      }),
      http.patch("/api/v1/products/HAZET-900/20/", async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({
          sku: "HAZET-900/20",
          price: "500.00",
          currency: "EGP",
          is_active: true,
          images: [],
        });
      })
    );

    expect(NEW_PRODUCT_CURRENCY).toBe("USD");
    await createProduct({
      sku: "HAZET-900/20",
      category_id: 2,
      price: "99.50",
      translations: [{ language_code: "ar", name: "لقمة هازيت" }],
    });
    expect(createBody.currency).toBe("USD");
    expect(createBody.sku).toBe("HAZET-900/20");

    const detail = await fetchAdminProductBySku("HAZET-900/20", { lang: "en" });
    expect(detailPath).toBe("/api/v1/products/HAZET-900/20/");
    expect(detail.currency).toBe("EGP");

    await updateProduct("HAZET-900/20", { price: "500.00" });
    expect(patchBody).toEqual({ price: "500.00" });
    expect(patchBody.sku).toBeUndefined();
  });

  it("validates product image files and sends FormData upload, PATCH, and DELETE for slash SKUs", async () => {
    expect(validateProductImageFile(null)).toBe("required");
    expect(validateProductImageFile({ name: "doc.pdf", type: "application/pdf", size: 1024 })).toBe(
      "type"
    );
    expect(
      validateProductImageFile({
        name: "huge.jpg",
        type: "image/jpeg",
        size: MAX_PRODUCT_IMAGE_BYTES + 1,
      })
    ).toBe("size");
    expect(
      validateProductImageFile({ name: "ok.webp", type: "image/webp", size: 2048 })
    ).toBeNull();

    let uploadMethod = null;
    let uploadContentType = null;
    let patchBody = null;
    let deleted = false;

    server.use(
      http.post("/api/v1/products/HAZET-900/20/images/", ({ request }) => {
        uploadMethod = request.method;
        uploadContentType = request.headers.get("content-type");
        return HttpResponse.json(
          {
            id: 15,
            url: "/media/products/test.png",
            alt_text: "Socket photo",
            is_primary: true,
            display_order: 0,
          },
          { status: 201 }
        );
      }),
      http.patch("/api/v1/products/HAZET-900/20/images/15/", async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({ id: 15, is_primary: true });
      }),
      http.delete("/api/v1/products/HAZET-900/20/images/15/", () => {
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      })
    );

    const file = new File(["fake-image-bytes"], "socket.png", { type: "image/png" });
    await uploadProductImage("HAZET-900/20", {
      file,
      alt_text: "Socket photo",
      is_primary: true,
      display_order: 0,
    });
    expect(uploadMethod).toBe("POST");
    expect(uploadContentType).toContain("multipart/form-data");

    await updateProductImage("HAZET-900/20", 15, { is_primary: true });
    expect(patchBody).toEqual({ is_primary: true });

    await deleteProductImage("HAZET-900/20", 15);
    expect(deleted).toBe(true);
  });
});

describe("WP-F06: Admin Inventory Service (API-038..041)", () => {
  it("lists positions, fetches single-SKU detail, adjusts stock with validation, and queries movements", async () => {
    let adjustBody = null;
    let movementParams = null;

    server.use(
      http.get("/api/v1/inventory/", () =>
        HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [
            {
              sku: "HAZET-900/20",
              product_name: "HAZET Socket",
              quantity_on_hand: 10,
              quantity_reserved: 2,
              available_quantity: 8,
              is_low_stock: false,
            },
          ],
        })
      ),
      http.get("/api/v1/inventory/HAZET-900/20/", () =>
        HttpResponse.json({
          sku: "HAZET-900/20",
          quantity_on_hand: 10,
          quantity_reserved: 2,
          available_quantity: 8,
          movements: [{ id: 1, movement_type: "ADMIN_ADJUSTMENT", quantity_delta: 5 }],
        })
      ),
      http.post("/api/v1/inventory/HAZET-900/20/adjustments/", async ({ request }) => {
        adjustBody = await request.json();
        return HttpResponse.json(
          {
            sku: "HAZET-900/20",
            quantity_on_hand: 15,
            quantity_reserved: 2,
            available_quantity: 13,
          },
          { status: 201 }
        );
      }),
      http.get("/api/v1/inventory/movements/", ({ request }) => {
        movementParams = Object.fromEntries(new URL(request.url).searchParams.entries());
        return HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [{ id: 1, sku: "HAZET-900/20", movement_type: "ORDER_CONFIRMATION" }],
        });
      })
    );

    const list = await fetchAdminInventory({ lowStock: "5", lang: "en" });
    expect(list.results).toHaveLength(1);

    const detail = await fetchInventoryBySku("HAZET-900/20");
    expect(detail.movements).toHaveLength(1);

    expect(() => adjustInventory("HAZET-900/20", { quantity_delta: 0, reason: "Zero" })).toThrow();
    expect(() => adjustInventory("HAZET-900/20", { quantity_delta: 2, reason: "   " })).toThrow();
    expect(() =>
      adjustInventory("HAZET-900/20", {
        quantity_delta: 2,
        reason: "x".repeat(MAX_ADJUSTMENT_REASON_LENGTH + 1),
      })
    ).toThrow();

    await adjustInventory("HAZET-900/20", { quantity_delta: 5, reason: "  Cycle count  " });
    expect(adjustBody).toEqual({ quantity_delta: 5, reason: "Cycle count" });

    const ledger = await fetchStockMovements({
      product: "HAZET-900/20",
      movementType: "ORDER_CONFIRMATION",
      page: 1,
    });
    expect(ledger.results).toHaveLength(1);
    expect(movementParams).toEqual({
      product: "HAZET-900/20",
      movement_type: "ORDER_CONFIRMATION",
      page: "1",
    });

    expect(MOVEMENT_TYPES).toEqual([
      "ADMIN_ADJUSTMENT",
      "ORDER_RESERVATION",
      "ORDER_RESERVATION_RELEASE",
      "ORDER_CONFIRMATION",
      "ORDER_CANCELLATION",
    ]);
    expect(adminInventoryQueryKeys.all).toEqual(["admin", "inventory"]);
  });

  it("maintains strict English/Arabic localization key parity including all admin.* keys", () => {
    const enKeys = collectKeyPaths(en).sort();
    const arKeys = collectKeyPaths(ar).sort();
    expect(arKeys).toEqual(enKeys);
    expect(enKeys).toContain("nav.admin");
    expect(enKeys).toContain("admin.dashboard.title");
    expect(enKeys).toContain("admin.inventory.movementTypes.ORDER_RESERVATION_RELEASE");
  });
});
