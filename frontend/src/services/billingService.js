/**
 * Customer Billing API wrappers: Invoices, PDF Downloads, Simulated Payments & Refunds (WP-F05-1).
 *
 * Backend contracts:
 * - API-061: GET  /api/v1/invoices/                         (DefaultPagination: count, next, previous, results)
 * - API-062: GET  /api/v1/invoices/{invoice_number}/        (InvoiceDetail)
 * - API-063: GET  /api/v1/invoices/{invoice_number}/pdf/    (Authenticated binary application/pdf blob)
 * - API-064: GET  /api/v1/orders/{order_number}/payments/   (Bare JSON array of Payment)
 * - API-065: POST /api/v1/orders/{order_number}/payments/   (Strict: { method: "SIMULATED_CARD", outcome? })
 * - API-066: GET  /api/v1/payments/{payment_id}/refunds/    (Bare JSON array of customer-safe Refund)
 */
import apiClient from "./apiClient.js";

export const ALLOWED_INVOICE_ORDERINGS = Object.freeze([
  "issued_at",
  "-issued_at",
  "total",
  "-total",
  "id",
  "-id",
]);

export const ALLOWED_INVOICE_STATUSES = Object.freeze(["ISSUED", "VOID"]);

export const CUSTOMER_PAYMENT_METHOD = "SIMULATED_CARD";

export const ALLOWED_PAYMENT_OUTCOMES = Object.freeze(["COMPLETED", "FAILED"]);

export const billingQueryKeys = {
  all: ["billing"],
  invoices: () => ["billing", "invoices"],
  invoiceList: ({ status, ordering, page, pageSize } = {}) => [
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
    "billing",
    "invoices",
    "detail",
    invoiceNumber,
    { lang },
  ],
  orderPayments: (orderNumber) => ["billing", "orders", orderNumber, "payments"],
  paymentRefunds: (paymentId) => ["billing", "payments", paymentId, "refunds"],
};

function encodeIdentifier(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  return encodeURIComponent(value.trim());
}

function buildLangHeaders(lang) {
  return lang ? { "Accept-Language": lang } : undefined;
}

/**
 * API-061: Customer invoice list (page-number pagination).
 */
export async function fetchInvoices({ status, ordering, page, pageSize } = {}) {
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
 * API-062: Customer invoice detail.
 */
export function fetchInvoiceByNumber(invoiceNumber, { lang } = {}) {
  const encoded = encodeIdentifier(invoiceNumber, "Invoice number");
  const params = lang ? { lang } : undefined;
  return apiClient.get(`/invoices/${encoded}/`, {
    params,
    headers: buildLangHeaders(lang),
  });
}

/**
 * API-063: Authenticated binary PDF download/preview.
 * Uses apiClient with responseType: "blob" so Bearer JWT is sent in Authorization header
 * and NEVER placed in query strings.
 */
export function fetchInvoicePdf(invoiceNumber, { lang } = {}) {
  const encoded = encodeIdentifier(invoiceNumber, "Invoice number");
  const params = lang ? { lang } : undefined;
  return apiClient.get(`/invoices/${encoded}/pdf/`, {
    params,
    responseType: "blob",
    headers: {
      Accept: "application/pdf",
      ...(lang ? { "Accept-Language": lang } : {}),
    },
  });
}

/**
 * API-064: List payments for a customer's order (bare JSON array).
 */
export async function fetchOrderPayments(orderNumber) {
  const encoded = encodeIdentifier(orderNumber, "Order number");
  const data = await apiClient.get(`/orders/${encoded}/payments/`);
  return Array.isArray(data) ? data : [];
}

/**
 * API-065: Submit a simulated card payment for a CONFIRMED or DELIVERED order.
 * Strict payload: { method: "SIMULATED_CARD", outcome: "COMPLETED" | "FAILED" }.
 * Never accepts or forwards card PAN, CVV, expiry, or token fields.
 */
export function submitSimulatedCardPayment(orderNumber, { outcome = "COMPLETED" } = {}) {
  const encoded = encodeIdentifier(orderNumber, "Order number");
  if (!ALLOWED_PAYMENT_OUTCOMES.includes(outcome)) {
    throw new Error(`Invalid payment outcome '${outcome}'. Expected COMPLETED or FAILED.`);
  }
  return apiClient.post(`/orders/${encoded}/payments/`, {
    method: CUSTOMER_PAYMENT_METHOD,
    outcome,
  });
}

function parsePositivePaymentId(paymentId) {
  if (typeof paymentId === "boolean" || paymentId === null || paymentId === undefined) {
    throw new Error("Payment ID must be a positive integer.");
  }
  if (typeof paymentId === "number") {
    if (!Number.isSafeInteger(paymentId) || paymentId <= 0) {
      throw new Error("Payment ID must be a positive integer.");
    }
    return paymentId;
  }
  if (typeof paymentId === "string") {
    const trimmed = paymentId.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) {
      throw new Error("Payment ID must be a positive integer.");
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      throw new Error("Payment ID must be a positive integer.");
    }
    return parsed;
  }
  throw new Error("Payment ID must be a positive integer.");
}

/**
 * API-066: List refunds for a customer's payment (bare JSON array, read-only).
 */
export async function fetchPaymentRefunds(paymentId) {
  const validId = parsePositivePaymentId(paymentId);
  const data = await apiClient.get(`/payments/${validId}/refunds/`);
  return Array.isArray(data) ? data : [];
}

/**
 * Validate that a backend-returned Stripe Checkout URL is a safe HTTPS checkout.stripe.com destination.
 * Rejects non-HTTPS, non-exact hostnames, embedded credentials, and unexpected ports.
 */
export function isSafeStripeCheckoutUrl(url) {
  if (typeof url !== "string" || !url.trim()) {
    return false;
  }
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:") {
      return false;
    }
    if (parsed.username || parsed.password || parsed.port) {
      return false;
    }
    return parsed.hostname.toLowerCase() === "checkout.stripe.com";
  } catch {
    return false;
  }
}

/**
 * WP-F05-5: Create or reuse a Stripe Sandbox Checkout Session for an eligible customer order.
 * Never sends client-controlled amount, currency, or redirect URLs.
 */
export function createStripeCheckoutSession(orderNumber, { lang } = {}) {
  const encoded = encodeIdentifier(orderNumber, "Order number");
  return apiClient.post(
    `/orders/${encoded}/payments/stripe/checkout-session/`,
    {},
    { headers: buildLangHeaders(lang) }
  );
}
