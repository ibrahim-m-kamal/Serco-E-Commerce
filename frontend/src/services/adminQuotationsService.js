/**
 * Admin Quotations / B2B RFQ API service (WP-F07 Stage 1, API-055..057, API-060).
 *
 * Backend contracts:
 * - API-055: GET  /api/v1/quotations/                             (DefaultPagination: count, next, previous, results)
 * - API-056: GET  /api/v1/quotations/{quotation_number}/          (QuotationDetail, admin view)
 * - API-057: POST /api/v1/quotations/{quotation_number}/respond/  (requires quotations.manage)
 * - API-060: POST /api/v1/quotations/{quotation_number}/reject/   (requires quotations.manage, { reason })
 */
import { adminDashboardQueryKeys } from "./adminDashboardService.js";
import apiClient from "./apiClient.js";

export const ALLOWED_ADMIN_QUOTATION_STATUSES = Object.freeze([
  "SUBMITTED",
  "UNDER_REVIEW",
  "QUOTED",
  "CONVERTED",
  "REJECTED",
  "CANCELLED",
  "EXPIRED",
]);

export const ALLOWED_ADMIN_QUOTATION_ORDERINGS = Object.freeze([
  "submitted_at",
  "-submitted_at",
  "valid_until",
  "-valid_until",
  "id",
  "-id",
]);

export const MAX_QUOTATION_REASON_LENGTH = 2000;

export const adminQuotationsQueryKeys = {
  all: ["admin", "quotations"],
  lists: () => ["admin", "quotations", "list"],
  list: ({ status = null, ordering = "-submitted_at", page = 1, pageSize = null } = {}) => [
    "admin",
    "quotations",
    "list",
    {
      status: status && ALLOWED_ADMIN_QUOTATION_STATUSES.includes(status) ? status : null,
      ordering:
        ordering && ALLOWED_ADMIN_QUOTATION_ORDERINGS.includes(ordering)
          ? ordering
          : "-submitted_at",
      page: page ?? 1,
      pageSize: pageSize ?? null,
    },
  ],
  details: () => ["admin", "quotations", "detail"],
  detail: (quotationNumber, lang = null) => [
    "admin",
    "quotations",
    "detail",
    quotationNumber,
    { lang },
  ],
};

function encodeQuotationNumber(quotationNumber) {
  if (typeof quotationNumber !== "string" || !quotationNumber.trim()) {
    throw new Error("Quotation number must be a non-empty string.");
  }
  return encodeURIComponent(quotationNumber.trim());
}

function buildLangHeaders(lang) {
  return lang ? { "Accept-Language": lang } : undefined;
}

/**
 * API-055: List all quotations with page-number pagination (Admin).
 */
export async function fetchAdminQuotations({
  status,
  ordering = "-submitted_at",
  page,
  pageSize,
} = {}) {
  const params = {};
  if (status && ALLOWED_ADMIN_QUOTATION_STATUSES.includes(status)) {
    params.status = status;
  }
  if (ordering && ALLOWED_ADMIN_QUOTATION_ORDERINGS.includes(ordering)) {
    params.ordering = ordering;
  }
  if (page !== undefined && page !== null && page !== "") {
    params.page = page;
  }
  if (pageSize !== undefined && pageSize !== null && pageSize !== "") {
    params.page_size = pageSize;
  }

  const data = await apiClient.get("/quotations/", { params });
  return {
    count: typeof data?.count === "number" ? data.count : 0,
    next: data?.next ?? null,
    previous: data?.previous ?? null,
    results: Array.isArray(data?.results) ? data.results : [],
  };
}

/**
 * API-056: Fetch single quotation details (Admin).
 */
export function fetchAdminQuotationByNumber(quotationNumber, { lang } = {}) {
  const encoded = encodeQuotationNumber(quotationNumber);
  const params = lang ? { lang } : undefined;
  return apiClient.get(`/quotations/${encoded}/`, {
    params,
    headers: buildLangHeaders(lang),
  });
}

/**
 * API-057: Respond to a SUBMITTED/UNDER_REVIEW quotation with quoted prices (Admin, quotations.manage).
 * Strict backend contract (QuotationRespondRequestSerializer):
 * { lines: [{ sku, quoted_unit_price }], valid_until (required YYYY-MM-DD), admin_note? }.
 */
export function respondAdminQuotation(
  quotationNumber,
  { lines, validUntil, adminNote, lang } = {}
) {
  const encoded = encodeQuotationNumber(quotationNumber);
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error("At least one quotation line is required.");
  }
  const trimmedValidUntil = typeof validUntil === "string" ? validUntil.trim() : "";
  if (!trimmedValidUntil) {
    throw new Error("Valid until date is required.");
  }
  const normalizedLines = lines.map((line) => {
    const sku = typeof line?.sku === "string" ? line.sku.trim() : "";
    if (!sku) {
      throw new Error("Each quotation line must include a non-empty sku.");
    }
    if (
      line?.quoted_unit_price === undefined ||
      line?.quoted_unit_price === null ||
      String(line.quoted_unit_price).trim() === ""
    ) {
      throw new Error("Each quotation line must include quoted_unit_price.");
    }
    return {
      sku,
      quoted_unit_price: String(line.quoted_unit_price).trim(),
    };
  });
  const payload = {
    lines: normalizedLines,
    valid_until: trimmedValidUntil,
  };
  if (typeof adminNote === "string" && adminNote.trim()) {
    payload.admin_note = adminNote.trim();
  }
  const params = lang ? { lang } : undefined;
  return apiClient.post(`/quotations/${encoded}/respond/`, payload, {
    params,
    headers: buildLangHeaders(lang),
  });
}

/**
 * API-060: Reject a quotation with a required reason (Admin, quotations.manage).
 */
export function rejectAdminQuotation(quotationNumber, { reason, lang } = {}) {
  const encoded = encodeQuotationNumber(quotationNumber);
  const trimmed = typeof reason === "string" ? reason.trim() : "";
  if (!trimmed) {
    throw new Error("Reason is required.");
  }
  if (trimmed.length > MAX_QUOTATION_REASON_LENGTH) {
    throw new Error(`Reason must be at most ${MAX_QUOTATION_REASON_LENGTH} characters.`);
  }
  const params = lang ? { lang } : undefined;
  return apiClient.post(
    `/quotations/${encoded}/reject/`,
    { reason: trimmed },
    { params, headers: buildLangHeaders(lang) }
  );
}

/**
 * Invalidate Admin Quotations and Dashboard caches after a quotation mutation.
 */
export function invalidateAdminQuotationCaches(queryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: adminQuotationsQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: adminDashboardQueryKeys.all }),
  ]);
}
