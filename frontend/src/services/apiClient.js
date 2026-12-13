/**
 * Single shared browser Axios instance with WP-F02 auth lifecycle (api-architecture.md §12.5).
 *
 * - Base URL: relative `/api/v1` (same-origin reverse proxy / Vite dev proxy).
 * - Attaches `Authorization: Bearer <access>` from memory-only tokenStore.
 * - Attaches `X-Requested-With: XMLHttpRequest` on cookie-authenticated endpoints.
 * - Single-flight refresh queue on `401 TOKEN_EXPIRED` with at-most-once replay.
 * - Monotonic authEpoch guard prevents stale refresh responses from restoring a
 *   logged-out session or overwriting a newer login.
 * - Cross-tab refresh serialization via Web Locks API (`navigator.locks`) when
 *   available, preventing simultaneous refresh-cookie rotation races.
 * - Cross-tab non-secret event notifications via BroadcastChannel("toolhub_auth")
 *   (never broadcasts access or refresh tokens).
 */
import axios from "axios";

import { DEFAULT_LOCALE } from "../localization/localeConfig.js";
import { normalizeApiError } from "./apiErrors.js";
import {
  clearAccessToken,
  getAccessToken,
  getAuthEpoch,
  setAccessTokenIfEpochMatches,
} from "./tokenStore.js";

const COOKIE_AUTH_PATHS = ["/auth/register/", "/auth/login/", "/auth/refresh/", "/auth/logout/"];

const AUTH_CHANNEL_NAME = "toolhub_auth";
const AUTH_REFRESH_LOCK_NAME = "toolhub_auth_refresh";
const TAB_ID = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

let currentLocale = DEFAULT_LOCALE;
let refreshPromise = null;
let authEventHandlers = {
  onSessionInvalidated: null,
  onPasswordChangeRequired: null,
};

export function setApiClientLocale(locale) {
  currentLocale = locale || DEFAULT_LOCALE;
}

export function registerAuthEventHandlers({ onSessionInvalidated, onPasswordChangeRequired } = {}) {
  authEventHandlers = {
    onSessionInvalidated: onSessionInvalidated || null,
    onPasswordChangeRequired: onPasswordChangeRequired || null,
  };
}

/**
 * Safely opens a BroadcastChannel listener in browser environments.
 * Returns a cleanup function, or a no-op if unsupported or blocked.
 */
export function createAuthBroadcastChannel(onMessage) {
  if (typeof window === "undefined" || typeof window.BroadcastChannel === "undefined") {
    return () => {};
  }
  try {
    const channel = new window.BroadcastChannel(AUTH_CHANNEL_NAME);
    channel.onmessage = (event) => {
      const msg = event.data || {};
      if (msg.senderTabId && msg.senderTabId === TAB_ID) {
        return;
      }
      if (typeof onMessage === "function") {
        onMessage(msg);
      }
    };
    return () => {
      try {
        channel.close();
      } catch {
        // Ignore close errors.
      }
    };
  } catch {
    return () => {};
  }
}

/**
 * Broadcasts non-secret auth lifecycle notifications to other tabs.
 * Never includes access tokens, refresh tokens, or credentials.
 */
export function broadcastAuthEvent(type, metadata = {}) {
  if (typeof window === "undefined" || typeof window.BroadcastChannel === "undefined") {
    return;
  }
  try {
    const channel = new window.BroadcastChannel(AUTH_CHANNEL_NAME);
    const safePayload = { type, senderTabId: TAB_ID };
    if (metadata.code) safePayload.code = String(metadata.code);
    if (metadata.reason) safePayload.reason = String(metadata.reason);
    channel.postMessage(safePayload);
    channel.close();
  } catch {
    // Ignore BroadcastChannel errors in restricted environments.
  }
}

function isCookieAuthEndpoint(url = "") {
  return COOKIE_AUTH_PATHS.some((path) => url.includes(path));
}

async function withCrossTabRefreshLock(fn) {
  if (
    typeof navigator !== "undefined" &&
    navigator.locks &&
    typeof navigator.locks.request === "function"
  ) {
    return navigator.locks.request(AUTH_REFRESH_LOCK_NAME, fn);
  }
  return fn();
}

export const apiClient = axios.create({
  baseURL: "/api/v1",
  withCredentials: true,
  timeout: 15000,
  headers: {
    Accept: "application/json",
    "Content-Type": "application/json",
  },
});

