import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";

import { CatalogFilters } from "../../components/storefront/CatalogFilters.jsx";
import { CategoryCard } from "../../components/storefront/CategoryCard.jsx";
import { CursorPagination } from "../../components/storefront/CursorPagination.jsx";
import { ProductGrid } from "../../components/storefront/ProductGrid.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { useAuth } from "../../contexts/AuthContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { DEFAULT_LOCALE, isSupportedLocale } from "../../localization/localeConfig.js";
import {
  ALLOWED_PRODUCT_ORDERINGS,
  MIN_SEARCH_LENGTH,
  catalogQueryKeys,
  fetchCategories,
  fetchProducts,
} from "../../services/catalogService.js";
import { createServerApiClient } from "../../services/serverApiClient.js";
import { buildPageMeta } from "../../utils/seo.js";

const CATALOG_CATEGORIES_LIMIT = 50;

function parseCatalogSearchParams(searchParams, { allowPriceOrdering = false } = {}) {
  const rawCategory = (searchParams.get("category") || "").trim();
  const category = /^\d+$/.test(rawCategory) ? rawCategory : "";

  const rawSearch = (searchParams.get("search") || "").trim();
  const search = rawSearch.length >= MIN_SEARCH_LENGTH ? rawSearch : "";

  const rawOrdering = (searchParams.get("ordering") || "").trim();
  const isAllowedOrdering = ALLOWED_PRODUCT_ORDERINGS.includes(rawOrdering);
  const isPriceOrdering = rawOrdering === "price" || rawOrdering === "-price";
  const ordering =
    isAllowedOrdering && (!isPriceOrdering || allowPriceOrdering) ? rawOrdering : "id";

  const cursor = (searchParams.get("cursor") || "").trim();

  return { category, search, ordering, cursor };
}

export function meta({ params }) {
  const locale = params.lang === "en" ? "en" : "ar";
  return buildPageMeta({
    title: locale === "ar" ? "كتالوج المنتجات" : "Product Catalog",
    description:
      locale === "ar"
        ? "تصفح وابحث في كتالوج منتجات ToolHub للأدوات الاحترافية."
        : "Browse and search ToolHub's professional industrial tools catalog.",
    locale,
    canonicalPath: `/${locale}/products`,
    alternates: [
      { hrefLang: "ar", href: "/ar/products" },
      { hrefLang: "en", href: "/en/products" },
    ],
  });
}

export async function loader({ params, request }) {
  const locale = isSupportedLocale(params.lang) ? params.lang : DEFAULT_LOCALE;
  const url = new URL(request.url);
  const filters = parseCatalogSearchParams(url.searchParams, { allowPriceOrdering: false });
  const serverClient = createServerApiClient({ locale });

  const [categoriesResult, productsResult] = await Promise.allSettled([
    fetchCategories({ pageSize: CATALOG_CATEGORIES_LIMIT, lang: locale }, serverClient),
    fetchProducts(
      {
        category: filters.category || undefined,
        search: filters.search || undefined,
        ordering: filters.ordering,
        cursor: filters.cursor || undefined,
        lang: locale,
      },
      serverClient
    ),
  ]);

  return {
    locale,
    filters,
    categories: categoriesResult.status === "fulfilled" ? categoriesResult.value : null,
    products: productsResult.status === "fulfilled" ? productsResult.value : null,
  };
}

