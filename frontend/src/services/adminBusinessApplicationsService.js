/**
 * Admin Business Applications API service (WP-F08 Stage 1, API-073..075).
 *
 * Backend contracts (verified against backend/apps/accounts/admin_views.py & admin_serializers.py):
 * - API-073: GET  /api/v1/admin/business-applications/                    (DefaultPagination; approval_status, page, page_size)
 * - API-074: POST /api/v1/admin/business-applications/{profile_id}/approve/ ({ reason? })
 * - API-075: POST /api/v1/admin/business-applications/{profile_id}/reject/  ({ reason } required)
 */
import apiClient from "./apiClient.js";

export const ALLOWED_APPLICATION_STATUSES = Object.freeze([
  "PENDING_REVIEW",
  "APPROVED",
  "REJECTED",
]);

export const adminBusinessApplicationsQueryKeys = {
  all: ["admin", "business-applications"],
  lists: () => ["admin", "business-applications", "list"],
  list: ({ approvalStatus = null, page = 1, pageSize = null } = {}) => [
    "admin",
    "business-applications",
    "list",
    {
      approvalStatus:
        approvalStatus && ALLOWED_APPLICATION_STATUSES.includes(approvalStatus)
          ? approvalStatus
          : null,
      page: page ?? 1,
      pageSize: pageSize ?? null,
    },
  ],
};

function normalizeProfileId(profileId) {
  const parsed = Number(profileId);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("Business application profile ID must be a positive integer.");
  }
  return parsed;
}

export function fetchAdminBusinessApplications({
  approvalStatus = null,
  page = 1,
  pageSize = null,
  signal,
} = {}) {
  const params = {};
  if (approvalStatus && ALLOWED_APPLICATION_STATUSES.includes(approvalStatus)) {
    params.approval_status = approvalStatus;
  }
  if (page && Number(page) > 1) {
    params.page = Number(page);
  }
  if (pageSize) {
    params.page_size = Number(pageSize);
  }
  return apiClient.get("/admin/business-applications/", { params, signal });
}

export function approveAdminBusinessApplication(profileId, { reason = null } = {}) {
  const id = normalizeProfileId(profileId);
  const payload = {};
  if (typeof reason === "string" && reason.trim()) {
    payload.reason = reason.trim();
  }
  return apiClient.post(`/admin/business-applications/${id}/approve/`, payload);
}

export function rejectAdminBusinessApplication(profileId, { reason } = {}) {
  const id = normalizeProfileId(profileId);
  const trimmedReason = typeof reason === "string" ? reason.trim() : "";
  if (!trimmedReason) {
    throw new Error("Rejection reason is required.");
  }
  return apiClient.post(`/admin/business-applications/${id}/reject/`, {
    reason: trimmedReason,
  });
}

export async function invalidateAdminBusinessApplicationsCache(queryClient) {
  if (!queryClient) return;
  await queryClient.invalidateQueries({ queryKey: adminBusinessApplicationsQueryKeys.all });
}