export function performSingleFlightRefresh() {
  if (!refreshPromise) {
    const startEpoch = getAuthEpoch();

    refreshPromise = withCrossTabRefreshLock(async () => {
      if (getAuthEpoch() !== startEpoch) {
        throw {
          status: 401,
          code: "STALE_REFRESH",
          message: "Authentication state changed while refresh was pending.",
          details: {},
          isNetworkError: false,
        };
      }

      const data = await apiClient.post(
        "/auth/refresh/",
        {},
        {
          headers: { "X-Requested-With": "XMLHttpRequest" },
          _skipAuthRefresh: true,
        }
      );

      if (!data || !data.access) {
        throw {
          status: 401,
          code: "REFRESH_INVALID",
          message: "Refresh did not return an access token.",
          details: {},
          isNetworkError: false,
        };
      }

      const applied = setAccessTokenIfEpochMatches(data.access, startEpoch);
      if (!applied) {
        throw {
          status: 401,
          code: "STALE_REFRESH",
          message: "Discarded stale refresh response after auth state changed.",
          details: {},
          isNetworkError: false,
        };
      }

      return data;
    })
      .catch((err) => {
        if (err && err.code !== "STALE_REFRESH" && getAuthEpoch() === startEpoch) {
          clearAccessToken();
          if (err.code === "REFRESH_INVALID" || err.code === "ACCOUNT_INACTIVE") {
            broadcastAuthEvent("SESSION_CLEARED", { code: err.code });
            if (authEventHandlers.onSessionInvalidated) {
              authEventHandlers.onSessionInvalidated(err.code);
            }
          }
        }
        throw err;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

function hasHeaderCaseInsensitive(headers, targetName) {
  if (!headers) return false;
  if (typeof headers.has === "function") {
    return headers.has(targetName);
  }
  const lower = targetName.toLowerCase();
  return Object.keys(headers).some(
    (key) => key.toLowerCase() === lower && headers[key] !== undefined && headers[key] !== null
  );
}

async function resolveErrorForNormalization(error) {
  const data = error?.response?.data;
  if (!data || typeof data !== "object" || typeof data.text !== "function") {
    return error;
  }
  try {
    const rawText = await data.text();
    if (!rawText) return error;
    const parsed = JSON.parse(rawText);
    if (parsed && typeof parsed === "object") {
      return {
        ...error,
        response: {
          ...error.response,
          data: parsed,
        },
      };
    }
  } catch {
    // Non-JSON or malformed Blob error body: fall back safely to standard normalization.
  }
  return error;
}

apiClient.interceptors.request.use((config) => {
  config.headers = config.headers || {};
  if (!hasHeaderCaseInsensitive(config.headers, "Accept-Language")) {
    if (typeof config.headers.set === "function") {
      config.headers.set("Accept-Language", currentLocale);
    } else {
      config.headers["Accept-Language"] = currentLocale;
    }
  }

  if (isCookieAuthEndpoint(config.url)) {
    config.headers["X-Requested-With"] = "XMLHttpRequest";
  }

  const token = getAccessToken();
  if (token && !config._skipAuthHeader && !isCookieAuthEndpoint(config.url)) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response.data,
  async (error) => {
    const resolvedError = await resolveErrorForNormalization(error);
    const normalized = normalizeApiError(resolvedError);
    const originalRequest = error && error.config ? error.config : null;

    if (
      normalized.status === 401 &&
      normalized.code === "TOKEN_EXPIRED" &&
      originalRequest &&
      !originalRequest._retried &&
      !originalRequest._skipAuthRefresh
    ) {
      originalRequest._retried = true;
      try {
        const refreshed = await performSingleFlightRefresh();
        originalRequest.headers = originalRequest.headers || {};
        originalRequest.headers.Authorization = `Bearer ${refreshed.access}`;
        return apiClient(originalRequest);
      } catch (refreshError) {
        return Promise.reject(refreshError);
      }
    }

    if (
      normalized.code === "SESSION_INVALID" ||
      normalized.code === "REFRESH_INVALID" ||
      normalized.code === "ACCOUNT_INACTIVE"
    ) {
      if (!originalRequest || !originalRequest._skipAuthRefresh) {
        clearAccessToken();
        if (authEventHandlers.onSessionInvalidated) {
          authEventHandlers.onSessionInvalidated(normalized.code);
        }
      }
    } else if (normalized.code === "PASSWORD_CHANGE_REQUIRED") {
      // Preserve the valid in-memory access token so API-013 can succeed.
      if (authEventHandlers.onPasswordChangeRequired) {
        authEventHandlers.onPasswordChangeRequired();
      }
    }

    return Promise.reject(normalized);
  }
);

export default apiClient;
