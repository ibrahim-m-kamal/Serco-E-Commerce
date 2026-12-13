import { useQuery } from "@tanstack/react-query";
import { Alert } from "react-bootstrap";
import { Link, useSearchParams } from "react-router";

import { RequireAuth } from "../../app/RequireAuth.jsx";
import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { CursorPagination } from "../../components/storefront/CursorPagination.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { useAuth } from "../../contexts/AuthContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  ALLOWED_QUOTATION_ORDERINGS,
  ALLOWED_QUOTATION_STATUSES,
  fetchQuotationEligibility,
  fetchQuotations,
  quotationQueryKeys,
} from "../../services/quotationService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

const DEFAULT_ORDERING = "-submitted_at";

export function meta({ params }) {
  return buildPageMeta({ title: "B2B Quotations", locale: params.lang || "ar", noindex: true });
}

function resolveStatus(raw) {
  return raw && ALLOWED_QUOTATION_STATUSES.includes(raw) ? raw : "";
}

function resolveOrdering(raw) {
  return raw && ALLOWED_QUOTATION_ORDERINGS.includes(raw) ? raw : DEFAULT_ORDERING;
}

function resolveEligibilityMessage(eligibility, t) {
  if (!eligibility || eligibility.customerType !== "BUSINESS") {
    return t("quotations.eligibilityIndividualBody");
  }
  if (eligibility.approvalStatus === "PENDING") {
    return t("quotations.eligibilityPendingBody");
  }
  return t("quotations.eligibilityRejectedBody");
}