export default function ProductsCatalogRoute({ loaderData } = {}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { locale, t } = useLocale();
  const { isAuthenticated } = useAuth();

  const filters = parseCatalogSearchParams(searchParams, {
    allowPriceOrdering: isAuthenticated,
  });

  const matchesLoaderParams =
    loaderData?.locale === locale &&
    loaderData?.filters?.category === filters.category &&
    loaderData?.filters?.search === filters.search &&
    loaderData?.filters?.ordering === filters.ordering &&
    loaderData?.filters?.cursor === filters.cursor;

  const categoriesQuery = useQuery({
    queryKey: catalogQueryKeys.categories({ pageSize: CATALOG_CATEGORIES_LIMIT, lang: locale }),
    queryFn: () => fetchCategories({ pageSize: CATALOG_CATEGORIES_LIMIT, lang: locale }),
    initialData:
      loaderData?.locale === locale && loaderData?.categories ? loaderData.categories : undefined,
  });

  const productsQuery = useQuery({
    queryKey: catalogQueryKeys.products({
      category: filters.category || null,
      search: filters.search || null,
      ordering: filters.ordering,
      cursor: filters.cursor || null,
      lang: locale,
      isAuthenticated,
    }),
    queryFn: () =>
      fetchProducts({
        category: filters.category || undefined,
        search: filters.search || undefined,
        ordering: filters.ordering,
        cursor: filters.cursor || undefined,
        lang: locale,
      }),
    initialData:
      matchesLoaderParams && !isAuthenticated && loaderData?.products
        ? loaderData.products
        : undefined,
  });

  const categories = categoriesQuery.data?.results ?? [];
  const products = productsQuery.data?.results ?? [];
  const nextCursor = productsQuery.data?.nextCursor ?? null;
  const previousCursor = productsQuery.data?.previousCursor ?? null;
  const hasPrevious = Boolean(productsQuery.data?.previous);
  const hasNext = Boolean(productsQuery.data?.next);

  function updateCriteria(nextChanges) {
    const next = new URLSearchParams(searchParams);
    next.delete("cursor");
    for (const [key, value] of Object.entries(nextChanges)) {
      if (
        value === undefined ||
        value === null ||
        value === "" ||
        (key === "ordering" && value === "id")
      ) {
        next.delete(key);
      } else {
        next.set(key, String(value));
      }
    }
    setSearchParams(next);
  }

  function handleCursorNavigation(targetCursor) {
    const next = new URLSearchParams(searchParams);
    if (targetCursor) {
      next.set("cursor", targetCursor);
    } else {
      next.delete("cursor");
    }
    setSearchParams(next);
  }

  function handleReset() {
    setSearchParams(new URLSearchParams());
  }

  const hasActiveFilters = Boolean(
    filters.category || filters.search || (filters.ordering && filters.ordering !== "id")
  );

  return (
    <section data-testid="catalog-page">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <h1 className="h2 mb-0">{t("catalog.title")}</h1>
      </div>

      {categories.length > 0 && (
        <nav aria-label={t("catalog.categoriesTitle")} className="mb-4">
          <div className="row row-cols-2 row-cols-sm-3 row-cols-md-4 row-cols-lg-6 g-2">
            {categories.map((cat) => (
              <div key={cat.id} className="col">
                <CategoryCard
                  category={cat}
                  locale={locale}
                  active={String(cat.id) === filters.category}
                />
              </div>
            ))}
          </div>
        </nav>
      )}

      <CatalogFilters
        categories={categories}
        selectedCategory={filters.category}
        searchValue={filters.search}
        ordering={filters.ordering}
        showPriceSort={isAuthenticated}
        onSearchSubmit={(val) => updateCriteria({ search: val })}
        onCategoryChange={(val) => updateCriteria({ category: val })}
        onOrderingChange={(val) => updateCriteria({ ordering: val })}
        onReset={handleReset}
        t={t}
      />

      <ProductGrid
        products={products}
        locale={locale}
        t={t}
        loading={productsQuery.isPending}
        error={productsQuery.isError ? productsQuery.error : null}
        onRetry={() => productsQuery.refetch()}
        emptyAction={
          hasActiveFilters ? (
            <AppButton type="button" variant="outline-primary" onClick={handleReset}>
              {t("catalog.clearFilters")}
            </AppButton>
          ) : null
        }
      />

      <CursorPagination
        hasPrevious={hasPrevious}
        hasNext={hasNext}
        onPrevious={() => handleCursorNavigation(previousCursor)}
        onNext={() => handleCursorNavigation(nextCursor)}
        disabled={productsQuery.isFetching}
        t={t}
      />
    </section>
  );
}
