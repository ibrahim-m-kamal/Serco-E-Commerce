/**
 * Admin Orders API service (WP-F07 Stage 1, API-048..053).
 *
 * Backend contracts:
 * - API-048: GET  /api/v1/orders/                        (DefaultPagination: count, next, previous, results)
 * - API-049: GET  /api/v1/orders/{order_number}/         (OrderDetail, admin view)
 * - API-050: POST /api/v1/orders/{order_number}/confirm/ (requires orders.manage)
 * - API-051: POST /api/v1/orders/{order_number}/reject/  (requires orders.manage, { reason })
 * - API-052: POST /api/v1/orders/{order_number}/cancel/  (requires orders.manage, { reason })
 * - API-053: POST /api/v1/orders/{order_number}/deliver/ (requires orders.manage)
 */
import { adminDashboardQueryKeys } from "./adminDashboardService.js";
import { adminInventoryQueryKeys } from "./adminInventoryService.js";
import apiClient from "./apiClient.js";

export const ALLOWED_ADMIN_ORDER_STATUSES = Object.freeze([
  "PENDING_REVIEW",
  "CONFIRMED",
  "DELIVERED",
  "REJECTED",
  "CANCELLED",
]);

export const ALLOWED_ADMIN_PAYMENT_STATUSES = Object.freeze([
  "UNPAID",
  "PAID",
  "PARTIALLY_REFUNDED",
  "REFUNDED",
]);

export const ALLOWED_ADMIN_ORDER_ORDERINGS = Object.freeze([
  "placed_at",
  "-placed_at",
  "total",
  "-total",
  "id",
  "-id",
]);

export const MAX_ORDER_REASON_LENGTH = 2000;

export const adminOrdersQueryKeys = {
  all: ["admin", "orders"],
  lists: () => ["admin", "orders", "list"],
  list: ({
    status = null,
    paymentStatus = null,
    ordering = "-placed_at",
    page = 1,
    pageSize = null,
  } = {}) => [
    "admin",
    "orders",
    "list",
    {
      status: status && ALLOWED_ADMIN_ORDER_STATUSES.includes(status) ? status : null,
      paymentStatus:
        paymentStatus && ALLOWED_ADMIN_PAYMENT_STATUSES.includes(paymentStatus)
          ? paymentStatus
          : null,
      ordering:
        ordering && ALLOWED_ADMIN_ORDER_ORDERINGS.includes(ordering) ? ordering : "-placed_at",
      page: page ?? 1,
      pageSize: pageSize ?? null,
    },
  ],
  details: () => ["admin", "orders", "detail"],
  detail: (orderNumber, lang = null) => ["admin", "orders", "detail", orderNumber, { lang }],
};

function encodeOrderNumber(orderNumber) {
  if (typeof orderNumber !== "string" || !orderNumber.trim()) {
    throw new Error("Order number must be a non-empty string.");
  }
  return encodeURIComponent(orderNumber.trim());
}

function buildLangHeaders(lang) {
  return lang ? { "Accept-Language": lang } : undefined;
}

function normalizeReason(reason) {
  const trimmed = typeof reason === "string" ? reason.trim() : "";
  if (!trimmed) {
    throw new Error("Reason is required.");
  }
  if (trimmed.length > MAX_ORDER_REASON_LENGTH) {
    throw new Error(`Reason must be at most ${MAX_ORDER_REASON_LENGTH} characters.`);
  }
  return trimmed;
}

/**
 * API-048: List all orders with page-number pagination (Admin).
 */
export async function fetchAdminOrders({
  status,
  paymentStatus,
  ordering = "-placed_at",
  page,
  pageSize,
} = {}) {
  const params = {};
  if (status && ALLOWED_ADMIN_ORDER_STATUSES.includes(status)) {
    params.status = status;
  }
  if (paymentStatus && ALLOWED_ADMIN_PAYMENT_STATUSES.includes(paymentStatus)) {
    params.payment_status = paymentStatus;
  }
  if (ordering && ALLOWED_ADMIN_ORDER_ORDERINGS.includes(ordering)) {
    params.ordering = ordering;
  }
  if (page !== undefined && page !== null && page !== "") {
    params.page = page;
  }
  if (pageSize !== undefined && pageSize !== null && pageSize !== "") {
    params.page_size = pageSize;
  }

  const data = await apiClient.get("/orders/", { params });
  return {
    count: typeof data?.count === "number" ? data.count : 0,
    next: data?.next ?? null,
    previous: data?.previous ?? null,
    results: Array.isArray(data?.results) ? data.results : [],
  };
}

/**
 * API-049: Fetch single order details (Admin).
 */
export function fetchAdminOrderByNumber(orderNumber, { lang } = {}) {
  const encoded = encodeOrderNumber(orderNumber);
  const params = lang ? { lang } : undefined;
  return apiClient.get(`/orders/${encoded}/`, {
    params,
    headers: buildLangHeaders(lang),
  });
}

/**
 * API-050: Confirm a PENDING_REVIEW order (Admin, orders.manage).
 */
export function confirmAdminOrder(orderNumber, { lang } = {}) {
  const encoded = encodeOrderNumber(orderNumber);
  const params = lang ? { lang } : undefined;
  return apiClient.post(
    `/orders/${encoded}/confirm/`,
    {},
    {
      params,
      headers: buildLangHeaders(lang),
    }
  );
}

/**
 * API-051: Reject a PENDING_REVIEW order with a required reason (Admin, orders.manage).
 */
export function rejectAdminOrder(orderNumber, { reason, lang } = {}) {
  const encoded = encodeOrderNumber(orderNumber);
  const params = lang ? { lang } : undefined;
  return apiClient.post(
    `/orders/${encoded}/reject/`,
    { reason: normalizeReason(reason) },
    { params, headers: buildLangHeaders(lang) }
  );
}

/**
 * API-052: Cancel an order with a required reason (Admin, orders.manage).
 */
export function cancelAdminOrder(orderNumber, { reason, lang } = {}) {
  const encoded = encodeOrderNumber(orderNumber);
  const params = lang ? { lang } : undefined;
  return apiClient.post(
    `/orders/${encoded}/cancel/`,
    { reason: normalizeReason(reason) },
    { params, headers: buildLangHeaders(lang) }
  );
}

/**
 * API-053: Mark a CONFIRMED order as DELIVERED (Admin, orders.manage).
 */
export function deliverAdminOrder(orderNumber, { lang } = {}) {
  const encoded = encodeOrderNumber(orderNumber);
  const params = lang ? { lang } : undefined;
  return apiClient.post(
    `/orders/${encoded}/deliver/`,
    {},
    {
      params,
      headers: buildLangHeaders(lang),
    }
  );
}

/**
 * Invalidate Admin Orders, Dashboard, and Inventory caches after an order lifecycle mutation.
 */
export function invalidateAdminOrderCaches(queryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: adminOrdersQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: adminDashboardQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: adminInventoryQueryKeys.all }),
  ]);
}
