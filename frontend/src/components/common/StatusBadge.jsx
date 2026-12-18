import { FiAlertTriangle, FiCheckCircle, FiCircle, FiInfo, FiXCircle } from "react-icons/fi";

const STATUS_TONE = {
  ACTIVE: "success",
  APPROVED: "success",
  CONFIRMED: "success",
  DELIVERED: "success",
  PAID: "success",
  COMPLETED: "success",
  CONVERTED: "success",
  UNPAID: "warning",
  RECONCILIATION_REQUIRED: "warning",
  PENDING_REVIEW: "warning",
  PENDING: "warning",
  PENDING_INVITATION: "warning",
  UNDER_REVIEW: "warning",
  PARTIALLY_REFUNDED: "info",
  PROCESSING: "info",
  SUBMITTED: "info",
  QUOTED: "info",
  FAILED: "danger",
  SUSPENDED: "danger",
  REJECTED: "danger",
  REFUNDED: "neutral",
  EXPIRED: "neutral",
  CANCELLED: "neutral",
  DEACTIVATED: "neutral",
  VOID: "neutral",
};

const TONE_ICON = {
  success: FiCheckCircle,
  warning: FiAlertTriangle,
  danger: FiXCircle,
  info: FiInfo,
  neutral: FiCircle,
};

export function StatusBadge({ status, label, className = "" }) {
  const tone = STATUS_TONE[status] || "neutral";
  const Icon = TONE_ICON[tone];
  const text = label || status;

  return (
    <span
      className={`th-status-badge th-status-badge--${tone} ${className}`.trim()}
      data-status-tone={tone}
    >
      <Icon size={12} aria-hidden="true" />
      <span>{text}</span>
    </span>
  );
}
