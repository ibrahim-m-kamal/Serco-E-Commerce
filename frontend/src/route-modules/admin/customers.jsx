import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Alert } from "react-bootstrap";
import { Link, useSearchParams } from "react-router";

import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminCustomersQueryKeys,
  ALLOWED_CUSTOMER_STATUSES,
  ALLOWED_CUSTOMER_TYPES,
  fetchAdminCustomers,
} from "../../services/adminCustomersService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

export function meta({ params }) {
  return buildPageMeta({ title: "Admin Customers", locale: params.lang || "ar", noindex: true });
}

function resolvePage(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

export default function AdminCustomersRoute() {
  const { locale, t } = useLocale();
  const [searchParams, setSearchParams] = useSearchParams();

  const statusParam = searchParams.get("status") || "";
  const status = ALLOWED_CUSTOMER_STATUSES.includes(statusParam) ? statusParam : "";
  const typeParam = searchParams.get("customer_type") || "";
  const customerType = ALLOWED_CUSTOMER_TYPES.includes(typeParam) ? typeParam : "";
  const searchQuery = searchParams.get("search") || "";
  const page = resolvePage(searchParams.get("page"));

  const [searchInput, setSearchInput] = useState(searchQuery);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === searchQuery) return undefined;
    const timer = setTimeout(() => {
      const next = new URLSearchParams(searchParams);
      if (trimmed) {
        next.set("search", trimmed);
      } else {
        next.delete("search");
      }
      next.delete("page");
      setSearchParams(next, { replace: true });
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput, searchQuery, searchParams, setSearchParams]);

  const customersQuery = useQuery({
    queryKey: adminCustomersQueryKeys.list({
      status: status || null,
      customerType: customerType || null,
      search: searchQuery,
      page,
    }),
    queryFn: ({ signal }) =>
      fetchAdminCustomers({
        status: status || undefined,
        customerType: customerType || undefined,
        search: searchQuery,
        page,
        signal,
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

  function clearAllFilters() {
    setSearchInput("");
    setSearchParams(new URLSearchParams());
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

  const customers = customersQuery.data?.results || [];
  const hasPrev = Boolean(customersQuery.data?.previous);
  const hasNext = Boolean(customersQuery.data?.next);
  const isForbidden = customersQuery.error?.status === 403;
  const hasActiveFilters = Boolean(status || customerType || searchQuery);

  return (
    <section data-testid="admin-customers-page">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <h1 className="h4 mb-0">{t("admin.customers.title")}</h1>
      </div>

      <div className="th-card p-3 mb-3">
        <div className="row g-2 align-items-end">
          <div className="col-12 col-md-4">
            <AppInput
              id="admin-customers-search"
              label={t("admin.customers.searchLabel")}
              placeholder={t("admin.customers.searchPlaceholder")}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <div className="col-12 col-md-3">
            <AppSelect
              id="admin-customers-status"
              label={t("admin.customers.statusFilter")}
              value={status}
              onChange={(e) => updateFilter("status", e.target.value)}
              options={[
                { value: "", label: t("admin.customers.allStatuses") },
                ...ALLOWED_CUSTOMER_STATUSES.map((s) => ({
                  value: s,
                  label: t(`admin.customers.statuses.${s}`),
                })),
              ]}
            />
          </div>
          <div className="col-12 col-md-3">
            <AppSelect
              id="admin-customers-type"
              label={t("admin.customers.typeFilter")}
              value={customerType}
              onChange={(e) => updateFilter("customer_type", e.target.value)}
              options={[
                { value: "", label: t("admin.customers.allTypes") },
                ...ALLOWED_CUSTOMER_TYPES.map((ct) => ({
                  value: ct,
                  label: t(`admin.customers.types.${ct}`),
                })),
              ]}
            />
          </div>
          <div className="col-12 col-md-2">
            {hasActiveFilters && (
              <AppButton
                variant="outline-secondary"
                className="w-100"
                onClick={clearAllFilters}
                data-testid="customers-clear-filters"
              >
                {t("admin.customers.clearFilters")}
              </AppButton>
            )}
          </div>
        </div>
      </div>

      {isForbidden ? (
        <Alert variant="warning" role="alert" data-testid="admin-customers-forbidden">
          <strong>{t("admin.permissionDeniedTitle")}</strong> — {t("admin.permissionDeniedBody")}
        </Alert>
      ) : customersQuery.isLoading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : customersQuery.isError ? (
        <ErrorState
          title={t("admin.customers.loadError")}
          message={customersQuery.error?.message || t("common.errorGeneric")}
          onRetry={() => customersQuery.refetch()}
        />
      ) : customers.length === 0 ? (
        <EmptyState
          title={t("admin.customers.emptyTitle")}
          description={t("admin.customers.emptyBody")}
        />
      ) : (
        <div className="th-card p-0 overflow-hidden">
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0">
              <thead className="table-light">
                <tr>
                  <th>{t("admin.customers.colName")}</th>
                  <th>{t("admin.customers.colEmail")}</th>
                  <th>{t("admin.customers.colType")}</th>
                  <th>{t("admin.customers.colStatus")}</th>
                  <th>{t("admin.customers.colJoined")}</th>
                  <th className="text-end">{t("admin.customers.colActions")}</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id} data-testid={`customer-row-${c.id}`}>
                    <td className="fw-medium">
                      {`${c.first_name || ""} ${c.last_name || ""}`.trim() || c.email}
                    </td>
                    <td>{c.email}</td>
                    <td>{t(`admin.customers.types.${c.customer_type}`)}</td>
                    <td>
                      <StatusBadge
                        status={c.status}
                        label={t(`admin.customers.statuses.${c.status}`)}
                      />
                    </td>
                    <td>{formatDateTime(c.date_joined, locale)}</td>
                    <td className="text-end">
                      <Link
                        to={`/${locale}/admin/customers/${c.id}`}
                        className="btn btn-outline-primary btn-sm"
                      >
                        {t("admin.customers.viewDetails")}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {(hasPrev || hasNext) && (
            <div className="d-flex justify-content-between align-items-center p-3 border-top">
              <AppButton
                variant="outline-secondary"
                size="sm"
                disabled={!hasPrev}
                onClick={() => goToPage(page - 1)}
              >
                {t("admin.customers.prevPage")}
              </AppButton>
              <span className="small text-muted">
                {t("admin.customers.pageLabel")} {page}
              </span>
              <AppButton
                variant="outline-secondary"
                size="sm"
                disabled={!hasNext}
                onClick={() => goToPage(page + 1)}
              >
                {t("admin.customers.nextPage")}
              </AppButton>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
