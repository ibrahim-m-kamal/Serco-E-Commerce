import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";

import { RequireAuth } from "../../app/RequireAuth.jsx";
import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  ALLOWED_INVOICE_ORDERINGS,
  ALLOWED_INVOICE_STATUSES,
  billingQueryKeys,
  fetchInvoices,
} from "../../services/billingService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

const DEFAULT_ORDERING = "-issued_at";

export function meta({ params }) {
  return buildPageMeta({ title: "My Invoices", locale: params.lang || "ar", noindex: true });
}

function resolveStatus(raw) {
  return raw && ALLOWED_INVOICE_STATUSES.includes(raw) ? raw : "";
}

function resolveOrdering(raw) {
  return raw && ALLOWED_INVOICE_ORDERINGS.includes(raw) ? raw : DEFAULT_ORDERING;
}

function resolvePage(raw) {
  if (!raw || !/^[1-9]\d*$/.test(raw)) return 1;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : 1;
}

function InvoicesListContent() {
  const { locale, t } = useLocale();
  const [searchParams, setSearchParams] = useSearchParams();

  const status = resolveStatus(searchParams.get("status"));
  const ordering = resolveOrdering(searchParams.get("ordering"));
  const page = resolvePage(searchParams.get("page"));

  const invoicesQuery = useQuery({
    queryKey: billingQueryKeys.invoiceList({
      status: status || null,
      ordering,
      page,
    }),
    queryFn: () =>
      fetchInvoices({
        status: status || undefined,
        ordering,
        page,
      }),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  function updateQueryParams({ nextStatus = status, nextOrdering = ordering, nextPage = 1 }) {
    const nextParams = new URLSearchParams();
    if (nextStatus) {
      nextParams.set("status", nextStatus);
    }
    if (nextOrdering && nextOrdering !== DEFAULT_ORDERING) {
      nextParams.set("ordering", nextOrdering);
    }
    if (nextPage > 1) {
      nextParams.set("page", String(nextPage));
    }
    setSearchParams(nextParams);
  }

  function handleStatusChange(event) {
    updateQueryParams({ nextStatus: resolveStatus(event.target.value), nextPage: 1 });
  }

  function handleOrderingChange(event) {
    updateQueryParams({ nextOrdering: resolveOrdering(event.target.value), nextPage: 1 });
  }

  const statusOptions = [
    { value: "", label: t("invoices.allStatuses") },
    ...ALLOWED_INVOICE_STATUSES.map((value) => ({
      value,
      label: t(`invoices.statusLabels.${value}`),
    })),
  ];

  const sortOptions = [
    { value: "-issued_at", label: t("invoices.sortNewest") },
    { value: "issued_at", label: t("invoices.sortOldest") },
    { value: "-total", label: t("invoices.sortTotalHigh") },
    { value: "total", label: t("invoices.sortTotalLow") },
  ];

  const data = invoicesQuery.data;
  const results = data?.results || [];
  const hasPrevious = Boolean(data?.previous) && page > 1;
  const hasNext = Boolean(data?.next);

  return (
    <section data-testid="invoices-list-page">
      <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4">
        <h1 className="h2 mb-0">{t("invoices.title")}</h1>
        <div className="d-flex flex-wrap gap-3">
          <div style={{ minWidth: "180px" }}>
            <AppSelect
              id="invoices-status"
              label={t("invoices.filterStatus")}
              value={status}
              onChange={handleStatusChange}
              options={statusOptions}
              disabled={invoicesQuery.isFetching}
            />
          </div>
          <div style={{ minWidth: "220px" }}>
            <AppSelect
              id="invoices-ordering"
              label={t("catalog.sortLabel")}
              value={ordering}
              onChange={handleOrderingChange}
              options={sortOptions}
              disabled={invoicesQuery.isFetching}
            />
          </div>
        </div>
      </div>

      {invoicesQuery.isLoading ? (
        <div data-testid="invoices-loading">
          <TableSkeleton rows={5} />
        </div>
      ) : invoicesQuery.isError ? (
        <div data-testid="invoices-error">
          <ErrorState
            title={t("errors.serverErrorTitle")}
            message={
              invoicesQuery.error?.isNetworkError
                ? t("common.networkError")
                : invoicesQuery.error?.message || t("common.errorGeneric")
            }
            retryLabel={t("common.retry")}
            onRetry={() => invoicesQuery.refetch()}
          />
        </div>
      ) : results.length === 0 ? (
        <div data-testid="invoices-empty">
          <EmptyState
            title={t("invoices.emptyTitle")}
            description={t("invoices.emptyBody")}
            action={
              <Link to={`/${locale}/orders`} className="btn btn-primary">
                {t("orders.title")}
              </Link>
            }
          />
        </div>
      ) : (
        <>
          <div className="th-card p-0 overflow-hidden">
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0" data-testid="invoices-table">
                <thead className="table-light">
                  <tr>
                    <th scope="col">{t("invoices.invoiceNumber")}</th>
                    <th scope="col">{t("invoices.orderNumber")}</th>
                    <th scope="col">{t("invoices.issuedAt")}</th>
                    <th scope="col">{t("invoices.status")}</th>
                    <th scope="col">{t("invoices.total")}</th>
                    <th scope="col" className="text-end">
                      <span className="visually-hidden">{t("invoices.viewDetails")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((invoice) => {
                    const detailHref = `/${locale}/invoices/${encodeURIComponent(invoice.invoice_number)}`;
                    return (
                      <tr
                        key={invoice.invoice_number}
                        data-testid={`invoice-row-${invoice.invoice_number}`}
                      >
                        <td className="fw-semibold">
                          <Link
                            to={detailHref}
                            className="text-decoration-none"
                            data-testid={`invoice-link-${invoice.invoice_number}`}
                          >
                            {invoice.invoice_number}
                          </Link>
                        </td>
                        <td>
                          {invoice.order_number ? (
                            <Link
                              to={`/${locale}/orders/${encodeURIComponent(invoice.order_number)}`}
                              className="text-decoration-none text-secondary"
                            >
                              {invoice.order_number}
                            </Link>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="text-muted small">
                          {formatDateTime(invoice.issued_at, { locale })}
                        </td>
                        <td>
                          <StatusBadge
                            status={invoice.status}
                            label={t(`invoices.statusLabels.${invoice.status}`)}
                          />
                        </td>
                        <td className="fw-semibold">
                          <PriceDisplay
                            amount={invoice.total}
                            currency={invoice.currency || "EGP"}
                            locale={locale}
                          />
                        </td>
                        <td className="text-end">
                          <Link to={detailHref} className="btn btn-outline-primary btn-sm">
                            {t("invoices.viewDetails")}
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {(hasPrevious || hasNext) && (
            <nav
              aria-label={t("invoices.paginationLabel")}
              className="d-flex justify-content-between align-items-center mt-4"
              data-testid="invoices-pagination"
            >
              <AppButton
                type="button"
                variant="outline-secondary"
                disabled={invoicesQuery.isFetching || !hasPrevious}
                onClick={() => updateQueryParams({ nextPage: Math.max(1, page - 1) })}
              >
                {t("catalog.previousPage")}
              </AppButton>
              <span className="small text-muted" data-testid="invoices-page-indicator">
                {t("invoices.pageLabel")} {page}
              </span>
              <AppButton
                type="button"
                variant="outline-secondary"
                disabled={invoicesQuery.isFetching || !hasNext}
                onClick={() => updateQueryParams({ nextPage: page + 1 })}
              >
                {t("catalog.nextPage")}
              </AppButton>
            </nav>
          )}
        </>
      )}
    </section>
  );
}

export default function InvoicesListRoute() {
  return (
    <RequireAuth allowedRoles={["CUSTOMER"]}>
      <InvoicesListContent />
    </RequireAuth>
  );
}
