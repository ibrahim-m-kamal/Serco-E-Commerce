import Badge from "react-bootstrap/Badge";

const STATUS_VARIANT = {
  ACTIVE: "success",
  APPROVED: "success",
  CONFIRMED: "success",
  DELIVERED: "success",
  PAID: "success",
  UNPAID: "warning",
  PARTIALLY_REFUNDED: "info",
  REFUNDED: "secondary",
  COMPLETED: "success",
  PROCESSING: "info",
  FAILED: "danger",
  RECONCILIATION_REQUIRED: "warning",
  PENDING_REVIEW: "warning",
  PENDING: "warning",
  SUBMITTED: "info",
  UNDER_REVIEW: "warning",
  QUOTED: "info",
  CONVERTED: "success",
  EXPIRED: "secondary",
  SUSPENDED: "danger",
  REJECTED: "danger",
  CANCELLED: "secondary",
  DEACTIVATED: "secondary",
  VOID: "secondary",
};

export function StatusBadge({ status, label }) {
  const bg = STATUS_VARIANT[status] || "secondary";
  return <Badge bg={bg}>{label || status}</Badge>;
}
