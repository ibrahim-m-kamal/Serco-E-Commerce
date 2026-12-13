import { beforeEach, describe, expect, it } from "vitest";

import {
  GUEST_CART_STORAGE_KEY,
  addGuestCartItem,
  clearGuestCartStorage,
  readGuestCart,
  removeGuestCartItem,
  updateGuestCartItemQuantity,
} from "../../src/services/cartService.js";

describe("WP-F04: Guest Cart Storage & Sanitization", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("stores only allowed non-sensitive fields under toolhub_guest_cart_v1 and strips prices/PII", () => {
    const items = addGuestCartItem([], {
      product_id: 101,
      sku: "HAZET-900/20",
      quantity: 2,
      name: "HAZET Socket",
      image_url: "http://127.0.0.1:8000/media/products/socket.jpg",
      price: "999.00",
      token: "secret-jwt",
      email: "user@example.com",
    });

    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      product_id: 101,
      sku: "HAZET-900/20",
      quantity: 2,
      name: "HAZET Socket",
      image_url: "/media/products/socket.jpg",
    });

    const raw = JSON.parse(window.localStorage.getItem(GUEST_CART_STORAGE_KEY));
    expect(Object.keys(raw[0]).sort()).toEqual([
      "image_url",
      "name",
      "product_id",
      "quantity",
      "sku",
    ]);
  });

  it("aggregates duplicate product_id quantities, updates quantity, removes items, and ignores corrupted JSON", () => {
    let items = addGuestCartItem([], { product_id: 10, sku: "SKU-10", quantity: 1, name: "Item 10" });
    items = addGuestCartItem(items, { product_id: 10, sku: "SKU-10", quantity: 3, name: "Item 10" });
    expect(items[0].quantity).toBe(4);

    items = updateGuestCartItemQuantity(items, 10, 2);
    expect(readGuestCart()[0].quantity).toBe(2);

    items = removeGuestCartItem(items, 10);
    expect(items).toEqual([]);
    expect(window.localStorage.getItem(GUEST_CART_STORAGE_KEY)).toBeNull();

    window.localStorage.setItem(GUEST_CART_STORAGE_KEY, "{bad-json");
    expect(readGuestCart()).toEqual([]);

    clearGuestCartStorage();
    expect(window.localStorage.getItem(GUEST_CART_STORAGE_KEY)).toBeNull();
  });
});
