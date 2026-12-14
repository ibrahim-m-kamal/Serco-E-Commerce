/**
 * Admin Customers Management API service (WP-F08 Stage 1, API-070..072).
 *
 * Backend contracts (verified against backend/apps/accounts/admin_views.py & admin_serializers.py):
 * - API-070: GET   /api/v1/customers/              (DefaultPagination; status, customer_type, search, page, page_size)
 * - API-071: GET   /api/v1/customers/{profile_id}/ (CustomerAdminDetail)
 * - API-072: PATCH /api/v1/customers/{profile_id}/ ({ status, reason })
 */
import apiClient from "./apiClient.js";

export const ALLOWED_CUSTOMER_STATUSES = Object.freeze(["ACTIVE", "SUSPENDED", "DEACTIVATED"]);
export const ALLOWED_CUSTOMER_TYPES = Object.freeze(["INDIVIDUAL", "BUSINESS"]);

export const adminCustomersQueryKeys = {
  all: ["admin", "customers"],
  lists: () => ["admin", "customers", "list"],
  list: ({ status = null, customerType = null, search = "", page = 1, pageSize = null } = {}) => [
    "admin",
    "customers",
    "list",
    {
      status: status && ALLOWED_CUSTOMER_STATUSES.includes(status) ? status : null,
      customerType:
        customerType && ALLOWED_CUSTOMER_TYPES.includes(customerType) ? customerType : null,
      search: typeof search === "string" ? search.trim() : "",
      page: page ?? 1,
      pageSize: pageSize ?? null,
    },
  ],
  details: () => ["admin", "customers", "detail"],
  detail: (profileId) => ["admin", "customers", "detail", Number(profileId)],
};

function normalizeProfileId(profileId) {
  const parsed = Number(profileId);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("Customer profile ID must be a positive integer.");
  }
  return parsed;
}

export function fetchAdminCustomers({
  status = null,
  customerType = null,
  search = "",
  page = 1,
  pageSize = null,
  signal,
} = {}) {
  const params = {};
  if (status && ALLOWED_CUSTOMER_STATUSES.includes(status)) {
    params.status = status;
  }
  if (customerType && ALLOWED_CUSTOMER_TYPES.includes(customerType)) {
    params.customer_type = customerType;
  }
  if (typeof search === "string" && search.trim()) {
    params.search = search.trim();
  }
  if (page && Number(page) > 1) {
    params.page = Number(page);
  }
  if (pageSize) {
    params.page_size = Number(pageSize);
  }
  return apiClient.get("/customers/", { params, signal });
}

export function fetchAdminCustomerDetail(profileId, { signal } = {}) {
  const id = normalizeProfileId(profileId);
  return apiClient.get(`/customers/${id}/`, { signal });
}

export function updateAdminCustomerStatus(profileId, { status, reason } = {}) {
  const id = normalizeProfileId(profileId);
  if (!status || !ALLOWED_CUSTOMER_STATUSES.includes(status)) {
    throw new Error("Invalid customer status.");
  }
  const trimmedReason = typeof reason === "string" ? reason.trim() : "";
  if (!trimmedReason) {
    throw new Error("Reason is required when updating customer status.");
  }
  return apiClient.patch(`/customers/${id}/`, { status, reason: trimmedReason });
}

export async function invalidateAdminCustomersCache(queryClient, profileId = null) {
  if (!queryClient) return;
  const tasks = [queryClient.invalidateQueries({ queryKey: adminCustomersQueryKeys.all })];
  if (profileId !== null && profileId !== undefined) {
    tasks.push(
      queryClient.invalidateQueries({ queryKey: adminCustomersQueryKeys.detail(profileId) })
    );
  }
  await Promise.all(tasks);
}
