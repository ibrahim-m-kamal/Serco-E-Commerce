import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "react-bootstrap";
import { Link, useParams } from "react-router";

import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { ConfirmDialog } from "../../components/feedback/ConfirmDialog.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppModal } from "../../components/feedback/AppModal.jsx";
import { AppTextarea } from "../../components/ui/AppTextarea.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminOrdersQueryKeys,
  cancelAdminOrder,
  confirmAdminOrder,
  deliverAdminOrder,
  fetchAdminOrderByNumber,
  invalidateAdminOrderCaches,
  rejectAdminOrder,
} from "../../services/adminOrdersService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";
import { AdminOrderPaymentsPanel } from "./AdminOrderPaymentsPanel.jsx";

export function meta({ params }) {
  return buildPageMeta({
    title: `Admin Order ${params.orderNumber || ""}`,
    locale: params.lang || "ar",
    noindex: true,
  });
}

export default function AdminOrderDetailRoute() {
  const { orderNumber } = useParams();
  const { locale, t } = useLocale();
  const queryClient = useQueryClient();

  const [confirmAction, setConfirmAction] = useState(null); // "confirm" | "deliver" | null
  const [reasonAction, setReasonAction] = useState(null); // "reject" | "cancel" | null
  const [reasonText, setReasonText] = useState("");
  const [reasonError, setReasonError] = useState(null);
  const [actionSuccess, setActionSuccess] = useState(null);
  const [actionError, setActionError] = useState(null);

  const orderQuery = useQuery({
    queryKey: adminOrdersQueryKeys.detail(orderNumber, locale),
    queryFn: () => fetchAdminOrderByNumber(orderNumber, { lang: locale }),
    enabled: Boolean(orderNumber),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const orderMutation = useMutation({
    mutationFn: ({ type, reason }) => {
      if (type === "confirm") return confirmAdminOrder(orderNumber, { lang: locale });
      if (type === "deliver") return deliverAdminOrder(orderNumber, { lang: locale });
      if (type === "reject") return rejectAdminOrder(orderNumber, { reason, lang: locale });
      if (type === "cancel") return cancelAdminOrder(orderNumber, { reason, lang: locale });
      throw new Error(`Unsupported action ${type}`);
    },
    onSuccess: async () => {
      setConfirmAction(null);
      setReasonAction(null);
      setReasonText("");
      setReasonError(null);
      setActionError(null);
      setActionSuccess(t("admin.orders.actionSuccess"));
      await invalidateAdminOrderCaches(queryClient);
    },
    onError: (err) => {
      setActionSuccess(null);
      if (err?.status === 409) {
        queryClient.invalidateQueries({
          queryKey: adminOrdersQueryKeys.detail(orderNumber, locale),
        });
      }
      const msg = err?.message || t("common.errorGeneric");
      if (reasonAction) {
        setReasonError(msg);
      } else {
        setConfirmAction(null);
        setActionError(msg);
      }
    },
  });

  function handleConfirmSubmit() {
    if (orderMutation.isPending || !confirmAction) return;
    setActionError(null);
    setActionSuccess(null);
    orderMutation.mutate({ type: confirmAction });
  }

  function handleReasonSubmit(e) {
    e.preventDefault();
    if (orderMutation.isPending || !reasonAction) return;
    if (!reasonText.trim()) {
      setReasonError(t("admin.orders.reasonRequired"));
      return;
    }
    setReasonError(null);
    orderMutation.mutate({ type: reasonAction, reason: reasonText.trim() });
  }

  if (orderQuery.isLoading) {
    return (
      <section data-testid="admin-order-detail-page">
        <TableSkeleton rows={4} cols={4} />
      </section>
    );
  }

  if (orderQuery.error?.status === 404) {
    return (
      <section data-testid="admin-order-detail-page">
        <EmptyState title={t("admin.orders.notFoundTitle")} body={t("admin.orders.notFoundBody")} />
      </section>
    );
  }

  if (orderQuery.error?.status === 403) {
    return (
      <section data-testid="admin-order-detail-page">
        <Alert variant="warning" role="alert" data-testid="admin-order-detail-forbidden">
          <div className="fw-semibold">{t("admin.permissionDeniedTitle")}</div>
          <div className="small">{t("admin.permissionDeniedBody")}</div>
        </Alert>
      </section>
    );
  }

  if (orderQuery.isError || !orderQuery.data) {
    return (
      <section data-testid="admin-order-detail-page">
        <ErrorState
          message={orderQuery.error?.message || t("admin.orders.detailLoadError")}
          onRetry={() => orderQuery.refetch()}
        />
      </section>
    );
  }

  const order = orderQuery.data;
  const currency = order.currency || "USD";
  const lines = Array.isArray(order.lines) ? order.lines : [];
  const addr = order.shipping_address || {};

  const canConfirm = order.status === "PENDING_REVIEW";
  const canReject = order.status === "PENDING_REVIEW";
  const canDeliver = order.status === "CONFIRMED";
  const canCancel = order.status === "PENDING_REVIEW" || order.status === "CONFIRMED";

  return (
    <section data-testid="admin-order-detail-page">
      <div className="mb-3">
        <Link to={`/${locale}/admin/orders`} className="small text-decoration-none">
          ← {t("admin.orders.backToOrders")}
        </Link>
      </div>

      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <div>
          <h1 className="h4 mb-1">{order.order_number}</h1>
          <div className="small text-muted">{formatDateTime(order.placed_at, locale)}</div>
        </div>
        <div className="d-flex flex-wrap gap-2 align-items-center">
          <StatusBadge status={order.status} label={t(`admin.orders.statuses.${order.status}`)} />
          <StatusBadge
            status={order.payment_status}
            label={t(`admin.orders.paymentStatuses.${order.payment_status}`)}
          />
        </div>
      </div>

      {actionSuccess && (
        <Alert variant="success" role="status" data-testid="admin-order-action-success">
          {actionSuccess}
        </Alert>
      )}
      {actionError && (
        <Alert variant="danger" role="alert" data-testid="admin-order-action-error">
          {actionError}
        </Alert>
      )}

      {(canConfirm || canReject || canDeliver || canCancel) && (
        <div className="d-flex flex-wrap gap-2 mb-3" data-testid="admin-order-actions">
          {canConfirm && (
            <AppButton
              type="button"
              variant="success"
              size="sm"
              disabled={orderMutation.isPending}
              onClick={() => setConfirmAction("confirm")}
              data-testid="admin-order-confirm-btn"
            >
              {t("admin.orders.confirmBtn")}
            </AppButton>
          )}
          {canDeliver && (
            <AppButton
              type="button"
              variant="primary"
              size="sm"
              disabled={orderMutation.isPending}
              onClick={() => setConfirmAction("deliver")}
              data-testid="admin-order-deliver-btn"
            >
              {t("admin.orders.deliverBtn")}
            </AppButton>
          )}
          {canReject && (
            <AppButton
              type="button"
              variant="outline-danger"
              size="sm"
              disabled={orderMutation.isPending}
              onClick={() => {
                setReasonAction("reject");
                setReasonText("");
                setReasonError(null);
              }}
              data-testid="admin-order-reject-btn"
            >
              {t("admin.orders.rejectBtn")}
            </AppButton>
          )}
          {canCancel && (
            <AppButton
              type="button"
              variant="outline-secondary"
              size="sm"
              disabled={orderMutation.isPending}
              onClick={() => {
                setReasonAction("cancel");
                setReasonText("");
                setReasonError(null);
              }}
              data-testid="admin-order-cancel-btn"
            >
              {t("admin.orders.cancelBtn")}
            </AppButton>
          )}
        </div>
      )}

      <div className="th-card p-3 mb-3">
        <h2 className="h6 mb-3">{t("admin.orders.itemsTitle")}</h2>
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0" data-testid="admin-order-lines-table">
            <thead className="table-light">
              <tr>
                <th scope="col">{t("admin.orders.skuCol")}</th>
                <th scope="col">{t("admin.orders.productCol")}</th>
                <th scope="col">{t("admin.orders.qtyCol")}</th>
                <th scope="col">{t("admin.orders.unitPriceCol")}</th>
                <th scope="col">{t("admin.orders.lineTotalCol")}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, i) => (
                <tr key={`${line.sku}-${i}`}>
                  <td className="small text-muted">{line.sku}</td>
                  <td>{line.name}</td>
                  <td>{line.quantity}</td>
                  <td>
                    <PriceDisplay amount={line.unit_price} currency={currency} locale={locale} />
                  </td>
                  <td className="fw-semibold">
                    <PriceDisplay amount={line.line_total} currency={currency} locale={locale} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="border-top mt-3 pt-3 d-flex flex-column align-items-end gap-1 small">
          <div>
            <span className="text-muted me-2">{t("admin.orders.subtotalLabel")}:</span>
            <PriceDisplay amount={order.subtotal} currency={currency} locale={locale} />
          </div>
          <div>
            <span className="text-muted me-2">{t("admin.orders.vatLabel")}:</span>
            <PriceDisplay amount={order.vat_amount} currency={currency} locale={locale} />
          </div>
          <div>
            <span className="text-muted me-2">{t("admin.orders.shippingFeeLabel")}:</span>
            <PriceDisplay amount={order.shipping_fee} currency={currency} locale={locale} />
          </div>
          <div className="fw-bold fs-6">
            <span className="me-2">{t("admin.orders.totalLabel")}:</span>
            <PriceDisplay amount={order.total} currency={currency} locale={locale} />
          </div>
        </div>
      </div>

      <div className="row g-3 mb-3">
        <div className="col-12 col-md-6">
          <div className="th-card p-3 h-100">
            <h2 className="h6 mb-2">{t("admin.orders.shippingTitle")}</h2>
            <div className="small">
              <div className="fw-semibold">{addr.recipient_name || "—"}</div>
              <div>{addr.phone || ""}</div>
              <div>{[addr.line1, addr.line2].filter(Boolean).join(", ")}</div>
              <div>{[addr.city, addr.governorate, addr.country].filter(Boolean).join(", ")}</div>
            </div>
          </div>
        </div>
        <div className="col-12 col-md-6">
          <div className="th-card p-3 h-100">
            <h2 className="h6 mb-2">{t("admin.orders.notesTitle")}</h2>
            <dl className="row mb-0 small">
              {order.invoice_number && (
                <>
                  <dt className="col-5 text-muted">{t("admin.orders.colInvoice")}</dt>
                  <dd className="col-7">
                    <Link
                      to={`/${locale}/admin/invoices/${encodeURIComponent(order.invoice_number)}`}
                    >
                      {order.invoice_number}
                    </Link>
                  </dd>
                </>
              )}
              {order.customer_note && (
                <>
                  <dt className="col-5 text-muted">{t("admin.orders.customerNoteLabel")}</dt>
                  <dd className="col-7">{order.customer_note}</dd>
                </>
              )}
              {order.admin_note && (
                <>
                  <dt className="col-5 text-muted">{t("admin.orders.adminNoteLabel")}</dt>
                  <dd className="col-7">{order.admin_note}</dd>
                </>
              )}
              {order.cancellation_reason && (
                <>
                  <dt className="col-5 text-muted">{t("admin.orders.cancellationReasonLabel")}</dt>
                  <dd className="col-7">{order.cancellation_reason}</dd>
                </>
              )}
              {order.confirmed_by?.name && (
                <>
                  <dt className="col-5 text-muted">{t("admin.orders.confirmedByLabel")}</dt>
                  <dd className="col-7">{order.confirmed_by.name}</dd>
                </>
              )}
              {order.cancelled_by?.name && (
                <>
                  <dt className="col-5 text-muted">{t("admin.orders.cancelledByLabel")}</dt>
                  <dd className="col-7">{order.cancelled_by.name}</dd>
                </>
              )}
            </dl>
          </div>
        </div>
      </div>

      <AdminOrderPaymentsPanel order={order} />

      <ConfirmDialog
        show={Boolean(confirmAction)}
        title={
          confirmAction === "confirm"
            ? t("admin.orders.confirmTitle")
            : t("admin.orders.deliverTitle")
        }
        message={
          confirmAction === "confirm"
            ? t("admin.orders.confirmBody")
            : t("admin.orders.deliverBody")
        }
        confirmLabel={
          confirmAction === "confirm" ? t("admin.orders.confirmBtn") : t("admin.orders.deliverBtn")
        }
        loading={orderMutation.isPending}
        onCancel={() => setConfirmAction(null)}
        onConfirm={handleConfirmSubmit}
      />

      <AppModal
        show={Boolean(reasonAction)}
        onHide={() => !orderMutation.isPending && setReasonAction(null)}
        title={
          reasonAction === "reject" ? t("admin.orders.rejectTitle") : t("admin.orders.cancelTitle")
        }
      >
        <form onSubmit={handleReasonSubmit} data-testid="admin-order-reason-form">
          {reasonError && (
            <Alert variant="danger" role="alert" data-testid="admin-order-reason-error">
              {reasonError}
            </Alert>
          )}
          <div className="mb-3">
            <AppTextarea
              id="admin-order-reason"
              label={t("admin.orders.reasonLabel")}
              placeholder={t("admin.orders.reasonPlaceholder")}
              rows={3}
              value={reasonText}
              onChange={(e) => setReasonText(e.target.value)}
              data-testid="admin-order-reason-input"
            />
          </div>
          <div className="d-flex justify-content-end gap-2">
            <AppButton
              type="button"
              variant="outline-secondary"
              onClick={() => setReasonAction(null)}
              disabled={orderMutation.isPending}
            >
              {t("common.cancel")}
            </AppButton>
            <AppButton
              type="submit"
              variant="danger"
              disabled={orderMutation.isPending}
              data-testid="admin-order-reason-submit-btn"
            >
              {reasonAction === "reject"
                ? t("admin.orders.rejectBtn")
                : t("admin.orders.cancelBtn")}
            </AppButton>
          </div>
        </form>
      </AppModal>
    </section>
  );
}
