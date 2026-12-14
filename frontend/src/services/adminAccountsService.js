/**
 * Admin Accounts Governance API service (WP-F08 R2 + Stage 1, API-014, API-076..078 + resend).
 *
 * Backend contracts:
 * - API-076: GET   /api/v1/admin/accounts/                            (DefaultPagination; status, is_superuser, page, page_size)
 * - API-077: POST  /api/v1/admin/accounts/                            (R2: PENDING_INVITATION, no password/is_superuser)
 * - Resend:  POST  /api/v1/admin/accounts/{account_id}/resend-invitation/
 * - API-078: PATCH /api/v1/admin/accounts/{account_id}/               ({ status: ACTIVE|SUSPENDED, reason })
 * - API-014: POST  /api/v1/auth/admin/{account_id}/password-reset/    (Super Admin assisted password reset -> 202)
 */
import apiClient from "./apiClient.js";

export const ALLOWED_ADMIN_ACCOUNT_STATUSES = Object.freeze([
  "ACTIVE",
  "SUSPENDED",
  "PENDING_INVITATION",
]);
export const ALLOWED_ADMIN_STATUS_MUTATIONS = Object.freeze(["ACTIVE", "SUSPENDED"]);

export const adminAccountsQueryKeys = {
  all: ["admin", "accounts"],
  lists: () => ["admin", "accounts", "list"],
  list: ({ status = null, isSuperuser = null, page = 1, pageSize = null } = {}) => [
    "admin",
    "accounts",
    "list",
    {
      status: status && ALLOWED_ADMIN_ACCOUNT_STATUSES.includes(status) ? status : null,
      isSuperuser: typeof isSuperuser === "boolean" ? isSuperuser : null,
      page: page ?? 1,
      pageSize: pageSize ?? null,
    },
  ],
  detail: (accountId) => ["admin", "accounts", "detail", Number(accountId)],
};

function normalizeAccountId(accountId) {
  const parsed = Number(accountId);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("Admin account ID must be a positive integer.");
  }
  return parsed;
}

/**
 * API-076: List Admin accounts (Super Admin only).
 */
export function fetchAdminAccounts({
  status = null,
  isSuperuser = null,
  page = 1,
  pageSize = null,
  signal,
} = {}) {
  const params = {};
  if (status && ALLOWED_ADMIN_ACCOUNT_STATUSES.includes(status)) {
    params.status = status;
  }
  if (typeof isSuperuser === "boolean") {
    params.is_superuser = String(isSuperuser);
  }
  if (page && Number(page) > 1) {
    params.page = Number(page);
  }
  if (pageSize) {
    params.page_size = Number(pageSize);
  }
  return apiClient.get("/admin/accounts/", { params, signal });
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

/**
 * API-078: Suspend or reinstate an Admin account (Super Admin only).
 */
export function updateAdminAccountStatus(accountId, { status, reason } = {}) {
  const id = normalizeAccountId(accountId);
  if (!status || !ALLOWED_ADMIN_STATUS_MUTATIONS.includes(status)) {
    throw new Error("Admin status must be ACTIVE or SUSPENDED.");
  }
  const trimmedReason = typeof reason === "string" ? reason.trim() : "";
  if (!trimmedReason) {
    throw new Error("Reason is required when updating admin account status.");
  }
  return apiClient.patch(`/admin/accounts/${id}/`, { status, reason: trimmedReason });
}

/**
 * API-014: Super Admin-assisted password reset for a target Admin account (202 Accepted).
 */
export function triggerAdminPasswordReset(accountId) {
  const id = normalizeAccountId(accountId);
  return apiClient.post(`/auth/admin/${id}/password-reset/`, {});
}

export async function invalidateAdminAccountsCache(queryClient, accountId = null) {
  if (!queryClient) return;
  const tasks = [queryClient.invalidateQueries({ queryKey: adminAccountsQueryKeys.all })];
  if (accountId !== null && accountId !== undefined) {
    tasks.push(
      queryClient.invalidateQueries({ queryKey: adminAccountsQueryKeys.detail(accountId) })
    );
  }
  await Promise.all(tasks);
}
