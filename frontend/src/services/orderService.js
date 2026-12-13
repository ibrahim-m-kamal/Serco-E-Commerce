/**
 * Order placement & customer address book API wrappers (WP-F04).
 *
 * Backend contracts:
 * - API-019: GET  /api/v1/me/addresses/
 * - API-020: POST /api/v1/me/addresses/
 * - API-047: POST /api/v1/orders/  { address_id? | delivery?, customer_note? }
 */
import apiClient from "./apiClient.js";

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
