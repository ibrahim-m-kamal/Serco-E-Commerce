import { useQuery } from "@tanstack/react-query";
import { Alert } from "react-bootstrap";
import { Link, useSearchParams } from "react-router";

import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminOrdersQueryKeys,
  ALLOWED_ADMIN_ORDER_ORDERINGS,
  ALLOWED_ADMIN_ORDER_STATUSES,
  ALLOWED_ADMIN_PAYMENT_STATUSES,
  fetchAdminOrders,
} from "../../services/adminOrdersService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

const DEFAULT_ORDERING = "-placed_at";

export function meta({ params }) {
  return buildPageMeta({ title: "Admin Orders", locale: params.lang || "ar", noindex: true });
}

function resolvePage(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function resolveOrdering(raw) {
  return raw && ALLOWED_ADMIN_ORDER_ORDERINGS.includes(raw) ? raw : DEFAULT_ORDERING;
}

export default function AdminOrdersRoute() {
  const { locale, t } = useLocale();
  const [searchParams, setSearchParams] = useSearchParams();

  const statusParam = searchParams.get("status") || "";
  const status = ALLOWED_ADMIN_ORDER_STATUSES.includes(statusParam) ? statusParam : "";
  const payParam = searchParams.get("payment_status") || "";
  const paymentStatus = ALLOWED_ADMIN_PAYMENT_STATUSES.includes(payParam) ? payParam : "";
  const ordering = resolveOrdering(searchParams.get("ordering"));
  const page = resolvePage(searchParams.get("page"));

  const ordersQuery = useQuery({
    queryKey: adminOrdersQueryKeys.list({
      status: status || null,
      paymentStatus: paymentStatus || null,
      ordering,
      page,
    }),
    queryFn: () =>
      fetchAdminOrders({
        status: status || undefined,
        paymentStatus: paymentStatus || undefined,
        ordering,
        page,
      }),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  function updateFilter(key, value) {
    const next = new URLSearchParams(searchParams);
    if (value) {
      next.set(key, value);
    } else {
      next.delete(key);
    }
    next.delete("page");
    setSearchParams(next);
  }

  function goToPage(targetPage) {
    const next = new URLSearchParams(searchParams);
    if (targetPage <= 1) {
      next.delete("page");
    } else {
      next.set("page", String(targetPage));
    }
    setSearchParams(next);
  }

  const orders = ordersQuery.data?.results || [];
  const hasPrev = Boolean(ordersQuery.data?.previous);
  const hasNext = Boolean(ordersQuery.data?.next);
  const isForbidden = ordersQuery.error?.status === 403;

  return (
    <section data-testid="admin-orders-page">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <h1 className="h4 mb-0">{t("admin.orders.title")}</h1>
      </div>

      <div className="th-card p-3 mb-3">
        <div className="row g-2 align-items-end">
          <div className="col-12 col-md-4">
            <AppSelect
              id="admin-orders-status-filter"
              label={t("admin.orders.statusFilter")}
              value={status}
              onChange={(e) => updateFilter("status", e.target.value)}
              data-testid="admin-orders-status-filter"
              options={[
                { value: "", label: t("admin.orders.allStatuses") },
                ...ALLOWED_ADMIN_ORDER_STATUSES.map((s) => ({
                  value: s,
                  label: t(`admin.orders.statuses.${s}`),
                })),
              ]}
            />
          </div>

          <div className="col-12 col-md-4">
            <AppSelect
              id="admin-orders-payment-filter"
              label={t("admin.orders.paymentStatusFilter")}
              value={paymentStatus}
              onChange={(e) => updateFilter("payment_status", e.target.value)}
              data-testid="admin-orders-payment-filter"
              options={[
                { value: "", label: t("admin.orders.allPaymentStatuses") },
                ...ALLOWED_ADMIN_PAYMENT_STATUSES.map((ps) => ({
                  value: ps,
                  label: t(`admin.orders.paymentStatuses.${ps}`),
                })),
              ]}
            />
          </div>

          <div className="col-12 col-md-4">
            <AppSelect
              id="admin-orders-sort"
              label={t("admin.orders.sortLabel")}
              value={ordering}
              onChange={(e) => updateFilter("ordering", e.target.value)}
              data-testid="admin-orders-sort"
              options={[
                { value: "-placed_at", label: t("admin.orders.sortPlacedDesc") },
                { value: "placed_at", label: t("admin.orders.sortPlacedAsc") },
                { value: "-total", label: t("admin.orders.sortTotalDesc") },
                { value: "total", label: t("admin.orders.sortTotalAsc") },
                { value: "-id", label: t("admin.orders.sortIdDesc") },
                { value: "id", label: t("admin.orders.sortIdAsc") },
              ]}
            />
          </div>
        </div>
      </div>

      {ordersQuery.isLoading ? (
        <TableSkeleton rows={5} cols={7} />
      ) : isForbidden ? (
        <Alert variant="warning" role="alert" data-testid="admin-orders-forbidden">
          <div className="fw-semibold">{t("admin.permissionDeniedTitle")}</div>
          <div className="small">{t("admin.permissionDeniedBody")}</div>
        </Alert>
      ) : ordersQuery.isError ? (
        <ErrorState
          message={ordersQuery.error?.message || t("admin.orders.loadError")}
          onRetry={() => ordersQuery.refetch()}
        />
      ) : orders.length === 0 ? (
        <EmptyState title={t("admin.orders.emptyTitle")} body={t("admin.orders.emptyBody")} />
      ) : (
        <div className="th-card p-3">
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0" data-testid="admin-orders-table">
              <thead className="table-light">
                <tr>
                  <th scope="col">{t("admin.orders.colOrderNumber")}</th>
                  <th scope="col">{t("admin.orders.colPlacedAt")}</th>
                  <th scope="col">{t("admin.orders.colItems")}</th>
                  <th scope="col">{t("admin.orders.colTotal")}</th>
                  <th scope="col">{t("admin.orders.colStatus")}</th>
                  <th scope="col">{t("admin.orders.colPaymentStatus")}</th>
                  <th scope="col">{t("admin.orders.colActions")}</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => {
                  const detailHref = `/${locale}/admin/orders/${encodeURIComponent(order.order_number)}`;
                  return (
                    <tr
                      key={order.order_number}
                      data-testid={`admin-order-row-${order.order_number}`}
                    >
                      <td className="fw-semibold">
                        <Link to={detailHref}>{order.order_number}</Link>
                      </td>
                      <td className="small text-muted">
                        {formatDateTime(order.placed_at, locale)}
                      </td>
                      <td>{order.item_count}</td>
                      <td className="fw-semibold">
                        <PriceDisplay
                          amount={order.total}
                          currency={order.currency || "USD"}
                          locale={locale}
                        />
                      </td>
                      <td>
                        <StatusBadge
                          status={order.status}
                          label={t(`admin.orders.statuses.${order.status}`)}
                        />
                      </td>
                      <td>
                        <StatusBadge
                          status={order.payment_status}
                          label={t(`admin.orders.paymentStatuses.${order.payment_status}`)}
                        />
                      </td>
                      <td>
                        <Link
                          to={detailHref}
                          className="btn btn-outline-primary btn-sm"
                          data-testid={`admin-order-manage-${order.order_number}`}
                        >
                          {t("admin.orders.viewDetails")}
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {(hasPrev || hasNext) && (
            <div
              className="d-flex align-items-center justify-content-between pt-3 mt-3 border-top"
              data-testid="admin-orders-pagination"
            >
              <AppButton
                type="button"
                variant="outline-secondary"
                size="sm"
                disabled={!hasPrev}
                onClick={() => goToPage(page - 1)}
                data-testid="admin-orders-prev-page"
              >
                {t("admin.orders.prevPage")}
              </AppButton>
              <span className="small text-muted">
                {t("admin.orders.pageLabel")} {page}
              </span>
              <AppButton
                type="button"
                variant="outline-secondary"
                size="sm"
                disabled={!hasNext}
                onClick={() => goToPage(page + 1)}
                data-testid="admin-orders-next-page"
              >
                {t("admin.orders.nextPage")}
              </AppButton>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
