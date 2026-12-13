/**
 * Customer Order placement, address book, order history, detail & cancellation API wrappers (WP-F04 + WP-F05-1).
 *
 * Backend contracts:
 * - API-019: GET  /api/v1/me/addresses/
 * - API-020: POST /api/v1/me/addresses/
 * - API-047: POST /api/v1/orders/                        { address_id? | delivery?, customer_note? }
 * - API-048: GET  /api/v1/orders/                        (OrderCursorPagination: next, previous, results)
 * - API-049: GET  /api/v1/orders/{order_number}/         (OrderDetail)
 * - API-052: POST /api/v1/orders/{order_number}/cancel/  { reason }
 */
import apiClient from "./apiClient.js";
import { extractCursorParam } from "./catalogService.js";

export const ALLOWED_ORDER_ORDERINGS = Object.freeze(["placed_at", "-placed_at", "id", "-id"]);

export const MAX_ORDER_CANCEL_REASON_LENGTH = 2000;

export const orderQueryKeys = {
  all: ["orders"],
  lists: () => ["orders", "list"],
  list: ({ ordering, cursor, pageSize } = {}) => [
    "orders",
    "list",
    {
      ordering: ordering && ALLOWED_ORDER_ORDERINGS.includes(ordering) ? ordering : "-placed_at",
      cursor: cursor ?? null,
      pageSize: pageSize ?? null,
    },
  ],
  details: () => ["orders", "detail"],
  detail: (orderNumber, lang = null) => ["orders", "detail", orderNumber, { lang }],
};

function buildLangHeaders(lang) {
  return lang ? { "Accept-Language": lang } : undefined;
}

function encodeIdentifier(value, label) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  return encodeURIComponent(value.trim());
}

export function listMyAddresses() {
  return apiClient.get("/me/addresses/");
}

export function createMyAddress(payload) {
  return apiClient.post("/me/addresses/", payload);
}

export function placeOrder({ address_id = null, delivery = null, customer_note = null }) {
  const payload = {};
  if (address_id !== null && address_id !== undefined) {
    payload.address_id = Number(address_id);
  } else if (delivery) {
    payload.delivery = {
      recipient_name: delivery.recipient_name.trim(),
      phone: delivery.phone.trim(),
      line1: delivery.line1.trim(),
      ...(delivery.line2?.trim() ? { line2: delivery.line2.trim() } : {}),
      city: delivery.city.trim(),
      governorate: delivery.governorate.trim(),
      ...(delivery.postal_code?.trim() ? { postal_code: delivery.postal_code.trim() } : {}),
      country: delivery.country?.trim() || "Egypt",
    };
  }
  if (customer_note && customer_note.trim()) {
    payload.customer_note = customer_note.trim();
  }
  return apiClient.post("/orders/", payload);
}

/**
 * API-048: Customer order history (cursor-paginated).
 * Strictly omits status / payment_status query params because backend restricts those to admins (403).
 */
export async function fetchOrders({ ordering, cursor, pageSize } = {}) {
  const params = {};
  if (ordering && ALLOWED_ORDER_ORDERINGS.includes(ordering)) {
    params.ordering = ordering;
  }
  if (cursor) {
    params.cursor = cursor;
  }
  if (pageSize !== undefined && pageSize !== null && pageSize !== "") {
    params.page_size = pageSize;
  }

  const data = await apiClient.get("/orders/", { params });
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
 * API-049: Customer order detail.
 */
export function fetchOrderByNumber(orderNumber, { lang } = {}) {
  const encoded = encodeIdentifier(orderNumber, "Order number");
  const params = lang ? { lang } : undefined;
  return apiClient.get(`/orders/${encoded}/`, {
    params,
    headers: buildLangHeaders(lang),
  });
}

/**
 * API-052: Cancel customer's own PENDING_REVIEW order.
 * Strict payload: { reason } (required, non-blank, <= 2000 chars).
 */
export function cancelOrder(orderNumber, { reason } = {}) {
  const encoded = encodeIdentifier(orderNumber, "Order number");
  if (typeof reason !== "string" || !reason.trim()) {
    throw new Error("Cancellation reason is required.");
  }
  const trimmed = reason.trim();
  if (trimmed.length > MAX_ORDER_CANCEL_REASON_LENGTH) {
    throw new Error(
      `Cancellation reason must be at most ${MAX_ORDER_CANCEL_REASON_LENGTH} characters.`
    );
  }
  return apiClient.post(`/orders/${encoded}/cancel/`, { reason: trimmed });
}
