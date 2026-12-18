import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";

import { AppProviders } from "../../src/app/providers.jsx";
import { createQueryClient } from "../../src/app/queryClient.js";
import LanguageLayout from "../../src/route-modules/language-layout.jsx";
import StorefrontHome, {
  loader as homeLoader,
  meta as homeMeta,
} from "../../src/route-modules/storefront/home.jsx";
import ProductDetailRoute, {
  loader as productDetailLoader,
  meta as productDetailMeta,
} from "../../src/route-modules/storefront/product-detail.jsx";
import ProductsCatalogRoute, {
  loader as productsLoader,
  meta as productsMeta,
} from "../../src/route-modules/storefront/products.jsx";
import { clearAccessToken } from "../../src/services/tokenStore.js";

const DEFAULT_EMPTY_CART = {
  id: 1,
  currency: "EGP",
  item_count: 0,
  subtotal: "0.00",
  vat_rate: "0.1400",
  vat_amount: "0.00",
  shipping_fee: "0.00",
  total: "0.00",
  lines: [],
};

const server = setupServer(
  http.get("/api/v1/cart/", () => HttpResponse.json(DEFAULT_EMPTY_CART)),
  http.get("/api/v1/me/", () =>
    HttpResponse.json({
      customer_type: "INDIVIDUAL",
      approval_status: "NOT_APPLICABLE",
    })
  )
);

const CATEGORIES_FIXTURE = {
  count: 2,
  next: null,
  previous: null,
  results: [
    { id: 1, name: "Sockets & Ratchets", description: "Industrial socket sets", is_active: true },
    { id: 2, name: "Torque Wrenches", description: "Precision torque tools", is_active: true },
  ],
};

const GUEST_PRODUCT_SLASH = {
  id: 101,
  sku: "HAZET-900/20",
  name: "HAZET 1/2 Inch Socket",
  short_description: "Chrome-vanadium steel socket",
  description: "Full industrial specification for HAZET 900/20 socket.",
  category: { id: 1, name: "Sockets & Ratchets" },
  primary_image: {
    id: 1,
    url: "http://127.0.0.1:8000/media/products/hazet-900-20.jpg",
    alt_text: "HAZET Socket Primary",
    is_primary: true,
    display_order: 0,
  },
  images: [
    {
      id: 1,
      url: "http://127.0.0.1:8000/media/products/hazet-900-20.jpg",
      alt_text: "HAZET Socket Primary",
      is_primary: true,
      display_order: 0,
    },
    {
      id: 2,
      url: "http://127.0.0.1:8000/media/products/hazet-900-20-side.jpg",
      alt_text: "HAZET Socket Side",
      is_primary: false,
      display_order: 1,
    },
  ],
  availability: "IN_STOCK",
};

const GUEST_PRODUCT_WRENCH = {
  id: 102,
  sku: "HAZET-5122-3CT",
  name: "HAZET Torque Wrench",
  short_description: "40-200 Nm torque wrench",
  category: { id: 2, name: "Torque Wrenches" },
  primary_image: null,
  availability: "OUT_OF_STOCK",
};

const CUSTOMER_ACCOUNT = {
  id: "u-1",
  email: "buyer@serco.eg",
  full_name: "Buyer",
  role: "CUSTOMER",
  must_change_password: false,
};

function renderStorefrontRoute(
  initialEntry,
  { locale = "en", skipInitialRestore = true, loaderOverrides = {} } = {}
) {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { retry: false } });
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AppProviders
        locale={locale}
        queryClient={queryClient}
        skipInitialRestore={skipInitialRestore}
      >
        <Routes>
          <Route path="/:lang" element={<LanguageLayout />}>
            <Route index element={<StorefrontHome loaderData={loaderOverrides.home} />} />
            <Route
              path="products"
              element={<ProductsCatalogRoute loaderData={loaderOverrides.products} />}
            />
            <Route
              path="products/*"
              element={<ProductDetailRoute loaderData={loaderOverrides.productDetail} />}
            />
            <Route path="signin" element={<div data-testid="signin-page">Sign In Page</div>} />
          </Route>
        </Routes>
      </AppProviders>
    </MemoryRouter>
  );
}

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  clearAccessToken();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

