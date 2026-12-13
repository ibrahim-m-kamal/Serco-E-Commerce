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
import { adminBillingQueryKeys, fetchAdminInvoices } from "../../services/adminBillingService.js";
import {
  ALLOWED_INVOICE_ORDERINGS,
  ALLOWED_INVOICE_STATUSES,
} from "../../services/billingService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

const DEFAULT_ORDERING = "-issued_at";

export function meta({ params }) {
  return buildPageMeta({ title: "Admin Invoices", locale: params.lang || "ar", noindex: true });
}

function resolvePage(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function resolveOrdering(raw) {
  return raw && ALLOWED_INVOICE_ORDERINGS.includes(raw) ? raw : DEFAULT_ORDERING;
}

export default function AdminInvoicesRoute() {
  const { locale, t } = useLocale();
  const [searchParams, setSearchParams] = useSearchParams();

  const statusParam = searchParams.get("status") || "";
  const status = ALLOWED_INVOICE_STATUSES.includes(statusParam) ? statusParam : "";
  const ordering = resolveOrdering(searchParams.get("ordering"));
  const page = resolvePage(searchParams.get("page"));

  const invoicesQuery = useQuery({
    queryKey: adminBillingQueryKeys.invoiceList({
      status: status || null,
      ordering,
      page,
    }),
    queryFn: () =>
      fetchAdminInvoices({
        status: status || undefined,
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

  const invoices = invoicesQuery.data?.results || [];
  const hasPrev = Boolean(invoicesQuery.data?.previous);
  const hasNext = Boolean(invoicesQuery.data?.next);
  const isForbidden = invoicesQuery.error?.status === 403;

  return (
    <section data-testid="admin-invoices-page">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <h1 className="h4 mb-0">{t("admin.invoices.title")}</h1>
      </div>

      <div className="th-card p-3 mb-3">
        <div className="row g-2 align-items-end">
          <div className="col-12 col-md-6">
            <AppSelect
              id="admin-invoices-status-filter"
              label={t("admin.invoices.statusFilter")}
              value={status}
              onChange={(e) => updateFilter("status", e.target.value)}
              data-testid="admin-invoices-status-filter"
              options={[
                { value: "", label: t("admin.invoices.allStatuses") },
                ...ALLOWED_INVOICE_STATUSES.map((s) => ({
                  value: s,
                  label: t(`admin.invoices.statuses.${s}`),
                })),
              ]}
            />
          </div>
          <div className="col-12 col-md-6">
            <AppSelect
              id="admin-invoices-sort"
              label={t("admin.invoices.sortLabel")}
              value={ordering}
              onChange={(e) => updateFilter("ordering", e.target.value)}
              data-testid="admin-invoices-sort"
              options={[
                { value: "-issued_at", label: t("admin.invoices.sortIssuedDesc") },
                { value: "issued_at", label: t("admin.invoices.sortIssuedAsc") },
                { value: "-total", label: t("admin.invoices.sortTotalDesc") },
                { value: "total", label: t("admin.invoices.sortTotalAsc") },
                { value: "-id", label: t("admin.invoices.sortIdDesc") },
                { value: "id", label: t("admin.invoices.sortIdAsc") },
              ]}
            />
          </div>
        </div>
      </div>

      {invoicesQuery.isLoading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : isForbidden ? (
        <Alert variant="warning" role="alert" data-testid="admin-invoices-forbidden">
          <div className="fw-semibold">{t("admin.permissionDeniedTitle")}</div>
          <div className="small">{t("admin.permissionDeniedBody")}</div>
        </Alert>
      ) : invoicesQuery.isError ? (
        <ErrorState
          message={invoicesQuery.error?.message || t("admin.invoices.loadError")}
          onRetry={() => invoicesQuery.refetch()}
        />
      ) : invoices.length === 0 ? (
        <EmptyState title={t("admin.invoices.emptyTitle")} body={t("admin.invoices.emptyBody")} />
      ) : (
        <div className="th-card p-3">
          <div className="table-responsive">
            <table
              className="table table-hover align-middle mb-0"
              data-testid="admin-invoices-table"
            >
              <thead className="table-light">
                <tr>
                  <th scope="col">{t("admin.invoices.colInvoiceNumber")}</th>
                  <th scope="col">{t("admin.invoices.colOrderNumber")}</th>
                  <th scope="col">{t("admin.invoices.colIssuedAt")}</th>
                  <th scope="col">{t("admin.invoices.colTotal")}</th>
                  <th scope="col">{t("admin.invoices.colStatus")}</th>
                  <th scope="col">{t("admin.invoices.colActions")}</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => {
                  const detailHref = `/${locale}/admin/invoices/${encodeURIComponent(inv.invoice_number)}`;
                  const orderHref = `/${locale}/admin/orders/${encodeURIComponent(inv.order_number)}`;
                  return (
                    <tr
                      key={inv.invoice_number}
                      data-testid={`admin-invoice-row-${inv.invoice_number}`}
                    >
                      <td className="fw-semibold">
                        <Link to={detailHref}>{inv.invoice_number}</Link>
                      </td>
                      <td className="small">
                        <Link to={orderHref}>{inv.order_number}</Link>
                      </td>
                      <td className="small text-muted">{formatDateTime(inv.issued_at, locale)}</td>
                      <td className="fw-semibold">
                        <PriceDisplay
                          amount={inv.total}
                          currency={inv.currency || "USD"}
                          locale={locale}
                        />
                      </td>
                      <td>
                        <StatusBadge
                          status={inv.status}
                          label={t(`admin.invoices.statuses.${inv.status}`)}
                        />
                      </td>
                      <td>
                        <Link
                          to={detailHref}
                          className="btn btn-outline-primary btn-sm"
                          data-testid={`admin-invoice-view-${inv.invoice_number}`}
                        >
                          {t("admin.invoices.viewDetails")}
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
              data-testid="admin-invoices-pagination"
            >
              <AppButton
                type="button"
                variant="outline-secondary"
                size="sm"
                disabled={!hasPrev}
                onClick={() => goToPage(page - 1)}
                data-testid="admin-invoices-prev-page"
              >
                {t("admin.invoices.prevPage")}
              </AppButton>
              <span className="small text-muted">
                {t("admin.invoices.pageLabel")} {page}
              </span>
              <AppButton
                type="button"
                variant="outline-secondary"
                size="sm"
                disabled={!hasNext}
                onClick={() => goToPage(page + 1)}
                data-testid="admin-invoices-next-page"
              >
                {t("admin.invoices.nextPage")}
              </AppButton>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
