import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "react-bootstrap";
import { Link, useParams } from "react-router";

import { RequireAuth } from "../../app/RequireAuth.jsx";
import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { OrderPaymentsSection } from "./OrderPaymentsSection.jsx";
import { AppModal } from "../../components/feedback/AppModal.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { PageSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppTextarea } from "../../components/ui/AppTextarea.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  cancelOrder,
  fetchOrderByNumber,
  MAX_ORDER_CANCEL_REASON_LENGTH,
  orderQueryKeys,
} from "../../services/orderService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

export function meta({ params }) {
  return buildPageMeta({
    title: params.orderNumber ? `Order ${params.orderNumber}` : "Order Details",
    locale: params.lang || "ar",
    noindex: true,
  });
}

function OrderDetailContent() {
  const { locale, t } = useLocale();
  const { orderNumber } = useParams();
  const queryClient = useQueryClient();

  const trimmedOrderNumber = typeof orderNumber === "string" ? orderNumber.trim() : "";

  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [reasonError, setReasonError] = useState(null);
  const [cancelFeedback, setCancelFeedback] = useState(null);

  const detailQuery = useQuery({
    queryKey: orderQueryKeys.detail(trimmedOrderNumber, locale),
    queryFn: () => fetchOrderByNumber(trimmedOrderNumber, { lang: locale }),
    enabled: Boolean(trimmedOrderNumber),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const cancelMutation = useMutation({
    mutationFn: ({ reason }) => cancelOrder(trimmedOrderNumber, { reason }),
    onSuccess: async () => {
      setShowCancelModal(false);
      setCancelReason("");
      setReasonError(null);
      setCancelFeedback({ type: "success", message: t("orders.cancelSuccess") });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: orderQueryKeys.details() }),
        queryClient.invalidateQueries({ queryKey: orderQueryKeys.lists() }),
      ]);
    },
    onError: async (err) => {
      const isConflict =
        err?.status === 409 || err?.code === "ORDER_STATE_CONFLICT" || err?.code === "CONFLICT";
      const message = isConflict
        ? err?.message || t("orders.cancelNotAllowed")
        : err?.message || t("common.errorGeneric");
      setCancelFeedback({ type: "danger", message });
      setShowCancelModal(false);
      if (isConflict || err?.status === 400 || err?.status === 403) {
        await queryClient.invalidateQueries({ queryKey: orderQueryKeys.details() });
      }
    },
  });

  function handleOpenCancelModal() {
    setCancelReason("");
    setReasonError(null);
    setCancelFeedback(null);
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
      setReasonError(t("orders.cancelReasonRequired"));
      return;
    }
    if (trimmed.length > MAX_ORDER_CANCEL_REASON_LENGTH) {
      setReasonError(t("orders.cancelReasonMax"));
      return;
    }

    setReasonError(null);
    cancelMutation.mutate({ reason: trimmed });
  }

  const backLink = (
    <Link
      to={`/${locale}/orders`}
      className="btn btn-outline-secondary btn-sm"
      data-testid="back-to-orders-link"
    >
      {t("orders.backToOrders")}
    </Link>
  );

  if (!trimmedOrderNumber) {
    return (
      <section data-testid="order-detail-invalid">
        <div className="mb-3">{backLink}</div>
        <ErrorState title={t("orders.notFound")} />
      </section>
    );
  }

  if (detailQuery.isLoading) {
    return (
      <section data-testid="order-detail-loading">
        <PageSkeleton />
      </section>
    );
  }

  if (detailQuery.isError) {
    const err = detailQuery.error;
    const isNotFound = err?.status === 404 || err?.code === "NOT_FOUND";
    const isForbidden = err?.status === 403 || err?.code === "PERMISSION_DENIED";

    return (
      <section data-testid="order-detail-error">
        <div className="mb-3">{backLink}</div>
        <ErrorState
          title={
            isNotFound
              ? t("orders.notFound")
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

  const order = detailQuery.data;
  const canCancel = order?.status === "PENDING_REVIEW";
  const lines = Array.isArray(order?.lines) ? order.lines : [];
  const address = order?.shipping_address || null;
  const currency = order?.currency || "USD";
  const trimmedCancelReason = cancelReason.trim();
  const charCount = trimmedCancelReason.length;
  const isOverLimit = charCount > MAX_ORDER_CANCEL_REASON_LENGTH;

  return (
    <section data-testid="order-detail-page">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
        <div>
          <div className="mb-2">{backLink}</div>
          <h1 className="h2 mb-1" data-testid="order-detail-number">
            {t("orders.detailTitle")}: {order.order_number}
          </h1>
          <div className="d-flex flex-wrap align-items-center gap-2 mt-2">
            <StatusBadge status={order.status} label={t(`orders.statusLabels.${order.status}`)} />
            <StatusBadge
              status={order.payment_status}
              label={t(`orders.paymentStatusLabels.${order.payment_status}`)}
            />
          </div>
        </div>

        {canCancel && (
          <AppButton
            type="button"
            variant="outline-danger"
            onClick={handleOpenCancelModal}
            disabled={cancelMutation.isPending}
            data-testid="cancel-order-button"
          >
            {t("orders.cancelOrderBtn")}
          </AppButton>
        )}
      </div>

      {cancelFeedback && (
        <Alert
          variant={cancelFeedback.type}
          role="alert"
          className="mb-4"
          data-testid="cancel-order-feedback"
        >
          {cancelFeedback.message}
        </Alert>
      )}

      <div className="row g-4">
        <div className="col-12 col-lg-8">
          <OrderPaymentsSection order={order} onRefreshOrder={() => detailQuery.refetch()} />
          <div className="th-card p-3 mb-4">
            <h2 className="h5 mb-3">{t("orders.lineItemsTitle")}</h2>
            <div className="table-responsive">
              <table className="table align-middle mb-0" data-testid="order-lines-table">
                <thead className="table-light">
                  <tr>
                    <th scope="col">{t("orders.lineItemsTitle")}</th>
                    <th scope="col">{t("catalog.skuLabel")}</th>
                    <th scope="col">{t("orders.unitPrice")}</th>
                    <th scope="col">{t("orders.quantity")}</th>
                    <th scope="col" className="text-end">
                      {t("orders.lineTotal")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.sku}>
                      <td className="fw-medium">{line.name}</td>
                      <td className="text-muted small">{line.sku}</td>
                      <td>
                        <PriceDisplay
                          amount={line.unit_price}
                          currency={currency}
                          locale={locale}
                        />
                      </td>
                      <td>{line.quantity}</td>
                      <td className="text-end fw-semibold">
                        <PriceDisplay
                          amount={line.line_total}
                          currency={currency}
                          locale={locale}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {address && (
            <div className="th-card p-3 mb-4" data-testid="order-shipping-address">
              <h2 className="h5 mb-3">{t("orders.shippingAddress")}</h2>
              <address className="mb-0 small">
                <div className="fw-semibold">{address.recipient_name}</div>
                {address.phone && <div>{address.phone}</div>}
                <div>{address.line1}</div>
                {address.line2 && <div>{address.line2}</div>}
                <div>
                  {[address.city, address.governorate, address.postal_code]
                    .filter(Boolean)
                    .join(", ")}
                </div>
                {address.country && <div>{address.country}</div>}
              </address>
            </div>
          )}

          {order.customer_note && (
            <div className="th-card p-3 mb-4" data-testid="order-customer-note">
              <h2 className="h5 mb-2">{t("orders.customerNote")}</h2>
              <p className="mb-0 small">{order.customer_note}</p>
            </div>
          )}
        </div>

        <div className="col-12 col-lg-4">
          <div className="th-card p-3 mb-4" data-testid="order-totals-card">
            <h2 className="h5 mb-3">{t("checkout.orderSummary")}</h2>
            <dl className="row mb-0 small">
              <dt className="col-6 text-muted">{t("orders.itemsCount")}</dt>
              <dd className="col-6 text-end">{order.item_count}</dd>

              <dt className="col-6 text-muted">{t("orders.subtotal")}</dt>
              <dd className="col-6 text-end">
                <PriceDisplay amount={order.subtotal} currency={currency} locale={locale} />
              </dd>

              <dt className="col-6 text-muted">{t("orders.vat")}</dt>
              <dd className="col-6 text-end">
                <PriceDisplay amount={order.vat_amount} currency={currency} locale={locale} />
              </dd>

              <dt className="col-6 text-muted">{t("orders.shippingFee")}</dt>
              <dd className="col-6 text-end">
                <PriceDisplay amount={order.shipping_fee} currency={currency} locale={locale} />
              </dd>

              <dt className="col-6 fw-bold border-top pt-2 mt-2">{t("orders.total")}</dt>
              <dd className="col-6 text-end fw-bold border-top pt-2 mt-2">
                <PriceDisplay amount={order.total} currency={currency} locale={locale} />
              </dd>
            </dl>
          </div>

          <div className="th-card p-3" data-testid="order-timeline-card">
            <h2 className="h5 mb-3">{t("orders.detailTitle")}</h2>
            <dl className="row mb-0 small">
              <dt className="col-5 text-muted">{t("orders.placedAt")}</dt>
              <dd className="col-7">{formatDateTime(order.placed_at, { locale })}</dd>

              {order.invoice_number && (
                <>
                  <dt className="col-5 text-muted">{t("orders.linkedInvoice")}</dt>
                  <dd className="col-7 fw-semibold">{order.invoice_number}</dd>
                </>
              )}

              {order.reservation_expires_at && (
                <>
                  <dt className="col-5 text-muted">{t("orders.reservationExpiresAt")}</dt>
                  <dd className="col-7">
                    {formatDateTime(order.reservation_expires_at, { locale })}
                  </dd>
                </>
              )}

              {order.confirmed_at && (
                <>
                  <dt className="col-5 text-muted">{t("orders.confirmedAt")}</dt>
                  <dd className="col-7">{formatDateTime(order.confirmed_at, { locale })}</dd>
                </>
              )}

              {order.delivered_at && (
                <>
                  <dt className="col-5 text-muted">{t("orders.deliveredAt")}</dt>
                  <dd className="col-7">{formatDateTime(order.delivered_at, { locale })}</dd>
                </>
              )}

              {order.cancelled_at && (
                <>
                  <dt className="col-5 text-muted">{t("orders.cancelledAt")}</dt>
                  <dd className="col-7">{formatDateTime(order.cancelled_at, { locale })}</dd>
                </>
              )}

              {order.rejected_at && (
                <>
                  <dt className="col-5 text-muted">{t("orders.rejectedAt")}</dt>
                  <dd className="col-7">{formatDateTime(order.rejected_at, { locale })}</dd>
                </>
              )}

              {order.cancellation_reason && (
                <>
                  <dt className="col-5 text-muted">{t("orders.cancellationReason")}</dt>
                  <dd className="col-7" data-testid="order-cancellation-reason">
                    {order.cancellation_reason}
                  </dd>
                </>
              )}
            </dl>
          </div>
        </div>
      </div>

      <AppModal
        show={showCancelModal}
        onHide={handleCloseCancelModal}
        title={t("orders.cancelModalTitle")}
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
              form="cancel-order-form"
              variant="danger"
              loading={cancelMutation.isPending}
              disabled={cancelMutation.isPending}
              data-testid="confirm-cancel-order-button"
            >
              {cancelMutation.isPending ? t("common.loading") : t("common.confirm")}
            </AppButton>
          </>
        }
      >
        <form id="cancel-order-form" onSubmit={handleCancelSubmit} noValidate>
          <p className="small text-muted mb-3">{t("orders.cancelModalPrompt")}</p>
          <AppTextarea
            id="order-cancel-reason"
            label={t("orders.cancelReasonLabel")}
            placeholder={t("orders.cancelReasonPlaceholder")}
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
            data-testid="cancel-reason-char-count"
          >
            {charCount} / {MAX_ORDER_CANCEL_REASON_LENGTH}
          </div>
        </form>
      </AppModal>
    </section>
  );
}

export default function OrderDetailRoute() {
  return (
    <RequireAuth allowedRoles={["CUSTOMER"]}>
      <OrderDetailContent />
    </RequireAuth>
  );
}
