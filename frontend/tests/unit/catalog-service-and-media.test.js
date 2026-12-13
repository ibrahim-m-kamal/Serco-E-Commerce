import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

import {
  ALLOWED_PRODUCT_ORDERINGS,
  catalogQueryKeys,
  encodeSkuPath,
  extractCursorParam,
  fetchCategories,
  fetchCategoryById,
  fetchProductBySku,
  fetchProducts,
  MIN_SEARCH_LENGTH,
} from "../../src/services/catalogService.js";
import { resolveMediaUrl } from "../../src/utils/mediaUrl.js";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe("WP-F03-1: Media URL Resolution Utility", () => {
  it("normalizes internal localhost/127.0.0.1 media URLs to relative /media/ paths", () => {
    expect(resolveMediaUrl("http://127.0.0.1:8000/media/products/hazet-900.jpg")).toBe(
      "/media/products/hazet-900.jpg"
    );
    expect(resolveMediaUrl("http://localhost:8000/media/products/a.png?v=1")).toBe(
      "/media/products/a.png?v=1"
    );
  });

  it("preserves valid external HTTPS URLs and resolves relative media paths", () => {
    expect(resolveMediaUrl("https://cdn.serco.eg/products/wrench.webp")).toBe(
      "https://cdn.serco.eg/products/wrench.webp"
    );
    expect(resolveMediaUrl("/media/products/socket.jpg")).toBe("/media/products/socket.jpg");
    expect(resolveMediaUrl("products/pliers.jpg")).toBe("/media/products/pliers.jpg");
  });

  it("returns null safely for missing, empty, traversal, or unsafe-scheme values", () => {
    expect(resolveMediaUrl(null)).toBeNull();
    expect(resolveMediaUrl(undefined)).toBeNull();
    expect(resolveMediaUrl("   ")).toBeNull();
    expect(resolveMediaUrl(123)).toBeNull();
    expect(resolveMediaUrl("javascript:alert(1)")).toBeNull();
    expect(resolveMediaUrl("data:image/svg+xml,<svg/>")).toBeNull();
    expect(resolveMediaUrl("//evil.example/a.jpg")).toBeNull();
    expect(resolveMediaUrl("/media/../etc/passwd")).toBeNull();
  });
});

