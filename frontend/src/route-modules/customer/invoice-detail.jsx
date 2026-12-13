import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Alert } from "react-bootstrap";
import { Link, useParams } from "react-router";

import { RequireAuth } from "../../app/RequireAuth.jsx";
import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { PageSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  billingQueryKeys,
  fetchInvoiceByNumber,
  fetchInvoicePdf,
} from "../../services/billingService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

export const PDF_OBJECT_URL_REVOKE_DELAY_MS = 1000;

export function meta({ params }) {
  return buildPageMeta({
    title: params.invoiceNumber ? `Invoice ${params.invoiceNumber}` : "Invoice Details",
    locale: params.lang || "ar",
    noindex: true,
  });
}

function buildSafePdfFilename(invoiceNumber) {
  const cleaned = String(invoiceNumber || "invoice").replace(/[^A-Za-z0-9._-]/g, "_");
  return `${cleaned}.pdf`;
}

function isValidPdfBlob(blob) {
  if (!(blob instanceof Blob) || blob.size === 0) {
    return false;
  }
  const normalizedType = typeof blob.type === "string" ? blob.type.trim().toLowerCase() : "";
  if (!normalizedType) {
    return true;
  }
  const baseMime = normalizedType.split(";")[0].trim();
  return baseMime === "application/pdf";
}

