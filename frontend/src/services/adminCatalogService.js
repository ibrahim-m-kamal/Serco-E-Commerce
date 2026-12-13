/**
 * Admin Catalog API service: Categories (API-027..030) and Products/Images (API-031..037).
 *
 * Reuses shared helpers from catalogService.js (encodeSkuPath, extractCursorParam,
 * normalizeProductMedia, ALLOWED_PRODUCT_ORDERINGS, MIN_SEARCH_LENGTH).
 *
 * Enforces approved WP-F06 policies:
 * - Decision 4: Parallel `?lang=ar` and `?lang=en` fetch for bilingual category editing.
 * - Decision 5: Newly created products always use fixed `USD` currency; existing products
 *   preserve whatever currency the backend returns.
 */
import apiClient from "./apiClient.js";
import {
  ALLOWED_PRODUCT_ORDERINGS,
  encodeSkuPath,
  extractCursorParam,
  MIN_SEARCH_LENGTH,
  normalizeProductMedia,
} from "./catalogService.js";

export { ALLOWED_PRODUCT_ORDERINGS, encodeSkuPath, MIN_SEARCH_LENGTH };

export const NEW_PRODUCT_CURRENCY = "USD";
export const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_PRODUCT_IMAGE_MIME_TYPES = Object.freeze([
  "image/jpeg",
  "image/png",
  "image/webp",
]);
export const ALLOWED_PRODUCT_IMAGE_EXTENSIONS = Object.freeze([".jpg", ".jpeg", ".png", ".webp"]);

export const adminCatalogQueryKeys = {
  all: ["admin", "catalog"],
  categories: () => ["admin", "catalog", "categories"],
  categoryList: ({ isActive = null, page = 1, pageSize = null, lang = null } = {}) => [
    "admin",
    "catalog",
    "categories",
    "list",
    { isActive, page, pageSize, lang },
  ],
  categoryBilingual: (categoryId) => [
    "admin",
    "catalog",
    "categories",
    "bilingual",
    Number(categoryId),
  ],
  products: () => ["admin", "catalog", "products"],
  productList: ({
    category = null,
    search = null,
    isActive = null,
    ordering = "id",
    cursor = null,
    pageSize = null,
    lang = null,
  } = {}) => [
    "admin",
    "catalog",
    "products",
    "list",
    {
      category: category ?? null,
      search: search ?? null,
      isActive: isActive ?? null,
      ordering: ordering && ALLOWED_PRODUCT_ORDERINGS.includes(ordering) ? ordering : "id",
      cursor: cursor ?? null,
      pageSize: pageSize ?? null,
      lang: lang ?? null,
    },
  ],
  productDetail: (sku, lang = null) => ["admin", "catalog", "products", "detail", sku, { lang }],
};

function buildLangHeaders(lang) {
  return lang ? { "Accept-Language": lang } : undefined;
}

function normalizeTranslationsPayload(translations) {
  if (!Array.isArray(translations) || translations.length === 0) {
    throw new Error("At least one translation entry is required.");
  }
  const seen = new Set();
  const normalized = [];
  for (const entry of translations) {
    const code = typeof entry?.language_code === "string" ? entry.language_code.trim() : "";
    const name = typeof entry?.name === "string" ? entry.name.trim() : "";
    if (!code || !name) {
      continue;
    }
    if (seen.has(code)) {
      throw new Error(`Duplicate translation language '${code}'.`);
    }
    seen.add(code);
    const description =
      typeof entry.description === "string" && entry.description.trim()
        ? entry.description.trim()
        : null;
    normalized.push({ language_code: code, name, description });
  }
  if (normalized.length === 0) {
    throw new Error("At least one translation with a non-empty name is required.");
  }
  return normalized;
}

/**
 * API-027: Admin category list (page-number pagination, supports ?is_active=).
 */
