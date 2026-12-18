import { useQuery } from "@tanstack/react-query";
import { FiClipboard, FiFileText, FiPackage, FiShield, FiShoppingBag } from "react-icons/fi";
import { Link } from "react-router";

import { RequireAuth } from "../../app/RequireAuth.jsx";
import { PageHeader } from "../../components/common/PageHeader.jsx";
import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { useAuth } from "../../contexts/AuthContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { fetchOrders, orderQueryKeys } from "../../services/orderService.js";
import { fetchQuotationEligibility, quotationQueryKeys } from "../../services/quotationService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

export function meta({ params }) {
  return buildPageMeta({ title: "My Account", locale: params.lang || "ar", noindex: true });
}

function resolveCustomerDisplayName(user, fallbackLabel) {
  const full = user?.full_name?.trim();
  if (full) return full;
  const combined = [user?.first_name, user?.last_name]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean)
    .join(" ");
  if (combined) return combined;
  const name = user?.name?.trim();
  if (name) return name;
  return fallbackLabel;
}

function AccountOverviewContent() {
  const { locale, t } = useLocale();
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const customerDisplayName = resolveCustomerDisplayName(
    user,
    t("customerPortal.defaultCustomerName")
  );

  const ordersQuery = useQuery({
    queryKey: orderQueryKeys.list({ ordering: "-placed_at", cursor: null }),
    queryFn: () => fetchOrders({ ordering: "-placed_at", cursor: null }),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const eligibilityQuery = useQuery({
    queryKey: [...quotationQueryKeys.eligibility(), userId],
    queryFn: fetchQuotationEligibility,
    enabled: userId !== null,
    retry: false,
    staleTime: 60_000,
  });

  const recentOrders = (ordersQuery.data?.results ?? []).slice(0, 5);
  const eligibility = eligibilityQuery.data;
  const isBusiness = eligibility?.customerType === "BUSINESS";
  const canAccessQuotations = Boolean(eligibility?.isEligible);

  const b2bStatusLabel =
    eligibility?.approvalStatus === "APPROVED"
      ? t("customerPortal.overview.b2bApproved")
      : eligibility?.approvalStatus === "PENDING"
        ? t("customerPortal.overview.b2bPending")
        : t("customerPortal.overview.b2bRejected");

  return (
    <section data-testid="customer-overview-page">
      <PageHeader
        title={`${t("customerPortal.overview.welcome")}, ${customerDisplayName}`}
        subtitle={t("customerPortal.overview.subtitle")}
      />

      <div className="th-customer-summary-grid">
        <div className="th-customer-summary-card">
          <div className="small text-muted mb-1">{t("customerPortal.overview.accountSummary")}</div>
          <div className="fw-bold" data-testid="overview-customer-name">
            {customerDisplayName}
          </div>
        </div>

        {isBusiness && (
          <div className="th-customer-summary-card" data-testid="overview-b2b-card">
            <div className="small text-muted mb-1">{t("customerPortal.overview.b2bStatus")}</div>
            <div className="fw-semibold">{b2bStatusLabel}</div>
          </div>
        )}
      </div>

      <div className="th-customer-panel">
        <h2 className="th-customer-section-title">{t("customerPortal.overview.quickActions")}</h2>
        <div className="th-customer-quick-actions">
          <Link
            to={`/${locale}/products`}
            className="btn btn-primary btn-sm d-inline-flex align-items-center gap-1"
          >
            <FiShoppingBag size={14} aria-hidden="true" />
            <span>{t("customerPortal.overview.browseCatalog")}</span>
          </Link>
          <Link
            to={`/${locale}/orders`}
            className="btn btn-outline-secondary btn-sm d-inline-flex align-items-center gap-1"
          >
            <FiPackage size={14} aria-hidden="true" />
            <span>{t("customerPortal.nav.orders")}</span>
          </Link>
          <Link
            to={`/${locale}/invoices`}
            className="btn btn-outline-secondary btn-sm d-inline-flex align-items-center gap-1"
          >
            <FiFileText size={14} aria-hidden="true" />
            <span>{t("customerPortal.nav.invoices")}</span>
          </Link>
          {canAccessQuotations && (
            <Link
              to={`/${locale}/quotations`}
              className="btn btn-outline-secondary btn-sm d-inline-flex align-items-center gap-1"
              data-testid="overview-quotations-shortcut"
            >
              <FiClipboard size={14} aria-hidden="true" />
              <span>{t("customerPortal.nav.quotations")}</span>
            </Link>
          )}
          <Link
            to={`/${locale}/account/security`}
            className="btn btn-outline-secondary btn-sm d-inline-flex align-items-center gap-1"
          >
            <FiShield size={14} aria-hidden="true" />
            <span>{t("customerPortal.nav.security")}</span>
          </Link>
        </div>
      </div>

      <div className="th-customer-panel th-customer-panel--accent">
        <div className="d-flex align-items-center justify-content-between gap-2 mb-3">
          <h2 className="th-customer-section-title mb-0">
            {t("customerPortal.overview.recentOrders")}
          </h2>
          <Link to={`/${locale}/orders`} className="small fw-semibold text-decoration-none">
            {t("customerPortal.overview.viewAllOrders")}
          </Link>
        </div>

        {ordersQuery.isPending ? (
          <TableSkeleton rows={3} cols={4} />
        ) : ordersQuery.isError ? (
          <ErrorState
            message={ordersQuery.error?.message || t("common.errorGeneric")}
            onRetry={() => ordersQuery.refetch()}
          />
        ) : recentOrders.length === 0 ? (
          <EmptyState
            title={t("customerPortal.overview.noOrders")}
            action={
              <Link to={`/${locale}/products`} className="btn btn-primary btn-sm">
                {t("customerPortal.overview.browseCatalog")}
              </Link>
            }
          />
        ) : (
          <div className="table-responsive">
            <table className="table align-middle mb-0">
              <thead>
                <tr>
                  <th>{t("orders.orderNumber")}</th>
                  <th>{t("orders.placedAt")}</th>
                  <th>{t("orders.status")}</th>
                  <th className="text-end">{t("orders.total")}</th>
                </tr>
              </thead>
              <tbody>
                {recentOrders.map((order) => (
                  <tr key={order.order_number}>
                    <td>
                      <Link
                        to={`/${locale}/orders/${encodeURIComponent(order.order_number)}`}
                        className="fw-semibold text-decoration-none"
                      >
                        {order.order_number}
                      </Link>
                    </td>
                    <td className="small text-muted">{formatDateTime(order.placed_at, locale)}</td>
                    <td>
                      <StatusBadge status={order.status} />
                    </td>
                    <td className="text-end">
                      <PriceDisplay amount={order.total} currency={order.currency} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

export default function AccountOverviewRoute() {
  return (
    <RequireAuth allowedRoles={["CUSTOMER"]}>
      <AccountOverviewContent />
    </RequireAuth>
  );
}
