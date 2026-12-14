/**
 * Admin Accounts Invitation API service (WP-F08 R2, API-077 + resend-invitation).
 *
 * Backend contracts:
 * - API-077: POST /api/v1/admin/accounts/
 *            Creates a PENDING_INVITATION Admin account (no password, no is_superuser).
 * - Resend:  POST /api/v1/admin/accounts/{account_id}/resend-invitation/
 *            Invalidates prior invitation tokens and dispatches a fresh 24-hour link.
 */
import apiClient from "./apiClient.js";

function normalizeAccountId(accountId) {
  const parsed = Number(accountId);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("Admin account ID must be a positive integer.");
  }
  return parsed;
}

/**
 * API-077: Invite a new Admin account (no password or privilege-escalation fields).
 */
export function createAdminInvitation({ email, first_name, last_name, phone = null } = {}) {
  const payload = {
    email: typeof email === "string" ? email.trim() : "",
    first_name: typeof first_name === "string" ? first_name.trim() : "",
    last_name: typeof last_name === "string" ? last_name.trim() : "",
  };
  if (typeof phone === "string" && phone.trim()) {
    payload.phone = phone.trim();
  }
  return apiClient.post("/admin/accounts/", payload);
}

/**
 * Resend an invitation for a PENDING_INVITATION Admin account.
 */
export function resendAdminInvitation(accountId) {
  const id = normalizeAccountId(accountId);
  return apiClient.post(`/admin/accounts/${id}/resend-invitation/`, {});
}
