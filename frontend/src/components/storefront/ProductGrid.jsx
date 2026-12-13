import { EmptyState } from "../feedback/EmptyState.jsx";
import { ErrorState } from "../feedback/ErrorState.jsx";
import { ProductSkeleton } from "../skeletons/Skeletons.jsx";
import { ProductCard } from "./ProductCard.jsx";

export function ProductGrid({
  products = [],
  locale = "ar",
  t,
  loading = false,
  error = null,
  onRetry,
  skeletonCount = 8,
  emptyTitle,
  emptyAction,
}) {
  if (loading) {
    return (
      <div
        className="row row-cols-1 row-cols-sm-2 row-cols-lg-3 row-cols-xl-4 g-3"
        aria-busy="true"
        data-testid="product-grid-loading"
      >
        {Array.from({ length: skeletonCount }).map((_, idx) => (
          <div key={idx} className="col">
            <ProductSkeleton />
          </div>
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <ErrorState
        title={t("common.errorGeneric")}
        message={typeof error === "string" ? error : error.message || t("common.errorGeneric")}
        onRetry={onRetry}
        retryLabel={t("common.retry")}
      />
    );
  }

  if (!products.length) {
    return <EmptyState title={emptyTitle || t("catalog.noProducts")} action={emptyAction} />;
  }

  return (
    <div
      className="row row-cols-1 row-cols-sm-2 row-cols-lg-3 row-cols-xl-4 g-3"
      data-testid="product-grid"
    >
      {products.map((product) => (
        <div key={product.id ?? product.sku} className="col">
          <ProductCard product={product} locale={locale} t={t} />
        </div>
      ))}
    </div>
  );
}
