/**
 * Canonical frontend API error normalization (AD-18, api-architecture.md §12.5).
 * Every API or network failure reaches components as:
 *   { status, code, message, details, isNetworkError }
 */
export function normalizeApiError(error) {
  if (!error) {
    return {
      status: 0,
      code: "UNKNOWN_ERROR",
      message: "An unexpected error occurred.",
      details: {},
      isNetworkError: false,
    };
  }

  // Network error or timeout (no HTTP response from server — never treated as Guest auth state)
  if (!error.response) {
    return {
      status: 0,
      code: error.code === "ECONNABORTED" ? "TIMEOUT_ERROR" : "NETWORK_ERROR",
      message: "Unable to reach the server. Please check your connection.",
      details: {},
      isNetworkError: true,
    };
  }

  const { status, data } = error.response;
  const envelope = data && typeof data === "object" && data.error ? data.error : null;

  if (envelope) {
    return {
      status,
      code: envelope.code || defaultCodeForStatus(status),
      message: envelope.message || defaultMessageForStatus(status),
      details: envelope.details || {},
      isNetworkError: false,
    };
  }

  return {
    status,
    code: defaultCodeForStatus(status),
    message: defaultMessageForStatus(status),
    details: {},
    isNetworkError: false,
  };
}

function defaultCodeForStatus(status) {
  switch (status) {
    case 400:
      return "VALIDATION_ERROR";
    case 401:
      return "AUTHENTICATION_REQUIRED";
    case 403:
      return "PERMISSION_DENIED";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 422:
      return "VALIDATION_ERROR";
    case 429:
      return "THROTTLED";
    default:
      return status >= 500 ? "SERVER_ERROR" : "REQUEST_FAILED";
  }
}

function defaultMessageForStatus(status) {
  if (status >= 500) {
    return "A server error occurred. Please try again later.";
  }
  if (status === 404) {
    return "The requested resource was not found.";
  }
  if (status === 403) {
    return "You do not have permission to perform this action.";
  }
  if (status === 401) {
    return "Authentication is required.";
  }
  return "The request could not be completed.";
}
