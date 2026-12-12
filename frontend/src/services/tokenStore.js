/**
 * In-memory-only JWT access token store with monotonic auth epoch (WP-F02).
 *
 * SECURITY INVARIANT:
 * - Never persists access tokens in localStorage, sessionStorage, or cookies.
 * - Always returns null on the Node.js SSR server.
 * - Tracks a monotonic authEpoch so stale in-flight refresh responses can never
 *   overwrite a newer login or restore an invalidated/logged-out session.
 */
let inMemoryAccessToken = null;
let authEpoch = 0;

export function getAuthEpoch() {
  return authEpoch;
}

export function getAccessToken() {
  if (typeof window === "undefined") {
    return null;
  }
  return inMemoryAccessToken;
}

export function setAccessToken(token) {
  if (typeof window === "undefined") {
    return;
  }
  authEpoch += 1;
  inMemoryAccessToken = token || null;
}

export function setAccessTokenIfEpochMatches(token, expectedEpoch) {
  if (typeof window === "undefined") {
    return false;
  }
  if (expectedEpoch !== authEpoch) {
    return false;
  }
  authEpoch += 1;
  inMemoryAccessToken = token || null;
  return true;
}

export function clearAccessToken() {
  authEpoch += 1;
  inMemoryAccessToken = null;
}
