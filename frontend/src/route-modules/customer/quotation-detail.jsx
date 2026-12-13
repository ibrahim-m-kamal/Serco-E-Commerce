import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "react-bootstrap";
import { Link, useLocation, useNavigate, useParams } from "react-router";

import { RequireAuth } from "../../app/RequireAuth.jsx";
import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { AppModal } from "../../components/feedback/AppModal.jsx";
import { ConfirmDialog } from "../../components/feedback/ConfirmDialog.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { PageSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppTextarea } from "../../components/ui/AppTextarea.jsx";
import { useAuth } from "../../contexts/AuthContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { orderQueryKeys } from "../../services/orderService.js";
import {
  cancelQuotation,
  convertQuotationToOrder,
  fetchQuotationByNumber,
  fetchQuotationEligibility,
  MAX_QUOTATION_CANCEL_REASON_LENGTH,
  quotationQueryKeys,
} from "../../services/quotationService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

const CANCELLABLE_STATUSES = new Set(["SUBMITTED", "UNDER_REVIEW", "QUOTED"]);

function formatVatPercentage(vatRate) {
  if (vatRate === null || vatRate === undefined || vatRate === "") {
    return "";
  }
  const numeric = Number(vatRate);
  if (!Number.isFinite(numeric)) {
    return "";
  }
  return `${Number((numeric * 100).toFixed(2))}%`;
}

export function meta({ params }) {
  return buildPageMeta({
    title: params.quotationNumber ? `Quotation ${params.quotationNumber}` : "Quotation Details",
    locale: params.lang || "ar",
    noindex: true,
  });
}

