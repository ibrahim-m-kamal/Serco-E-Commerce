/**
 * Public Storefront & Product Catalog API service layer (WP-F03-1).
 *
 * Matches verified backend contracts:
 * - API-027: GET /api/v1/categories/ (DefaultPagination: count, next, previous, results)
 * - API-028: GET /api/v1/categories/{id}/
 * - API-031: GET /api/v1/products/ (CatalogCursorPagination: next, previous, results)
 * - API-032: GET /api/v1/products/<path:sku>/
 *
 * Accepts an optional `client` (defaults to browser `apiClient`) so SSR loaders can pass
 * `createServerApiClient({ locale })` without importing server-only code in browser layers.
 */
import { resolveMediaUrl } from "../utils/mediaUrl.js";
import apiClient from "./apiClient.js";

export const MIN_SEARCH_LENGTH = 3;

export const ALLOWED_PRODUCT_ORDERINGS = Object.freeze([
  "id",
  "-id",
  "price",
  "-price",
  "created_at",
  "-created_at",
]);

export const catalogQueryKeys = {
  all: ["catalog"],
  categories: ({ page, pageSize, lang } = {}) => [
    "catalog",
    "categories",
    { page: page ?? null, pageSize: pageSize ?? null, lang: lang ?? null },
  ],
  category: (categoryId, lang) => ["catalog", "category", categoryId, lang ?? null],
  products: ({ category, search, ordering, cursor, pageSize, lang, isAuthenticated } = {}) => [
    "catalog",
    "products",
    {
      category: category ?? null,
      search: search ?? null,
      ordering: ordering ?? "id",
      cursor: cursor ?? null,
      pageSize: pageSize ?? null,
      lang: lang ?? null,
      isAuthenticated: Boolean(isAuthenticated),
    },
  ],
  product: (sku, { lang, isAuthenticated } = {}) => [
    "catalog",
    "product",
    sku,
    { lang: lang ?? null, isAuthenticated: Boolean(isAuthenticated) },
  ],
};

/**
 * Encodes each `/`-delimited segment of a product SKU while preserving `/`
 * for Django's `<path:sku>` URL converter (e.g. `HAZET-900/20`).
 */
export function encodeSkuPath(sku) {
  if (typeof sku !== "string" || !sku.trim()) {
    throw new Error("Product SKU must be a non-empty string.");
  }
  return sku
    .trim()
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/**
 * Extracts the opaque `cursor` query parameter from a DRF cursor pagination URL.
 */
export function extractCursorParam(paginationUrl) {
  if (typeof paginationUrl !== "string" || !paginationUrl.trim()) {
    return null;
  }
  try {
    const parsed = new URL(paginationUrl, "http://localhost");
    return parsed.searchParams.get("cursor") || null;
  } catch {
    return null;
  }
}

function normalizeImageObject(image) {
  if (!image || typeof image !== "object") {
    return null;
  }
  return {
    ...image,
    url: resolveMediaUrl(image.url),
  };
}

export function normalizeProductMedia(product) {
  if (!product || typeof product !== "object") {
    return product;
  }
  const normalized = {
    ...product,
    primary_image: normalizeImageObject(product.primary_image),
  };
  if (Array.isArray(product.images)) {
    normalized.images = product.images.map(normalizeImageObject).filter(Boolean);
  }
  return normalized;
}

function buildHeaders(lang) {
  return lang ? { "Accept-Language": lang } : undefined;
}

export async function fetchCategories({ page, pageSize, lang } = {}, client = apiClient) {
  const params = {};
  if (page !== undefined && page !== null && page !== "") {
    params.page = page;
  }
  if (pageSize !== undefined && pageSize !== null && pageSize !== "") {
    params.page_size = pageSize;
  }
  if (lang) {
    params.lang = lang;
  }

  const data = await client.get("/categories/", {
    params,
    headers: buildHeaders(lang),
  });

  return {
    count: typeof data?.count === "number" ? data.count : 0,
    next: data?.next ?? null,
    previous: data?.previous ?? null,
    results: Array.isArray(data?.results) ? data.results : [],
  };
}

export async function fetchCategoryById(categoryId, { lang } = {}, client = apiClient) {
  const params = lang ? { lang } : {};
  return client.get(`/categories/${encodeURIComponent(String(categoryId))}/`, {
    params,
    headers: buildHeaders(lang),
  });
}

export async function fetchProducts(
  { category, search, ordering, cursor, pageSize, lang } = {},
  client = apiClient
) {
  const params = {};
  if (category !== undefined && category !== null && category !== "") {
    params.category = category;
  }
  if (typeof search === "string" && search.trim() !== "") {
    params.search = search.trim();
  }
  if (ordering) {
    params.ordering = ordering;
  }
  if (cursor) {
    params.cursor = cursor;
  }
  if (pageSize !== undefined && pageSize !== null && pageSize !== "") {
    params.page_size = pageSize;
  }
  if (lang) {
    params.lang = lang;
  }

  const data = await client.get("/products/", {
    params,
    headers: buildHeaders(lang),
  });

  const results = Array.isArray(data?.results) ? data.results.map(normalizeProductMedia) : [];
  const next = data?.next ?? null;
  const previous = data?.previous ?? null;

  return {
    next,
    previous,
    nextCursor: extractCursorParam(next),
    previousCursor: extractCursorParam(previous),
    results,
  };
}

export async function fetchProductBySku(sku, { lang } = {}, client = apiClient) {
  const params = lang ? { lang } : {};
  const data = await client.get(`/products/${encodeSkuPath(sku)}/`, {
    params,
    headers: buildHeaders(lang),
  });
  return normalizeProductMedia(data);
}
