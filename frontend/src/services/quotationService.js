/**
 * Customer B2B Quotations (RFQ) API wrappers (WP-F05-1).
 *
 * Backend contracts:
 * - API-016: GET  /api/v1/me/                                    (reused from authService.fetchMyProfile)
 * - API-054: POST /api/v1/quotations/                            { lines: [{ sku, requested_quantity }], customer_note? }
 * - API-055: GET  /api/v1/quotations/                            (QuotationCursorPagination: next, previous, results)
 * - API-056: GET  /api/v1/quotations/{quotation_number}/         (QuotationDetail)
 * - API-058: POST /api/v1/quotations/{quotation_number}/convert/ {}
 * - API-059: POST /api/v1/quotations/{quotation_number}/cancel/  { reason }
 */
import apiClient from "./apiClient.js";
import { fetchMyProfile } from "./authService.js";
import { extractCursorParam } from "./catalogService.js";

export const ALLOWED_QUOTATION_ORDERINGS = Object.freeze([
  "submitted_at",
  "-submitted_at",
  "valid_until",
  "-valid_until",
  "id",
  "-id",
]);

export const ALLOWED_QUOTATION_STATUSES = Object.freeze([
  "SUBMITTED",
  "UNDER_REVIEW",
  "QUOTED",
  "CONVERTED",
  "REJECTED",
  "EXPIRED",
  "CANCELLED",
]);

export const MAX_QUOTATION_CANCEL_REASON_LENGTH = 2000;

export const quotationQueryKeys = {
  all: ["quotations"],
  eligibility: () => ["quotations", "eligibility"],
  lists: () => ["quotations", "list"],
  list: ({ status, ordering, cursor, pageSize } = {}) => [
    "quotations",
    "list",
    {
      status: status && ALLOWED_QUOTATION_STATUSES.includes(status) ? status : null,
      ordering:
        ordering && ALLOWED_QUOTATION_ORDERINGS.includes(ordering) ? ordering : "-submitted_at",
      cursor: cursor ?? null,
      pageSize: pageSize ?? null,
    },
  ],
  details: () => ["quotations", "detail"],
  detail: (quotationNumber, lang = null) => ["quotations", "detail", quotationNumber, { lang }],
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
 * Pure UX eligibility helper matching AQ-03.
 * Backend remains authoritative (enforces 403 BUSINESS_NOT_APPROVED).
 */
export function isApprovedBusinessProfile(profile) {
  return Boolean(
    profile && profile.customer_type === "BUSINESS" && profile.approval_status === "APPROVED"
  );
}

/**
 * Reuses API-016 (GET /api/v1/me/) via authService.fetchMyProfile without duplicating the endpoint.
 */
export async function fetchQuotationEligibility() {
  const profile = await fetchMyProfile();
  return {
    profile,
    isEligible: isApprovedBusinessProfile(profile),
    customerType: profile?.customer_type ?? null,
    approvalStatus: profile?.approval_status ?? null,
  };
}

/**
 * Validates RFQ line items strictly before submission:
 * - Non-empty array
 * - Non-blank SKU strings (trimmed, preserving exact SKU characters such as `/`)
 * - Positive safe integer requested_quantity (>= 1, rejecting booleans/floats/zero/negative/unsafe integers)
 * - No duplicate SKUs
 */
export function validateQuotationLines(lines) {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error("At least one quotation line item is required.");
  }

  const seenSkus = new Set();
  const normalized = [];

  for (const line of lines) {
    if (!line || typeof line !== "object") {
      throw new Error("Each quotation line must be an object with sku and requested_quantity.");
    }
    if (typeof line.sku !== "string" || !line.sku.trim()) {
      throw new Error("Each quotation line must include a non-empty SKU.");
    }
    const sku = line.sku.trim();
    if (seenSkus.has(sku)) {
      throw new Error(`Duplicate SKU '${sku}' in quotation request.`);
    }
    seenSkus.add(sku);

    const qty = line.requested_quantity;
    if (typeof qty !== "number" || !Number.isSafeInteger(qty) || qty < 1) {
      throw new Error(`Invalid requested_quantity for SKU '${sku}': must be a positive integer.`);
    }

    normalized.push({ sku, requested_quantity: qty });
  }

  return normalized;
}

/**
 * API-054: Submit a new B2B quotation (RFQ).
 * Strict payload: { lines: [{ sku, requested_quantity }], customer_note? }.
 */
export function createQuotation({ lines, customer_note } = {}) {
  const validatedLines = validateQuotationLines(lines);
  const payload = { lines: validatedLines };
  if (typeof customer_note === "string" && customer_note.trim()) {
    payload.customer_note = customer_note.trim();
  }
  return apiClient.post("/quotations/", payload);
}

/**
 * API-055: Customer quotation list (cursor-paginated).
 */
export async function fetchQuotations({ status, ordering, cursor, pageSize } = {}) {
  const params = {};
  if (status && ALLOWED_QUOTATION_STATUSES.includes(status)) {
    params.status = status;
  }
  if (ordering && ALLOWED_QUOTATION_ORDERINGS.includes(ordering)) {
    params.ordering = ordering;
  }
  if (cursor) {
    params.cursor = cursor;
  }
  if (pageSize !== undefined && pageSize !== null && pageSize !== "") {
    params.page_size = pageSize;
  }

  const data = await apiClient.get("/quotations/", { params });
  const next = data?.next ?? null;
  const previous = data?.previous ?? null;

  return {
    next,
    previous,
    nextCursor: extractCursorParam(next),
    previousCursor: extractCursorParam(previous),
    results: Array.isArray(data?.results) ? data.results : [],
  };
}

/**
 * API-056: Customer quotation detail.
 */
export function fetchQuotationByNumber(quotationNumber, { lang } = {}) {
  const encoded = encodeIdentifier(quotationNumber, "Quotation number");
  const params = lang ? { lang } : undefined;
  return apiClient.get(`/quotations/${encoded}/`, {
    params,
    headers: buildLangHeaders(lang),
  });
}

/**
 * API-058: Convert a QUOTED RFQ into a PENDING_REVIEW SalesOrder.
 * Sends exact empty JSON object {}.
 */
export function convertQuotationToOrder(quotationNumber) {
  const encoded = encodeIdentifier(quotationNumber, "Quotation number");
  return apiClient.post(`/quotations/${encoded}/convert/`, {});
}

/**
 * API-059: Cancel customer's own RFQ from SUBMITTED, UNDER_REVIEW, or QUOTED.
 * Strict payload: { reason } (required, non-blank, <= 2000 chars).
 */
export function cancelQuotation(quotationNumber, { reason } = {}) {
  const encoded = encodeIdentifier(quotationNumber, "Quotation number");
  if (typeof reason !== "string" || !reason.trim()) {
    throw new Error("Cancellation reason is required.");
  }
  const trimmed = reason.trim();
  if (trimmed.length > MAX_QUOTATION_CANCEL_REASON_LENGTH) {
    throw new Error(
      `Cancellation reason must be at most ${MAX_QUOTATION_CANCEL_REASON_LENGTH} characters.`
    );
  }
  return apiClient.post(`/quotations/${encoded}/cancel/`, { reason: trimmed });
}
