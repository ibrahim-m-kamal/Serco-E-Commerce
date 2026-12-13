import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "react-bootstrap";
import { Link, useParams } from "react-router";

import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { AppModal } from "../../components/feedback/AppModal.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppTextarea } from "../../components/ui/AppTextarea.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminQuotationsQueryKeys,
  fetchAdminQuotationByNumber,
  invalidateAdminQuotationCaches,
  rejectAdminQuotation,
  respondAdminQuotation,
} from "../../services/adminQuotationsService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

export function meta({ params }) {
  return buildPageMeta({
    title: `Admin Quotation ${params.quotationNumber || ""}`,
    locale: params.lang || "ar",
    noindex: true,
  });
}

export default function AdminQuotationDetailRoute() {
  const { quotationNumber } = useParams();
  const { locale, t } = useLocale();
  const queryClient = useQueryClient();

  const [linePrices, setLinePrices] = useState({});
  const [validUntil, setValidUntil] = useState("");
  const [adminNote, setAdminNote] = useState("");
  const [respondError, setRespondError] = useState(null);
  const [actionSuccess, setActionSuccess] = useState(null);

  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectError, setRejectError] = useState(null);

  const quotationQuery = useQuery({
    queryKey: adminQuotationsQueryKeys.detail(quotationNumber, locale),
    queryFn: () => fetchAdminQuotationByNumber(quotationNumber, { lang: locale }),
    enabled: Boolean(quotationNumber),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const respondMutation = useMutation({
    mutationFn: ({ lines }) =>
      respondAdminQuotation(quotationNumber, {
        lines,
        validUntil: validUntil.trim(),
        adminNote: adminNote.trim() || undefined,
        lang: locale,
      }),
    onSuccess: async () => {
      setRespondError(null);
      setActionSuccess(t("admin.quotations.respondSuccess"));
      await invalidateAdminQuotationCaches(queryClient);
    },
    onError: (err) => {
      setActionSuccess(null);
      if (err?.status === 409) {
        queryClient.invalidateQueries({
          queryKey: adminQuotationsQueryKeys.detail(quotationNumber, locale),
        });
      }
      setRespondError(err?.message || t("common.errorGeneric"));
    },
  });

  const rejectMutation = useMutation({
    mutationFn: ({ reason }) => rejectAdminQuotation(quotationNumber, { reason, lang: locale }),
    onSuccess: async () => {
      setShowRejectModal(false);
      setRejectReason("");
      setRejectError(null);
      setActionSuccess(t("admin.quotations.rejectSuccess"));
      await invalidateAdminQuotationCaches(queryClient);
    },
    onError: (err) => {
      setActionSuccess(null);
      if (err?.status === 409) {
        queryClient.invalidateQueries({
          queryKey: adminQuotationsQueryKeys.detail(quotationNumber, locale),
        });
      }
      setRejectError(err?.message || t("common.errorGeneric"));
    },
  });

  if (quotationQuery.isLoading) {
    return (
      <section data-testid="admin-quotation-detail-page">
        <TableSkeleton rows={4} cols={4} />
      </section>
    );
  }

  if (quotationQuery.error?.status === 404) {
    return (
      <section data-testid="admin-quotation-detail-page">
        <EmptyState
          title={t("admin.quotations.notFoundTitle")}
          body={t("admin.quotations.notFoundBody")}
        />
      </section>
    );
  }

  if (quotationQuery.error?.status === 403) {
    return (
      <section data-testid="admin-quotation-detail-page">
        <Alert variant="warning" role="alert" data-testid="admin-quotation-detail-forbidden">
          <div className="fw-semibold">{t("admin.permissionDeniedTitle")}</div>
          <div className="small">{t("admin.permissionDeniedBody")}</div>
        </Alert>
      </section>
    );
  }

  if (quotationQuery.isError || !quotationQuery.data) {
    return (
      <section data-testid="admin-quotation-detail-page">
        <ErrorState
          message={quotationQuery.error?.message || t("admin.quotations.detailLoadError")}
          onRetry={() => quotationQuery.refetch()}
        />
      </section>
    );
  }

  const quotation = quotationQuery.data;
  const currency = quotation.currency || "USD";
  const lines = Array.isArray(quotation.lines) ? quotation.lines : [];
  const canRespondOrReject =
    quotation.status === "SUBMITTED" || quotation.status === "UNDER_REVIEW";

  function handleRespondSubmit(e) {
    e.preventDefault();
    if (respondMutation.isPending || !canRespondOrReject) return;

    if (!validUntil.trim()) {
      setRespondError(t("admin.quotations.validUntilRequired"));
      return;
    }

    const payloadLines = [];
    for (const line of lines) {
      const raw = linePrices[line.sku] ?? line.quoted_unit_price ?? "";
      const str = String(raw).trim();
      const num = Number(str);
      if (!str || !Number.isFinite(num) || num < 0) {
        setRespondError(t("admin.quotations.priceRequired"));
        return;
      }
      payloadLines.push({ sku: line.sku, quoted_unit_price: str });
    }

    setRespondError(null);
    setActionSuccess(null);
    respondMutation.mutate({ lines: payloadLines });
  }

  function handleRejectSubmit(e) {
    e.preventDefault();
    if (rejectMutation.isPending || !canRespondOrReject) return;
    if (!rejectReason.trim()) {
      setRejectError(t("admin.quotations.reasonRequired"));
      return;
    }
    setRejectError(null);
    setActionSuccess(null);
    rejectMutation.mutate({ reason: rejectReason.trim() });
  }

  return (
    <section data-testid="admin-quotation-detail-page">
      <div className="mb-3">
        <Link to={`/${locale}/admin/quotations`} className="small text-decoration-none">
          ← {t("admin.quotations.backToQuotations")}
        </Link>
      </div>

      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <div>
          <h1 className="h4 mb-1">{quotation.quotation_number}</h1>
          <div className="small text-muted">{formatDateTime(quotation.submitted_at, locale)}</div>
        </div>
        <div className="d-flex align-items-center gap-2">
          <StatusBadge
            status={quotation.status}
            label={t(`admin.quotations.statuses.${quotation.status}`)}
          />
          {canRespondOrReject && (
            <AppButton
              type="button"
              variant="outline-danger"
              size="sm"
              disabled={respondMutation.isPending || rejectMutation.isPending}
              onClick={() => {
                setShowRejectModal(true);
                setRejectReason("");
                setRejectError(null);
              }}
              data-testid="admin-quotation-reject-btn"
            >
              {t("admin.quotations.rejectBtn")}
            </AppButton>
          )}
        </div>
      </div>

      {actionSuccess && (
        <Alert variant="success" role="status" data-testid="admin-quotation-action-success">
          {actionSuccess}
        </Alert>
      )}
      {respondError && (
        <Alert variant="danger" role="alert" data-testid="admin-quotation-respond-error">
          {respondError}
        </Alert>
      )}

      <div className="th-card p-3 mb-3">
        <h2 className="h6 mb-3">{t("admin.quotations.itemsTitle")}</h2>
        <div className="table-responsive">
          <table
            className="table table-sm align-middle mb-0"
            data-testid="admin-quotation-lines-table"
          >
            <thead className="table-light">
              <tr>
                <th scope="col">{t("admin.quotations.skuCol")}</th>
                <th scope="col">{t("admin.quotations.productCol")}</th>
                <th scope="col">{t("admin.quotations.qtyCol")}</th>
                <th scope="col">{t("admin.quotations.unitPriceCol")}</th>
                <th scope="col">{t("admin.quotations.lineTotalCol")}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.sku} data-testid={`admin-quotation-line-${line.sku}`}>
                  <td className="small text-muted">{line.sku}</td>
                  <td>{line.name}</td>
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
                  <td className="fw-semibold">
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

        {quotation.quoted_total !== null && quotation.quoted_total !== undefined && (
          <div className="border-top mt-3 pt-3 d-flex flex-column align-items-end gap-1 small">
            <div>
              <span className="text-muted me-2">{t("admin.quotations.subtotalLabel")}:</span>
              <PriceDisplay
                amount={quotation.quoted_subtotal}
                currency={currency}
                locale={locale}
              />
            </div>
            <div>
              <span className="text-muted me-2">{t("admin.quotations.vatLabel")}:</span>
              <PriceDisplay
                amount={quotation.quoted_vat_amount}
                currency={currency}
                locale={locale}
              />
            </div>
            <div className="fw-bold fs-6">
              <span className="me-2">{t("admin.quotations.totalLabel")}:</span>
              <PriceDisplay amount={quotation.quoted_total} currency={currency} locale={locale} />
            </div>
          </div>
        )}
      </div>

      <div className="th-card p-3 mb-3">
        <h2 className="h6 mb-2">{t("admin.quotations.notesTitle")}</h2>
        <dl className="row mb-0 small">
          {quotation.valid_until && (
            <>
              <dt className="col-4 text-muted">{t("admin.quotations.validUntilLabel")}</dt>
              <dd className="col-8">{quotation.valid_until}</dd>
            </>
          )}
          {quotation.customer_note && (
            <>
              <dt className="col-4 text-muted">{t("admin.quotations.customerNoteLabel")}</dt>
              <dd className="col-8">{quotation.customer_note}</dd>
            </>
          )}
          {quotation.admin_note && (
            <>
              <dt className="col-4 text-muted">{t("admin.quotations.adminNoteLabel")}</dt>
              <dd className="col-8">{quotation.admin_note}</dd>
            </>
          )}
          {quotation.responded_by?.name && (
            <>
              <dt className="col-4 text-muted">{t("admin.quotations.respondedByLabel")}</dt>
              <dd className="col-8">{quotation.responded_by.name}</dd>
            </>
          )}
          {quotation.order_number && (
            <>
              <dt className="col-4 text-muted">{t("admin.quotations.linkedOrderLabel")}</dt>
              <dd className="col-8">
                <Link to={`/${locale}/admin/orders/${encodeURIComponent(quotation.order_number)}`}>
                  {quotation.order_number}
                </Link>
              </dd>
            </>
          )}
        </dl>
      </div>

      {canRespondOrReject && (
        <form
          onSubmit={handleRespondSubmit}
          className="th-card p-3 mb-3"
          data-testid="admin-quotation-respond-form"
        >
          <h2 className="h5 mb-3">{t("admin.quotations.respondTitle")}</h2>

          <div className="d-flex flex-column gap-2 mb-3">
            {lines.map((line) => (
              <div key={line.sku} className="row g-2 align-items-end">
                <div className="col-12 col-md-7">
                  <div className="small fw-semibold">{line.name}</div>
                  <div className="small text-muted">
                    {line.sku} × {line.requested_quantity}
                  </div>
                </div>
                <div className="col-12 col-md-5">
                  <AppInput
                    id={`quote-price-${line.sku}`}
                    label={t("admin.quotations.unitPriceCol")}
                    type="text"
                    inputMode="decimal"
                    value={linePrices[line.sku] ?? line.quoted_unit_price ?? ""}
                    onChange={(e) =>
                      setLinePrices((prev) => ({ ...prev, [line.sku]: e.target.value }))
                    }
                    data-testid={`admin-quote-price-${line.sku}`}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="row g-3 mb-3">
            <div className="col-12 col-md-5">
              <AppInput
                id="admin-quotation-valid-until"
                label={t("admin.quotations.validUntilLabel")}
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                data-testid="admin-quotation-valid-until-input"
              />
            </div>
            <div className="col-12 col-md-7">
              <AppTextarea
                id="admin-quotation-admin-note"
                label={t("admin.quotations.adminNoteLabel")}
                rows={2}
                value={adminNote}
                onChange={(e) => setAdminNote(e.target.value)}
                data-testid="admin-quotation-admin-note-input"
              />
            </div>
          </div>

          <AppButton
            type="submit"
            variant="primary"
            disabled={respondMutation.isPending}
            data-testid="admin-quotation-respond-submit-btn"
          >
            {t("admin.quotations.respondBtn")}
          </AppButton>
        </form>
      )}

      <AppModal
        show={showRejectModal}
        onHide={() => !rejectMutation.isPending && setShowRejectModal(false)}
        title={t("admin.quotations.rejectTitle")}
      >
        <form onSubmit={handleRejectSubmit} data-testid="admin-quotation-reject-form">
          {rejectError && (
            <Alert variant="danger" role="alert" data-testid="admin-quotation-reject-error">
              {rejectError}
            </Alert>
          )}
          <div className="mb-3">
            <AppTextarea
              id="admin-quotation-reject-reason"
              label={t("admin.quotations.reasonLabel")}
              placeholder={t("admin.quotations.reasonPlaceholder")}
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              data-testid="admin-quotation-reject-reason-input"
            />
          </div>
          <div className="d-flex justify-content-end gap-2">
            <AppButton
              type="button"
              variant="outline-secondary"
              onClick={() => setShowRejectModal(false)}
              disabled={rejectMutation.isPending}
            >
              {t("common.cancel")}
            </AppButton>
            <AppButton
              type="submit"
              variant="danger"
              disabled={rejectMutation.isPending}
              data-testid="admin-quotation-reject-submit-btn"
            >
              {t("admin.quotations.rejectBtn")}
            </AppButton>
          </div>
        </form>
      </AppModal>
    </section>
  );
}
