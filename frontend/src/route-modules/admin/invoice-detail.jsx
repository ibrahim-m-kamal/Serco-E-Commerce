import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Alert } from "react-bootstrap";
import { Link, useParams } from "react-router";

import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminBillingQueryKeys,
  fetchAdminInvoiceByNumber,
  fetchAdminInvoicePdf,
} from "../../services/adminBillingService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

export function meta({ params }) {
  return buildPageMeta({
    title: `Admin Invoice ${params.invoiceNumber || ""}`,
    locale: params.lang || "ar",
    noindex: true,
  });
}

export default function AdminInvoiceDetailRoute() {
  const { invoiceNumber } = useParams();
  const { locale, t } = useLocale();

  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(null);
  const downloadInFlightRef = useRef(false);

  const invoiceQuery = useQuery({
    queryKey: adminBillingQueryKeys.invoiceDetail(invoiceNumber, locale),
    queryFn: () => fetchAdminInvoiceByNumber(invoiceNumber, { lang: locale }),
    enabled: Boolean(invoiceNumber),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  async function handleDownloadPdf() {
    if (downloadInFlightRef.current || !invoiceNumber) return;
    downloadInFlightRef.current = true;
    setIsDownloading(true);
    setDownloadError(null);

    let objectUrl = null;
    let revocationScheduled = false;
    try {
      const blob = await fetchAdminInvoicePdf(invoiceNumber, { lang: locale });
      if (!(blob instanceof Blob) || blob.size === 0) {
        throw new Error(t("admin.invoices.downloadError"));
      }
      objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `${invoiceNumber}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      const urlToRevoke = objectUrl;
      revocationScheduled = true;
      window.setTimeout(() => {
        URL.revokeObjectURL(urlToRevoke);
      }, 1000);
    } catch (err) {
      setDownloadError(err?.message || t("admin.invoices.downloadError"));
    } finally {
      if (objectUrl && !revocationScheduled) {
        URL.revokeObjectURL(objectUrl);
      }
      downloadInFlightRef.current = false;
      setIsDownloading(false);
    }
  }

  if (invoiceQuery.isLoading) {
    return (
      <section data-testid="admin-invoice-detail-page">
        <TableSkeleton rows={4} cols={4} />
      </section>
    );
  }

  if (invoiceQuery.error?.status === 404) {
    return (
      <section data-testid="admin-invoice-detail-page">
        <EmptyState
          title={t("admin.invoices.notFoundTitle")}
          body={t("admin.invoices.notFoundBody")}
        />
      </section>
    );
  }

  if (invoiceQuery.error?.status === 403) {
    return (
      <section data-testid="admin-invoice-detail-page">
        <Alert variant="warning" role="alert" data-testid="admin-invoice-detail-forbidden">
          <div className="fw-semibold">{t("admin.permissionDeniedTitle")}</div>
          <div className="small">{t("admin.permissionDeniedBody")}</div>
        </Alert>
      </section>
    );
  }

  if (invoiceQuery.isError || !invoiceQuery.data) {
    return (
      <section data-testid="admin-invoice-detail-page">
        <ErrorState
          message={invoiceQuery.error?.message || t("admin.invoices.detailLoadError")}
          onRetry={() => invoiceQuery.refetch()}
        />
      </section>
    );
  }

  const invoice = invoiceQuery.data;
  const currency = invoice.currency || "USD";
  const lines = Array.isArray(invoice.lines) ? invoice.lines : [];
  const billedTo = invoice.billed_to || {};
  const seller = invoice.seller || {};

  return (
    <section data-testid="admin-invoice-detail-page">
      <div className="mb-3">
        <Link to={`/${locale}/admin/invoices`} className="small text-decoration-none">
          ← {t("admin.invoices.backToInvoices")}
        </Link>
      </div>

      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <div>
          <h1 className="h4 mb-1">{invoice.invoice_number}</h1>
          <div className="small text-muted">
            {formatDateTime(invoice.issued_at, locale)}
            {invoice.order_number && (
              <>
                {" · "}
                <Link to={`/${locale}/admin/orders/${encodeURIComponent(invoice.order_number)}`}>
                  {invoice.order_number}
                </Link>
              </>
            )}
          </div>
        </div>
        <div className="d-flex align-items-center gap-2">
          <StatusBadge
            status={invoice.status}
            label={t(`admin.invoices.statuses.${invoice.status}`)}
          />
          <AppButton
            type="button"
            variant="primary"
            size="sm"
            disabled={isDownloading}
            onClick={handleDownloadPdf}
            data-testid="admin-invoice-download-pdf-btn"
          >
            {isDownloading
              ? t("admin.invoices.downloadingPdf")
              : t("admin.invoices.downloadPdfBtn")}
          </AppButton>
        </div>
      </div>

      {downloadError && (
        <Alert variant="danger" role="alert" className="mb-3" data-testid="admin-invoice-pdf-error">
          {downloadError}
        </Alert>
      )}

      <div className="row g-3 mb-3">
        <div className="col-12 col-md-6">
          <div className="th-card p-3 h-100">
            <h2 className="h6 mb-2">{t("admin.invoices.billedToTitle")}</h2>
            <div className="small">
              <div className="fw-semibold">{billedTo.name || "—"}</div>
              {billedTo.tax_registration_number && (
                <div>
                  {t("admin.invoices.taxNumberLabel")}: {billedTo.tax_registration_number}
                </div>
              )}
              {billedTo.commercial_register_number && (
                <div>
                  {t("admin.invoices.crNumberLabel")}: {billedTo.commercial_register_number}
                </div>
              )}
              {billedTo.address && <div className="text-muted">{billedTo.address}</div>}
            </div>
          </div>
        </div>
        <div className="col-12 col-md-6">
          <div className="th-card p-3 h-100">
            <h2 className="h6 mb-2">{t("admin.invoices.sellerTitle")}</h2>
            <div className="small">
              <div className="fw-semibold">{seller.name || "—"}</div>
              {seller.address && <div>{seller.address}</div>}
              {seller.phone && <div>{seller.phone}</div>}
              {seller.email && <div className="text-muted">{seller.email}</div>}
            </div>
          </div>
        </div>
      </div>

      <div className="th-card p-3">
        <h2 className="h6 mb-3">{t("admin.invoices.itemsTitle")}</h2>
        <div className="table-responsive">
          <table
            className="table table-sm align-middle mb-0"
            data-testid="admin-invoice-lines-table"
          >
            <thead className="table-light">
              <tr>
                <th scope="col">{t("admin.invoices.skuCol")}</th>
                <th scope="col">{t("admin.invoices.productCol")}</th>
                <th scope="col">{t("admin.invoices.qtyCol")}</th>
                <th scope="col">{t("admin.invoices.unitPriceCol")}</th>
                <th scope="col">{t("admin.invoices.lineTotalCol")}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, idx) => (
                <tr key={`${line.sku}-${idx}`}>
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
            <span className="text-muted me-2">{t("admin.invoices.subtotalLabel")}:</span>
            <PriceDisplay amount={invoice.subtotal} currency={currency} locale={locale} />
          </div>
          {invoice.vat_rate !== null &&
            invoice.vat_rate !== undefined &&
            invoice.vat_rate !== "" && (
              <div data-testid="admin-invoice-vat-rate">
                <span className="text-muted me-2">{t("admin.invoices.vatRateLabel")}:</span>
                <span>{invoice.vat_rate}</span>
              </div>
            )}
          <div>
            <span className="text-muted me-2">{t("admin.invoices.vatLabel")}:</span>
            <PriceDisplay amount={invoice.vat_amount} currency={currency} locale={locale} />
          </div>
          <div>
            <span className="text-muted me-2">{t("admin.invoices.shippingFeeLabel")}:</span>
            <PriceDisplay amount={invoice.shipping_fee} currency={currency} locale={locale} />
          </div>
          <div className="fw-bold fs-6">
            <span className="me-2">{t("admin.invoices.totalLabel")}:</span>
            <PriceDisplay amount={invoice.total} currency={currency} locale={locale} />
          </div>
        </div>
      </div>
    </section>
  );
}