function InvoiceDetailContent() {
  const { locale, t } = useLocale();
  const { invoiceNumber } = useParams();

  const trimmedInvoiceNumber = typeof invoiceNumber === "string" ? invoiceNumber.trim() : "";

  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [pdfFeedback, setPdfFeedback] = useState(null);
  const downloadInFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  const pendingRevocationsRef = useRef(new Map());

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const detailQuery = useQuery({
    queryKey: billingQueryKeys.invoiceDetail(trimmedInvoiceNumber, locale),
    queryFn: () => fetchInvoiceByNumber(trimmedInvoiceNumber, { lang: locale }),
    enabled: Boolean(trimmedInvoiceNumber),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  function scheduleObjectUrlRevocation(url) {
    const timerId = window.setTimeout(() => {
      if (!pendingRevocationsRef.current.has(url)) return;
      pendingRevocationsRef.current.delete(url);
      window.URL.revokeObjectURL(url);
    }, PDF_OBJECT_URL_REVOKE_DELAY_MS);
    pendingRevocationsRef.current.set(url, timerId);
  }

  async function handleDownloadPdf() {
    if (downloadInFlightRef.current || !trimmedInvoiceNumber) return;

    downloadInFlightRef.current = true;
    setIsDownloadingPdf(true);
    setPdfFeedback(null);

    try {
      const pdfBlob = await fetchInvoicePdf(trimmedInvoiceNumber, { lang: locale });
      if (!isMountedRef.current) {
        return;
      }
      if (!isValidPdfBlob(pdfBlob)) {
        throw new Error(t("invoices.pdfError"));
      }

      const objectUrl = window.URL.createObjectURL(pdfBlob);
      try {
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = buildSafePdfFilename(trimmedInvoiceNumber);
        anchor.style.display = "none";
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        scheduleObjectUrlRevocation(objectUrl);
      } catch (domErr) {
        window.URL.revokeObjectURL(objectUrl);
        throw domErr;
      }

      if (isMountedRef.current) {
        setPdfFeedback({ type: "success", message: t("invoices.pdfSuccess") });
      }
    } catch (err) {
      if (isMountedRef.current) {
        setPdfFeedback({
          type: "danger",
          message: err?.isNetworkError
            ? t("common.networkError")
            : err?.message || t("invoices.pdfError"),
        });
      }
    } finally {
      downloadInFlightRef.current = false;
      if (isMountedRef.current) {
        setIsDownloadingPdf(false);
      }
    }
  }

  const backLink = (
    <Link
      to={`/${locale}/invoices`}
      className="btn btn-outline-secondary btn-sm"
      data-testid="back-to-invoices-link"
    >
      {t("invoices.backToInvoices")}
    </Link>
  );

  if (!trimmedInvoiceNumber) {
    return (
      <section data-testid="invoice-detail-invalid">
        <div className="mb-3">{backLink}</div>
        <ErrorState title={t("invoices.notFound")} />
      </section>
    );
  }

  if (detailQuery.isLoading) {
    return (
      <section data-testid="invoice-detail-loading">
        <PageSkeleton />
      </section>
    );
  }

  if (detailQuery.isError) {
    const err = detailQuery.error;
    const isNotFound = err?.status === 404 || err?.code === "NOT_FOUND";
    const isForbidden = err?.status === 403 || err?.code === "PERMISSION_DENIED";

    return (
      <section data-testid="invoice-detail-error">
        <div className="mb-3">{backLink}</div>
        <ErrorState
          title={
            isNotFound
              ? t("invoices.notFound")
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

  const invoice = detailQuery.data;
  const lines = Array.isArray(invoice?.lines) ? invoice.lines : [];
  const billedTo = invoice?.billed_to || null;
  const seller = invoice?.seller || null;
  const currency = invoice?.currency || "EGP";
  const hasValidOrderNumber =
    typeof invoice?.order_number === "string" && invoice.order_number.trim().length > 0;

  return (
    <section data-testid="invoice-detail-page">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
        <div>
          <div className="mb-2">{backLink}</div>
          <h1 className="h2 mb-1" data-testid="invoice-detail-number">
            {t("invoices.detailTitle")}: {invoice.invoice_number}
          </h1>
          <div className="d-flex flex-wrap align-items-center gap-2 mt-2">
            <StatusBadge
              status={invoice.status}
              label={t(`invoices.statusLabels.${invoice.status}`)}
            />
            {invoice.issued_at && (
              <span className="small text-muted">
                {t("invoices.issuedAt")}: {formatDateTime(invoice.issued_at, { locale })}
              </span>
            )}
          </div>
        </div>

        <div className="d-flex flex-wrap gap-2">
          {hasValidOrderNumber && (
            <Link
              to={`/${locale}/orders/${encodeURIComponent(invoice.order_number.trim())}`}
              className="btn btn-outline-secondary"
              data-testid="invoice-view-order-link"
            >
              {t("invoices.viewOrder")}
            </Link>
          )}
          <AppButton
            type="button"
            variant="primary"
            onClick={handleDownloadPdf}
            loading={isDownloadingPdf}
            disabled={isDownloadingPdf}
            data-testid="download-invoice-pdf-button"
          >
            {isDownloadingPdf ? t("invoices.downloadingPdf") : t("invoices.downloadPdf")}
          </AppButton>
        </div>
      </div>

      {pdfFeedback && (
        <Alert
          variant={pdfFeedback.type}
          role="alert"
          className="mb-4"
          data-testid="invoice-pdf-feedback"
        >
          {pdfFeedback.message}
        </Alert>
      )}

      <div className="row g-4">
        <div className="col-12 col-lg-8">
          <div className="th-card p-3 mb-4">
            <h2 className="h5 mb-3">{t("invoices.lineItemsTitle")}</h2>
            <div className="table-responsive">
              <table className="table align-middle mb-0" data-testid="invoice-lines-table">
                <thead className="table-light">
                  <tr>
                    <th scope="col">{t("invoices.lineItemsTitle")}</th>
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

          <div className="row g-3">
            {billedTo && (
              <div className="col-12 col-md-6">
                <div className="th-card p-3 h-100" data-testid="invoice-billed-to">
                  <h2 className="h6 mb-2">{t("invoices.billedTo")}</h2>
                  <div className="small">
                    {billedTo.name && <div className="fw-semibold">{billedTo.name}</div>}
                    {billedTo.address && <div>{billedTo.address}</div>}
                    {billedTo.tax_registration_number && (
                      <div className="text-muted mt-1">
                        {t("invoices.taxRegNumber")}: {billedTo.tax_registration_number}
                      </div>
                    )}
                    {billedTo.commercial_register_number && (
                      <div className="text-muted">
                        {t("invoices.commercialRegNumber")}: {billedTo.commercial_register_number}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {seller && (
              <div className="col-12 col-md-6">
                <div className="th-card p-3 h-100" data-testid="invoice-seller">
                  <h2 className="h6 mb-2">{t("invoices.seller")}</h2>
                  <div className="small">
                    {seller.name && <div className="fw-semibold">{seller.name}</div>}
                    {seller.address && <div>{seller.address}</div>}
                    {seller.phone && <div>{seller.phone}</div>}
                    {seller.email && <div>{seller.email}</div>}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="col-12 col-lg-4">
          <div className="th-card p-3" data-testid="invoice-totals-card">
            <h2 className="h5 mb-3">{t("invoices.summaryTitle")}</h2>
            <dl className="row mb-0 small">
              {hasValidOrderNumber && (
                <>
                  <dt className="col-6 text-muted">{t("invoices.orderNumber")}</dt>
                  <dd className="col-6 text-end fw-semibold">
                    <Link
                      to={`/${locale}/orders/${encodeURIComponent(invoice.order_number.trim())}`}
                      className="text-decoration-none"
                    >
                      {invoice.order_number}
                    </Link>
                  </dd>
                </>
              )}

              {invoice.subtotal !== undefined && (
                <>
                  <dt className="col-6 text-muted">{t("invoices.subtotal")}</dt>
                  <dd className="col-6 text-end">
                    <PriceDisplay amount={invoice.subtotal} currency={currency} locale={locale} />
                  </dd>
                </>
              )}

              {invoice.vat_amount !== undefined && (
                <>
                  <dt className="col-6 text-muted">{t("invoices.vat")}</dt>
                  <dd className="col-6 text-end">
                    <PriceDisplay amount={invoice.vat_amount} currency={currency} locale={locale} />
                  </dd>
                </>
              )}

              {invoice.shipping_fee !== undefined && (
                <>
                  <dt className="col-6 text-muted">{t("invoices.shippingFee")}</dt>
                  <dd className="col-6 text-end">
                    <PriceDisplay
                      amount={invoice.shipping_fee}
                      currency={currency}
                      locale={locale}
                    />
                  </dd>
                </>
              )}

              <dt className="col-6 fw-bold border-top pt-2 mt-2">{t("invoices.total")}</dt>
              <dd className="col-6 text-end fw-bold border-top pt-2 mt-2">
                <PriceDisplay amount={invoice.total} currency={currency} locale={locale} />
              </dd>
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function InvoiceDetailRoute() {
  return (
    <RequireAuth allowedRoles={["CUSTOMER"]}>
      <InvoiceDetailContent />
    </RequireAuth>
  );
}
