import { useQuery } from "@tanstack/react-query";
import { motion, MotionConfig, useReducedMotion } from "motion/react";
import { FiDownload, FiFileText, FiGlobe, FiShoppingBag } from "react-icons/fi";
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
const MOTION_EASE = [0.16, 1, 0.3, 1];

function revealProps(prefersReducedMotion) {
  if (prefersReducedMotion || typeof IntersectionObserver === "undefined") {
    return {
      initial: { opacity: 1, y: 0 },
      animate: { opacity: 1, y: 0 },
      transition: { duration: 0 },
    };
  }
  return {
    initial: { opacity: 1, y: 0 },
    whileInView: { opacity: [0.85, 1], y: [14, 0] },
    viewport: { once: true, amount: "some" },
    transition: { duration: 0.45, ease: MOTION_EASE },
  };
}

export function meta({ params }) {
  const locale = params.lang === "en" ? "en" : "ar";
  return buildPageMeta({
    title: locale === "ar" ? "الرئيسية" : "Home",
    description:
      locale === "ar"
        ? "HAZET — أدوات صناعية دقيقة مصممة للمحترفين"
        : "HAZET — Precision Industrial Tools Engineered for Professionals",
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
  const { isAuthenticated, role } = useAuth();
  const prefersReducedMotion = Boolean(useReducedMotion());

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
  const b2bTarget =
    isAuthenticated && role === "CUSTOMER" ? `/${locale}/quotations` : `/${locale}/register`;

  const whyPillars = [
    { num: "01", Icon: FiFileText, title: t("landing.whyB2bTitle"), desc: t("landing.whyB2bDesc") },
    {
      num: "02",
      Icon: FiDownload,
      title: t("landing.whyInvoicesTitle"),
      desc: t("landing.whyInvoicesDesc"),
    },
    {
      num: "03",
      Icon: FiShoppingBag,
      title: t("landing.whyCheckoutTitle"),
      desc: t("landing.whyCheckoutDesc"),
    },
    {
      num: "04",
      Icon: FiGlobe,
      title: t("landing.whyBilingualTitle"),
      desc: t("landing.whyBilingualDesc"),
    },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <div data-testid="foundation-home" data-locale={locale} data-dir={dir}>
        {/* 1. Full-Background Editorial Hero (Serco-Hero-Section.jpeg) */}
        <section className="th-storefront-hero" aria-labelledby="home-hero-heading">
          <div className="container">
            <motion.div
              className="th-hero-content"
              initial={prefersReducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={
                prefersReducedMotion ? { duration: 0 } : { duration: 0.55, ease: MOTION_EASE }
              }
            >
              <span className="th-hero-eyebrow">{t("landing.heroEyebrow")}</span>
              <h1 id="home-hero-heading" className="th-hero-title">
                {t("landing.heroTitle")}
              </h1>
              <p className="th-hero-subtitle">{t("landing.heroSubtitle")}</p>
              <div className="d-flex flex-wrap gap-2">
                <Link to={`/${locale}/products`} className="btn th-btn-accent">
                  {t("landing.heroPrimaryCta")}
                </Link>
                <Link to={b2bTarget} className="btn btn-outline-light">
                  {t("landing.heroSecondaryCta")}
                </Link>
              </div>
            </motion.div>
          </div>
        </section>

        {/* 2. Category Discovery */}
        <motion.section
          className="th-storefront-section"
          aria-labelledby="home-categories-heading"
          {...revealProps(prefersReducedMotion)}
        >
          <div className="th-section-header">
            <h2 id="home-categories-heading" className="th-section-title">
              {t("catalog.categoriesTitle")}
            </h2>
            <Link to={`/${locale}/products`} className="small text-decoration-none fw-semibold">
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
        </motion.section>

        {/* 3. Featured / Latest Products */}
        <motion.section
          className="th-storefront-section"
          aria-labelledby="home-products-heading"
          {...revealProps(prefersReducedMotion)}
        >
          <div className="th-section-header">
            <h2 id="home-products-heading" className="th-section-title">
              {t("catalog.latestProducts")}
            </h2>
            <Link to={`/${locale}/products`} className="small text-decoration-none fw-semibold">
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
        </motion.section>

        {/* 4. HAZET Editorial Brand Showcase */}
        <motion.section
          className="th-storefront-section"
          aria-labelledby="home-hazet-heading"
          {...revealProps(prefersReducedMotion)}
        >
          <div className="th-hazet-showcase d-flex flex-column flex-md-row align-items-md-center justify-content-between gap-4">
            <div>
              <span className="th-hero-eyebrow text-primary">{t("landing.hazetEyebrow")}</span>
              <h2 id="home-hazet-heading" className="th-section-title mb-2">
                {t("landing.hazetTitle")}
              </h2>
              <p className="small text-muted mb-0" style={{ maxWidth: "60ch" }}>
                {t("landing.hazetBody")}
              </p>
            </div>
            <div className="flex-shrink-0">
              <Link to={`/${locale}/products`} className="btn btn-primary btn-sm">
                {t("landing.hazetCta")}
              </Link>
            </div>
          </div>
        </motion.section>

        {/* 5. Numbered Editorial Pillars */}
        <motion.section
          className="th-storefront-section"
          aria-labelledby="home-why-heading"
          {...revealProps(prefersReducedMotion)}
        >
          <div className="th-section-header">
            <div>
              <h2 id="home-why-heading" className="th-section-title mb-1">
                {t("landing.whyTitle")}
              </h2>
              <p className="text-muted small mb-0">{t("landing.whySubtitle")}</p>
            </div>
          </div>
          <div className="row row-cols-1 row-cols-sm-2 row-cols-lg-4 g-4">
            {whyPillars.map(({ num, Icon, title, desc }) => (
              <div key={num} className="col">
                <div className="th-pillar-card">
                  <div className="d-flex align-items-center justify-content-between mb-2">
                    <span className="th-pillar-num mb-0">{num}</span>
                    <Icon size={17} className="th-pillar-icon" aria-hidden="true" />
                  </div>
                  <h3 className="th-pillar-title">{title}</h3>
                  <p className="th-pillar-desc mb-0">{desc}</p>
                </div>
              </div>
            ))}
          </div>
        </motion.section>

        {/* 6. B2B / Bulk Orders / RFQ Band */}
        <motion.section
          className="th-storefront-section th-b2b-section"
          aria-labelledby="home-b2b-heading"
          {...revealProps(prefersReducedMotion)}
        >
          <div className="container">
            <div className="th-b2b-banner d-flex flex-column flex-md-row align-items-md-center justify-content-between gap-4">
              <div>
                <span className="th-b2b-eyebrow">{t("landing.b2bEyebrow")}</span>
                <h2 id="home-b2b-heading" className="th-section-title mb-2">
                  {t("landing.b2bTitle")}
                </h2>
                <p className="small text-muted mb-0" style={{ maxWidth: "58ch" }}>
                  {t("landing.b2bBody")}
                </p>
              </div>
              <div className="flex-shrink-0">
                <Link to={b2bTarget} className="btn btn-primary btn-sm">
                  {isAuthenticated && role === "CUSTOMER"
                    ? t("landing.b2bCtaQuote")
                    : t("landing.b2bCtaRegister")}
                </Link>
              </div>
            </div>
          </div>
        </motion.section>

        {/* 7. Final CTA */}
        <section className="th-storefront-section" aria-labelledby="home-final-cta-heading">
          <div className="th-final-cta">
            <h2 id="home-final-cta-heading" className="th-section-title mb-2">
              {t("landing.finalCtaTitle")}
            </h2>
            <p className="small text-muted mb-3">{t("landing.finalCtaBody")}</p>
            <div className="d-flex flex-wrap justify-content-center gap-2">
              <Link to={`/${locale}/products`} className="btn btn-primary btn-sm">
                {t("landing.heroPrimaryCta")}
              </Link>
              {!isAuthenticated ? (
                <Link to={`/${locale}/register`} className="btn th-btn-accent btn-sm">
                  {t("nav.register")}
                </Link>
              ) : null}
            </div>
          </div>
        </section>
      </div>
    </MotionConfig>
  );
}
