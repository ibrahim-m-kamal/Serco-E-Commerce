import { Link } from "react-router";

import { resolveMediaUrl } from "../../utils/mediaUrl.js";
import { PriceDisplay } from "../common/PriceDisplay.jsx";
import { StatusBadge } from "../common/StatusBadge.jsx";

function buildProductHref(locale, sku) {
  const encodedSku = String(sku || "")
    .trim()
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  return `/${locale}/products/${encodedSku}`;
}

export function ProductCard({ product, locale = "ar", t }) {
  if (!product) return null;

  const imageUrl = resolveMediaUrl(product.primary_image?.url);
  const imageAlt = product.primary_image?.alt_text || product.name || product.sku;
  const href = buildProductHref(locale, product.sku);
  const hasPrice = product.price !== undefined && product.price !== null && product.price !== "";
  const hasQty = typeof product.available_quantity === "number";

  const availabilityLabel =
    product.availability === "IN_STOCK"
      ? t("catalog.inStock")
      : product.availability === "OUT_OF_STOCK"
        ? t("catalog.outOfStock")
        : null;

  return (
    <article
      className="th-card position-relative h-100 d-flex flex-column p-3"
      data-testid="product-card"
    >
      <Link
        to={href}
        className="d-block text-decoration-none mb-3 bg-light rounded overflow-hidden d-flex align-items-center justify-content-center"
        style={{ aspectRatio: "4 / 3" }}
      >
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={imageAlt}
            loading="lazy"
            className="w-100 h-100"
            style={{ objectFit: "contain" }}
          />
        ) : (
          <span
            className="text-muted small px-2 text-center"
            role="img"
            aria-label={t("catalog.imageFallbackAlt")}
          >
            {t("catalog.imageFallbackAlt")}
          </span>
        )}
      </Link>

      <div className="d-flex justify-content-between align-items-start gap-2 mb-1">
        <small className="text-muted text-break">{product.sku}</small>
        {availabilityLabel && (
          <StatusBadge
            status={product.availability === "IN_STOCK" ? "ACTIVE" : "DEACTIVATED"}
            label={availabilityLabel}
          />
        )}
      </div>

      <h3 className="h6 mb-1 text-break">
        <Link to={href} className="text-decoration-none text-dark stretched-link">
          {product.name}
        </Link>
      </h3>

      {product.category?.name && <small className="text-muted mb-2">{product.category.name}</small>}

      {product.short_description && (
        <p className="small text-secondary mb-3 text-break">{product.short_description}</p>
      )}

      <div className="mt-auto pt-2 border-top d-flex justify-content-between align-items-center gap-2">
        {hasPrice ? (
          <PriceDisplay
            amount={product.price}
            currency={product.currency || "EGP"}
            locale={locale}
            className="fw-semibold"
          />
        ) : (
          <span className="small text-muted">{t("catalog.signInForPrice")}</span>
        )}
        {hasQty && (
          <small className="text-muted">
            {t("catalog.availableQty")}: {product.available_quantity}
          </small>
        )}
      </div>
    </article>
  );
}
