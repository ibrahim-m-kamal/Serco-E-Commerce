import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { ProductSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { CategoryCard } from "../../components/storefront/CategoryCard.jsx";
import { ProductGrid } from "../../components/storefront/ProductGrid.jsx";
import { useAuth } from "../../contexts/AuthContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { DEFAULT_LOCALE, isSupportedLocale } from "../../localization/localeConfig.js";
import { catalogQueryKeys, fetchCategories, fetchProducts } from "../../services/catalogService.js";
import { createServerApiClient } from "../../services/serverApiClient.js";
import { buildPageMeta } from "../../utils/seo.js";

const HOME_CATEGORIES_LIMIT = 8;
const HOME_PRODUCTS_LIMIT = 8;

export function meta({ params }) {
  const locale = params.lang === "en" ? "en" : "ar";
  return buildPageMeta({
    title: locale === "ar" ? "الرئيسية" : "Home",
    description:
      locale === "ar"
        ? "منصة ToolHub للأدوات الاحترافية — سيركو"
        : "ToolHub professional tools platform — Serco",
    locale,
    canonicalPath: `/${locale}/`,
    alternates: [
      { hrefLang: "ar", href: "/ar/" },
      { hrefLang: "en", href: "/en/" },
    ],
  });
}

export async function loader({ params }) {
  const locale = isSupportedLocale(params.lang) ? params.lang : DEFAULT_LOCALE;
  const serverClient = createServerApiClient({ locale });

  const [categoriesResult, productsResult] = await Promise.allSettled([
    fetchCategories({ pageSize: HOME_CATEGORIES_LIMIT, lang: locale }, serverClient),
    fetchProducts(
      { ordering: "-created_at", pageSize: HOME_PRODUCTS_LIMIT, lang: locale },
      serverClient
    ),
  ]);

  return {
    locale,
    categories: categoriesResult.status === "fulfilled" ? categoriesResult.value : null,
    products: productsResult.status === "fulfilled" ? productsResult.value : null,
    categoriesError:
      categoriesResult.status === "rejected"
        ? categoriesResult.reason?.message || "Failed to load categories."
        : null,
    productsError:
      productsResult.status === "rejected"
        ? productsResult.reason?.message || "Failed to load products."
        : null,
  };
}

export default function StorefrontHome({ loaderData } = {}) {
  const { t, locale, dir } = useLocale();
  const { isAuthenticated } = useAuth();

  const matchesLocale = loaderData?.locale === locale;
  const initialCategories =
    matchesLocale && loaderData?.categories ? loaderData.categories : undefined;
  const initialProducts =
    matchesLocale && !isAuthenticated && loaderData?.products ? loaderData.products : undefined;

  const categoriesQuery = useQuery({
    queryKey: catalogQueryKeys.categories({ pageSize: HOME_CATEGORIES_LIMIT, lang: locale }),
    queryFn: () => fetchCategories({ pageSize: HOME_CATEGORIES_LIMIT, lang: locale }),
    initialData: initialCategories,
  });

  const productsQuery = useQuery({
    queryKey: catalogQueryKeys.products({
      ordering: "-created_at",
      pageSize: HOME_PRODUCTS_LIMIT,
      lang: locale,
      isAuthenticated,
    }),
    queryFn: () =>
      fetchProducts({ ordering: "-created_at", pageSize: HOME_PRODUCTS_LIMIT, lang: locale }),
    initialData: initialProducts,
  });

  const categories = categoriesQuery.data?.results ?? [];
  const products = productsQuery.data?.results ?? [];

  return (
    <div data-testid="foundation-home" data-locale={locale} data-dir={dir}>
      <section className="th-storefront-hero mb-4" aria-labelledby="home-hero-heading">
        <div className="d-flex flex-column flex-md-row align-items-md-center justify-content-between gap-3">
          <div>
            <h1 id="home-hero-heading" className="h2 mb-2">
              {t("brand.name")} — {t("brand.tagline")}
            </h1>
            <p className="text-muted mb-0">{t("catalog.homeHeroSubtitle")}</p>
          </div>
          <div className="flex-shrink-0">
            <Link to={`/${locale}/products`} className="btn btn-primary">
              {t("catalog.browseCatalog")}
            </Link>
          </div>
        </div>
      </section>

      <section className="th-storefront-section" aria-labelledby="home-categories-heading">
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
          <h2 id="home-categories-heading" className="h4 mb-0">
            {t("catalog.categoriesTitle")}
          </h2>
          <Link to={`/${locale}/products`} className="small text-decoration-none">
            {t("catalog.viewAllCategories")}
          </Link>
        </div>

        {categoriesQuery.isPending ? (
          <div
            className="row row-cols-1 row-cols-sm-2 row-cols-md-3 row-cols-lg-4 g-3"
            aria-busy="true"
            data-testid="home-categories-loading"
          >
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="col">
                <ProductSkeleton />
              </div>
            ))}
          </div>
        ) : categoriesQuery.isError ? (
          <ErrorState
            title={t("common.errorGeneric")}
            message={categoriesQuery.error?.message || t("common.errorGeneric")}
            onRetry={() => categoriesQuery.refetch()}
            retryLabel={t("common.retry")}
          />
        ) : categories.length === 0 ? (
          <EmptyState title={t("catalog.noCategories")} />
        ) : (
          <div
            className="row row-cols-1 row-cols-sm-2 row-cols-md-3 row-cols-lg-4 g-3"
            data-testid="home-categories-grid"
          >
            {categories.map((category) => (
              <div key={category.id} className="col">
                <CategoryCard category={category} locale={locale} />
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="th-storefront-section" aria-labelledby="home-products-heading">
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
          <h2 id="home-products-heading" className="h4 mb-0">
            {t("catalog.latestProducts")}
          </h2>
          <Link to={`/${locale}/products`} className="small text-decoration-none">
            {t("catalog.browseCatalog")}
          </Link>
        </div>

        <ProductGrid
          products={products}
          locale={locale}
          t={t}
          loading={productsQuery.isPending}
          error={productsQuery.isError ? productsQuery.error : null}
          onRetry={() => productsQuery.refetch()}
          skeletonCount={4}
        />
      </section>
    </div>
  );
}