describe("WP-F03-1: Catalog Service Helpers & Contracts", () => {
  it("encodes SKU path segments while preserving slashes and extracts cursor parameters", () => {
    expect(MIN_SEARCH_LENGTH).toBe(3);
    expect(ALLOWED_PRODUCT_ORDERINGS).toEqual([
      "id",
      "-id",
      "price",
      "-price",
      "created_at",
      "-created_at",
    ]);
    expect(encodeSkuPath("HAZET-900/20")).toBe("HAZET-900/20");
    expect(encodeSkuPath("HAZET 900/20#1")).toBe("HAZET%20900/20%231");
    expect(() => encodeSkuPath("   ")).toThrow();

    expect(extractCursorParam("http://127.0.0.1:8000/api/v1/products/?cursor=cD0yMA%3D%3D")).toBe(
      "cD0yMA=="
    );
    expect(extractCursorParam("http://127.0.0.1:8000/api/v1/products/")).toBeNull();
    expect(extractCursorParam(null)).toBeNull();
    expect(
      catalogQueryKeys.product("HAZET-900/20", { lang: "ar", isAuthenticated: false })
    ).toEqual(["catalog", "product", "HAZET-900/20", { lang: "ar", isAuthenticated: false }]);
  });

  it("fetches categories with page-number pagination and Arabic/English language resolution", async () => {
    let capturedParams = null;
    let capturedAcceptLang = null;

    server.use(
      http.get("/api/v1/categories/", ({ request }) => {
        const url = new URL(request.url);
        capturedParams = Object.fromEntries(url.searchParams.entries());
        capturedAcceptLang = request.headers.get("accept-language");
        return HttpResponse.json(
          {
            count: 2,
            next: null,
            previous: null,
            results: [
              { id: 1, name: "مفاتيح ربط", description: "مفاتيح هازيت", is_active: true },
              { id: 2, name: "أطقم لقم", description: null, is_active: true },
            ],
          },
          { headers: { "Content-Language": "ar" } }
        );
      }),
      http.get("/api/v1/categories/1/", () =>
        HttpResponse.json(
          { id: 1, name: "Wrenches", description: "HAZET wrenches", is_active: true },
          { headers: { "Content-Language": "en" } }
        )
      )
    );

    const list = await fetchCategories({ page: 1, pageSize: 20, lang: "ar" });
    expect(capturedParams).toEqual({ page: "1", page_size: "20", lang: "ar" });
    expect(capturedAcceptLang).toBe("ar");
    expect(list.count).toBe(2);
    expect(list.results[0].name).toBe("مفاتيح ربط");

    const single = await fetchCategoryById(1, { lang: "en" });
    expect(single.name).toBe("Wrenches");
  });

  it("fetches products with filter/search/ordering/cursor params, normalizes media URLs, and respects guest field omission", async () => {
    let capturedParams = null;

    server.use(
      http.get("/api/v1/products/", ({ request }) => {
        const url = new URL(request.url);
        capturedParams = Object.fromEntries(url.searchParams.entries());
        return HttpResponse.json({
          next: "http://127.0.0.1:8000/api/v1/products/?cursor=next123",
          previous: null,
          results: [
            {
              id: 10,
              sku: "HAZET-900/20",
              name: "Socket Set 1/2 inch",
              short_description: "Professional HAZET socket set",
              category: { id: 2, name: "Sockets" },
              primary_image: {
                id: 5,
                url: "http://127.0.0.1:8000/media/products/900-20.jpg",
                alt_text: "HAZET 900/20",
                is_primary: true,
                display_order: 0,
              },
              availability: "IN_STOCK",
            },
          ],
        });
      })
    );

    const res = await fetchProducts({
      category: 2,
      search: "  HAZET  ",
      ordering: "-created_at",
      cursor: "prev001",
      pageSize: 12,
      lang: "en",
    });

    expect(capturedParams).toEqual({
      category: "2",
      search: "HAZET",
      ordering: "-created_at",
      cursor: "prev001",
      page_size: "12",
      lang: "en",
    });
    expect(res.nextCursor).toBe("next123");
    expect(res.previousCursor).toBeNull();
    expect(res.results).toHaveLength(1);
    expect(res.results[0].primary_image.url).toBe("/media/products/900-20.jpg");
    expect(res.results[0].price).toBeUndefined();
    expect(res.results[0].available_quantity).toBeUndefined();
  });

  it("fetches product detail by slash-containing SKU and normalizes gallery image URLs", async () => {
    server.use(
      http.get("/api/v1/products/HAZET-900/20/", () =>
        HttpResponse.json({
          id: 10,
          sku: "HAZET-900/20",
          name: "طقم لقم هازيت",
          short_description: "وصف مختصر",
          description: "وصف كامل للمنتج",
          category: { id: 2, name: "أطقم لقم" },
          primary_image: {
            id: 5,
            url: "http://127.0.0.1:8000/media/products/main.jpg",
            alt_text: "Main",
            is_primary: true,
            display_order: 0,
          },
          images: [
            {
              id: 5,
              url: "http://127.0.0.1:8000/media/products/main.jpg",
              alt_text: "Main",
              is_primary: true,
              display_order: 0,
            },
            {
              id: 6,
              url: "products/side.jpg",
              alt_text: "Side",
              is_primary: false,
              display_order: 1,
            },
          ],
          availability: "IN_STOCK",
          price: "4500.00",
          currency: "EGP",
          available_quantity: 8,
        })
      )
    );

    const detail = await fetchProductBySku("HAZET-900/20", { lang: "ar" });
    expect(detail.sku).toBe("HAZET-900/20");
    expect(detail.name).toBe("طقم لقم هازيت");
    expect(detail.primary_image.url).toBe("/media/products/main.jpg");
    expect(detail.images.map((i) => i.url)).toEqual([
      "/media/products/main.jpg",
      "/media/products/side.jpg",
    ]);
    expect(detail.price).toBe("4500.00");
    expect(detail.available_quantity).toBe(8);
  });

  it("propagates canonical DRF validation and 404 errors cleanly", async () => {
    server.use(
      http.get("/api/v1/products/", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Search query must be at least 3 characters.",
              details: {
                field_errors: [{ field: "search", code: "min_length", message: "Min 3 chars." }],
              },
            },
          },
          { status: 400 }
        )
      ),
      http.get("/api/v1/products/UNKNOWN-SKU/", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "Product not found.", details: {} } },
          { status: 404 }
        )
      )
    );

    await expect(fetchProducts({ search: "ab" })).rejects.toMatchObject({
      status: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(fetchProductBySku("UNKNOWN-SKU")).rejects.toMatchObject({
      status: 404,
      code: "NOT_FOUND",
    });
  });
});
