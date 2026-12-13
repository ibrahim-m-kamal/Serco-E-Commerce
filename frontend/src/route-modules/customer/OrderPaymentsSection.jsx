import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Alert } from "react-bootstrap";
import { useSearchParams } from "react-router";

import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  billingQueryKeys,
  createStripeCheckoutSession,
  fetchOrderPayments,
  fetchPaymentRefunds,
  isSafeStripeCheckoutUrl,
} from "../../services/billingService.js";
import { formatDateTime } from "../../utils/dates.js";

const MAX_SUCCESS_POLLS = 6;
const SUCCESS_POLL_INTERVAL_MS = 2500;

export function OrderPaymentsSection({ order, onRefreshOrder, onRedirect }) {
  const { locale, t } = useLocale();
  const [searchParams] = useSearchParams();
  const [checkoutError, setCheckoutError] = useState(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const pollCountRef = useRef(0);
  const pollInFlightRef = useRef(false);

  const rawCheckoutParam = searchParams.get("checkout");
  const checkoutParam =
    rawCheckoutParam === "success" || rawCheckoutParam === "cancelled" ? rawCheckoutParam : null;
  const orderNumber = order?.order_number || "";
  const isPaid =
    order?.payment_status === "PAID" ||
    order?.payment_status === "PARTIALLY_REFUNDED" ||
    order?.payment_status === "REFUNDED";

  const canPayWithStripe =
    (order?.status === "CONFIRMED" || order?.status === "DELIVERED") &&
    order?.payment_status === "UNPAID" &&
    (order?.currency || "USD").toUpperCase() === "USD";

  const paymentsQuery = useQuery({
    queryKey: billingQueryKeys.orderPayments(orderNumber),
    queryFn: () => fetchOrderPayments(orderNumber),
    enabled: Boolean(orderNumber),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const { refetch: refetchPayments } = paymentsQuery;
  const payments = Array.isArray(paymentsQuery.data) ? paymentsQuery.data : [];
  const latestPayment = payments.length > 0 ? payments[payments.length - 1] : null;
  const hasAuthoritativeFailedPayment = !isPaid && latestPayment?.status === "FAILED";

  const refundablePayments = payments.filter((p) =>
    ["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(p?.status)
  );

  const refundQueries = useQueries({
    queries: refundablePayments.map((p) => ({
      queryKey: billingQueryKeys.paymentRefunds(p.id),
      queryFn: () => fetchPaymentRefunds(p.id),
      enabled: Boolean(p?.id),
      retry: false,
    })),
  });

  const allRefunds = refundQueries.flatMap((q) => (Array.isArray(q.data) ? q.data : []));

  useEffect(() => {
    if (checkoutParam !== "success" || isPaid || !orderNumber) {
      return undefined;
    }
    pollCountRef.current = 0;
    let active = true;
    const timer = setInterval(async () => {
      if (!active || pollInFlightRef.current) {
        return;
      }
      if (pollCountRef.current >= MAX_SUCCESS_POLLS) {
        clearInterval(timer);
        return;
      }
      pollInFlightRef.current = true;
      pollCountRef.current += 1;
      try {
        await Promise.all([onRefreshOrder?.(), refetchPayments()]);
      } finally {
        pollInFlightRef.current = false;
      }
    }, SUCCESS_POLL_INTERVAL_MS);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [checkoutParam, isPaid, orderNumber, onRefreshOrder, refetchPayments]);

  const checkoutMutation = useMutation({
    mutationFn: () => createStripeCheckoutSession(orderNumber, { lang: locale }),
    onSuccess: (data) => {
      const checkoutUrl = data?.checkout_url;
      if (!isSafeStripeCheckoutUrl(checkoutUrl)) {
        setCheckoutError(t("stripePayments.invalidCheckoutUrlError"));
        return;
      }
      setCheckoutError(null);
      if (typeof onRedirect === "function") {
        onRedirect(checkoutUrl);
      } else {
        window.location.assign(checkoutUrl);
      }
    },
    onError: (err) => {
      setCheckoutError(err?.message || t("common.errorGeneric"));
    },
  });

  function handlePayWithStripe() {
    if (checkoutMutation.isPending || !canPayWithStripe) {
      return;
    }
    setCheckoutError(null);
    checkoutMutation.mutate();
  }

  async function handleManualRefresh() {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await Promise.all([onRefreshOrder?.(), refetchPayments()]);
    } finally {
      setIsRefreshing(false);
    }
  }

  return (
    <div className="th-card p-3 mb-4" data-testid="order-payments-section">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <h2 className="h5 mb-0">{t("stripePayments.sectionTitle")}</h2>
        <div className="d-flex flex-wrap gap-2">
          {checkoutParam === "success" && !isPaid && (
            <AppButton
              type="button"
              variant="outline-secondary"
              size="sm"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              data-testid="refresh-payment-status-btn"
            >
              {isRefreshing
                ? t("stripePayments.refreshingStatus")
                : t("stripePayments.refreshStatusBtn")}
            </AppButton>
          )}
          {canPayWithStripe && (
            <AppButton
              type="button"
              variant="primary"
              size="sm"
              onClick={handlePayWithStripe}
              disabled={checkoutMutation.isPending}
              data-testid="pay-with-stripe-btn"
            >
              {checkoutMutation.isPending
                ? t("stripePayments.redirectingToStripe")
                : t("stripePayments.payWithStripeBtn")}
            </AppButton>
          )}
        </div>
      </div>

      {checkoutParam === "success" && (
        <Alert
          variant={isPaid ? "success" : "info"}
          role="status"
          className="mb-3"
          data-testid={isPaid ? "checkout-return-confirmed" : "checkout-return-processing"}
        >
          {isPaid
            ? t("stripePayments.checkoutReturnConfirmed")
            : t("stripePayments.checkoutReturnProcessing")}
        </Alert>
      )}

      {checkoutParam === "cancelled" && !isPaid && (
        <Alert
          variant="warning"
          role="status"
          className="mb-3"
          data-testid="checkout-return-cancelled"
        >
          {t("stripePayments.checkoutReturnCancelled")}
        </Alert>
      )}

      {hasAuthoritativeFailedPayment && (
        <Alert variant="danger" role="alert" className="mb-3" data-testid="checkout-return-failed">
          {t("stripePayments.checkoutReturnFailed")}
        </Alert>
      )}

      {checkoutError && (
        <Alert variant="danger" role="alert" className="mb-3" data-testid="stripe-checkout-error">
          {checkoutError}
        </Alert>
      )}

      <h3 className="h6 mb-2">{t("stripePayments.historyTitle")}</h3>
      {paymentsQuery.isLoading ? (
        <p className="text-muted small mb-3" data-testid="payments-loading">
          {t("stripePayments.loadingPayments")}
        </p>
      ) : paymentsQuery.isError ? (
        <Alert variant="danger" role="alert" className="mb-3" data-testid="payments-error">
          {t("stripePayments.loadPaymentsError")}
        </Alert>
      ) : payments.length === 0 ? (
        <p className="text-muted small mb-3" data-testid="payments-empty">
          {t("stripePayments.emptyPayments")}
        </p>
      ) : (
        <div className="table-responsive mb-3">
          <table className="table table-sm align-middle mb-0" data-testid="order-payments-table">
            <thead className="table-light">
              <tr>
                <th scope="col">{t("stripePayments.referenceCol")}</th>
                <th scope="col">{t("stripePayments.methodCol")}</th>
                <th scope="col">{t("stripePayments.amountCol")}</th>
                <th scope="col">{t("stripePayments.statusCol")}</th>
                <th scope="col">{t("stripePayments.dateCol")}</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => {
                const payCurrency = payment.currency || order?.currency || "USD";
                const statusLabel =
                  t(`stripePayments.statusLabels.${payment.status}`) || payment.status;
                const methodLabel =
                  t(`stripePayments.methodLabels.${payment.method}`) || payment.method;
                return (
                  <tr key={payment.id} data-testid={`payment-row-${payment.id}`}>
                    <td className="small text-muted">{payment.reference || `#${payment.id}`}</td>
                    <td className="small">{methodLabel}</td>
                    <td className="fw-semibold">
                      <PriceDisplay amount={payment.amount} currency={payCurrency} locale={locale} />
                    </td>
                    <td>
                      <StatusBadge status={payment.status} label={statusLabel} />
                    </td>
                    <td className="small text-muted">
                      {formatDateTime(payment.paid_at || payment.created_at, locale)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {allRefunds.length > 0 && (
        <div data-testid="order-refunds-section">
          <h3 className="h6 mb-2">{t("stripePayments.refundsTitle")}</h3>
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0" data-testid="order-refunds-table">
              <thead className="table-light">
                <tr>
                  <th scope="col">{t("stripePayments.refundNumberCol")}</th>
                  <th scope="col">{t("stripePayments.amountCol")}</th>
                  <th scope="col">{t("stripePayments.statusCol")}</th>
                  <th scope="col">{t("stripePayments.reasonCol")}</th>
                  <th scope="col">{t("stripePayments.dateCol")}</th>
                </tr>
              </thead>
              <tbody>
                {allRefunds.map((refund) => {
                  const refCurrency = refund.currency || order?.currency || "USD";
                  const refStatusLabel =
                    t(`stripePayments.statusLabels.${refund.status}`) || refund.status;
                  return (
                    <tr key={refund.refund_number} data-testid={`refund-row-${refund.refund_number}`}>
                      <td className="small fw-medium">{refund.refund_number}</td>
                      <td className="fw-semibold">
                        <PriceDisplay
                          amount={refund.amount}
                          currency={refCurrency}
                          locale={locale}
                        />
                      </td>
                      <td>
                        <StatusBadge status={refund.status} label={refStatusLabel} />
                      </td>
                      <td className="small text-muted">{refund.reason || "—"}</td>
                      <td className="small text-muted">
                        {formatDateTime(refund.completed_at || refund.requested_at, locale)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