function QuotationDetailContent() {
  const { locale, t } = useLocale();
  const { user } = useAuth();
  const { quotationNumber } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const userId = user?.id ?? null;
  const trimmedNumber = typeof quotationNumber === "string" ? quotationNumber.trim() : "";

  const [showConvertModal, setShowConvertModal] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [reasonError, setReasonError] = useState(null);
  const [actionFeedback, setActionFeedback] = useState(() =>
    location.state?.createdSuccess
      ? { type: "success", message: t("quotations.submitSuccess") }
      : null
  );

  const detailQuery = useQuery({
    queryKey: quotationQueryKeys.detail(trimmedNumber, locale),
    queryFn: () => fetchQuotationByNumber(trimmedNumber, { lang: locale }),
    enabled: Boolean(trimmedNumber),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const eligibilityQuery = useQuery({
    queryKey: [...quotationQueryKeys.eligibility(), userId],
    queryFn: fetchQuotationEligibility,
    enabled: userId !== null,
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const convertMutation = useMutation({
    mutationFn: () => convertQuotationToOrder(trimmedNumber),
    onSuccess: async (result) => {
      setShowConvertModal(false);
      setActionFeedback({ type: "success", message: t("quotations.convertSuccess") });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: quotationQueryKeys.details() }),
        queryClient.invalidateQueries({ queryKey: quotationQueryKeys.lists() }),
        queryClient.invalidateQueries({ queryKey: orderQueryKeys.lists() }),
      ]);
      const createdOrderNumber = result?.order?.order_number;
      if (createdOrderNumber) {
        navigate(`/${locale}/orders/${encodeURIComponent(createdOrderNumber)}`);
      }
    },
    onError: async (err) => {
      setShowConvertModal(false);
      let message = err?.message || t("common.errorGeneric");
      if (err?.code === "QUOTATION_EXPIRED") {
        message = err?.message || t("quotations.errorExpired");
      } else if (err?.code === "INSUFFICIENT_STOCK") {
        message = err?.message || t("quotations.errorInsufficientStock");
      } else if (err?.status === 403 || err?.code === "BUSINESS_NOT_APPROVED") {
        message = err?.message || t("quotations.errorNotApproved");
      } else if (err?.status === 409 || err?.code === "QUOTATION_STATE_CONFLICT") {
        message = err?.message || t("quotations.errorStateConflict");
      }
      setActionFeedback({ type: "danger", message });
      if (err?.status === 409 || err?.status === 403 || err?.code === "QUOTATION_EXPIRED") {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: quotationQueryKeys.details() }),
          queryClient.invalidateQueries({ queryKey: quotationQueryKeys.lists() }),
        ]);
      }
    },
  });

  const cancelMutation = useMutation({
    mutationFn: ({ reason }) => cancelQuotation(trimmedNumber, { reason }),
    onSuccess: async () => {
      setShowCancelModal(false);
      setCancelReason("");
      setReasonError(null);
      setActionFeedback({ type: "success", message: t("quotations.cancelSuccess") });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: quotationQueryKeys.details() }),
        queryClient.invalidateQueries({ queryKey: quotationQueryKeys.lists() }),
      ]);
    },
    onError: async (err) => {
      const isConflict =
        err?.status === 409 || err?.code === "QUOTATION_STATE_CONFLICT" || err?.code === "CONFLICT";
      const message = isConflict
        ? err?.message || t("quotations.errorStateConflict")
        : err?.message || t("common.errorGeneric");
      setActionFeedback({ type: "danger", message });
      setShowCancelModal(false);
      if (isConflict || err?.status === 400 || err?.status === 403) {
        await queryClient.invalidateQueries({ queryKey: quotationQueryKeys.details() });
      }
    },
  });

  function handleOpenConvertModal() {
    setActionFeedback(null);
    setShowConvertModal(true);
  }

  function handleConfirmConvert() {
    if (convertMutation.isPending) return;
    convertMutation.mutate();
  }

  function handleOpenCancelModal() {
    setCancelReason("");
    setReasonError(null);
    setActionFeedback(null);
    setShowCancelModal(true);
  }

  function handleCloseCancelModal() {
    if (cancelMutation.isPending) return;
    setShowCancelModal(false);
    setReasonError(null);
  }

  function handleCancelSubmit(event) {
    event.preventDefault();
    if (cancelMutation.isPending) return;

    const trimmed = cancelReason.trim();
    if (!trimmed) {
      setReasonError(t("quotations.cancelReasonRequired"));
      return;
    }
    if (trimmed.length > MAX_QUOTATION_CANCEL_REASON_LENGTH) {
      setReasonError(t("quotations.cancelReasonMax"));
      return;
    }

    setReasonError(null);
    cancelMutation.mutate({ reason: trimmed });
  }

  const backLink = (
    <Link
      to={`/${locale}/quotations`}
      className="btn btn-outline-secondary btn-sm"
      data-testid="back-to-quotations-link"
    >
      {t("quotations.backToQuotations")}
    </Link>
  );

  if (!trimmedNumber) {
    return (
      <section data-testid="quotation-detail-invalid">
        <div className="mb-3">{backLink}</div>
        <ErrorState title={t("quotations.notFound")} />
      </section>
    );
  }

  if (detailQuery.isLoading) {
    return (
      <section data-testid="quotation-detail-loading">
        <PageSkeleton />
      </section>
    );
  }

  if (detailQuery.isError) {
    const err = detailQuery.error;
    const isNotFound = err?.status === 404 || err?.code === "NOT_FOUND";
    const isForbidden = err?.status === 403 || err?.code === "PERMISSION_DENIED";

    return (
      <section data-testid="quotation-detail-error">
        <div className="mb-3">{backLink}</div>
        <ErrorState
          title={
            isNotFound
              ? t("quotations.notFound")
              : isForbidden
                ? t("errors.forbiddenTitle")
                : err?.isNetworkError
                  ? t("common.networkError")
                  : t("errors.serverErrorTitle")
          }
          message={
            isNotFound
              ? undefined
              : isForbidden
                ? err?.message || t("errors.forbiddenBody")
                : err?.isNetworkError
                  ? undefined
                  : err?.message || t("common.errorGeneric")
          }
          retryLabel={t("common.retry")}
          onRetry={isNotFound || isForbidden ? undefined : () => detailQuery.refetch()}
        />
      </section>
    );
  }

  const quotation = detailQuery.data;
  const isEligible = Boolean(
    userId !== null && !eligibilityQuery.isLoading && eligibilityQuery.data?.isEligible
  );
  const vatPercentText = formatVatPercentage(quotation?.vat_rate);
  const canConvert = quotation?.status === "QUOTED" && isEligible;
  const canCancel = CANCELLABLE_STATUSES.has(quotation?.status);
  const lines = Array.isArray(quotation?.lines) ? quotation.lines : [];
  const currency = quotation?.currency || "EGP";
  const charCount = cancelReason.trim().length;
  const isOverLimit = charCount > MAX_QUOTATION_CANCEL_REASON_LENGTH;
  const isMutating = convertMutation.isPending || cancelMutation.isPending;

  return (
    <section data-testid="quotation-detail-page">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
        <div>
          <div className="mb-2">{backLink}</div>
          <h1 className="h2 mb-1" data-testid="quotation-detail-number">
            {t("quotations.detailTitle")}: {quotation.quotation_number}
          </h1>
          <div className="d-flex flex-wrap align-items-center gap-2 mt-2">
            <StatusBadge
              status={quotation.status}
              label={t(`quotations.statusLabels.${quotation.status}`)}
            />
          </div>
        </div>

        <div className="d-flex flex-wrap gap-2">
          {canConvert && (
            <AppButton
              type="button"
              variant="primary"
              onClick={handleOpenConvertModal}
              disabled={isMutating}
              data-testid="convert-quotation-button"
            >
              {t("quotations.convertToOrderBtn")}
            </AppButton>
          )}
          {canCancel && (
            <AppButton
              type="button"
              variant="outline-danger"
              onClick={handleOpenCancelModal}
              disabled={isMutating}
              data-testid="cancel-quotation-button"
            >
              {t("quotations.cancelQuotationBtn")}
            </AppButton>
          )}
        </div>
      </div>

      {actionFeedback && (
        <Alert
          variant={actionFeedback.type}
          role="alert"
          className="mb-4"
          data-testid="quotation-action-feedback"
        >
          {actionFeedback.message}
        </Alert>
      )}

      <div className="row g-4">
        <div className="col-12 col-lg-8">
          <div className="th-card p-3 mb-4">
            <h2 className="h5 mb-3">{t("quotations.linesTitle")}</h2>
            <div className="table-responsive">
              <table className="table align-middle mb-0" data-testid="quotation-lines-table">
                <thead className="table-light">
                  <tr>
                    <th scope="col">{t("quotations.linesTitle")}</th>
                    <th scope="col">{t("quotations.skuLabel")}</th>
                    <th scope="col">{t("quotations.quantityLabel")}</th>
                    <th scope="col">{t("quotations.quotedUnitPrice")}</th>
                    <th scope="col" className="text-end">
                      {t("quotations.quotedLineTotal")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.sku}>
                      <td className="fw-medium">{line.name}</td>
                      <td className="text-muted small">{line.sku}</td>
                      <td>{line.requested_quantity}</td>
                      <td>
                        {line.quoted_unit_price !== null && line.quoted_unit_price !== undefined ? (
                          <PriceDisplay
                            amount={line.quoted_unit_price}
                            currency={currency}
                            locale={locale}
                          />
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="text-end fw-semibold">
                        {line.quoted_line_total !== null && line.quoted_line_total !== undefined ? (
                          <PriceDisplay
                            amount={line.quoted_line_total}
                            currency={currency}
                            locale={locale}
                          />
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {quotation.customer_note && (
            <div className="th-card p-3 mb-4" data-testid="quotation-customer-note">
              <h2 className="h5 mb-2">{t("quotations.customerNote")}</h2>
              <p className="mb-0 small">{quotation.customer_note}</p>
            </div>
          )}
        </div>

        <div className="col-12 col-lg-4">
          <div className="th-card p-3 mb-4" data-testid="quotation-totals-card">
            <h2 className="h5 mb-3">{t("quotations.quotedTotal")}</h2>
            <dl className="row mb-0 small">
              <dt className="col-6 text-muted">{t("quotations.itemsCount")}</dt>
              <dd className="col-6 text-end">{quotation.item_count}</dd>

              <dt className="col-6 text-muted">{t("quotations.quotedSubtotal")}</dt>
              <dd className="col-6 text-end">
                {quotation.quoted_subtotal !== null && quotation.quoted_subtotal !== undefined ? (
                  <PriceDisplay
                    amount={quotation.quoted_subtotal}
                    currency={currency}
                    locale={locale}
                  />
                ) : (
                  "—"
                )}
              </dd>

              <dt className="col-6 text-muted">
                {t("quotations.vat")}
                {vatPercentText ? ` (${vatPercentText})` : ""}
              </dt>
              <dd className="col-6 text-end">
                {quotation.quoted_vat_amount !== null &&
                quotation.quoted_vat_amount !== undefined ? (
                  <PriceDisplay
                    amount={quotation.quoted_vat_amount}
                    currency={currency}
                    locale={locale}
                  />
                ) : (
                  "—"
                )}
              </dd>

              <dt className="col-6 fw-bold border-top pt-2 mt-2">{t("quotations.quotedTotal")}</dt>
              <dd className="col-6 text-end fw-bold border-top pt-2 mt-2">
                {quotation.quoted_total !== null && quotation.quoted_total !== undefined ? (
                  <PriceDisplay
                    amount={quotation.quoted_total}
                    currency={currency}
                    locale={locale}
                  />
                ) : (
                  "—"
                )}
              </dd>
            </dl>
          </div>

          <div className="th-card p-3" data-testid="quotation-timeline-card">
            <h2 className="h5 mb-3">{t("quotations.detailTitle")}</h2>
            <dl className="row mb-0 small">
              <dt className="col-5 text-muted">{t("quotations.submittedAt")}</dt>
              <dd className="col-7">{formatDateTime(quotation.submitted_at, { locale })}</dd>

              {quotation.valid_until && (
                <>
                  <dt className="col-5 text-muted">{t("quotations.validUntil")}</dt>
                  <dd className="col-7">{quotation.valid_until}</dd>
                </>
              )}

              {quotation.responded_at && (
                <>
                  <dt className="col-5 text-muted">{t("quotations.respondedAt")}</dt>
                  <dd className="col-7">{formatDateTime(quotation.responded_at, { locale })}</dd>
                </>
              )}

              {quotation.converted_at && (
                <>
                  <dt className="col-5 text-muted">{t("quotations.convertedAt")}</dt>
                  <dd className="col-7">{formatDateTime(quotation.converted_at, { locale })}</dd>
                </>
              )}

              {quotation.order_number && (
                <>
                  <dt className="col-5 text-muted">{t("quotations.linkedOrder")}</dt>
                  <dd className="col-7 fw-semibold">
                    <Link
                      to={`/${locale}/orders/${encodeURIComponent(quotation.order_number)}`}
                      data-testid="quotation-linked-order-link"
                    >
                      {quotation.order_number}
                    </Link>
                  </dd>
                </>
              )}
            </dl>
          </div>
        </div>
      </div>

      <ConfirmDialog
        show={showConvertModal}
        title={t("quotations.convertConfirmTitle")}
        message={t("quotations.convertConfirmMessage")}
        confirmLabel={
          convertMutation.isPending ? t("quotations.converting") : t("quotations.convertToOrderBtn")
        }
        cancelLabel={t("common.cancel")}
        confirmVariant="primary"
        loading={convertMutation.isPending}
        onConfirm={handleConfirmConvert}
        onCancel={() => {
          if (!convertMutation.isPending) setShowConvertModal(false);
        }}
      />

      <AppModal
        show={showCancelModal}
        onHide={handleCloseCancelModal}
        title={t("quotations.cancelModalTitle")}
        footer={
          <>
            <AppButton
              type="button"
              variant="outline-secondary"
              onClick={handleCloseCancelModal}
              disabled={cancelMutation.isPending}
            >
              {t("common.cancel")}
            </AppButton>
            <AppButton
              type="submit"
              form="cancel-quotation-form"
              variant="danger"
              loading={cancelMutation.isPending}
              disabled={cancelMutation.isPending}
              data-testid="confirm-cancel-quotation-button"
            >
              {cancelMutation.isPending ? t("common.loading") : t("common.confirm")}
            </AppButton>
          </>
        }
      >
        <form id="cancel-quotation-form" onSubmit={handleCancelSubmit} noValidate>
          <p className="small text-muted mb-3">{t("quotations.cancelModalPrompt")}</p>
          <AppTextarea
            id="quotation-cancel-reason"
            label={t("quotations.cancelReasonLabel")}
            placeholder={t("quotations.cancelReasonPlaceholder")}
            value={cancelReason}
            onChange={(e) => {
              setCancelReason(e.target.value);
              if (reasonError) setReasonError(null);
            }}
            rows={4}
            required
            error={reasonError}
            disabled={cancelMutation.isPending}
          />
          <div
            className={`small text-end ${isOverLimit ? "text-danger fw-semibold" : "text-muted"}`}
            data-testid="quotation-cancel-reason-char-count"
          >
            {charCount} / {MAX_QUOTATION_CANCEL_REASON_LENGTH}
          </div>
        </form>
      </AppModal>
    </section>
  );
}

export default function QuotationDetailRoute() {
  return (
    <RequireAuth allowedRoles={["CUSTOMER"]}>
      <QuotationDetailContent />
    </RequireAuth>
  );
}
