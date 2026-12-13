import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";

import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { CursorPagination } from "../../components/storefront/CursorPagination.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminCatalogQueryKeys,
  ALLOWED_PRODUCT_ORDERINGS,
  encodeSkuPath,
  fetchAdminCategories,
  fetchAdminProducts,
  MIN_SEARCH_LENGTH,
} from "../../services/adminCatalogService.js";
import { buildPageMeta } from "../../utils/seo.js";

const DEFAULT_ORDERING = "id";

export function meta({ params }) {
  return buildPageMeta({ title: "Admin Products", locale: params.lang || "ar", noindex: true });
}

function resolveOrdering(raw) {
  return raw && ALLOWED_PRODUCT_ORDERINGS.includes(raw) ? raw : DEFAULT_ORDERING;
}

function resolveIsActive(raw) {
  if (raw === "true") return true;
  if (raw === "false") return false;
  return null;
}

export default function AdminProductsRoute() {
  const { locale, t } = useLocale();
  const [searchParams, setSearchParams] = useSearchParams();

  const category = searchParams.get("category") || "";
  const activeSearch = searchParams.get("search") || "";
  const isActive = resolveIsActive(searchParams.get("is_active"));
  const ordering = resolveOrdering(searchParams.get("ordering"));
  const cursor = searchParams.get("cursor") || null;

  const [searchInput, setSearchInput] = useState(activeSearch);
  const [searchHint, setSearchHint] = useState(null);

  const categoriesQuery = useQuery({
    queryKey: adminCatalogQueryKeys.categoryList({ page: 1, pageSize: 100, lang: locale }),
    queryFn: () => fetchAdminCategories({ page: 1, pageSize: 100, lang: locale }),
    staleTime: 60_000,
  });

  const productsQuery = useQuery({
    queryKey: adminCatalogQueryKeys.productList({
      category: category || null,
      search: activeSearch || null,
      isActive,
      ordering,
      cursor,
      lang: locale,
    }),
    queryFn: () =>
      fetchAdminProducts({
        category: category || undefined,
        search: activeSearch || undefined,
        isActive,
        ordering,
        cursor,
        lang: locale,
      }),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  function updateParams(overrides) {
    const next = {
      category,
      search: activeSearch,
      is_active: isActive === null ? "" : String(isActive),
      ordering,
      cursor: null,
      ...overrides,
    };
    const params = new URLSearchParams();
    if (next.category) params.set("category", next.category);
    if (next.search) params.set("search", next.search);
    if (next.is_active === "true" || next.is_active === "false") {
      params.set("is_active", next.is_active);
    }
    if (next.ordering && next.ordering !== DEFAULT_ORDERING) {
      params.set("ordering", next.ordering);
    }
    if (next.cursor) params.set("cursor", next.cursor);
    setSearchParams(params);
  }

  function handleSearchSubmit(event) {
    event.preventDefault();
    const cleaned = searchInput.trim();
    if (cleaned.length > 0 && cleaned.length < MIN_SEARCH_LENGTH) {
      setSearchHint(t("admin.products.searchMinHint"));
      return;
    }
    setSearchHint(null);
    updateParams({ search: cleaned, cursor: null });
  }

  const categoryOptions = [
    { value: "", label: t("admin.products.allCategories") },
    ...(categoriesQuery.data?.results || []).map((cat) => ({
      value: String(cat.id),
      label: cat.name || `#${cat.id}`,
    })),
  ];

  const statusOptions = [
    { value: "", label: t("admin.products.allStatuses") },
    { value: "true", label: t("admin.products.activeOnly") },
    { value: "false", label: t("admin.products.inactiveOnly") },
  ];

  const sortOptions = [
    { value: "id", label: t("catalog.sortDefault") },
    { value: "-created_at", label: t("catalog.sortNewest") },
    { value: "created_at", label: t("catalog.sortOldest") },
    { value: "price", label: t("catalog.sortPriceAsc") },
    { value: "-price", label: t("catalog.sortPriceDesc") },
  ];

  const data = productsQuery.data;
  const results = data?.results || [];

  return (
    <section data-testid="admin-products-page">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
        <h1 className="h2 mb-0">{t("admin.products.title")}</h1>
        <Link
          to={`/${locale}/admin/products/new`}
          className="btn btn-primary"
          data-testid="admin-new-product-link"
        >
          {t("admin.products.newProductBtn")}
        </Link>
      </div>

      <div className="th-card p-3 mb-4">
        <form onSubmit={handleSearchSubmit} className="row g-3 align-items-end">
          <div className="col-12 col-lg-4">
            <AppInput
              id="admin-products-search"
              label={t("catalog.searchBtn")}
              placeholder={t("admin.products.searchPlaceholder")}
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                if (searchHint) setSearchHint(null);
              }}
              error={searchHint}
            />
          </div>
          <div className="col-12 col-sm-4 col-lg-2">
            <AppSelect
              id="admin-products-category"
              label={t("admin.products.categoryFilter")}
              value={category}
              onChange={(e) => updateParams({ category: e.target.value })}
              options={categoryOptions}
              disabled={productsQuery.isFetching}
            />
          </div>
          <div className="col-12 col-sm-4 col-lg-2">
            <AppSelect
              id="admin-products-status"
              label={t("admin.products.statusFilter")}
              value={isActive === null ? "" : String(isActive)}
              onChange={(e) => updateParams({ is_active: e.target.value })}
              options={statusOptions}
              disabled={productsQuery.isFetching}
            />
          </div>
          <div className="col-12 col-sm-4 col-lg-2">
            <AppSelect
              id="admin-products-ordering"
              label={t("catalog.sortLabel")}
              value={ordering}
              onChange={(e) => updateParams({ ordering: resolveOrdering(e.target.value) })}
              options={sortOptions}
              disabled={productsQuery.isFetching}
            />
          </div>
          <div className="col-12 col-lg-2 mb-3">
            <AppButton type="submit" variant="primary" className="w-100">
              {t("catalog.searchBtn")}
            </AppButton>
          </div>
        </form>
      </div>

      {productsQuery.isLoading ? (
        <div data-testid="admin-products-loading">
          <TableSkeleton rows={6} />
        </div>
      ) : productsQuery.isError ? (
        <div data-testid="admin-products-error">
          <ErrorState
            title={
              productsQuery.error?.status === 403
                ? t("admin.permissionDeniedTitle")
                : t("admin.products.loadError")
            }
            message={
              productsQuery.error?.status === 403
                ? productsQuery.error?.message || t("admin.permissionDeniedBody")
                : productsQuery.error?.message || t("common.errorGeneric")
            }
            retryLabel={t("common.retry")}
            onRetry={
              productsQuery.error?.status === 403 ? undefined : () => productsQuery.refetch()
            }
          />
        </div>
      ) : results.length === 0 ? (
        <div data-testid="admin-products-empty">
          <EmptyState
            title={t("admin.products.emptyTitle")}
            description={t("admin.products.emptyBody")}
          />
        </div>
      ) : (
        <>
          <div className="th-card p-0 overflow-hidden">
            <div className="table-responsive">
              <table
                className="table table-hover align-middle mb-0"
                data-testid="admin-products-table"
              >
                <thead className="table-light">
                  <tr>
                    <th scope="col">{t("admin.products.skuLabel")}</th>
                    <th scope="col">{t("orders.lineItemsTitle")}</th>
                    <th scope="col">{t("admin.products.categoryLabel")}</th>
                    <th scope="col">{t("admin.products.priceLabel")}</th>
                    <th scope="col">{t("admin.inventory.availableCol")}</th>
                    <th scope="col">{t("admin.products.statusFilter")}</th>
                    <th scope="col" className="text-end">
                      <span className="visually-hidden">{t("admin.products.editBtn")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((product) => {
                    const editHref = `/${locale}/admin/products/${encodeSkuPath(product.sku)}`;
                    return (
                      <tr key={product.sku} data-testid={`admin-product-row-${product.sku}`}>
                        <td className="fw-semibold">
                          <Link
                            to={editHref}
                            className="text-decoration-none"
                            data-testid={`admin-product-link-${product.sku}`}
                          >
                            {product.sku}
                          </Link>
                        </td>
                        <td>{product.name}</td>
                        <td className="text-muted small">{product.category?.name || "—"}</td>
                        <td className="fw-semibold">
                          <PriceDisplay
                            amount={product.price}
                            currency={product.currency || "USD"}
                            locale={locale}
                          />
                        </td>
                        <td>{product.available_quantity ?? 0}</td>
                        <td>
                          <StatusBadge
                            status={product.is_active ? "ACTIVE" : "DEACTIVATED"}
                            label={
                              product.is_active
                                ? t("admin.products.statusActive")
                                : t("admin.products.statusInactive")
                            }
                          />
                        </td>
                        <td className="text-end">
                          <Link to={editHref} className="btn btn-outline-primary btn-sm">
                            {t("admin.products.editBtn")}
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <CursorPagination
            hasPrevious={Boolean(data?.previousCursor)}
            hasNext={Boolean(data?.nextCursor)}
            onPrevious={() => updateParams({ cursor: data?.previousCursor })}
            onNext={() => updateParams({ cursor: data?.nextCursor })}
            disabled={productsQuery.isFetching}
            ariaLabel={t("admin.products.paginationLabel")}
            t={t}
          />
        </>
      )}
    </section>
  );
}
