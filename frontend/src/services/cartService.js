/**
 * Shopping Cart API service & guest cart localStorage helpers (WP-F04).
 *
 * Backend contracts:
 * - API-042: GET    /api/v1/cart/
 * - API-043: POST   /api/v1/cart/items/       { sku, quantity }
 * - API-044: PATCH  /api/v1/cart/items/{id}/  { quantity }
 * - API-045: DELETE /api/v1/cart/items/{id}/  -> 200 recomputed DM-40 cart (AQ-08)
 * - API-046: POST   /api/v1/cart/merge/       { items: [{ product_id, quantity }] }
 *
 * Guest cart localStorage policy:
 * - Key: `toolhub_guest_cart_v1`
 * - Allowed fields ONLY: `product_id`, `sku`, `quantity`, `name`, `image_url`
 * - Never store prices, totals, PII, or authentication tokens.
 */
import { resolveMediaUrl } from "../utils/mediaUrl.js";
import apiClient from "./apiClient.js";

export const GUEST_CART_STORAGE_KEY = "toolhub_guest_cart_v1";

const EMPTY_GUEST_CART = Object.freeze([]);
const guestCartListeners = new Set();
let cachedGuestCartRaw = null;
let cachedGuestCartSnapshot = EMPTY_GUEST_CART;

function notifyGuestCartListeners() {
  for (const listener of guestCartListeners) {
    listener();
  }
}

export function subscribeGuestCart(listener) {
  guestCartListeners.add(listener);
  if (typeof window === "undefined") {
    return () => {
      guestCartListeners.delete(listener);
    };
  }
  const onStorage = (event) => {
    if (event.key === null || event.key === GUEST_CART_STORAGE_KEY) {
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    guestCartListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function getGuestCartServerSnapshot() {
  return EMPTY_GUEST_CART;
}

export function getGuestCartSnapshot() {
  if (typeof window === "undefined" || !window.localStorage) {
    return EMPTY_GUEST_CART;
  }
  let raw = null;
  try {
    raw = window.localStorage.getItem(GUEST_CART_STORAGE_KEY);
  } catch {
    return EMPTY_GUEST_CART;
  }
  if (raw === cachedGuestCartRaw) {
    return cachedGuestCartSnapshot;
  }
  cachedGuestCartRaw = raw;
  if (!raw) {
    cachedGuestCartSnapshot = EMPTY_GUEST_CART;
    return cachedGuestCartSnapshot;
  }
  const parsed = readGuestCart();
  cachedGuestCartSnapshot = parsed.length === 0 ? EMPTY_GUEST_CART : parsed;
  return cachedGuestCartSnapshot;
}

function sanitizeGuestItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const productId = Number(raw.product_id);
  const quantity = Number(raw.quantity);
  const sku = typeof raw.sku === "string" ? raw.sku.trim() : "";
  if (!Number.isInteger(productId) || productId < 1) return null;
  if (!Number.isInteger(quantity) || quantity < 1) return null;
  if (!sku) return null;
  return {
    product_id: productId,
    sku,
    quantity,
    name: typeof raw.name === "string" ? raw.name : sku,
    image_url: typeof raw.image_url === "string" ? resolveMediaUrl(raw.image_url) : null,
  };
}

export function readGuestCart() {
  if (typeof window === "undefined" || !window.localStorage) {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(GUEST_CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const byProductId = new Map();
    for (const entry of parsed) {
      const clean = sanitizeGuestItem(entry);
      if (!clean) continue;
      const existing = byProductId.get(clean.product_id);
      if (existing) {
        existing.quantity += clean.quantity;
      } else {
        byProductId.set(clean.product_id, { ...clean });
      }
    }
    return Array.from(byProductId.values());
  } catch {
    return [];
  }
}

export function writeGuestCart(items) {
  if (typeof window === "undefined" || !window.localStorage) {
    return [];
  }
  const cleanList = Array.isArray(items)
    ? items.map(sanitizeGuestItem).filter(Boolean)
    : [];
  try {
    if (cleanList.length === 0) {
      window.localStorage.removeItem(GUEST_CART_STORAGE_KEY);
    } else {
      window.localStorage.setItem(GUEST_CART_STORAGE_KEY, JSON.stringify(cleanList));
    }
  } catch {
    // Ignore storage quota or restricted-mode errors safely.
  }
  notifyGuestCartListeners();
  return cleanList;
}

export function clearGuestCartStorage() {
  if (typeof window === "undefined" || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.removeItem(GUEST_CART_STORAGE_KEY);
  } catch {
    // Ignore storage errors safely.
  }
  notifyGuestCartListeners();
}

export function addGuestCartItem(currentItems, item) {
  const clean = sanitizeGuestItem(item);
  if (!clean) return currentItems;
  const next = currentItems.map((entry) => ({ ...entry }));
  const existing = next.find((entry) => entry.product_id === clean.product_id);
  if (existing) {
    existing.quantity += clean.quantity;
    existing.name = clean.name || existing.name;
    existing.image_url = clean.image_url ?? existing.image_url;
  } else {
    next.push(clean);
  }
  return writeGuestCart(next);
}

export function updateGuestCartItemQuantity(currentItems, productId, quantity) {
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1) return currentItems;
  const next = currentItems.map((entry) =>
    entry.product_id === productId ? { ...entry, quantity: qty } : { ...entry }
  );
  return writeGuestCart(next);
}

export function removeGuestCartItem(currentItems, productId) {
  const next = currentItems.filter((entry) => entry.product_id !== productId);
  return writeGuestCart(next);
}

export function getCart() {
  return apiClient.get("/cart/");
}

export function addCartItem({ sku, quantity }) {
  return apiClient.post("/cart/items/", { sku, quantity });
}

export function updateCartItem(itemId, { quantity }) {
  return apiClient.patch(`/cart/items/${itemId}/`, { quantity });
}

export function removeCartItem(itemId) {
  return apiClient.delete(`/cart/items/${itemId}/`);
}

export function mergeGuestCart(items) {
  const payload = {
    items: items.map(({ product_id, quantity }) => ({ product_id, quantity })),
  };
  return apiClient.post("/cart/merge/", payload);
}
