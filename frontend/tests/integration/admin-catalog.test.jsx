import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppProviders } from "../../src/app/providers.jsx";
import { createQueryClient } from "../../src/app/queryClient.js";
import AdminLayoutRoute from "../../src/route-modules/admin/admin-layout.jsx";
import AdminCategoriesRoute from "../../src/route-modules/admin/categories.jsx";
import AdminProductDetailRoute from "../../src/route-modules/admin/product-detail.jsx";
import AdminProductNewRoute from "../../src/route-modules/admin/product-new.jsx";
import AdminProductsRoute from "../../src/route-modules/admin/products.jsx";
import { clearAccessToken } from "../../src/services/tokenStore.js";

const server = setupServer();

const ADMIN_ACCOUNT = {
  id: 1,
  email: "admin@serco.eg",
  full_name: "Serco Admin",
  role: "ADMIN",
  is_superuser: false,
  must_change_password: false,
};

function setupAuthHandlers() {
  server.use(
    http.post("/api/v1/auth/refresh/", () => HttpResponse.json({ access: "jwt-admin" })),
    http.get("/api/v1/auth/me/", () => HttpResponse.json(ADMIN_ACCOUNT))
  );
}

function createTestQueryClient() {
  const client = createQueryClient();
  client.setDefaultOptions({
    queries: {
      ...client.getDefaultOptions().queries,
      retryDelay: 0,
    },
  });
  return client;
}

function renderCatalogApp({ initialEntries = ["/en/admin/products"], locale = "en" } = {}) {
  const client = createTestQueryClient();
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <AppProviders locale={locale} queryClient={client}>
        <Routes>
          <Route path="/:lang/admin" element={<AdminLayoutRoute />}>
            <Route path="products" element={<AdminProductsRoute />} />
            <Route path="products/new" element={<AdminProductNewRoute />} />
            <Route path="products/*" element={<AdminProductDetailRoute />} />
            <Route path="categories" element={<AdminCategoriesRoute />} />
          </Route>
          <Route path="/:lang/signin" element={<div data-testid="signin-page">Sign In</div>} />
          <Route
            path="/:lang/forbidden"
            element={<div data-testid="forbidden-page">Forbidden</div>}
          />
        </Routes>
      </AppProviders>
    </MemoryRouter>
  );
}

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
beforeEach(() => {
  window.localStorage.clear();
  clearAccessToken();
});
afterEach(() => {
  server.resetHandlers();
  window.localStorage.clear();
  clearAccessToken();
});
afterAll(() => server.close());

