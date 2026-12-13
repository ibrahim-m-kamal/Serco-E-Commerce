import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";

import { RequireAuth } from "../../app/RequireAuth.jsx";
import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { CursorPagination } from "../../components/storefront/CursorPagination.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  ALLOWED_ORDER_ORDERINGS,
  fetchOrders,
  orderQueryKeys,
} from "../../services/orderService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

const DEFAULT_ORDERING = "-placed_at";

export function meta({ params }) {
  return buildPageMeta({ title: "My Orders", locale: params.lang || "ar", noindex: true });
}

function resolveOrdering(raw) {
  return raw && ALLOWED_ORDER_ORDERINGS.includes(raw) ? raw : DEFAULT_ORDERING;
}

function OrdersListContent() {
  const { locale, t } = useLocale();
  const [searchParams, setSearchParams] = useSearchParams();

  const ordering = resolveOrdering(searchParams.get("ordering"));
  const cursor = searchParams.get("cursor") || null;

  const ordersQuery = useQuery({
    queryKey: orderQueryKeys.list({ ordering, cursor }),
    queryFn: () => fetchOrders({ ordering, cursor }),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  function handleOrderingChange(event) {
    const nextOrdering = resolveOrdering(event.target.value);
    const nextParams = new URLSearchParams();
    if (nextOrdering !== DEFAULT_ORDERING) {
      nextParams.set("ordering", nextOrdering);
    }
    setSearchParams(nextParams);
  }

  function handleCursorChange(nextCursor) {
    const nextParams = new URLSearchParams();
    if (ordering !== DEFAULT_ORDERING) {
      nextParams.set("ordering", ordering);
    }
    if (nextCursor) {
      nextParams.set("cursor", nextCursor);
    }
    setSearchParams(nextParams);
  }

  const sortOptions = [
    { value: "-placed_at", label: t("orders.sortNewest") },
    { value: "placed_at", label: t("orders.sortOldest") },
    { value: "-id", label: t("orders.sortIdDesc") },
    { value: "id", label: t("orders.sortIdAsc") },
  ];

  const data = ordersQuery.data;
  const results = data?.results || [];

  return (
    <section data-testid="orders-list-page">
      <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4">
        <h1 className="h2 mb-0">{t("orders.title")}</h1>
        <div style={{ minWidth: "220px" }}>
          <AppSelect
            id="orders-ordering"
            label={t("catalog.sortLabel")}
            value={ordering}
            onChange={handleOrderingChange}
            options={sortOptions}
            disabled={ordersQuery.isFetching}
          />
        </div>
      </div>

      {ordersQuery.isLoading ? (
        <div data-testid="orders-loading">
          <TableSkeleton rows={5} />
        </div>
      ) : ordersQuery.isError ? (
        <div data-testid="orders-error">
          <ErrorState
            title={t("errors.serverErrorTitle")}
            message={
              ordersQuery.error?.isNetworkError
                ? t("common.networkError")
                : ordersQuery.error?.message || t("common.errorGeneric")
            }
            retryLabel={t("common.retry")}
            onRetry={() => ordersQuery.refetch()}
          />
        </div>
      ) : results.length === 0 ? (
        <div data-testid="orders-empty">
          <EmptyState
            title={t("orders.emptyTitle")}
            description={t("orders.emptyBody")}
            action={
              <Link to={`/${locale}/products`} className="btn btn-primary">
                {t("cart.browseCatalog")}
              </Link>
            }
          />
        </div>
      ) : (
        <>
          <div className="th-card p-0 overflow-hidden">
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0" data-testid="orders-table">
                <thead className="table-light">
                  <tr>
                    <th scope="col">{t("orders.orderNumber")}</th>
                    <th scope="col">{t("orders.placedAt")}</th>
                    <th scope="col">{t("orders.status")}</th>
                    <th scope="col">{t("orders.paymentStatus")}</th>
                    <th scope="col">{t("orders.itemsCount")}</th>
                    <th scope="col">{t("orders.total")}</th>
                    <th scope="col" className="text-end">
                      <span className="visually-hidden">{t("checkout.viewOrderDetails")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((order) => {
                    const detailHref = `/${locale}/orders/${encodeURIComponent(order.order_number)}`;
                    return (
                      <tr key={order.order_number} data-testid={`order-row-${order.order_number}`}>
                        <td className="fw-semibold">
                          <Link
                            to={detailHref}
                            className="text-decoration-none"
                            data-testid={`order-link-${order.order_number}`}
                          >
                            {order.order_number}
                          </Link>
                        </td>
                        <td className="text-muted small">
                          {formatDateTime(order.placed_at, { locale })}
                        </td>
                        <td>
                          <StatusBadge
                            status={order.status}
                            label={t(`orders.statusLabels.${order.status}`)}
                          />
                        </td>
                        <td>
                          <StatusBadge
                            status={order.payment_status}
                            label={t(`orders.paymentStatusLabels.${order.payment_status}`)}
                          />
                        </td>
                        <td>{order.item_count}</td>
                        <td className="fw-semibold">
                          <PriceDisplay
                            amount={order.total}
                            currency={order.currency || "EGP"}
                            locale={locale}
                          />
                        </td>
                        <td className="text-end">
                          <Link to={detailHref} className="btn btn-outline-primary btn-sm">
                            {t("checkout.viewOrderDetails")}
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
            onPrevious={() => handleCursorChange(data?.previousCursor)}
            onNext={() => handleCursorChange(data?.nextCursor)}
            disabled={ordersQuery.isFetching}
            ariaLabel={t("orders.paginationLabel")}
            t={t}
          />
        </>
      )}
    </section>
  );
}

export default function OrdersListRoute() {
  return (
    <RequireAuth allowedRoles={["CUSTOMER"]}>
      <OrdersListContent />
    </RequireAuth>
  );
}
