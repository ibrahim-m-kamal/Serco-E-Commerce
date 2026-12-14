import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "react-bootstrap";
import { Link, useParams } from "react-router";

import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { ConfirmDialog } from "../../components/feedback/ConfirmDialog.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { AppTextarea } from "../../components/ui/AppTextarea.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminCustomersQueryKeys,
  fetchAdminCustomerDetail,
  invalidateAdminCustomersCache,
  updateAdminCustomerStatus,
} from "../../services/adminCustomersService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

/**
 * Backend-verified customer status transitions (backend/apps/accounts/admin_services.py):
 * - Same-status transitions are rejected (409 ACCOUNT_STATE_CONFLICT).
 * - ACTIVE -> SUSPENDED | DEACTIVATED
 * - SUSPENDED -> ACTIVE (Super Admin only; backend enforces 403) | DEACTIVATED
 * - DEACTIVATED -> SUSPENDED (reactivation to ACTIVE is prohibited: 409 ACCOUNT_STATE_CONFLICT)
 */
function getAllowedTargetStatuses(currentStatus) {
  if (currentStatus === "ACTIVE") return ["SUSPENDED", "DEACTIVATED"];
  if (currentStatus === "SUSPENDED") return ["ACTIVE", "DEACTIVATED"];
  if (currentStatus === "DEACTIVATED") return ["SUSPENDED"];
  return [];
}

export function meta({ params }) {
  return buildPageMeta({ title: "Customer Details", locale: params.lang || "ar", noindex: true });
}

