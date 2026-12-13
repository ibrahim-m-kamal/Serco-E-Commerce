/**
 * Admin Billing, Payments & Refunds API service (WP-F07 Stage 1, API-061..068).
 *
 * Backend contracts:
 * - API-061: GET  /api/v1/invoices/                         (DefaultPagination: count, next, previous, results)
 * - API-062: GET  /api/v1/invoices/{invoice_number}/        (InvoiceDetail)
 * - API-063: GET  /api/v1/invoices/{invoice_number}/pdf/    (delegates to fetchInvoicePdf)
 * - API-064: GET  /api/v1/orders/{order_number}/payments/   (Bare JSON array of Payment)
 * - API-065: POST /api/v1/orders/{order_number}/payments/   (Admin manual payment recording, orders.manage)
 * - API-066: GET  /api/v1/payments/{payment_id}/refunds/    (Bare JSON array of Refund)
 * - API-067: POST /api/v1/payments/{payment_id}/refunds/    (Request pending Refund reservation, refunds.process)
 * - API-068: POST /api/v1/refunds/{refund_number}/process/  (Process Refund: COMPLETE | FAIL | REJECT, refunds.process)
 */
import { adminDashboardQueryKeys } from "./adminDashboardService.js";
import { adminOrdersQueryKeys } from "./adminOrdersService.js";
import apiClient from "./apiClient.js";
import {
  ALLOWED_INVOICE_ORDERINGS,
  ALLOWED_INVOICE_STATUSES,
  fetchInvoicePdf,
} from "./billingService.js";

export const ALLOWED_ADMIN_PAYMENT_METHODS = Object.freeze([
  "BANK_TRANSFER",
  "CASH_ON_DELIVERY",
  "SIMULATED_CARD",
]);

export const ALLOWED_ADMIN_REFUND_DECISIONS = Object.freeze(["COMPLETE", "FAIL", "REJECT"]);

export const adminBillingQueryKeys = {
  all: ["admin", "billing"],
  invoices: () => ["admin", "billing", "invoices"],
  invoiceList: ({ status = null, ordering = "-issued_at", page = 1, pageSize = null } = {}) => [
    "admin",
    "billing",
    "invoices",
    "list",
    {
      status: status && ALLOWED_INVOICE_STATUSES.includes(status) ? status : null,
      ordering: ordering && ALLOWED_INVOICE_ORDERINGS.includes(ordering) ? ordering : "-issued_at",
      page: page ?? 1,
      pageSize: pageSize ?? null,
    },
  ],
  invoiceDetail: (invoiceNumber, lang = null) => [
    "admin",
    "billing",
    "invoices",
    "detail",
    invoiceNumber,
    { lang },
  ],
  orderPayments: (orderNumber) => ["admin", "billing", "orders", orderNumber, "payments"],
  paymentRefunds: (paymentId) => ["admin", "billing", "payments", paymentId, "refunds"],
};

function encodeIdentifier(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  return encodeURIComponent(value.trim());
}

function parsePositiveId(value, label = "Payment ID") {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === "string" && /^[1-9]\d*$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  throw new Error(`${label} must be a positive integer.`);
}

function buildLangHeaders(lang) {
  return lang ? { "Accept-Language": lang } : undefined;
}

/**
 * API-061: List all invoices with page-number pagination (Admin).
 */
export async function fetchAdminInvoices({ status, ordering = "-issued_at", page, pageSize } = {}) {
  const params = {};
  if (status && ALLOWED_INVOICE_STATUSES.includes(status)) {
    params.status = status;
  }
  if (ordering && ALLOWED_INVOICE_ORDERINGS.includes(ordering)) {
    params.ordering = ordering;
  }
  if (page !== undefined && page !== null && page !== "") {
    params.page = page;
  }
  if (pageSize !== undefined && pageSize !== null && pageSize !== "") {
    params.page_size = pageSize;
  }

  const data = await apiClient.get("/invoices/", { params });
  return {
    count: typeof data?.count === "number" ? data.count : 0,
    next: data?.next ?? null,
    previous: data?.previous ?? null,
    results: Array.isArray(data?.results) ? data.results : [],
  };
}