function QuotationsListContent() {
  const { locale, t } = useLocale();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const userId = user?.id ?? null;
  const status = resolveStatus(searchParams.get("status"));
  const ordering = resolveOrdering(searchParams.get("ordering"));
  const cursor = searchParams.get("cursor") || null;

  const eligibilityQuery = useQuery({
    queryKey: [...quotationQueryKeys.eligibility(), userId],
    queryFn: fetchQuotationEligibility,
    enabled: userId !== null,
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const isEligible = Boolean(
    userId !== null && !eligibilityQuery.isLoading && eligibilityQuery.data?.isEligible
  );
  const showIneligibleBanner = Boolean(
    !eligibilityQuery.isLoading && eligibilityQuery.data && !eligibilityQuery.data.isEligible
  );

  const quotationsQuery = useQuery({
    queryKey: quotationQueryKeys.list({
      status: status || null,
      ordering,
      cursor,
    }),
    queryFn: () =>
      fetchQuotations({
        status: status || undefined,
        ordering,
        cursor,
      }),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  function updateQueryParams({ nextStatus = status, nextOrdering = ordering, nextCursor = null }) {
    const nextParams = new URLSearchParams();
    if (nextStatus) {
      nextParams.set("status", nextStatus);
    }
    if (nextOrdering && nextOrdering !== DEFAULT_ORDERING) {
      nextParams.set("ordering", nextOrdering);
    }
    if (nextCursor) {
      nextParams.set("cursor", nextCursor);
    }
    setSearchParams(nextParams);
  }

  function handleStatusChange(event) {
    updateQueryParams({ nextStatus: resolveStatus(event.target.value), nextCursor: null });
  }

  function handleOrderingChange(event) {
    updateQueryParams({ nextOrdering: resolveOrdering(event.target.value), nextCursor: null });
  }

  const statusOptions = [
    { value: "", label: t("quotations.allStatuses") },
    ...ALLOWED_QUOTATION_STATUSES.map((value) => ({
      value,
      label: t(`quotations.statusLabels.${value}`),
    })),
  ];

  const sortOptions = [
    { value: "-submitted_at", label: t("quotations.sortNewest") },
    { value: "submitted_at", label: t("quotations.sortOldest") },
    { value: "valid_until", label: t("quotations.sortValidSoon") },
    { value: "-valid_until", label: t("quotations.sortValidLate") },
  ];

  const data = quotationsQuery.data;
  const results = data?.results || [];

  return (
    <section data-testid="quotations-list-page">
      <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4">
        <div>
          <h1 className="h2 mb-0">{t("quotations.title")}</h1>
        </div>
        <div className="d-flex flex-wrap align-items-end gap-3">
          <div style={{ minWidth: "180px" }}>
            <AppSelect
              id="quotations-status"
              label={t("quotations.filterStatus")}
              value={status}
              onChange={handleStatusChange}
              options={statusOptions}
              disabled={quotationsQuery.isFetching}
            />
          </div>
          <div style={{ minWidth: "220px" }}>
            <AppSelect
              id="quotations-ordering"
              label={t("catalog.sortLabel")}
              value={ordering}
              onChange={handleOrderingChange}
              options={sortOptions}
              disabled={quotationsQuery.isFetching}
            />
          </div>
          {isEligible && (
            <Link
              to={`/${locale}/quotations/new`}
              className="btn btn-primary"
              data-testid="new-quotation-button"
            >
              {t("quotations.newQuotationBtn")}
            </Link>
          )}
        </div>
      </div>

      {showIneligibleBanner && (
        <Alert
          variant="info"
          role="alert"
          className="mb-4"
          data-testid="quotations-eligibility-alert"
        >
          <div className="fw-semibold mb-1">{t("quotations.eligibilityTitle")}</div>
          <div className="small mb-0">{resolveEligibilityMessage(eligibilityQuery.data, t)}</div>
        </Alert>
      )}

      {quotationsQuery.isLoading ? (
        <div data-testid="quotations-loading">
          <TableSkeleton rows={5} />
        </div>
      ) : quotationsQuery.isError ? (
        <div data-testid="quotations-error">
          <ErrorState
            title={t("errors.serverErrorTitle")}
            message={
              quotationsQuery.error?.isNetworkError
                ? t("common.networkError")
                : quotationsQuery.error?.message || t("common.errorGeneric")
            }
            retryLabel={t("common.retry")}
            onRetry={() => quotationsQuery.refetch()}
          />
        </div>
      ) : results.length === 0 ? (
        <div data-testid="quotations-empty">
          <EmptyState
            title={t("quotations.emptyTitle")}
            description={t("quotations.emptyBody")}
            action={
              isEligible ? (
                <Link to={`/${locale}/quotations/new`} className="btn btn-primary">
                  {t("quotations.newQuotationBtn")}
                </Link>
              ) : undefined
            }
          />
        </div>
      ) : (
        <>
          <div className="th-card p-0 overflow-hidden">
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0" data-testid="quotations-table">
                <thead className="table-light">
                  <tr>
                    <th scope="col">{t("quotations.quotationNumber")}</th>
                    <th scope="col">{t("quotations.submittedAt")}</th>
                    <th scope="col">{t("quotations.status")}</th>
                    <th scope="col">{t("quotations.validUntil")}</th>
                    <th scope="col">{t("quotations.itemsCount")}</th>
                    <th scope="col">{t("quotations.quotedTotal")}</th>
                    <th scope="col" className="text-end">
                      <span className="visually-hidden">{t("quotations.viewDetails")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((quotation) => {
                    const detailHref = `/${locale}/quotations/${encodeURIComponent(quotation.quotation_number)}`;
                    return (
                      <tr
                        key={quotation.quotation_number}
                        data-testid={`quotation-row-${quotation.quotation_number}`}
                      >
                        <td className="fw-semibold">
                          <Link
                            to={detailHref}
                            className="text-decoration-none"
                            data-testid={`quotation-link-${quotation.quotation_number}`}
                          >
                            {quotation.quotation_number}
                          </Link>
                        </td>
                        <td className="text-muted small">
                          {formatDateTime(quotation.submitted_at, { locale })}
                        </td>
                        <td>
                          <StatusBadge
                            status={quotation.status}
                            label={t(`quotations.statusLabels.${quotation.status}`)}
                          />
                        </td>
                        <td className="text-muted small">
                          {quotation.valid_until ? quotation.valid_until : "—"}
                        </td>
                        <td>{quotation.item_count}</td>
                        <td className="fw-semibold">
                          {quotation.quoted_total !== null &&
                          quotation.quoted_total !== undefined ? (
                            <PriceDisplay
                              amount={quotation.quoted_total}
                              currency={quotation.currency || "EGP"}
                              locale={locale}
                            />
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="text-end">
                          <Link to={detailHref} className="btn btn-outline-primary btn-sm">
                            {t("quotations.viewDetails")}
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
            onPrevious={() => updateQueryParams({ nextCursor: data?.previousCursor })}
            onNext={() => updateQueryParams({ nextCursor: data?.nextCursor })}
            disabled={quotationsQuery.isFetching}
            ariaLabel={t("quotations.paginationLabel")}
            t={t}
          />
        </>
      )}
    </section>
  );
}

export default function QuotationsListRoute() {
  return (
    <RequireAuth allowedRoles={["CUSTOMER"]}>
      <QuotationsListContent />
    </RequireAuth>
  );
}
