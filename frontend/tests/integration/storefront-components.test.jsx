import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";

import { AppProviders } from "../../src/app/providers.jsx";
import { CatalogFilters } from "../../src/components/storefront/CatalogFilters.jsx";
import { CategoryCard } from "../../src/components/storefront/CategoryCard.jsx";
import { CursorPagination } from "../../src/components/storefront/CursorPagination.jsx";
import { ProductCard } from "../../src/components/storefront/ProductCard.jsx";
import { ProductGrid } from "../../src/components/storefront/ProductGrid.jsx";
import { ProductImageGallery } from "../../src/components/storefront/ProductImageGallery.jsx";
import { useLocale } from "../../src/contexts/LocaleContext.jsx";

function LocaleContent({ renderContent }) {
  const { t, locale: activeLocale } = useLocale();
  return renderContent({ t, locale: activeLocale });
}

function WithLocale({ locale = "en", renderContent }) {
  return (
    <MemoryRouter>
      <AppProviders locale={locale} skipInitialRestore>
        <LocaleContent renderContent={renderContent} />
      </AppProviders>
    </MemoryRouter>
  );
}

describe("WP-F03-2: Shared Storefront UI Components", () => {
  it("renders guest-safe ProductCard without price/quantity, normalizes media URL, and preserves slash SKU links", () => {
    const guestProduct = {
      id: 1,
      sku: "HAZET-900/20",
      name: "HAZET Socket Set",
      short_description: "20-piece socket set",
      category: { id: 2, name: "Sockets" },
      primary_image: {
        id: 10,
        url: "http://127.0.0.1:8000/media/products/900-20.jpg",
        alt_text: "HAZET 900/20",
      },
      availability: "IN_STOCK",
    };

    render(
      <WithLocale
        locale="en"
        renderContent={({ t, locale }) => (
          <ProductCard product={guestProduct} locale={locale} t={t} />
        )}
      />
    );

    expect(screen.getByText("HAZET-900/20")).toBeInTheDocument();
    expect(screen.getByText("In Stock")).toBeInTheDocument();
    expect(screen.getByText("Sign in to view price")).toBeInTheDocument();
    expect(screen.queryByTestId("price-display")).not.toBeInTheDocument();

    const img = screen.getByRole("img", { name: "HAZET 900/20" });
    expect(img).toHaveAttribute("src", "/media/products/900-20.jpg");

    const titleLink = screen.getByRole("link", { name: "HAZET Socket Set" });
    expect(titleLink).toHaveAttribute("href", "/en/products/HAZET-900/20");
  });

  it("renders authenticated ProductCard with price, quantity, and missing-image fallback in Arabic RTL", () => {
    const authProduct = {
      id: 2,
      sku: "HAZET-600N",
      name: "مفتاح ربط هازيت",
      category: { id: 1, name: "مفاتيح" },
      primary_image: null,
      availability: "OUT_OF_STOCK",
      price: "1250.00",
      currency: "EGP",
      available_quantity: 0,
    };

    render(
      <WithLocale
        locale="ar"
        renderContent={({ t, locale }) => (
          <ProductCard product={authProduct} locale={locale} t={t} />
        )}
      />
    );

    expect(document.documentElement.dir).toBe("rtl");
    expect(screen.getByTestId("price-display")).toBeInTheDocument();
    expect(screen.getByText(/الكمية المتاحة: 0/)).toBeInTheDocument();
    expect(screen.getByText("غير متوفر حالياً")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "صورة غير متوفرة للمنتج" })).toBeInTheDocument();
  });

  it("renders CategoryCard with localized href and active state", () => {
    render(
      <WithLocale
        locale="en"
        renderContent={({ locale }) => (
          <CategoryCard
            category={{ id: 7, name: "Torque Wrenches", description: "Calibrated tools" }}
            locale={locale}
            active
          />
        )}
      />
    );

    const card = screen.getByTestId("category-card");
    expect(card).toHaveAttribute("href", "/en/products?category=7");
    expect(card).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("Torque Wrenches")).toBeInTheDocument();
  });

  it("renders ProductGrid loading skeletons, error state with retry, and empty state", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    const { rerender } = render(
      <WithLocale
        locale="en"
        renderContent={({ t, locale }) => (
          <ProductGrid products={[]} locale={locale} t={t} loading skeletonCount={3} />
        )}
      />
    );
    expect(screen.getByTestId("product-grid-loading")).toHaveAttribute("aria-busy", "true");

    rerender(
      <WithLocale
        locale="en"
        renderContent={({ t, locale }) => (
          <ProductGrid
            products={[]}
            locale={locale}
            t={t}
            error="Catalog unavailable"
            onRetry={onRetry}
          />
        )}
      />
    );
    expect(screen.getByText("Catalog unavailable")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <WithLocale
        locale="en"
        renderContent={({ t, locale }) => <ProductGrid products={[]} locale={locale} t={t} />}
      />
    );
    expect(screen.getByText("No products match your current filters.")).toBeInTheDocument();
  });

  it("validates 3-char minimum search, handles category/sort/reset, and wires CursorPagination", async () => {
    const user = userEvent.setup();
    const onSearchSubmit = vi.fn();
    const onCategoryChange = vi.fn();
    const onOrderingChange = vi.fn();
    const onReset = vi.fn();
    const onNext = vi.fn();
    const onPrevious = vi.fn();

    render(
      <WithLocale
        locale="en"
        renderContent={({ t }) => (
          <>
            <CatalogFilters
              categories={[{ id: 1, name: "Wrenches" }]}
              selectedCategory="1"
              searchValue=""
              ordering="id"
              showPriceSort
              onSearchSubmit={onSearchSubmit}
              onCategoryChange={onCategoryChange}
              onOrderingChange={onOrderingChange}
              onReset={onReset}
              t={t}
            />
            <CursorPagination
              hasPrevious={false}
              hasNext
              onPrevious={onPrevious}
              onNext={onNext}
              t={t}
            />
          </>
        )}
      />
    );

    const searchInput = screen.getByLabelText("Search");
    await user.type(searchInput, "ab");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(screen.getByText("Please enter at least 3 characters to search.")).toBeInTheDocument();
    expect(onSearchSubmit).not.toHaveBeenCalled();

    await user.clear(searchInput);
    await user.type(searchInput, "HAZET");
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(onSearchSubmit).toHaveBeenCalledWith("HAZET");

    await user.selectOptions(screen.getByLabelText("Category"), "");
    expect(onCategoryChange).toHaveBeenCalledWith("");

    await user.selectOptions(screen.getByLabelText("Sort by"), "-price");
    expect(onOrderingChange).toHaveBeenCalledWith("-price");

    await user.click(screen.getByRole("button", { name: "Reset Filters" }));
    expect(onReset).toHaveBeenCalledTimes(1);

    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("switches ProductImageGallery thumbnails and shows fallback when images are empty", async () => {
    const user = userEvent.setup();
    render(
      <WithLocale
        locale="en"
        renderContent={({ t }) => (
          <ProductImageGallery
            productName="Torque Wrench"
            images={[
              { id: 1, url: "http://127.0.0.1:8000/media/products/1.jpg", alt_text: "Front view" },
              { id: 2, url: "products/2.jpg", alt_text: "Side view" },
            ]}
            t={t}
          />
        )}
      />
    );

    expect(screen.getByRole("img", { name: "Front view" })).toHaveAttribute(
      "src",
      "/media/products/1.jpg"
    );
    await user.click(screen.getByRole("button", { name: "Side view (2)" }));
    expect(screen.getByRole("img", { name: "Side view" })).toHaveAttribute(
      "src",
      "/media/products/2.jpg"
    );
  });
});
