import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "react-bootstrap";
import { Link, data as routerData, useParams } from "react-router";
import { toast } from "react-toastify";

import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { PageSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { ProductImageGallery } from "../../components/storefront/ProductImageGallery.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { useAuth } from "../../contexts/AuthContext.jsx";
import { useCart } from "../../contexts/CartContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { DEFAULT_LOCALE, isSupportedLocale } from "../../localization/localeConfig.js";
import {
  catalogQueryKeys,
  encodeSkuPath,
  fetchProductBySku,
} from "../../services/catalogService.js";
import { createServerApiClient } from "../../services/serverApiClient.js";
import { buildPageMeta } from "../../utils/seo.js";

function decodeSkuSplat(rawSplat) {
  if (typeof rawSplat !== "string") return "";
  const trimmed = rawSplat.replace(/^\/+|\/+$/g, "");
  if (!trimmed) return "";
  return trimmed
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/");
}

export function meta({ params, data }) {
  const locale = params.lang === "en" ? "en" : "ar";
  const product = data?.product;
  const sku = data?.sku || decodeSkuSplat(params["*"]);
  const encodedSku = sku ? encodeSkuPath(sku) : "";

  const title = product
    ? `${product.name} (${product.sku})`
    : locale === "ar"
      ? "تفاصيل المنتج"
      : "Product Details";

  const description =
    product?.short_description ||
    product?.description ||
    (locale === "ar"
      ? "عرض تفاصيل المنتج والمواصفات المتاحة على منصة ToolHub."
      : "View product details and availability on ToolHub.");

  return buildPageMeta({
    title,
    description,
    locale,
    canonicalPath: encodedSku ? `/${locale}/products/${encodedSku}` : `/${locale}/products`,
    alternates: encodedSku
      ? [
          { hrefLang: "ar", href: `/ar/products/${encodedSku}` },
          { hrefLang: "en", href: `/en/products/${encodedSku}` },
        ]
      : [],
  });
}

export async function loader({ params }) {
  const locale = isSupportedLocale(params.lang) ? params.lang : DEFAULT_LOCALE;
  const sku = decodeSkuSplat(params["*"]);

  if (!sku) {
    return routerData(
      { locale, sku: "", product: null, notFound: true, ssrError: null },
      { status: 404 }
    );
  }

  const serverClient = createServerApiClient({ locale });
  try {
    const product = await fetchProductBySku(sku, { lang: locale }, serverClient);
    return { locale, sku, product, notFound: false, ssrError: null };
  } catch (err) {
    if (err?.status === 404) {
      return routerData(
        { locale, sku, product: null, notFound: true, ssrError: null },
        { status: 404 }
      );
    }
    return {
      locale,
      sku,
      product: null,
      notFound: false,
      ssrError: err?.message || "Failed to load product.",
    };
  }
}

export default function ProductDetailRoute({ loaderData } = {}) {
  const params = useParams();
  const { locale, t } = useLocale();
  const { isAuthenticated, role } = useAuth();
  const { addItem, canUseCart } = useCart();
  const [quantity, setQuantity] = useState(1);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState(null);

  const sku = decodeSkuSplat(params["*"]) || loaderData?.sku || "";
  const matchesLoader = loaderData?.locale === locale && loaderData?.sku === sku;

  const productQuery = useQuery({
    queryKey: catalogQueryKeys.product(sku, { lang: locale, isAuthenticated }),
    queryFn: () => fetchProductBySku(sku, { lang: locale }),
    enabled: Boolean(sku) && !(matchesLoader && loaderData?.notFound && !isAuthenticated),
    initialData:
      matchesLoader && !isAuthenticated && loaderData?.product ? loaderData.product : undefined,
    retry: (failureCount, error) => (error?.status === 404 ? false : failureCount < 1),
  });

  const isNotFound =
    !sku ||
    (matchesLoader && loaderData?.notFound && !productQuery.data) ||
    productQuery.error?.status === 404;

  if (isNotFound) {
    return (
      <section data-testid="product-not-found">
        <EmptyState
          title={t("catalog.productNotFound")}
          action={
            <Link to={`/${locale}/products`} className="btn btn-primary">
              {t("catalog.backToCatalog")}
            </Link>
          }
        />
      </section>
    );
  }

  if (productQuery.isPending) {
    return <PageSkeleton />;
  }

  if (productQuery.isError) {
    return (
      <ErrorState
        title={t("common.errorGeneric")}
        message={productQuery.error?.message || t("common.errorGeneric")}
        onRetry={() => productQuery.refetch()}
        retryLabel={t("common.retry")}
      />
    );
  }

  const product = productQuery.data;
  if (!product) {
    return (
      <EmptyState
        title={t("catalog.productNotFound")}
        action={
          <Link to={`/${locale}/products`} className="btn btn-primary">
            {t("catalog.backToCatalog")}
          </Link>
        }
      />
    );
  }

  const galleryImages =
    Array.isArray(product.images) && product.images.length > 0
      ? product.images
      : product.primary_image
        ? [product.primary_image]
        : [];

  const hasPrice = product.price !== undefined && product.price !== null && product.price !== "";
  const hasQty = typeof product.available_quantity === "number";

  const availabilityLabel =
    product.availability === "IN_STOCK"
      ? t("catalog.inStock")
      : product.availability === "OUT_OF_STOCK"
        ? t("catalog.outOfStock")
        : null;

  return (
    <article data-testid="product-detail-page">
      <nav aria-label={t("catalog.breadcrumbLabel")} className="mb-3">
        <ol className="breadcrumb mb-0">
          <li className="breadcrumb-item">
            <Link to={`/${locale}/products`}>{t("catalog.backToCatalog")}</Link>
          </li>
          {product.category?.id && product.category?.name && (
            <li className="breadcrumb-item">
              <Link
                to={`/${locale}/products?category=${encodeURIComponent(String(product.category.id))}`}
              >
                {product.category.name}
              </Link>
            </li>
          )}
          <li className="breadcrumb-item active" aria-current="page">
            {product.sku}
          </li>
        </ol>
      </nav>

      <div className="row g-4">
        <div className="col-12 col-lg-6">
          <ProductImageGallery images={galleryImages} productName={product.name} t={t} />
        </div>

        <div className="col-12 col-lg-6">
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
            <span className="text-muted small" data-testid="product-sku">
              {t("catalog.skuLabel")}: {product.sku}
            </span>
            {availabilityLabel && (
              <StatusBadge
                status={product.availability === "IN_STOCK" ? "ACTIVE" : "DEACTIVATED"}
                label={availabilityLabel}
              />
            )}
          </div>

          <h1 className="h2 mb-2 text-break">{product.name}</h1>

          {product.category?.id && product.category?.name && (
            <p className="text-muted small mb-3">
              {t("catalog.categoryLabel")}:{" "}
              <Link
                to={`/${locale}/products?category=${encodeURIComponent(String(product.category.id))}`}
                className="text-decoration-none"
              >
                {product.category.name}
              </Link>
            </p>
          )}

          <div className="th-card p-3 mb-4">
            {hasPrice ? (
              <PriceDisplay
                amount={product.price}
                currency={product.currency || "EGP"}
                locale={locale}
                className="fs-4 fw-bold d-block mb-1"
              />
            ) : (
              <p className="mb-0 text-muted" data-testid="guest-price-notice">
                {t("catalog.signInForPrice")}{" "}
                <Link to={`/${locale}/signin`} className="ms-1">
                  {t("nav.signIn")}
                </Link>
              </p>
            )}
            {hasQty && (
              <p className="small text-muted mb-0 mt-1" data-testid="product-available-qty">
                {t("catalog.availableQty")}: {product.available_quantity}
              </p>
            )}

            <div className="mt-3 pt-3 border-top">
              {canUseCart ? (
                <div className="d-flex flex-wrap align-items-center gap-2">
                  <label htmlFor="product-detail-qty" className="visually-hidden">
                    {t("cart.quantityLabel")}
                  </label>
                  <input
                    id="product-detail-qty"
                    type="number"
                    min={1}
                    max={hasQty && product.available_quantity > 0 ? product.available_quantity : undefined}
                    value={quantity}
                    onChange={(e) => {
                      const val = Number.parseInt(e.target.value, 10);
                      setQuantity(Number.isInteger(val) && val >= 1 ? val : 1);
                    }}
                    className="form-control"
                    style={{ width: "5.5rem" }}
                    disabled={adding || product.availability === "OUT_OF_STOCK"}
                    data-testid="product-detail-qty"
                  />
                  <AppButton
                    type="button"
                    variant="primary"
                    disabled={adding || product.availability === "OUT_OF_STOCK"}
                    data-testid="add-to-cart-button"
                    onClick={async () => {
                      setAddError(null);
                      setAdding(true);
                      try {
                        await addItem({
                          product_id: product.id,
                          sku: product.sku,
                          quantity,
                          name: product.name,
                          image_url: product.primary_image?.url || null,
                        });
                        toast.success(t("cart.addedToast"));
                      } catch (err) {
                        setAddError(err?.message || t("cart.loadError"));
                      } finally {
                        setAdding(false);
                      }
                    }}
                  >
                    {adding ? t("cart.adding") : t("cart.addToCart")}
                  </AppButton>
                </div>
              ) : (
                role === "ADMIN" && (
                  <p className="small text-muted mb-0" data-testid="admin-cart-disabled">
                    {t("cart.adminCartDisabled")}
                  </p>
                )
              )}
              {addError && (
                <Alert variant="danger" className="mt-2 mb-0 py-2 small" role="alert">
                  {addError}
                </Alert>
              )}
            </div>
          </div>

          <section aria-labelledby="product-description-heading">
            <h2 id="product-description-heading" className="h5 mb-2">
              {t("catalog.descriptionLabel")}
            </h2>
            <p className="text-secondary text-break mb-0">
              {product.description || product.short_description || t("catalog.noDescription")}
            </p>
          </section>
        </div>
      </div>
    </article>
  );
}
