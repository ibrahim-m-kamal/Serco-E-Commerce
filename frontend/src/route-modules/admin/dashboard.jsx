import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { PageSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminDashboardQueryKeys,
  fetchAdminDashboardSummary,
} from "../../services/adminDashboardService.js";
import { buildPageMeta } from "../../utils/seo.js";

export function meta({ params }) {
  return buildPageMeta({ title: "Admin Dashboard", locale: params.lang || "ar", noindex: true });
}

export default function AdminDashboardRoute() {
  const { locale, t } = useLocale();

  const summaryQuery = useQuery({
    queryKey: adminDashboardQueryKeys.summary(),
    queryFn: fetchAdminDashboardSummary,
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  if (summaryQuery.isLoading) {
    return (
      <section data-testid="admin-dashboard-loading">
        <PageSkeleton />
      </section>
    );
  }

  if (summaryQuery.isError) {
    const err = summaryQuery.error;
    const isForbidden = err?.status === 403 || err?.code === "PERMISSION_DENIED";

    return (
      <section data-testid="admin-dashboard-error">
        <ErrorState
          title={isForbidden ? t("admin.permissionDeniedTitle") : t("admin.dashboard.loadError")}
          message={
            isForbidden
              ? err?.message || t("admin.permissionDeniedBody")
              : err?.isNetworkError
                ? t("common.networkError")
                : err?.message || t("common.errorGeneric")
          }
          retryLabel={t("common.retry")}
          onRetry={isForbidden ? undefined : () => summaryQuery.refetch()}
        />
      </section>
    );
  }

  const summary = summaryQuery.data;
  if (!summary || typeof summary !== "object") {
    return (
      <section data-testid="admin-dashboard-empty">
        <EmptyState
          title={t("admin.dashboard.emptyTitle")}
          description={t("admin.dashboard.emptyBody")}
        />
      </section>
    );
  }

  const revenue = summary.revenue_current_month || null;
  const revenueCurrency = revenue?.currency || "USD";

  const kpiCards = [
    {
      key: "pending_orders",
      label: t("admin.dashboard.pendingOrders"),
      value: summary.pending_orders ?? 0,
      testId: "kpi-pending-orders",
    },
    {
      key: "pending_quotations",
      label: t("admin.dashboard.pendingQuotations"),
      value: summary.pending_quotations ?? 0,
      testId: "kpi-pending-quotations",
    },
    {
      key: "low_stock_products",
      label: t("admin.dashboard.lowStockProducts"),
      value: summary.low_stock_products ?? 0,
      testId: "kpi-low-stock-products",
      href: `/${locale}/admin/inventory?low_stock=5`,
    },
    {
      key: "unpaid_confirmed_orders",
      label: t("admin.dashboard.unpaidConfirmedOrders"),
      value: summary.unpaid_confirmed_orders ?? 0,
      testId: "kpi-unpaid-confirmed-orders",
    },
  ];

  return (
    <section data-testid="admin-dashboard-page">
      <div className="mb-4">
        <h1 className="h2 mb-1">{t("admin.dashboard.title")}</h1>
        <p className="text-muted mb-0">{t("admin.dashboard.subtitle")}</p>
      </div>

      <div className="row g-3 mb-4">
        {kpiCards.map((card) => (
          <div key={card.key} className="col-12 col-sm-6 col-xl-3">
            <div className="th-admin-kpi-card" data-testid={card.testId}>
              <div className="small text-muted mb-2">{card.label}</div>
              <div className="fs-2 fw-bold text-dark">{card.value}</div>
              {card.href && (
                <div className="mt-2">
                  <Link to={card.href} className="small text-decoration-none">
                    {t("admin.nav.inventory")}
                  </Link>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {revenue && (
        <div className="th-card p-4 mb-4" data-testid="dashboard-revenue-card">
          <h2 className="h5 mb-3">
            {t("admin.dashboard.revenueTitle")} ({revenueCurrency})
          </h2>
          <div className="row g-3">
            <div className="col-12 col-md-4">
              <div className="small text-muted">{t("admin.dashboard.grossPaid")}</div>
              <div className="fs-4 fw-semibold" data-testid="revenue-gross-paid">
                <PriceDisplay
                  amount={revenue.gross_paid}
                  currency={revenueCurrency}
                  locale={locale}
                />
              </div>
            </div>
            <div className="col-12 col-md-4">
              <div className="small text-muted">{t("admin.dashboard.refunded")}</div>
              <div className="fs-4 fw-semibold text-danger" data-testid="revenue-refunded">
                <PriceDisplay
                  amount={revenue.refunded}
                  currency={revenueCurrency}
                  locale={locale}
                />
              </div>
            </div>
            <div className="col-12 col-md-4">
              <div className="small text-muted">{t("admin.dashboard.netRevenue")}</div>
              <div className="fs-4 fw-bold text-success" data-testid="revenue-net">
                <PriceDisplay amount={revenue.net} currency={revenueCurrency} locale={locale} />
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="th-card p-3">
        <h2 className="h6 mb-3">{t("admin.dashboard.quickLinksTitle")}</h2>
        <div className="d-flex flex-wrap gap-2">
          <Link to={`/${locale}/admin/products`} className="btn btn-outline-primary btn-sm">
            {t("admin.nav.products")}
          </Link>
          <Link to={`/${locale}/admin/categories`} className="btn btn-outline-primary btn-sm">
            {t("admin.nav.categories")}
          </Link>
          <Link to={`/${locale}/admin/inventory`} className="btn btn-outline-primary btn-sm">
            {t("admin.nav.inventory")}
          </Link>
        </div>
      </div>
    </section>
  );
}
