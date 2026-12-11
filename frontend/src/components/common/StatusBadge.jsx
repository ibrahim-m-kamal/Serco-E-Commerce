import Badge from "react-bootstrap/Badge";

const STATUS_VARIANT = {
  ACTIVE: "success",
  APPROVED: "success",
  CONFIRMED: "success",
  DELIVERED: "success",
  PAID: "success",
  COMPLETED: "success",
  PENDING_REVIEW: "warning",
  PENDING: "warning",
  SUBMITTED: "info",
  QUOTED: "info",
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
