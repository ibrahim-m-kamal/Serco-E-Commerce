/**
 * Server-only Axios client for public SSR data access ONLY.
 *
 * SECURITY INVARIANTS (WP-F01):
 * - Reads INTERNAL_API_BASE_URL exclusively on the Node.js server.
 * - NEVER forwards user cookies or Authorization headers.
 * - NEVER used for private customer or admin data.
 */
import axios from "axios";

import { DEFAULT_LOCALE } from "../localization/localeConfig.js";
import { normalizeApiError } from "./apiErrors.js";

export function getInternalApiBaseUrl() {
  if (typeof window !== "undefined") {
    throw new Error("serverApiClient must never be called in the browser.");
  }
  return process.env.INTERNAL_API_BASE_URL || "http://127.0.0.1:8000/api/v1";
}

export function createServerApiClient({ locale = DEFAULT_LOCALE } = {}) {
  const client = axios.create({
    adapter: "http",
    baseURL: getInternalApiBaseUrl(),
    withCredentials: false,
    timeout: 10000,
    headers: {
      Accept: "application/json",
      "Accept-Language": locale,
    },
  });

  client.interceptors.response.use(
    (response) => response.data,
    (error) => Promise.reject(normalizeApiError(error))
  );

  return client;
}