describe("WP-F03-3 & WP-F03-4: Storefront Pages, MSW Integration & SSR", () => {
  it("renders Homepage with shared nav/footer, categories, latest products, and Arabic RTL support", async () => {
    server.use(
      http.get("/api/v1/categories/", () =>
        HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [
            { id: 1, name: "اللقم والمفاتيح", description: "أدوات صناعية", is_active: true },
          ],
        })
      ),
      http.get("/api/v1/products/", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          results: [
            {
              ...GUEST_PRODUCT_SLASH,
              name: "لقمة هازت 20 مم",
              category: { id: 1, name: "اللقم والمفاتيح" },
            },
          ],
        })
      )
    );

    renderStorefrontRoute("/ar/", { locale: "ar" });

    const home = await screen.findByTestId("foundation-home");
    expect(home).toHaveAttribute("data-locale", "ar");
    expect(home).toHaveAttribute("data-dir", "rtl");

    const categoriesGrid = await screen.findByTestId("home-categories-grid");
    expect(within(categoriesGrid).getByText("اللقم والمفاتيح")).toBeInTheDocument();
    expect(await screen.findByText("لقمة هازت 20 مم")).toBeInTheDocument();
    expect(screen.getByText("سجّل الدخول لعرض السعر")).toBeInTheDocument();

    const header = screen.getByRole("banner");
    expect(within(header).getByRole("link", { name: "المنتجات" })).toHaveAttribute(
      "href",
      "/ar/products"
    );
    const footer = screen.getByRole("contentinfo");
    expect(within(footer).getByRole("link", { name: "المنتجات" })).toHaveAttribute(
      "href",
      "/ar/products"
    );
  });

  it("handles Homepage empty responses and API failure with retry recovery", async () => {
    const user = userEvent.setup();
    let catAttempts = 0;
    let prodAttempts = 0;

    server.use(
      http.get("/api/v1/categories/", () => {
        catAttempts += 1;
        if (catAttempts === 1) {
          return HttpResponse.json(
            { error: { code: "INTERNAL_ERROR", message: "Categories unavailable", details: {} } },
            { status: 500 }
          );
        }
        return HttpResponse.json({ count: 0, next: null, previous: null, results: [] });
      }),
      http.get("/api/v1/products/", () => {
        prodAttempts += 1;
        if (prodAttempts === 1) {
          return HttpResponse.json(
            { error: { code: "INTERNAL_ERROR", message: "Products unavailable", details: {} } },
            { status: 500 }
          );
        }
        return HttpResponse.json({ next: null, previous: null, results: [] });
      })
    );

    renderStorefrontRoute("/en/", { locale: "en" });

    expect(await screen.findByText("Categories unavailable")).toBeInTheDocument();
    expect(await screen.findByText("Products unavailable")).toBeInTheDocument();

    const retryButtons = screen.getAllByRole("button", { name: "Retry" });
    expect(retryButtons).toHaveLength(2);
    await user.click(retryButtons[0]);
    await user.click(retryButtons[1]);

    expect(await screen.findByText("No categories available right now.")).toBeInTheDocument();
    expect(await screen.findByText("No products match your current filters.")).toBeInTheDocument();
  });

  it("supports catalog search min length, category filtering, allowed sorting, cursor pagination, and reset", async () => {
    const user = userEvent.setup();
    const capturedQueries = [];

    server.use(
      http.get("/api/v1/categories/", () => HttpResponse.json(CATEGORIES_FIXTURE)),
      http.get("/api/v1/products/", ({ request }) => {
        const url = new URL(request.url);
        const query = Object.fromEntries(url.searchParams.entries());
        capturedQueries.push(query);

        if (query.cursor === "cursor-page-2") {
          return HttpResponse.json({
            next: null,
            previous: "http://127.0.0.1:8000/api/v1/products/?cursor=cursor-page-1",
            results: [GUEST_PRODUCT_WRENCH],
          });
        }

        if (query.category === "2") {
          return HttpResponse.json({
            next: null,
            previous: null,
            results: [GUEST_PRODUCT_WRENCH],
          });
        }

        if (query.search === "HAZET") {
          return HttpResponse.json({
            next: null,
            previous: null,
            results: [GUEST_PRODUCT_SLASH],
          });
        }

        return HttpResponse.json({
          next: "http://127.0.0.1:8000/api/v1/products/?cursor=cursor-page-2",
          previous: null,
          results: [GUEST_PRODUCT_SLASH],
        });
      })
    );

    renderStorefrontRoute("/en/products", { locale: "en" });

    expect(await screen.findByText("HAZET 1/2 Inch Socket")).toBeInTheDocument();

    const sortSelect = screen.getByLabelText("Sort by");
    expect(within(sortSelect).queryByRole("option", { name: /Price/i })).not.toBeInTheDocument();

    const nextBtn = screen.getByRole("button", { name: "Next" });
    await user.click(nextBtn);
    expect(await screen.findByText("HAZET Torque Wrench")).toBeInTheDocument();
    expect(capturedQueries.some((q) => q.cursor === "cursor-page-2")).toBe(true);

    // Previous cursor navigation
    const prevBtn = screen.getByRole("button", { name: "Previous" });
    await user.click(prevBtn);
    expect(await screen.findByText("HAZET 1/2 Inch Socket")).toBeInTheDocument();
    expect(capturedQueries.some((q) => q.cursor === "cursor-page-1")).toBe(true);

    // Search shorter than 3 chars shows inline validation and does NOT fire request
    const countBeforeInvalidSearch = capturedQueries.length;
    const searchInput = screen.getByLabelText("Search");
    await user.type(searchInput, "ab");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByText("Please enter at least 3 characters to search.")).toBeInTheDocument();
    expect(capturedQueries.length).toBe(countBeforeInvalidSearch);

    // Valid 3+ char search submits and clears cursor
    await user.clear(searchInput);
    await user.type(searchInput, "HAZET");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("HAZET 1/2 Inch Socket")).toBeInTheDocument();
    expect(capturedQueries.some((q) => q.search === "HAZET" && !q.cursor)).toBe(true);

    // Category filter updates query
    await user.selectOptions(screen.getByLabelText("Category"), "2");
    expect(await screen.findByText("HAZET Torque Wrench")).toBeInTheDocument();
    expect(capturedQueries.some((q) => q.category === "2")).toBe(true);

    // Ordering updates query
    await user.selectOptions(sortSelect, "-created_at");
    await waitFor(() => {
      expect(capturedQueries.some((q) => q.ordering === "-created_at")).toBe(true);
    });

    // Reset clears filters
    await user.click(screen.getByRole("button", { name: "Reset Filters" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Category")).toHaveValue("");
      expect(screen.getByLabelText("Sort by")).toHaveValue("id");
    });
  });

  it("exposes price sorting for authenticated users and handles catalog API validation errors and retry", async () => {
    const user = userEvent.setup();
    let priceSortAttempts = 0;

    server.use(
      http.post("/api/v1/auth/refresh/", () =>
        HttpResponse.json({
          access: "valid-jwt",
          access_expires_at: "2026-12-12T12:15:00Z",
          idle_expires_at: "2026-12-13T12:00:00Z",
          absolute_expires_at: "2026-12-19T12:00:00Z",
        })
      ),
      http.get("/api/v1/auth/me/", () => HttpResponse.json(CUSTOMER_ACCOUNT)),
      http.get("/api/v1/categories/", () => HttpResponse.json(CATEGORIES_FIXTURE)),
      http.get("/api/v1/products/", ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get("ordering") === "price") {
          priceSortAttempts += 1;
          if (priceSortAttempts === 1) {
            return HttpResponse.json(
              {
                error: {
                  code: "VALIDATION_ERROR",
                  message: "Invalid filter combination.",
                  details: {},
                },
              },
              { status: 400 }
            );
          }
        }
        return HttpResponse.json({
          next: null,
          previous: null,
          results: [
            {
              ...GUEST_PRODUCT_SLASH,
              price: "1450.00",
              currency: "EGP",
              available_quantity: 9,
            },
          ],
        });
      })
    );

    renderStorefrontRoute("/en/products", { locale: "en", skipInitialRestore: false });

    await waitFor(() => {
      const sortSelect = screen.getByLabelText("Sort by");
      expect(
        within(sortSelect).getByRole("option", { name: "Price: Low to High" })
      ).toBeInTheDocument();
    });
    expect(await screen.findByTestId("price-display")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Sort by"), "price");
    expect(await screen.findByText("Invalid filter combination.")).toBeInTheDocument();
    expect(priceSortAttempts).toBe(1);

    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("price-display")).toBeInTheDocument();
    expect(priceSortAttempts).toBe(2);
  });

  it("renders Product Details for slash-containing SKU, handles unsafe/missing images, gallery switching, and 404", async () => {
    const user = userEvent.setup();

    server.use(
      http.get("/api/v1/products/HAZET-900/20/", () => HttpResponse.json(GUEST_PRODUCT_SLASH)),
      http.get("/api/v1/products/UNSAFE-IMG/", () =>
        HttpResponse.json({
          ...GUEST_PRODUCT_WRENCH,
          sku: "UNSAFE-IMG",
          name: "Product With Unsafe Image",
          primary_image: {
            id: 9,
            url: "javascript:alert(1)",
            alt_text: "Unsafe",
            is_primary: true,
            display_order: 0,
          },
          images: [
            {
              id: 9,
              url: "javascript:alert(1)",
              alt_text: "Unsafe",
              is_primary: true,
              display_order: 0,
            },
          ],
        })
      ),
      http.get("/api/v1/products/MISSING-SKU/", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "Product not found.", details: {} } },
          { status: 404 }
        )
      )
    );

    const first = renderStorefrontRoute("/en/products/HAZET-900/20", { locale: "en" });

    expect(
      await screen.findByRole("heading", { name: "HAZET 1/2 Inch Socket" })
    ).toBeInTheDocument();
    expect(screen.getByTestId("product-sku")).toHaveTextContent("HAZET-900/20");
    expect(screen.getByTestId("guest-price-notice")).toBeInTheDocument();
    expect(screen.queryByTestId("price-display")).not.toBeInTheDocument();
    expect(screen.queryByTestId("product-available-qty")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Catalog" })).toHaveAttribute(
      "href",
      "/en/products"
    );

    // Gallery thumbnail switching
    const gallery = screen.getByTestId("product-image-gallery");
    expect(within(gallery).getByAltText("HAZET Socket Primary")).toHaveAttribute(
      "src",
      "/media/products/hazet-900-20.jpg"
    );
    await user.click(within(gallery).getByRole("button", { name: /HAZET Socket Side/i }));
    expect(within(gallery).getByAltText("HAZET Socket Side")).toHaveAttribute(
      "src",
      "/media/products/hazet-900-20-side.jpg"
    );

    first.unmount();

    // Unsafe/missing image renders accessible fallback and zero <img>
    const second = renderStorefrontRoute("/en/products/UNSAFE-IMG", { locale: "en" });
    expect(
      await screen.findByRole("heading", { name: "Product With Unsafe Image" })
    ).toBeInTheDocument();
    const unsafeGallery = screen.getByTestId("product-image-gallery");
    expect(within(unsafeGallery).queryByRole("img", { name: "Unsafe" })).not.toBeInTheDocument();
    expect(within(unsafeGallery).getByText("Product image unavailable")).toBeInTheDocument();

    second.unmount();

    // Missing product 404 state
    renderStorefrontRoute("/en/products/MISSING-SKU", { locale: "en" });
    expect(await screen.findByTestId("product-not-found")).toBeInTheDocument();
    expect(screen.getByText("Product not found.")).toBeInTheDocument();
  });

  it("reveals price and available_quantity on Product Details when authenticated", async () => {
    server.use(
      http.post("/api/v1/auth/refresh/", () =>
        HttpResponse.json({
          access: "valid-jwt",
          access_expires_at: "2026-12-12T12:15:00Z",
          idle_expires_at: "2026-12-13T12:00:00Z",
          absolute_expires_at: "2026-12-19T12:00:00Z",
        })
      ),
      http.get("/api/v1/auth/me/", () => HttpResponse.json(CUSTOMER_ACCOUNT)),
      http.get("/api/v1/products/HAZET-900/20/", ({ request }) => {
        const hasAuth = Boolean(request.headers.get("authorization"));
        if (hasAuth) {
          return HttpResponse.json({
            ...GUEST_PRODUCT_SLASH,
            price: "1450.00",
            currency: "EGP",
            available_quantity: 12,
          });
        }
        return HttpResponse.json(GUEST_PRODUCT_SLASH);
      })
    );

    renderStorefrontRoute("/en/products/HAZET-900/20", {
      locale: "en",
      skipInitialRestore: false,
    });

    expect(await screen.findByTestId("price-display")).toBeInTheDocument();
    expect(await screen.findByTestId("product-available-qty")).toHaveTextContent("12");
  });

  it("executes SSR loaders without forwarding cookies/auth, returns HTTP 404 for missing SKU, and builds SEO metadata", async () => {
    const receivedHeaders = [];
    server.use(
      http.get("http://127.0.0.1:8000/api/v1/categories/", ({ request }) => {
        receivedHeaders.push({
          cookie: request.headers.get("cookie"),
          authorization: request.headers.get("authorization"),
          acceptLanguage: request.headers.get("accept-language"),
        });
        return HttpResponse.json(CATEGORIES_FIXTURE);
      }),
      http.get("http://127.0.0.1:8000/api/v1/products/", ({ request }) => {
        receivedHeaders.push({
          cookie: request.headers.get("cookie"),
          authorization: request.headers.get("authorization"),
          acceptLanguage: request.headers.get("accept-language"),
        });
        return HttpResponse.json({
          next: null,
          previous: null,
          results: [GUEST_PRODUCT_SLASH],
        });
      }),
      http.get("http://127.0.0.1:8000/api/v1/products/HAZET-900/20/", ({ request }) => {
        receivedHeaders.push({
          cookie: request.headers.get("cookie"),
          authorization: request.headers.get("authorization"),
          acceptLanguage: request.headers.get("accept-language"),
        });
        return HttpResponse.json(GUEST_PRODUCT_SLASH);
      }),
      http.get("http://127.0.0.1:8000/api/v1/products/NO-SUCH-SKU/", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "Not found", details: {} } },
          { status: 404 }
        )
      )
    );

    vi.stubGlobal("window", undefined);

    const homeData = await homeLoader({ params: { lang: "en" } });
    expect(homeData.locale).toBe("en");
    expect(homeData.categories.results).toHaveLength(2);
    expect(homeData.products.results).toHaveLength(1);

    const catalogData = await productsLoader({
      params: { lang: "ar" },
      request: new Request("http://localhost/ar/products?category=1&ordering=-created_at"),
    });
    expect(catalogData.locale).toBe("ar");
    expect(catalogData.filters.category).toBe("1");
    expect(catalogData.filters.ordering).toBe("-created_at");

    const detailData = await productDetailLoader({
      params: { lang: "en", "*": "HAZET-900/20" },
    });
    expect(detailData.notFound).toBe(false);
    expect(detailData.product.sku).toBe("HAZET-900/20");

    const notFoundResp = await productDetailLoader({
      params: { lang: "en", "*": "NO-SUCH-SKU" },
    });
    expect(notFoundResp.init?.status).toBe(404);
    expect(notFoundResp.data.notFound).toBe(true);
    expect(notFoundResp.data.product).toBeNull();

    // Verify SSR security boundary: zero cookies or auth headers ever sent
    expect(receivedHeaders.length).toBeGreaterThanOrEqual(5);
    for (const h of receivedHeaders) {
      expect(h.cookie).toBeNull();
      expect(h.authorization).toBeNull();
    }

    // Verify SEO metadata helpers
    const homeTags = homeMeta({ params: { lang: "ar" } });
    expect(homeTags.some((tag) => tag.title === "الرئيسية | ToolHub")).toBe(true);

    const catalogTags = productsMeta({ params: { lang: "en" } });
    expect(catalogTags.some((tag) => tag.title === "Product Catalog | ToolHub")).toBe(true);

    const detailTags = productDetailMeta({
      params: { lang: "en", "*": "HAZET-900/20" },
      data: detailData,
    });
    expect(
      detailTags.some((tag) => tag.title === "HAZET 1/2 Inch Socket (HAZET-900/20) | ToolHub")
    ).toBe(true);
    expect(
      detailTags.some((tag) => tag.rel === "canonical" && tag.href === "/en/products/HAZET-900/20")
    ).toBe(true);
  });
});
