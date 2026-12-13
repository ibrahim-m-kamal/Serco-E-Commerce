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
  adminQuotationsQueryKeys,
  ALLOWED_ADMIN_QUOTATION_ORDERINGS,
  ALLOWED_ADMIN_QUOTATION_STATUSES,
  fetchAdminQuotations,
} from "../../services/adminQuotationsService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

const DEFAULT_ORDERING = "-submitted_at";

export function meta({ params }) {
  return buildPageMeta({ title: "Admin Quotations", locale: params.lang || "ar", noindex: true });
}

function resolvePage(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function resolveOrdering(raw) {
  return raw && ALLOWED_ADMIN_QUOTATION_ORDERINGS.includes(raw) ? raw : DEFAULT_ORDERING;
}

export default function AdminQuotationsRoute() {
  const { locale, t } = useLocale();
  const [searchParams, setSearchParams] = useSearchParams();

  const statusParam = searchParams.get("status") || "";
  const status = ALLOWED_ADMIN_QUOTATION_STATUSES.includes(statusParam) ? statusParam : "";
  const ordering = resolveOrdering(searchParams.get("ordering"));
  const page = resolvePage(searchParams.get("page"));

  const quotationsQuery = useQuery({
    queryKey: adminQuotationsQueryKeys.list({
      status: status || null,
      ordering,
      page,
    }),
    queryFn: () =>
      fetchAdminQuotations({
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

  const quotations = quotationsQuery.data?.results || [];
  const hasPrev = Boolean(quotationsQuery.data?.previous);
  const hasNext = Boolean(quotationsQuery.data?.next);
  const isForbidden = quotationsQuery.error?.status === 403;

  return (
    <section data-testid="admin-quotations-page">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <h1 className="h4 mb-0">{t("admin.quotations.title")}</h1>
      </div>

      <div className="th-card p-3 mb-3">
        <div className="row g-2 align-items-end">
          <div className="col-12 col-md-6">
            <AppSelect
              id="admin-quotations-status-filter"
              label={t("admin.quotations.statusFilter")}
              value={status}
              onChange={(e) => updateFilter("status", e.target.value)}
              data-testid="admin-quotations-status-filter"
              options={[
                { value: "", label: t("admin.quotations.allStatuses") },
                ...ALLOWED_ADMIN_QUOTATION_STATUSES.map((s) => ({
                  value: s,
                  label: t(`admin.quotations.statuses.${s}`),
                })),
              ]}
            />
          </div>
          <div className="col-12 col-md-6">
            <AppSelect
              id="admin-quotations-sort"
              label={t("admin.quotations.sortLabel")}
              value={ordering}
              onChange={(e) => updateFilter("ordering", e.target.value)}
              data-testid="admin-quotations-sort"
              options={[
                { value: "-submitted_at", label: t("admin.quotations.sortSubmittedDesc") },
                { value: "submitted_at", label: t("admin.quotations.sortSubmittedAsc") },
                { value: "valid_until", label: t("admin.quotations.sortValidAsc") },
                { value: "-valid_until", label: t("admin.quotations.sortValidDesc") },
                { value: "-id", label: t("admin.quotations.sortIdDesc") },
                { value: "id", label: t("admin.quotations.sortIdAsc") },
              ]}
            />
          </div>
        </div>
      </div>

      {quotationsQuery.isLoading ? (
        <TableSkeleton rows={5} cols={7} />
      ) : isForbidden ? (
        <Alert variant="warning" role="alert" data-testid="admin-quotations-forbidden">
          <div className="fw-semibold">{t("admin.permissionDeniedTitle")}</div>
          <div className="small">{t("admin.permissionDeniedBody")}</div>
        </Alert>
      ) : quotationsQuery.isError ? (
        <ErrorState
          message={quotationsQuery.error?.message || t("admin.quotations.loadError")}
          onRetry={() => quotationsQuery.refetch()}
        />
      ) : quotations.length === 0 ? (
        <EmptyState
          title={t("admin.quotations.emptyTitle")}
          body={t("admin.quotations.emptyBody")}
        />
      ) : (
        <div className="th-card p-3">
          <div className="table-responsive">
            <table
              className="table table-hover align-middle mb-0"
              data-testid="admin-quotations-table"
            >
              <thead className="table-light">
                <tr>
                  <th scope="col">{t("admin.quotations.colQuotationNumber")}</th>
                  <th scope="col">{t("admin.quotations.colSubmittedAt")}</th>
                  <th scope="col">{t("admin.quotations.colValidUntil")}</th>
                  <th scope="col">{t("admin.quotations.colItems")}</th>
                  <th scope="col">{t("admin.quotations.colQuotedTotal")}</th>
                  <th scope="col">{t("admin.quotations.colStatus")}</th>
                  <th scope="col">{t("admin.quotations.colActions")}</th>
                </tr>
              </thead>
              <tbody>
                {quotations.map((q) => {
                  const detailHref = `/${locale}/admin/quotations/${encodeURIComponent(q.quotation_number)}`;
                  return (
                    <tr
                      key={q.quotation_number}
                      data-testid={`admin-quotation-row-${q.quotation_number}`}
                    >
                      <td className="fw-semibold">
                        <Link to={detailHref}>{q.quotation_number}</Link>
                      </td>
                      <td className="small text-muted">{formatDateTime(q.submitted_at, locale)}</td>
                      <td className="small text-muted">{q.valid_until || "—"}</td>
                      <td>{q.item_count}</td>
                      <td className="fw-semibold">
                        {q.quoted_total !== null && q.quoted_total !== undefined ? (
                          <PriceDisplay
                            amount={q.quoted_total}
                            currency={q.currency || "USD"}
                            locale={locale}
                          />
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        <StatusBadge
                          status={q.status}
                          label={t(`admin.quotations.statuses.${q.status}`)}
                        />
                      </td>
                      <td>
                        <Link
                          to={detailHref}
                          className="btn btn-outline-primary btn-sm"
                          data-testid={`admin-quotation-review-${q.quotation_number}`}
                        >
                          {t("admin.quotations.viewDetails")}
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
              data-testid="admin-quotations-pagination"
            >
              <AppButton
                type="button"
                variant="outline-secondary"
                size="sm"
                disabled={!hasPrev}
                onClick={() => goToPage(page - 1)}
                data-testid="admin-quotations-prev-page"
              >
                {t("admin.quotations.prevPage")}
              </AppButton>
              <span className="small text-muted">
                {t("admin.quotations.pageLabel")} {page}
              </span>
              <AppButton
                type="button"
                variant="outline-secondary"
                size="sm"
                disabled={!hasNext}
                onClick={() => goToPage(page + 1)}
                data-testid="admin-quotations-next-page"
              >
                {t("admin.quotations.nextPage")}
              </AppButton>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
