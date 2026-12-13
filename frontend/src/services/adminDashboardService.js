/**
 * Admin Dashboard API service (WP-F06, API-069).
 *
 * Backend contract:
 * - API-069: GET /api/v1/admin/dashboard/summary/ (requires dashboard.read)
 *   Returns: {
 *     pending_orders,
 *     pending_quotations,
 *     low_stock_products,
 *     unpaid_confirmed_orders,
 *     revenue_current_month: { currency, gross_paid, refunded, net }
 *   }
 */
import apiClient from "./apiClient.js";

export const adminDashboardQueryKeys = {
  all: ["admin", "dashboard"],
  summary: () => ["admin", "dashboard", "summary"],
};

export function fetchAdminDashboardSummary() {
  return apiClient.get("/admin/dashboard/summary/");
}
