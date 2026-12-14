/**
 * Admin Store Settings API service (WP-F08 Stage 1, API-082..083).
 *
 * Backend contracts (verified against backend/apps/accounts/admin_views.py & admin_serializers.py):
 * - API-082: GET   /api/v1/admin/settings/ (requires settings.manage)
 * - API-083: PATCH /api/v1/admin/settings/ (requires settings.manage)
 *   Accepted fields: vat_rate, shipping_fee, currency, default_language_code,
 *   reservation_window_hours, seller: { legal_name, address, phone, email }.
 */
import apiClient from "./apiClient.js";

export const adminStoreSettingsQueryKeys = {
  all: ["admin", "settings"],
  singleton: () => ["admin", "settings", "singleton"],
};

export function fetchAdminStoreSettings({ signal } = {}) {
  return apiClient.get("/admin/settings/", { signal });
}

export function updateAdminStoreSettings(patch = {}) {
  const payload = {};
  if (patch.vat_rate !== undefined) payload.vat_rate = String(patch.vat_rate);
  if (patch.shipping_fee !== undefined) payload.shipping_fee = String(patch.shipping_fee);
  if (patch.currency !== undefined) payload.currency = String(patch.currency).trim().toUpperCase();
  if (patch.default_language_code !== undefined) {
    payload.default_language_code = String(patch.default_language_code).trim();
  }
  if (patch.reservation_window_hours !== undefined) {
    payload.reservation_window_hours = Number(patch.reservation_window_hours);
  }
  if (patch.seller && typeof patch.seller === "object") {
    const seller = {};
    for (const key of ["legal_name", "address", "phone", "email"]) {
      if (patch.seller[key] !== undefined) {
        seller[key] = patch.seller[key];
      }
    }
    if (Object.keys(seller).length > 0) {
      payload.seller = seller;
    }
  }
  return apiClient.patch("/admin/settings/", payload);
}

export async function invalidateAdminStoreSettingsCache(queryClient) {
  if (!queryClient) return;
  await queryClient.invalidateQueries({ queryKey: adminStoreSettingsQueryKeys.all });
}
