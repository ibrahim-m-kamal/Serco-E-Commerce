/**
 * Admin Audit Log API service (WP-F08 Stage 1, API-081).
 *
 * Backend contract (verified against backend/apps/accounts/admin_views.py & R1):
 * - API-081: GET /api/v1/admin/audit-log/ (AuditLogCursorPagination; requires audit.read)
 * - Optional filters: actor, action, target_type, target_id, outcome, created_after, created_before, cursor, page_size
 * - Historical access: NO mandatory 90-day default or max range limit.
 */
import apiClient from "./apiClient.js";

export const ALLOWED_AUDIT_OUTCOMES = Object.freeze(["SUCCESS", "FAILURE"]);

export const adminAuditLogQueryKeys = {
  all: ["admin", "audit-log"],
  list: ({
    actor = null,
    action = "",
    targetType = "",
    targetId = null,
    outcome = null,
    createdAfter = null,
    createdBefore = null,
    cursor = null,
    pageSize = null,
  } = {}) => [
    "admin",
    "audit-log",
    "list",
    {
      actor: actor !== null && actor !== undefined && actor !== "" ? Number(actor) : null,
      action: typeof action === "string" ? action.trim() : "",
      targetType: typeof targetType === "string" ? targetType.trim() : "",
      targetId:
        targetId !== null && targetId !== undefined && targetId !== "" ? Number(targetId) : null,
      outcome: outcome && ALLOWED_AUDIT_OUTCOMES.includes(outcome) ? outcome : null,
      createdAfter: createdAfter || null,
      createdBefore: createdBefore || null,
      cursor: cursor || null,
      pageSize: pageSize ? Number(pageSize) : null,
    },
  ],
};

export function fetchAdminAuditLog({
  actor = null,
  action = "",
  targetType = "",
  targetId = null,
  outcome = null,
  createdAfter = null,
  createdBefore = null,
  cursor = null,
  pageSize = null,
  signal,
} = {}) {
  const params = {};
  if (actor !== null && actor !== undefined && actor !== "") {
    params.actor = Number(actor);
  }
  if (typeof action === "string" && action.trim()) {
    params.action = action.trim();
  }
  if (typeof targetType === "string" && targetType.trim()) {
    params.target_type = targetType.trim();
  }
  if (targetId !== null && targetId !== undefined && targetId !== "") {
    params.target_id = Number(targetId);
  }
  if (outcome && ALLOWED_AUDIT_OUTCOMES.includes(outcome)) {
    params.outcome = outcome;
  }
  if (createdAfter) {
    params.created_after = createdAfter;
  }
  if (createdBefore) {
    params.created_before = createdBefore;
  }
  if (cursor) {
    params.cursor = cursor;
  }
  if (pageSize) {
    params.page_size = Number(pageSize);
  }
  return apiClient.get("/admin/audit-log/", { params, signal });
}
