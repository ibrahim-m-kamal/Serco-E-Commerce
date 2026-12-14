import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "react-bootstrap";
import { useSearchParams } from "react-router";

import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { AppModal } from "../../components/feedback/AppModal.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { AppTextarea } from "../../components/ui/AppTextarea.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminBusinessApplicationsQueryKeys,
  ALLOWED_APPLICATION_STATUSES,
  approveAdminBusinessApplication,
  fetchAdminBusinessApplications,
  invalidateAdminBusinessApplicationsCache,
  rejectAdminBusinessApplication,
} from "../../services/adminBusinessApplicationsService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

export function meta({ params }) {
  return buildPageMeta({
    title: "Business Applications",
    locale: params.lang || "ar",
    noindex: true,
  });
}

function resolvePage(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

export default function AdminBusinessApplicationsRoute() {
  const { locale, t } = useLocale();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const statusParam = searchParams.get("approval_status") || "";
  const approvalStatus = ALLOWED_APPLICATION_STATUSES.includes(statusParam) ? statusParam : "";
  const page = resolvePage(searchParams.get("page"));

  const [activeModal, setActiveModal] = useState(null); // { type: 'approve'|'reject', item }
  const [reasonInput, setReasonInput] = useState("");
  const [reasonError, setReasonError] = useState(null);
  const [bannerSuccess, setBannerSuccess] = useState(null);
  const [bannerError, setBannerError] = useState(null);

  const queueQuery = useQuery({
    queryKey: adminBusinessApplicationsQueryKeys.list({
      approvalStatus: approvalStatus || null,
      page,
    }),
    queryFn: ({ signal }) =>
      fetchAdminBusinessApplications({
        approvalStatus: approvalStatus || undefined,
        page,
        signal,
      }),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const decisionMutation = useMutation({
    mutationFn: ({ type, profileId, reason }) =>
      type === "approve"
        ? approveAdminBusinessApplication(profileId, { reason })
        : rejectAdminBusinessApplication(profileId, { reason }),
    onSuccess: async (_data, vars) => {
      setActiveModal(null);
      setReasonInput("");
      setReasonError(null);
      setBannerError(null);
      setBannerSuccess(
        vars.type === "approve"
          ? t("admin.applications.approvedSuccess")
          : t("admin.applications.rejectedSuccess")
      );
      await invalidateAdminBusinessApplicationsCache(queryClient);
    },
    onError: async (err) => {
      setActiveModal(null);
      setBannerSuccess(null);
      if (err?.status === 409) {
        setBannerError(t("admin.applications.conflictRefreshed"));
        await invalidateAdminBusinessApplicationsCache(queryClient);
      } else {
        setBannerError(err?.message || t("common.errorGeneric"));
      }
    },
  });

  function updateStatusFilter(value) {
    const next = new URLSearchParams(searchParams);
    if (value) {
      next.set("approval_status", value);
    } else {
      next.delete("approval_status");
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

  function openDecisionModal(type, item) {
    setBannerSuccess(null);
    setBannerError(null);
    setReasonInput("");
    setReasonError(null);
    setActiveModal({ type, item });
  }

  function handleConfirmDecision() {
    if (!activeModal || decisionMutation.isPending) return;
    const trimmed = reasonInput.trim();
    if (activeModal.type === "reject" && !trimmed) {
      setReasonError(t("admin.applications.rejectReasonRequired"));
      return;
    }
    setReasonError(null);
    decisionMutation.mutate({
      type: activeModal.type,
      profileId: activeModal.item.id,
      reason: trimmed || null,
    });
  }

  const items = queueQuery.data?.results || [];
  const hasPrev = Boolean(queueQuery.data?.previous);
  const hasNext = Boolean(queueQuery.data?.next);
  const isForbidden = queueQuery.error?.status === 403;

  return (
    <section data-testid="admin-applications-page">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <h1 className="h4 mb-0">{t("admin.applications.title")}</h1>
      </div>

      {bannerSuccess && (
        <Alert variant="success" role="status">
          {bannerSuccess}
        </Alert>
      )}
      {bannerError && (
        <Alert variant="danger" role="alert">
          {bannerError}
        </Alert>
      )}

      <div className="th-card p-3 mb-3">
        <div className="row g-2 align-items-end">
          <div className="col-12 col-md-4">
            <AppSelect
              id="admin-applications-status"
              label={t("admin.applications.statusFilter")}
              value={approvalStatus}
              onChange={(e) => updateStatusFilter(e.target.value)}
              options={[
                { value: "", label: t("admin.applications.allStatuses") },
                ...ALLOWED_APPLICATION_STATUSES.map((s) => ({
                  value: s,
                  label: t(`admin.applications.statuses.${s}`),
                })),
              ]}
            />
          </div>
        </div>
      </div>

      {isForbidden ? (
        <Alert variant="warning" role="alert" data-testid="admin-applications-forbidden">
          <strong>{t("admin.permissionDeniedTitle")}</strong> — {t("admin.permissionDeniedBody")}
        </Alert>
      ) : queueQuery.isLoading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : queueQuery.isError ? (
        <ErrorState
          title={t("admin.applications.loadError")}
          message={queueQuery.error?.message || t("common.errorGeneric")}
          onRetry={() => queueQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={t("admin.applications.emptyTitle")}
          description={t("admin.applications.emptyBody")}
        />
      ) : (
        <div className="th-card p-0 overflow-hidden">
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0">
              <thead className="table-light">
                <tr>
                  <th>{t("admin.applications.colCustomer")}</th>
                  <th>{t("admin.applications.colCompany")}</th>
                  <th>{t("admin.applications.colTaxNumber")}</th>
                  <th>{t("admin.applications.colStatus")}</th>
                  <th>{t("admin.applications.colSubmitted")}</th>
                  <th className="text-end">{t("admin.applications.colActions")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} data-testid={`application-row-${item.id}`}>
                    <td>
                      <div className="fw-medium">
                        {`${item.customer?.first_name || ""} ${item.customer?.last_name || ""}`.trim() ||
                          item.customer?.email}
                      </div>
                      <div className="small text-muted">{item.customer?.email}</div>
                    </td>
                    <td>{item.company?.company_name || "—"}</td>
                    <td>{item.company?.tax_registration_number || "—"}</td>
                    <td>
                      <StatusBadge
                        status={item.approval_status}
                        label={t(`admin.applications.statuses.${item.approval_status}`)}
                      />
                    </td>
                    <td>{formatDateTime(item.submitted_at, locale)}</td>
                    <td className="text-end">
                      {item.approval_status === "PENDING_REVIEW" && (
                        <div className="d-inline-flex gap-2">
                          <AppButton
                            size="sm"
                            variant="success"
                            disabled={decisionMutation.isPending}
                            onClick={() => openDecisionModal("approve", item)}
                            data-testid={`approve-app-${item.id}`}
                          >
                            {t("admin.applications.approveBtn")}
                          </AppButton>
                          <AppButton
                            size="sm"
                            variant="outline-danger"
                            disabled={decisionMutation.isPending}
                            onClick={() => openDecisionModal("reject", item)}
                            data-testid={`reject-app-${item.id}`}
                          >
                            {t("admin.applications.rejectBtn")}
                          </AppButton>
                        </div>
                      )}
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
                {t("admin.applications.prevPage")}
              </AppButton>
              <span className="small text-muted">
                {t("admin.applications.pageLabel")} {page}
              </span>
              <AppButton
                variant="outline-secondary"
                size="sm"
                disabled={!hasNext}
                onClick={() => goToPage(page + 1)}
              >
                {t("admin.applications.nextPage")}
              </AppButton>
            </div>
          )}
        </div>
      )}

      <AppModal
        show={Boolean(activeModal)}
        onHide={() => !decisionMutation.isPending && setActiveModal(null)}
        title={
          activeModal?.type === "approve"
            ? t("admin.applications.approveModalTitle")
            : t("admin.applications.rejectModalTitle")
        }
        footer={
          <div className="d-flex gap-2 justify-content-end">
            <AppButton
              variant="outline-secondary"
              disabled={decisionMutation.isPending}
              onClick={() => setActiveModal(null)}
            >
              {t("common.cancel")}
            </AppButton>
            <AppButton
              variant={activeModal?.type === "approve" ? "success" : "danger"}
              loading={decisionMutation.isPending}
              disabled={decisionMutation.isPending}
              onClick={handleConfirmDecision}
              data-testid="confirm-application-decision-btn"
            >
              {activeModal?.type === "approve"
                ? t("admin.applications.approveBtn")
                : t("admin.applications.rejectBtn")}
            </AppButton>
          </div>
        }
      >
        <p className="mb-3">
          {activeModal?.type === "approve"
            ? t("admin.applications.approveModalBody")
            : t("admin.applications.rejectModalBody")}
        </p>
        <AppTextarea
          id="application-decision-reason"
          label={
            activeModal?.type === "approve"
              ? t("admin.applications.approveReasonLabel")
              : t("admin.applications.rejectReasonLabel")
          }
          placeholder={
            activeModal?.type === "approve"
              ? t("admin.applications.approveReasonPlaceholder")
              : t("admin.applications.rejectReasonPlaceholder")
          }
          value={reasonInput}
          onChange={(e) => {
            setReasonInput(e.target.value);
            if (reasonError) setReasonError(null);
          }}
          error={reasonError}
          required={activeModal?.type === "reject"}
        />
      </AppModal>
    </section>
  );
}