/**
 * API-062: Fetch single invoice details (Admin).
 */
export function fetchAdminInvoiceByNumber(invoiceNumber, { lang } = {}) {
  const encoded = encodeIdentifier(invoiceNumber, "Invoice number");
  const params = lang ? { lang } : undefined;
  return apiClient.get(`/invoices/${encoded}/`, {
    params,
    headers: buildLangHeaders(lang),
  });
}

/**
 * API-063: Authenticated binary PDF download (delegates to shared fetchInvoicePdf).
 */
export function fetchAdminInvoicePdf(invoiceNumber, { lang } = {}) {
  return fetchInvoicePdf(invoiceNumber, { lang });
}

/**
 * API-064: List payments for an order (Admin, bare JSON array).
 */
export async function fetchAdminOrderPayments(orderNumber) {
  const encoded = encodeIdentifier(orderNumber, "Order number");
  const data = await apiClient.get(`/orders/${encoded}/payments/`);
  return Array.isArray(data) ? data : [];
}

/**
 * API-065: Record a manual payment for an eligible order (Admin, orders.manage).
 * Strict backend contract (PaymentCreateSerializer): { method, outcome? }.
 */
export function recordAdminManualPayment(orderNumber, { method, outcome } = {}) {
  const encoded = encodeIdentifier(orderNumber, "Order number");
  if (!ALLOWED_ADMIN_PAYMENT_METHODS.includes(method)) {
    throw new Error(`Invalid payment method '${method}'.`);
  }
  const payload = { method };
  if (outcome) {
    payload.outcome = outcome;
  }
  return apiClient.post(`/orders/${encoded}/payments/`, payload);
}

/**
 * API-066: List refunds for a payment (Admin, bare JSON array).
 */
export async function fetchAdminPaymentRefunds(paymentId) {
  const validId = parsePositiveId(paymentId, "Payment ID");
  const data = await apiClient.get(`/payments/${validId}/refunds/`);
  return Array.isArray(data) ? data : [];
}

/**
 * API-067: Create a local PENDING refund reservation (Admin, refunds.process).
 */
export function requestAdminRefund(
  paymentId,
  { amount, reason, internalNote, idempotencyKey } = {}
) {
  const validId = parsePositiveId(paymentId, "Payment ID");
  if (amount === undefined || amount === null || String(amount).trim() === "") {
    throw new Error("Refund amount is required.");
  }
  const payload = { amount: String(amount).trim() };
  if (typeof reason === "string" && reason.trim()) {
    payload.reason = reason.trim();
  }
  if (typeof internalNote === "string" && internalNote.trim()) {
    payload.internal_note = internalNote.trim();
  }
  if (typeof idempotencyKey === "string" && idempotencyKey.trim()) {
    payload.idempotency_key = idempotencyKey.trim();
  }
  return apiClient.post(`/payments/${validId}/refunds/`, payload);
}

/**
 * API-068: Process a pending refund (COMPLETE | FAIL | REJECT) (Admin, refunds.process).
 */
export function processAdminRefund(refundNumber, { decision, failureReason, internalNote } = {}) {
  const encoded = encodeIdentifier(refundNumber, "Refund number");
  if (!ALLOWED_ADMIN_REFUND_DECISIONS.includes(decision)) {
    throw new Error(`Invalid refund decision '${decision}'.`);
  }
  const payload = { decision };
  if (typeof failureReason === "string" && failureReason.trim()) {
    payload.failure_reason = failureReason.trim();
  }
  if (typeof internalNote === "string" && internalNote.trim()) {
    payload.internal_note = internalNote.trim();
  }
  return apiClient.post(`/refunds/${encoded}/process/`, payload);
}

/**
 * Invalidate Admin Billing, Orders, and Dashboard caches after payment/refund mutations.
 */
export function invalidateAdminBillingCaches(queryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: adminBillingQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: adminOrdersQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: adminDashboardQueryKeys.all }),
  ]);
}
