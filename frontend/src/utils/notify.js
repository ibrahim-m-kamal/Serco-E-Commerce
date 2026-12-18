import { createElement } from "react";
import { FiAlertTriangle, FiCheckCircle, FiInfo, FiX, FiXCircle } from "react-icons/fi";
import { toast } from "react-toastify";

const SHORT_DURATION_MS = 2400;
const LONG_DURATION_MS = 3600;

const ICON_BY_TYPE = {
  success: FiCheckCircle,
  error: FiXCircle,
  warning: FiAlertTriangle,
  info: FiInfo,
};

export function ToastCloseButton({ closeToast }) {
  return createElement(
    "button",
    {
      type: "button",
      className: "th-toast-close-btn",
      onClick: closeToast,
      "aria-label": "Close notification",
      "data-testid": "toast-close-btn",
    },
    createElement(FiX, { size: 15, "aria-hidden": "true" })
  );
}

function buildToastId(type, message) {
  return `hazet-toast:${type}:${String(message ?? "").trim()}`;
}

function getDuration(text, customDuration) {
  if (typeof customDuration === "number" || customDuration === false) {
    return customDuration;
  }
  return text.length > 55 ? LONG_DURATION_MS : SHORT_DURATION_MS;
}

function show(type, message, options = {}) {
  const text = typeof message === "string" ? message.trim() : "";
  if (!text) return null;

  const toastId = options.toastId || buildToastId(type, text);
  if (toast.isActive(toastId)) {
    return toastId;
  }

  const Icon = ICON_BY_TYPE[type] || FiInfo;
  return toast[type](text, {
    toastId,
    autoClose: getDuration(text, options.autoClose),
    icon: createElement(Icon, { size: 17, "aria-hidden": "true" }),
    ...options,
  });
}

export const notify = {
  success(message, options) {
    return show("success", message, options);
  },
  error(message, options) {
    return show("error", message, options);
  },
  warning(message, options) {
    return show("warning", message, options);
  },
  info(message, options) {
    return show("info", message, options);
  },
  dismiss(toastId) {
    toast.dismiss(toastId);
  },
};