describe("WP-F06: Admin Products Management (API-031..037)", () => {
  it("lists products, supports search/status filters & cursor pagination, and links to slash-SKU detail", async () => {
    const user = userEvent.setup();
    const capturedQueries = [];

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/categories/", () =>
        HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [{ id: 10, name: "Sockets", is_active: true }],
        })
      ),
      http.get("/api/v1/products/", ({ request }) => {
        const url = new URL(request.url);
        capturedQueries.push(Object.fromEntries(url.searchParams.entries()));
        const cursor = url.searchParams.get("cursor");
        if (cursor === "page-2-cursor") {
          return HttpResponse.json({
            next: null,
            previous: "http://127.0.0.1:8000/api/v1/products/?cursor=page-1-cursor",
            results: [
              {
                sku: "GEDORE-19",
                name: "Gedore Wrench",
                category: { id: 10, name: "Sockets" },
                price: "85.00",
                currency: "USD",
                available_quantity: 4,
                is_active: false,
              },
            ],
          });
        }
        return HttpResponse.json({
          next: "http://127.0.0.1:8000/api/v1/products/?cursor=page-2-cursor",
          previous: null,
          results: [
            {
              sku: "HAZET-900/20",
              name: "HAZET 1/2 Socket",
              category: { id: 10, name: "Sockets" },
              price: "1200.00",
              currency: "EGP",
              available_quantity: 12,
              is_active: true,
            },
          ],
        });
      })
    );

    renderCatalogApp({ initialEntries: ["/en/admin/products"] });

    expect(await screen.findByTestId("admin-products-table")).toBeInTheDocument();
    expect(screen.getByText("HAZET-900/20")).toBeInTheDocument();
    expect(screen.getByText(/EGP|1,200/)).toBeInTheDocument();

    const editLink = screen.getByRole("link", { name: "Edit" });
    expect(editLink).toHaveAttribute("href", "/en/admin/products/HAZET-900/20");

    // Cursor pagination next page
    await user.click(screen.getByRole("button", { name: /Next/i }));
    expect(await screen.findByText("GEDORE-19")).toBeInTheDocument();

    // Short search (< 3 chars) shows validation hint
    const searchBox = screen.getByLabelText("Search");
    await user.type(searchBox, "ab");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByText(/at least 3 characters/i)).toBeInTheDocument();

    expect(capturedQueries.some((q) => q.cursor === "page-2-cursor")).toBe(true);
  });

  it("creates a product with fixed USD currency (Decision 5) and handles 409 SKU_ALREADY_EXISTS", async () => {
    const user = userEvent.setup();
    let submittedPayload = null;

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/categories/", () =>
        HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [{ id: 10, name: "Sockets", is_active: true }],
        })
      ),
      http.post("/api/v1/products/", async ({ request }) => {
        submittedPayload = await request.json();
        if (submittedPayload.sku === "DUP-SKU") {
          return HttpResponse.json(
            { error: { code: "SKU_ALREADY_EXISTS", message: "SKU already exists." } },
            { status: 409 }
          );
        }
        return HttpResponse.json(
          {
            sku: submittedPayload.sku,
            category: { id: 10, name: "Sockets" },
            price: submittedPayload.price,
            currency: "USD",
            is_active: true,
            translations: submittedPayload.translations,
            images: [],
          },
          { status: 201 }
        );
      }),
      http.get("/api/v1/products/NEW-900/20/", () =>
        HttpResponse.json({
          sku: "NEW-900/20",
          category: { id: 10, name: "Sockets" },
          price: "49.99",
          currency: "USD",
          is_active: true,
          translations: [{ language_code: "ar", name: "مفتاح جديد", description: null }],
          images: [],
        })
      )
    );

    renderCatalogApp({ initialEntries: ["/en/admin/products/new"] });

    expect(await screen.findByTestId("admin-product-new-page")).toBeInTheDocument();
    expect(screen.getByLabelText("Currency")).toHaveValue("USD");
    expect(screen.getByLabelText("Currency")).toBeDisabled();
    expect(screen.getByTestId("product-usd-policy-notice")).toBeInTheDocument();

    // Wait for category option to load
    await waitFor(() => {
      expect(screen.getByRole("option", { name: "Sockets" })).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText(/SKU/i), "DUP-SKU");
    await user.selectOptions(screen.getByLabelText(/Category/i), "10");
    await user.type(screen.getByLabelText(/Price/i), "49.99");
    await user.type(screen.getByLabelText(/Arabic Name/i), "مفتاح جديد");
    await user.click(screen.getByTestId("product-create-submit"));

    expect(await screen.findByTestId("product-create-error")).toHaveTextContent(
      "SKU already exists."
    );
    expect(submittedPayload.currency).toBe("USD");

    // Change SKU to slash SKU and create successfully -> navigates to detail
    await user.clear(screen.getByLabelText(/SKU/i));
    await user.type(screen.getByLabelText(/SKU/i), "NEW-900/20");
    await user.click(screen.getByTestId("product-create-submit"));

    expect(await screen.findByTestId("admin-product-detail-page")).toBeInTheDocument();
    expect(screen.getByTestId("admin-product-detail-sku")).toHaveTextContent("NEW-900/20");
  });

  it("edits a slash-SKU product preserving historical EGP currency and manages images (upload, set primary, delete)", async () => {
    const user = userEvent.setup();
    let patchPayload = null;
    let setPrimaryCalled = false;
    let deleteCalled = false;
    let uploadAttempts = 0;
    let shouldFailUpload = true;

    const currentImages = [
      {
        id: 101,
        url: "/media/products/img1.jpg",
        alt_text: "Front view",
        is_primary: true,
        display_order: 0,
      },
      {
        id: 102,
        url: "/media/products/img2.jpg",
        alt_text: "Side view",
        is_primary: false,
        display_order: 1,
      },
    ];

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/categories/", () =>
        HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [{ id: 10, name: "Sockets", is_active: true }],
        })
      ),
      http.get("/api/v1/products/HAZET-900/20/", () =>
        HttpResponse.json({
          sku: "HAZET-900/20",
          category: { id: 10, name: "Sockets" },
          price: "1200.00",
          currency: "EGP",
          is_active: true,
          translations: [
            { language_code: "ar", name: "لقمة هازيت", description: "وصف" },
            { language_code: "en", name: "HAZET Socket", description: "Desc" },
          ],
          images: currentImages,
        })
      ),
      http.patch("/api/v1/products/HAZET-900/20/", async ({ request }) => {
        patchPayload = await request.json();
        return HttpResponse.json({
          sku: "HAZET-900/20",
          category: { id: 10, name: "Sockets" },
          price: patchPayload.price,
          currency: "EGP",
          is_active: true,
          translations: patchPayload.translations,
          images: currentImages,
        });
      }),
      http.post("/api/v1/products/HAZET-900/20/images/", () => {
        uploadAttempts += 1;
        if (shouldFailUpload) {
          return HttpResponse.json(
            { error: { code: "IMAGE_INVALID", message: "Image upload rejected." } },
            { status: 400 }
          );
        }
        return HttpResponse.json(
          {
            id: 103,
            url: "/media/products/img3.png",
            alt_text: null,
            is_primary: false,
            display_order: 2,
          },
          { status: 201 }
        );
      }),
      http.patch("/api/v1/products/HAZET-900/20/images/102/", () => {
        setPrimaryCalled = true;
        return HttpResponse.json({ id: 102, is_primary: true });
      }),
      http.delete("/api/v1/products/HAZET-900/20/images/102/", () => {
        deleteCalled = true;
        return new HttpResponse(null, { status: 204 });
      })
    );

    renderCatalogApp({ initialEntries: ["/en/admin/products/HAZET-900/20"] });

    expect(await screen.findByTestId("admin-product-detail-page")).toBeInTheDocument();
    expect(screen.getByLabelText("SKU")).toHaveValue("HAZET-900/20");
    expect(screen.getByLabelText("SKU")).toBeDisabled();
    expect(screen.getByLabelText("Currency")).toHaveValue("EGP");

    // Save updated price
    const priceInput = screen.getByLabelText(/Price/i);
    await user.clear(priceInput);
    await user.type(priceInput, "1350");
    await user.click(screen.getByTestId("product-save-submit"));

    await waitFor(() => {
      expect(patchPayload).not.toBeNull();
    });
    expect(patchPayload.price).toBe("1350.00");
    expect(patchPayload.sku).toBeUndefined();

    // Set primary image
    await user.click(screen.getByTestId("set-primary-image-102"));
    await waitFor(() => expect(setPrimaryCalled).toBe(true));

    // Delete image with confirmation modal
    await user.click(screen.getByTestId("delete-image-102"));
    const dialog = await screen.findByRole("dialog");
    const confirmBtn = within(dialog).getByRole("button", { name: "Delete" });
    await user.click(confirmBtn);
    await waitFor(() => expect(deleteCalled).toBe(true));

    // Upload image: failed upload shows error and does NOT clear file input
    const fileInput = screen.getByTestId("product-image-file-input");
    const pngFile = new File(["bytes"], "photo.png", { type: "image/png" });
    await user.upload(fileInput, pngFile);
    expect(fileInput.value).toContain("photo.png");

    await user.click(screen.getByTestId("product-image-upload-submit"));
    expect(await screen.findByTestId("product-image-error")).toHaveTextContent(
      "Image upload rejected."
    );
    expect(fileInput.value).toContain("photo.png");

    // Successful upload clears the actual DOM file input value
    shouldFailUpload = false;
    await user.click(screen.getByTestId("product-image-upload-submit"));
    await waitFor(() => expect(uploadAttempts).toBe(2));
    await waitFor(() => expect(fileInput.value).toBe(""));
  });
});

