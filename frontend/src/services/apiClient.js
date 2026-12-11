/**
 * Single shared browser Axios instance (api-architecture.md §12.5).
 *
 * - Base URL is always relative `/api/v1` (same-origin reverse proxy / Vite dev proxy).
 * - Never exposes INTERNAL_API_BASE_URL to the browser.
 * - Never persists access or refresh tokens in localStorage/sessionStorage.
 * - Authentication refresh queues belong to WP-F02 (not implemented here).
 */
import axios from "axios";

import { DEFAULT_LOCALE } from "../localization/localeConfig.js";
import { normalizeApiError } from "./apiErrors.js";

let currentLocale = DEFAULT_LOCALE;

export function setApiClientLocale(locale) {
  currentLocale = locale || DEFAULT_LOCALE;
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

apiClient.interceptors.request.use((config) => {
  config.headers = config.headers || {};
  config.headers["Accept-Language"] = currentLocale;
  return config;
});

apiClient.interceptors.response.use(
  (response) => response.data,
  (error) => Promise.reject(normalizeApiError(error))
);

export default apiClient;
