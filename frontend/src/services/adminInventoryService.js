/**
 * Admin Inventory API service (WP-F06, API-038..041).
 *
 * Backend contracts:
 * - API-038: GET  /api/v1/inventory/                     (DefaultPagination, ?low_stock=, ?category=, ?search=)
 * - API-039: GET  /api/v1/inventory/<path:sku>/          (StockPosition + movements[20])
 * - API-040: POST /api/v1/inventory/<path:sku>/adjustments/ { quantity_delta: int != 0, reason: str <= 200 }
 * - API-041: GET  /api/v1/inventory/movements/           (DefaultPagination, read-only ledger)
 */
import apiClient from "./apiClient.js";
import { encodeSkuPath, MIN_SEARCH_LENGTH } from "./catalogService.js";

export const MAX_ADJUSTMENT_REASON_LENGTH = 200;

export const MOVEMENT_TYPES = Object.freeze([
  "ADMIN_ADJUSTMENT",
  "ORDER_RESERVATION",
  "ORDER_RESERVATION_RELEASE",
  "ORDER_CONFIRMATION",
  "ORDER_CANCELLATION",
]);

export const adminInventoryQueryKeys = {
  all: ["admin", "inventory"],
  positions: () => ["admin", "inventory", "positions"],
  positionList: ({
    lowStock = null,
    category = null,
    search = null,
    page = 1,
    pageSize = null,
    lang = null,
  } = {}) => [
    "admin",
    "inventory",
    "positions",
    "list",
    { lowStock, category, search, page, pageSize, lang },
  ],
  positionDetail: (sku, lang = null) => [
    "admin",
    "inventory",
    "positions",
    "detail",
    sku,
    { lang },
  ],
  movements: () => ["admin", "inventory", "movements"],
  movementList: ({
    product = null,
    order = null,
    movementType = null,
    createdAfter = null,
    createdBefore = null,
    page = 1,
    pageSize = null,
  } = {}) => [
    "admin",
    "inventory",
    "movements",
    "list",
    { product, order, movementType, createdAfter, createdBefore, page, pageSize },
  ],
};

function buildLangHeaders(lang) {
  return lang ? { "Accept-Language": lang } : undefined;
}

/**
 * API-038: List stock positions with page-number pagination.
 */
export async function fetchAdminInventory({
  lowStock,
  category,
  search,
  page,
  pageSize,
  lang,
} = {}) {
  const params = {};
  if (lowStock !== undefined && lowStock !== null && lowStock !== "") {
    params.low_stock = lowStock;
  }
  if (category !== undefined && category !== null && category !== "") {
    params.category = category;
  }
  if (typeof search === "string" && search.trim().length >= MIN_SEARCH_LENGTH) {
    params.search = search.trim();
  }
  if (page !== undefined && page !== null && page !== "") {
    params.page = page;
  }
  if (pageSize !== undefined && pageSize !== null && pageSize !== "") {
    params.page_size = pageSize;
  }
  if (lang) {
    params.lang = lang;
  }

  const data = await apiClient.get("/inventory/", {
    params,
    headers: buildLangHeaders(lang),
  });

  return {
    count: typeof data?.count === "number" ? data.count : 0,
    next: data?.next ?? null,
    previous: data?.previous ?? null,
    results: Array.isArray(data?.results) ? data.results : [],
  };
}

/**
 * API-039: Fetch single-SKU stock position + 20 recent movements.
 */
export function fetchInventoryBySku(sku, { lang } = {}) {
  const params = lang ? { lang } : undefined;
  return apiClient.get(`/inventory/${encodeSkuPath(sku)}/`, {
    params,
    headers: buildLangHeaders(lang),
  });
}

/**
 * API-040: Submit manual stock adjustment (non-zero safe integer delta + non-blank reason <= 200).
 */
export function adjustInventory(sku, { quantity_delta, reason } = {}) {
  if (
    typeof quantity_delta !== "number" ||
    !Number.isSafeInteger(quantity_delta) ||
    quantity_delta === 0
  ) {
    throw new Error("quantity_delta must be a non-zero integer.");
  }
  const trimmedReason = typeof reason === "string" ? reason.trim() : "";
  if (!trimmedReason) {
    throw new Error("Adjustment reason is required.");
  }
  if (trimmedReason.length > MAX_ADJUSTMENT_REASON_LENGTH) {
    throw new Error(
      `Adjustment reason must be at most ${MAX_ADJUSTMENT_REASON_LENGTH} characters.`
    );
  }

  return apiClient.post(`/inventory/${encodeSkuPath(sku)}/adjustments/`, {
    quantity_delta,
    reason: trimmedReason,
  });
}

/**
 * API-041: Query read-only stock movement ledger (page-number pagination).
 */
export async function fetchStockMovements({
  product,
  order,
  movementType,
  createdAfter,
  createdBefore,
  page,
  pageSize,
} = {}) {
  const params = {};
  if (typeof product === "string" && product.trim()) {
    params.product = product.trim();
  }
  if (typeof order === "string" && order.trim()) {
    params.order = order.trim();
  }
  if (movementType && MOVEMENT_TYPES.includes(movementType)) {
    params.movement_type = movementType;
  }
  if (createdAfter) {
    params.created_after = createdAfter;
  }
  if (createdBefore) {
    params.created_before = createdBefore;
  }
  if (page !== undefined && page !== null && page !== "") {
    params.page = page;
  }
  if (pageSize !== undefined && pageSize !== null && pageSize !== "") {
    params.page_size = pageSize;
  }

  const data = await apiClient.get("/inventory/movements/", { params });

  return {
    count: typeof data?.count === "number" ? data.count : 0,
    next: data?.next ?? null,
    previous: data?.previous ?? null,
    results: Array.isArray(data?.results) ? data.results : [],
  };
}