describe("WP-F06: Admin Categories Management (API-027..030, Decision 3 & 4)", () => {
  it("lists categories, creates a category, fetches bilingual AR/EN in parallel on edit, warns on partial failure, and surfaces 409 CATEGORY_IN_USE", async () => {
    const user = userEvent.setup();
    let createdPayload = null;
    let failEnglish = true;

    setupAuthHandlers();
    server.use(
      http.get("/api/v1/categories/", () =>
        HttpResponse.json({
          count: 1,
          next: null,
          previous: null,
          results: [{ id: 5, name: "Wrenches", description: "Torque wrenches", is_active: true }],
        })
      ),
      http.post("/api/v1/categories/", async ({ request }) => {
        createdPayload = await request.json();
        return HttpResponse.json({ id: 6, name: "Pliers", is_active: true }, { status: 201 });
      }),
      http.get("/api/v1/categories/5/", ({ request }) => {
        const lang = new URL(request.url).searchParams.get("lang");
        if (lang === "ar") {
          return HttpResponse.json({
            id: 5,
            name: "مفاتيح ربط",
            description: "وصف عربي",
            is_active: true,
          });
        }
        if (failEnglish) {
          return HttpResponse.json(
            { error: { code: "SERVER_ERROR", message: "EN failed" } },
            { status: 500 }
          );
        }
        return HttpResponse.json({
          id: 5,
          name: "Wrenches",
          description: "Torque wrenches",
          is_active: true,
        });
      }),
      http.patch("/api/v1/categories/5/", () =>
        HttpResponse.json(
          {
            error: {
              code: "CATEGORY_IN_USE",
              message: "Cannot deactivate a category that still has active products.",
            },
          },
          { status: 409 }
        )
      )
    );

    renderCatalogApp({ initialEntries: ["/en/admin/categories"] });

    expect(await screen.findByTestId("admin-categories-table")).toBeInTheDocument();
    expect(screen.getByTestId("admin-category-row-5")).toHaveTextContent("Wrenches");

    // Create category modal
    await user.click(screen.getByTestId("admin-new-category-button"));
    await user.type(await screen.findByLabelText(/Arabic Name/i), "كماشات");
    await user.type(screen.getByLabelText(/English Name/i), "Pliers");
    await user.click(screen.getByTestId("admin-category-submit"));

    await waitFor(() => expect(createdPayload).not.toBeNull());
    expect(createdPayload.translations).toHaveLength(2);

    // Edit category modal -> triggers parallel AR/EN fetch with partial failure
    await user.click(screen.getByTestId("admin-edit-category-5"));
    expect(await screen.findByTestId("category-bilingual-partial-warning")).toBeInTheDocument();
    expect(screen.getByLabelText(/Arabic Name/i)).toHaveValue("مفاتيح ربط");

    // Retry bilingual fetch -> both AR & EN now populate
    failEnglish = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(screen.getByLabelText(/English Name/i)).toHaveValue("Wrenches");
    });

    // Attempt deactivation -> 409 CATEGORY_IN_USE error shown
    const editDialog = screen.getByRole("dialog");
    await user.click(within(editDialog).getByLabelText("Active"));
    await user.click(screen.getByTestId("admin-category-submit"));
    expect(await screen.findByTestId("category-form-error")).toHaveTextContent(
      /still has active products/i
    );
  });
});