export async function fetchAdminCategories({ isActive, page, pageSize, lang } = {}) {
  const params = {};
  if (isActive === true || isActive === false) {
    params.is_active = String(isActive);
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

  const data = await apiClient.get("/categories/", {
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
 * API-028 (Decision 4): Fetch Arabic and English category representations in parallel.
 * Handles partial failures safely so the UI can inform the admin and allow retry.
 */
export async function fetchCategoryBilingual(categoryId) {
  const id = Number(categoryId);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new Error("Category ID must be a positive integer.");
  }

  const [arResult, enResult] = await Promise.allSettled([
    apiClient.get(`/categories/${id}/`, {
      params: { lang: "ar" },
      headers: buildLangHeaders("ar"),
    }),
    apiClient.get(`/categories/${id}/`, {
      params: { lang: "en" },
      headers: buildLangHeaders("en"),
    }),
  ]);

  if (arResult.status === "rejected" && enResult.status === "rejected") {
    throw arResult.reason;
  }

  const arData = arResult.status === "fulfilled" ? arResult.value : null;
  const enData = enResult.status === "fulfilled" ? enResult.value : null;
  const base = arData || enData;

  return {
    id: base.id,
    is_active: Boolean(base.is_active),
    ar: arData ? { name: arData.name || "", description: arData.description || "" } : null,
    en: enData ? { name: enData.name || "", description: enData.description || "" } : null,
    partialErrors: {
      ar: arResult.status === "rejected" ? arResult.reason : null,
      en: enResult.status === "rejected" ? enResult.reason : null,
    },
  };
}

/**
 * API-029: Create a category with translations.
 */
export function createCategory({ translations, is_active = true }) {
  return apiClient.post("/categories/", {
    translations: normalizeTranslationsPayload(translations),
    is_active: Boolean(is_active),
  });
}

/**
 * API-030: Update category translations and/or is_active status.
 */
export function updateCategory(categoryId, { translations, is_active } = {}) {
  const id = Number(categoryId);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new Error("Category ID must be a positive integer.");
  }
  const payload = {};
  if (translations !== undefined) {
    payload.translations = normalizeTranslationsPayload(translations);
  }
  if (is_active !== undefined) {
    payload.is_active = Boolean(is_active);
  }
  return apiClient.patch(`/categories/${id}/`, payload);
}

/**
 * API-031: Admin product list (cursor-paginated, supports ?is_active=).
 */
export async function fetchAdminProducts({
  category,
  search,
  isActive,
  ordering,
  cursor,
  pageSize,
  lang,
} = {}) {
  const params = {};
  if (category !== undefined && category !== null && category !== "") {
    params.category = category;
  }
  if (typeof search === "string" && search.trim().length >= MIN_SEARCH_LENGTH) {
    params.search = search.trim();
  }
  if (isActive === true || isActive === false) {
    params.is_active = String(isActive);
  }
  if (ordering && ALLOWED_PRODUCT_ORDERINGS.includes(ordering)) {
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

  const data = await apiClient.get("/products/", {
    params,
    headers: buildLangHeaders(lang),
  });

  const next = data?.next ?? null;
  const previous = data?.previous ?? null;
  const results = Array.isArray(data?.results) ? data.results.map(normalizeProductMedia) : [];

  return {
    next,
    previous,
    nextCursor: extractCursorParam(next),
    previousCursor: extractCursorParam(previous),
    results,
  };
}

/**
 * API-032: Admin product detail (includes admin-only translations[], is_active, timestamps).
 */
export async function fetchAdminProductBySku(sku, { lang } = {}) {
  const params = lang ? { lang } : undefined;
  const data = await apiClient.get(`/products/${encodeSkuPath(sku)}/`, {
    params,
    headers: buildLangHeaders(lang),
  });
  return normalizeProductMedia(data);
}

/**
 * API-033: Create a product (Decision 5: fixed USD currency).
 */
export async function createProduct({ sku, category_id, price, is_active = true, translations }) {
  const cleanedSku = typeof sku === "string" ? sku.trim() : "";
  if (!cleanedSku) {
    throw new Error("SKU is required.");
  }
  const catId = Number(category_id);
  if (!Number.isSafeInteger(catId) || catId < 1) {
    throw new Error("Valid category_id is required.");
  }

  const data = await apiClient.post("/products/", {
    sku: cleanedSku,
    category_id: catId,
    price: String(price),
    currency: NEW_PRODUCT_CURRENCY,
    is_active: Boolean(is_active),
    translations: normalizeTranslationsPayload(translations),
  });
  return normalizeProductMedia(data);
}

/**
 * API-034: Update an existing product (SKU is immutable and never sent in body).
 */
export async function updateProduct(sku, { category_id, price, is_active, translations } = {}) {
  const payload = {};
  if (category_id !== undefined && category_id !== null && category_id !== "") {
    payload.category_id = Number(category_id);
  }
  if (price !== undefined && price !== null && price !== "") {
    payload.price = String(price);
  }
  if (is_active !== undefined) {
    payload.is_active = Boolean(is_active);
  }
  if (translations !== undefined) {
    payload.translations = normalizeTranslationsPayload(translations);
  }

  const data = await apiClient.patch(`/products/${encodeSkuPath(sku)}/`, payload);
  return normalizeProductMedia(data);
}

/**
 * Validate product image client-side before multipart upload (matches backend image_services.py).
 */
export function validateProductImageFile(file) {
  if (!file || typeof file !== "object") {
    return "required";
  }
  if (typeof file.size === "number" && (file.size <= 0 || file.size > MAX_PRODUCT_IMAGE_BYTES)) {
    return "size";
  }
  const type = typeof file.type === "string" ? file.type.toLowerCase().split(";")[0].trim() : "";
  const name = typeof file.name === "string" ? file.name.toLowerCase() : "";
  const hasAllowedExt = ALLOWED_PRODUCT_IMAGE_EXTENSIONS.some((ext) => name.endsWith(ext));
  const hasAllowedMime = !type || ALLOWED_PRODUCT_IMAGE_MIME_TYPES.includes(type);
  if (!hasAllowedExt || !hasAllowedMime) {
    return "type";
  }
  return null;
}

/**
 * API-035: Upload a product image via multipart/form-data.
 */
export function uploadProductImage(
  sku,
  { file, alt_text = "", is_primary = false, display_order, onUploadProgress }
) {
  const validationError = validateProductImageFile(file);
  if (validationError) {
    throw new Error(`Invalid image file (${validationError}).`);
  }

  const formData = new FormData();
  formData.append("image", file);
  if (typeof alt_text === "string" && alt_text.trim()) {
    formData.append("alt_text", alt_text.trim());
  }
  formData.append("is_primary", String(Boolean(is_primary)));
  if (display_order !== undefined && display_order !== null && display_order !== "") {
    formData.append("display_order", String(display_order));
  }

  return apiClient.post(`/products/${encodeSkuPath(sku)}/images/`, formData, {
    headers: { "Content-Type": undefined },
    onUploadProgress,
  });
}

/**
 * API-036: Update product image metadata (alt_text, is_primary, display_order).
 */
export function updateProductImage(sku, imageId, { alt_text, is_primary, display_order } = {}) {
  const id = Number(imageId);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new Error("Image ID must be a positive integer.");
  }
  const payload = {};
  if (alt_text !== undefined) {
    payload.alt_text = alt_text;
  }
  if (is_primary !== undefined) {
    payload.is_primary = Boolean(is_primary);
  }
  if (display_order !== undefined && display_order !== null && display_order !== "") {
    payload.display_order = Number(display_order);
  }
  return apiClient.patch(`/products/${encodeSkuPath(sku)}/images/${id}/`, payload);
}

/**
 * API-037: Delete a product image (204 No Content).
 */
export function deleteProductImage(sku, imageId) {
  const id = Number(imageId);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new Error("Image ID must be a positive integer.");
  }
  return apiClient.delete(`/products/${encodeSkuPath(sku)}/images/${id}/`);
}
