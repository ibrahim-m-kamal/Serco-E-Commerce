import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "react-bootstrap";

import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppModal } from "../../components/feedback/AppModal.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { AppTextarea } from "../../components/ui/AppTextarea.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminBillingQueryKeys,
  ALLOWED_ADMIN_PAYMENT_METHODS,
  ALLOWED_ADMIN_REFUND_DECISIONS,
  fetchAdminOrderPayments,
  fetchAdminPaymentRefunds,
  invalidateAdminBillingCaches,
  processAdminRefund,
  recordAdminManualPayment,
  requestAdminRefund,
} from "../../services/adminBillingService.js";
import { formatDateTime } from "../../utils/dates.js";

function generateIdempotencyKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `rfd-${crypto.randomUUID()}`;
  }
  return `rfd-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function AdminOrderPaymentsPanel({ order }) {
  const { locale, t } = useLocale();
  const queryClient = useQueryClient();
  const orderNumber = order?.order_number || "";
  const currency = order?.currency || "USD";

  const [method, setMethod] = useState("BANK_TRANSFER");
  const [outcome, setOutcome] = useState("COMPLETED");
  const [feedback, setFeedback] = useState(null);
  const [panelError, setPanelError] = useState(null);

  // Initiate Refund modal state
  const [refundPayment, setRefundPayment] = useState(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [refundInternalNote, setRefundInternalNote] = useState("");
  const [refundIdempotencyKey, setRefundIdempotencyKey] = useState("");
  const [refundFormError, setRefundFormError] = useState(null);

  // Process Refund modal state
  const [processingRefund, setProcessingRefund] = useState(null);
  const [processDecision, setProcessDecision] = useState("COMPLETE");
  const [failureReason, setFailureReason] = useState("");
  const [processInternalNote, setProcessInternalNote] = useState("");
  const [processFormError, setProcessFormError] = useState(null);

  const canRecordManualPayment =
    (order?.status === "CONFIRMED" || order?.status === "DELIVERED") &&
    order?.payment_status === "UNPAID";

  const paymentsQuery = useQuery({
    queryKey: adminBillingQueryKeys.orderPayments(orderNumber),
    queryFn: () => fetchAdminOrderPayments(orderNumber),
    enabled: Boolean(orderNumber),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const payments = Array.isArray(paymentsQuery.data) ? paymentsQuery.data : [];

  const refundQueries = useQueries({
    queries: payments.map((p) => ({
      queryKey: adminBillingQueryKeys.paymentRefunds(p.id),
      queryFn: () => fetchAdminPaymentRefunds(p.id),
      enabled: Boolean(p?.id),
      retry: false,
    })),
  });

  const manualPaymentMutation = useMutation({
    mutationFn: () => recordAdminManualPayment(orderNumber, { method, outcome }),
    onSuccess: async () => {
      setPanelError(null);
      setFeedback(t("admin.orders.paymentRecordedSuccess"));
      await invalidateAdminBillingCaches(queryClient);
    },
    onError: (err) => {
      setFeedback(null);
      setPanelError(err?.message || t("common.errorGeneric"));
    },
  });

  const requestRefundMutation = useMutation({
    mutationFn: () =>
      requestAdminRefund(refundPayment.id, {
        amount: refundAmount.trim(),
        reason: refundReason.trim() || undefined,
        internalNote: refundInternalNote.trim() || undefined,
        idempotencyKey: refundIdempotencyKey,
      }),
    onSuccess: async () => {
      setRefundPayment(null);
      setRefundFormError(null);
      setPanelError(null);
      setFeedback(t("admin.orders.refundRequestedSuccess"));
      await invalidateAdminBillingCaches(queryClient);
    },
    onError: (err) => {
      setRefundFormError(err?.message || t("common.errorGeneric"));
    },
  });

  const processRefundMutation = useMutation({
    mutationFn: () =>
      processAdminRefund(processingRefund.refund_number, {
        decision: processDecision,
        failureReason: failureReason.trim() || undefined,
        internalNote: processInternalNote.trim() || undefined,
      }),
    onSuccess: async () => {
      setProcessingRefund(null);
      setProcessFormError(null);
      setPanelError(null);
      setFeedback(t("admin.orders.refundProcessedSuccess"));
      await invalidateAdminBillingCaches(queryClient);
    },
    onError: (err) => {
      setProcessFormError(err?.message || t("common.errorGeneric"));
    },
  });

  function handleRecordManualPayment(e) {
    e.preventDefault();
    if (manualPaymentMutation.isPending || !canRecordManualPayment) return;
    setFeedback(null);
    setPanelError(null);
    manualPaymentMutation.mutate();
  }

  function openInitiateRefund(payment) {
    setRefundPayment(payment);
    setRefundAmount("");
    setRefundReason("");
    setRefundInternalNote("");
    setRefundIdempotencyKey(generateIdempotencyKey());
    setRefundFormError(null);
  }

  function handleSubmitInitiateRefund(e) {
    e.preventDefault();
    if (requestRefundMutation.isPending || !refundPayment) return;
    const numeric = Number(refundAmount);
    if (!refundAmount.trim() || !Number.isFinite(numeric) || numeric <= 0) {
      setRefundFormError(t("admin.orders.refundAmountRequired"));
      return;
    }
    setRefundFormError(null);
    requestRefundMutation.mutate();
  }

  function openProcessRefund(refund) {
    setProcessingRefund(refund);
    setProcessDecision("COMPLETE");
    setFailureReason("");
    setProcessInternalNote("");
    setProcessFormError(null);
  }

  function handleSubmitProcessRefund(e) {
    e.preventDefault();
    if (processRefundMutation.isPending || !processingRefund) return;
    if ((processDecision === "FAIL" || processDecision === "REJECT") && !failureReason.trim()) {
      setProcessFormError(t("admin.orders.failureReasonRequired"));
      return;
    }
    setProcessFormError(null);
    processRefundMutation.mutate();
  }

  return (
    <div className="th-card p-3 mb-4" data-testid="admin-order-payments-panel">
      <h2 className="h5 mb-3">{t("admin.orders.paymentsTitle")}</h2>

      {feedback && (
        <Alert variant="success" role="status" data-testid="admin-billing-feedback">
          {feedback}
        </Alert>
      )}
      {panelError && (
        <Alert variant="danger" role="alert" data-testid="admin-billing-error">
          {panelError}
        </Alert>
      )}

      {canRecordManualPayment && (
        <form
          onSubmit={handleRecordManualPayment}
          className="border rounded p-3 mb-3 bg-light"
          data-testid="admin-manual-payment-form"
        >
          <h3 className="h6 mb-2">{t("admin.orders.manualPaymentTitle")}</h3>
          <div className="row g-2 align-items-end">
            <div className="col-12 col-md-5">
              <AppSelect
                id="admin-payment-method"
                label={t("admin.orders.paymentMethodLabel")}
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                data-testid="admin-payment-method-select"
                options={ALLOWED_ADMIN_PAYMENT_METHODS.map((m) => ({
                  value: m,
                  label: t(`stripePayments.methodLabels.${m}`) || m,
                }))}
              />
            </div>
            <div className="col-12 col-md-4">
              <AppSelect
                id="admin-payment-outcome"
                label={t("admin.orders.paymentOutcomeLabel")}
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
                data-testid="admin-payment-outcome-select"
                options={[
                  { value: "COMPLETED", label: t("admin.orders.outcomeCompleted") },
                  { value: "FAILED", label: t("admin.orders.outcomeFailed") },
                ]}
              />
            </div>
            <div className="col-12 col-md-3">
              <AppButton
                type="submit"
                variant="primary"
                className="w-100"
                disabled={manualPaymentMutation.isPending}
                data-testid="admin-record-payment-btn"
              >
                {t("admin.orders.recordPaymentBtn")}
              </AppButton>
            </div>
          </div>
        </form>
      )}

      {paymentsQuery.isLoading ? (
        <p className="text-muted small mb-0">{t("common.loading")}</p>
      ) : paymentsQuery.isError ? (
        <Alert variant="danger" role="alert" data-testid="admin-payments-load-error">
          {paymentsQuery.error?.message || t("admin.orders.paymentsLoadError")}
        </Alert>
      ) : payments.length === 0 ? (
        <p className="text-muted small mb-0" data-testid="admin-payments-empty">
          {t("admin.orders.paymentsEmpty")}
        </p>
      ) : (
        <div className="d-flex flex-column gap-3">
          {payments.map((payment, idx) => {
            const pRefunds = Array.isArray(refundQueries[idx]?.data) ? refundQueries[idx].data : [];
            const canInitiateRefund =
              payment.status === "COMPLETED" || payment.status === "PARTIALLY_REFUNDED";
            return (
              <div
                key={payment.id}
                className="border rounded p-3"
                data-testid={`admin-payment-card-${payment.id}`}
              >
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                  <div className="d-flex flex-wrap align-items-center gap-2">
                    <span className="fw-semibold">#{payment.id}</span>
                    <span className="small text-muted">
                      {t(`stripePayments.methodLabels.${payment.method}`) || payment.method}
                    </span>
                    <StatusBadge
                      status={payment.status}
                      label={t(`stripePayments.statusLabels.${payment.status}`) || payment.status}
                    />
                    <PriceDisplay
                      amount={payment.amount}
                      currency={payment.currency || currency}
                      locale={locale}
                    />
                    {payment.reference && (
                      <span className="small text-muted">({payment.reference})</span>
                    )}
                  </div>
                  {canInitiateRefund && (
                    <AppButton
                      type="button"
                      variant="outline-danger"
                      size="sm"
                      onClick={() => openInitiateRefund(payment)}
                      data-testid={`admin-initiate-refund-btn-${payment.id}`}
                    >
                      {t("admin.orders.requestRefundBtn")}
                    </AppButton>
                  )}
                </div>

                <div className="small text-muted mb-2">
                  {formatDateTime(payment.paid_at || payment.created_at, locale)}
                </div>

                {pRefunds.length > 0 && (
                  <div className="mt-2 pt-2 border-top" data-testid={`admin-refunds-${payment.id}`}>
                    <div className="small fw-semibold mb-1">{t("admin.orders.refundsTitle")}</div>
                    <div className="table-responsive">
                      <table className="table table-sm align-middle mb-0">
                        <tbody>
                          {pRefunds.map((refund) => (
                            <tr
                              key={refund.refund_number}
                              data-testid={`admin-refund-row-${refund.refund_number}`}
                            >
                              <td className="small fw-medium">{refund.refund_number}</td>
                              <td className="small">
                                <PriceDisplay
                                  amount={refund.amount}
                                  currency={refund.currency || payment.currency || currency}
                                  locale={locale}
                                />
                              </td>
                              <td>
                                <StatusBadge
                                  status={refund.status}
                                  label={
                                    t(`stripePayments.statusLabels.${refund.status}`) ||
                                    refund.status
                                  }
                                />
                              </td>
                              <td className="small text-muted">{refund.reason || "—"}</td>
                              <td className="text-end">
                                {refund.status === "PENDING" && (
                                  <AppButton
                                    type="button"
                                    variant="outline-primary"
                                    size="sm"
                                    onClick={() => openProcessRefund(refund)}
                                    data-testid={`admin-process-refund-btn-${refund.refund_number}`}
                                  >
                                    {t("admin.orders.processRefundBtn")}
                                  </AppButton>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <AppModal
        show={Boolean(refundPayment)}
        onHide={() => !requestRefundMutation.isPending && setRefundPayment(null)}
        title={t("admin.orders.requestRefundTitle")}
      >
        <form onSubmit={handleSubmitInitiateRefund} data-testid="admin-initiate-refund-form">
          {refundFormError && (
            <Alert variant="danger" role="alert" data-testid="admin-initiate-refund-error">
              {refundFormError}
            </Alert>
          )}
          <div className="mb-3">
            <AppInput
              id="admin-refund-amount"
              label={t("admin.orders.refundAmountLabel")}
              type="text"
              inputMode="decimal"
              value={refundAmount}
              onChange={(e) => setRefundAmount(e.target.value)}
              data-testid="admin-refund-amount-input"
            />
          </div>
          <div className="mb-3">
            <AppTextarea
              id="admin-refund-reason"
              label={t("admin.orders.refundReasonLabel")}
              rows={2}
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              data-testid="admin-refund-reason-input"
            />
          </div>
          <div className="mb-3">
            <AppTextarea
              id="admin-refund-internal-note"
              label={t("admin.orders.refundInternalNoteLabel")}
              rows={2}
              value={refundInternalNote}
              onChange={(e) => setRefundInternalNote(e.target.value)}
              data-testid="admin-refund-internal-note-input"
            />
          </div>
          <div className="d-flex justify-content-end gap-2">
            <AppButton
              type="button"
              variant="outline-secondary"
              onClick={() => setRefundPayment(null)}
              disabled={requestRefundMutation.isPending}
            >
              {t("common.cancel")}
            </AppButton>
            <AppButton
              type="submit"
              variant="danger"
              disabled={requestRefundMutation.isPending}
              data-testid="admin-submit-refund-btn"
            >
              {t("admin.orders.requestRefundBtn")}
            </AppButton>
          </div>
        </form>
      </AppModal>

      <AppModal
        show={Boolean(processingRefund)}
        onHide={() => !processRefundMutation.isPending && setProcessingRefund(null)}
        title={t("admin.orders.processRefundTitle")}
      >
        <form onSubmit={handleSubmitProcessRefund} data-testid="admin-process-refund-form">
          {processFormError && (
            <Alert variant="danger" role="alert" data-testid="admin-process-refund-error">
              {processFormError}
            </Alert>
          )}
          <div className="mb-3">
            <AppSelect
              id="admin-refund-decision"
              label={t("admin.orders.refundDecisionLabel")}
              value={processDecision}
              onChange={(e) => setProcessDecision(e.target.value)}
              data-testid="admin-refund-decision-select"
              options={ALLOWED_ADMIN_REFUND_DECISIONS.map((dec) => ({
                value: dec,
                label:
                  dec === "COMPLETE"
                    ? t("admin.orders.decisionComplete")
                    : dec === "FAIL"
                      ? t("admin.orders.decisionFail")
                      : t("admin.orders.decisionReject"),
              }))}
            />
          </div>
          {(processDecision === "FAIL" || processDecision === "REJECT") && (
            <div className="mb-3">
              <AppTextarea
                id="admin-refund-failure-reason"
                label={t("admin.orders.failureReasonLabel")}
                rows={2}
                value={failureReason}
                onChange={(e) => setFailureReason(e.target.value)}
                data-testid="admin-refund-failure-reason-input"
              />
            </div>
          )}
          <div className="mb-3">
            <AppTextarea
              id="admin-refund-process-note"
              label={t("admin.orders.refundInternalNoteLabel")}
              rows={2}
              value={processInternalNote}
              onChange={(e) => setProcessInternalNote(e.target.value)}
              data-testid="admin-refund-process-note-input"
            />
          </div>
          <div className="d-flex justify-content-end gap-2">
            <AppButton
              type="button"
              variant="outline-secondary"
              onClick={() => setProcessingRefund(null)}
              disabled={processRefundMutation.isPending}
            >
              {t("common.cancel")}
            </AppButton>
            <AppButton
              type="submit"
              variant="primary"
              disabled={processRefundMutation.isPending}
              data-testid="admin-submit-process-refund-btn"
            >
              {t("admin.orders.processRefundBtn")}
            </AppButton>
          </div>
        </form>
      </AppModal>
    </div>
  );
}