export default function AdminCustomerDetailRoute() {
  const { profileId } = useParams();
  const { locale, t } = useLocale();
  const queryClient = useQueryClient();

  const parsedId = Number(profileId);
  const isValidId = Number.isInteger(parsedId) && parsedId > 0;

  const [targetStatus, setTargetStatus] = useState("");
  const [reason, setReason] = useState("");
  const [validationError, setValidationError] = useState(null);
  const [actionSuccess, setActionSuccess] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const detailQuery = useQuery({
    queryKey: adminCustomersQueryKeys.detail(parsedId),
    queryFn: ({ signal }) => fetchAdminCustomerDetail(parsedId, { signal }),
    enabled: isValidId,
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const statusMutation = useMutation({
    mutationFn: ({ status, reasonText }) =>
      updateAdminCustomerStatus(parsedId, { status, reason: reasonText }),
    onSuccess: async () => {
      setConfirmOpen(false);
      setActionError(null);
      setValidationError(null);
      setReason("");
      setActionSuccess(t("admin.customers.statusUpdatedSuccess"));
      await invalidateAdminCustomersCache(queryClient, parsedId);
    },
    onError: async (err) => {
      setConfirmOpen(false);
      setActionSuccess(null);
      setActionError(err?.message || t("common.errorGeneric"));
      if (err?.status === 409) {
        await invalidateAdminCustomersCache(queryClient, parsedId);
      }
    },
  });

  if (!isValidId) {
    return (
      <section data-testid="admin-customer-detail-page">
        <ErrorState
          title={t("admin.customers.notFoundTitle")}
          message={t("admin.customers.notFoundBody")}
        />
      </section>
    );
  }

  const customer = detailQuery.data;
  const isForbidden = detailQuery.error?.status === 403;
  const isNotFound = detailQuery.error?.status === 404;
  const allowedTargets = getAllowedTargetStatuses(customer?.status);
  const effectiveTargetStatus =
    targetStatus && allowedTargets.includes(targetStatus) ? targetStatus : allowedTargets[0] || "";

  function handleOpenConfirm(e) {
    e.preventDefault();
    setActionSuccess(null);
    setActionError(null);
    if (!reason.trim()) {
      setValidationError(t("admin.customers.reasonRequired"));
      return;
    }
    setValidationError(null);
    setConfirmOpen(true);
  }

  function handleConfirmStatusUpdate() {
    if (statusMutation.isPending) return;
    statusMutation.mutate({ status: effectiveTargetStatus, reasonText: reason.trim() });
  }

  return (
    <section data-testid="admin-customer-detail-page">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <h1 className="h4 mb-0">{t("admin.customers.detailTitle")}</h1>
        <Link to={`/${locale}/admin/customers`} className="btn btn-outline-secondary btn-sm">
          {t("admin.customers.backToCustomers")}
        </Link>
      </div>

      {isForbidden ? (
        <Alert variant="warning" role="alert" data-testid="admin-customer-detail-forbidden">
          <strong>{t("admin.permissionDeniedTitle")}</strong> — {t("admin.permissionDeniedBody")}
        </Alert>
      ) : detailQuery.isLoading ? (
        <TableSkeleton rows={4} cols={2} />
      ) : isNotFound ? (
        <ErrorState
          title={t("admin.customers.notFoundTitle")}
          message={t("admin.customers.notFoundBody")}
        />
      ) : detailQuery.isError ? (
        <ErrorState
          title={t("admin.customers.detailLoadError")}
          message={detailQuery.error?.message || t("common.errorGeneric")}
          onRetry={() => detailQuery.refetch()}
        />
      ) : (
        <div className="row g-3">
          <div className="col-12 col-lg-7">
            <div className="th-card p-3 mb-3">
              <h2 className="h6 mb-3">{t("admin.customers.profileSummaryTitle")}</h2>
              <dl className="row mb-0">
                <dt className="col-sm-4">{t("admin.customers.colName")}</dt>
                <dd className="col-sm-8">
                  {`${customer.first_name || ""} ${customer.last_name || ""}`.trim() ||
                    customer.email}
                </dd>
                <dt className="col-sm-4">{t("admin.customers.colEmail")}</dt>
                <dd className="col-sm-8">{customer.email}</dd>
                <dt className="col-sm-4">{t("admin.customers.phoneLabel")}</dt>
                <dd className="col-sm-8">{customer.phone || "—"}</dd>
                <dt className="col-sm-4">{t("admin.customers.colType")}</dt>
                <dd className="col-sm-8">{t(`admin.customers.types.${customer.customer_type}`)}</dd>
                <dt className="col-sm-4">{t("admin.customers.colStatus")}</dt>
                <dd className="col-sm-8">
                  <StatusBadge
                    status={customer.status}
                    label={t(`admin.customers.statuses.${customer.status}`)}
                  />
                </dd>
                <dt className="col-sm-4">{t("admin.customers.approvalStatusLabel")}</dt>
                <dd className="col-sm-8">
                  {t(`admin.customers.approvalStatuses.${customer.approval_status}`)}
                </dd>
                <dt className="col-sm-4">{t("admin.customers.addressesCountLabel")}</dt>
                <dd className="col-sm-8">{customer.addresses_count ?? 0}</dd>
                <dt className="col-sm-4">{t("admin.customers.colJoined")}</dt>
                <dd className="col-sm-8">{formatDateTime(customer.date_joined, locale)}</dd>
              </dl>
            </div>

            {customer.company && (
              <div className="th-card p-3">
                <h2 className="h6 mb-3">{t("admin.customers.companyTitle")}</h2>
                <dl className="row mb-0">
                  <dt className="col-sm-4">{t("admin.customers.companyNameLabel")}</dt>
                  <dd className="col-sm-8">{customer.company.company_name || "—"}</dd>
                  <dt className="col-sm-4">{t("admin.customers.taxNumberLabel")}</dt>
                  <dd className="col-sm-8">{customer.company.tax_registration_number || "—"}</dd>
                  <dt className="col-sm-4">{t("admin.customers.commercialRegisterLabel")}</dt>
                  <dd className="col-sm-8">{customer.company.commercial_register_number || "—"}</dd>
                  <dt className="col-sm-4">{t("admin.customers.contactPersonLabel")}</dt>
                  <dd className="col-sm-8">
                    {customer.company.contact_person_name || "—"}
                    {customer.company.contact_person_phone
                      ? ` (${customer.company.contact_person_phone})`
                      : ""}
                  </dd>
                  {customer.reviewed_by && (
                    <>
                      <dt className="col-sm-4">{t("admin.customers.reviewedByLabel")}</dt>
                      <dd className="col-sm-8">{customer.reviewed_by.name}</dd>
                    </>
                  )}
                  {customer.reviewed_at && (
                    <>
                      <dt className="col-sm-4">{t("admin.customers.reviewedAtLabel")}</dt>
                      <dd className="col-sm-8">{formatDateTime(customer.reviewed_at, locale)}</dd>
                    </>
                  )}
                  {customer.rejection_reason && (
                    <>
                      <dt className="col-sm-4">{t("admin.customers.rejectionReasonLabel")}</dt>
                      <dd className="col-sm-8">{customer.rejection_reason}</dd>
                    </>
                  )}
                </dl>
              </div>
            )}
          </div>

          <div className="col-12 col-lg-5">
            <div className="th-card p-3">
              <h2 className="h6 mb-3">{t("admin.customers.statusActionTitle")}</h2>

              {customer.status === "SUSPENDED" && (
                <Alert variant="info" className="small">
                  {t("admin.customers.reactivateHint")}
                </Alert>
              )}

              {actionSuccess && (
                <Alert variant="success" role="status">
                  {actionSuccess}
                </Alert>
              )}
              {actionError && (
                <Alert variant="danger" role="alert">
                  {actionError}
                </Alert>
              )}

              <form onSubmit={handleOpenConfirm} noValidate>
                <AppSelect
                  id="customer-target-status"
                  label={t("admin.customers.targetStatusLabel")}
                  value={effectiveTargetStatus}
                  onChange={(e) => setTargetStatus(e.target.value)}
                  options={allowedTargets.map((s) => ({
                    value: s,
                    label: t(`admin.customers.statuses.${s}`),
                  }))}
                />

                <AppTextarea
                  id="customer-status-reason"
                  label={t("admin.customers.reasonLabel")}
                  placeholder={t("admin.customers.reasonPlaceholder")}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    if (validationError) setValidationError(null);
                  }}
                  error={validationError}
                  required
                />

                <AppButton
                  type="submit"
                  className="w-100 mt-2"
                  loading={statusMutation.isPending}
                  disabled={statusMutation.isPending}
                  data-testid="customer-update-status-btn"
                >
                  {t("admin.customers.updateStatusBtn")}
                </AppButton>
              </form>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        show={confirmOpen}
        title={t("admin.customers.confirmStatusTitle")}
        message={t("admin.customers.confirmStatusBody")}
        confirmLabel={t("admin.customers.updateStatusBtn")}
        loading={statusMutation.isPending}
        onConfirm={handleConfirmStatusUpdate}
        onCancel={() => setConfirmOpen(false)}
      />
    </section>
  );
}
