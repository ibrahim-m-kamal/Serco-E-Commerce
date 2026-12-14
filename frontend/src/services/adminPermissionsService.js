/**
 * Admin Accounts & Permissions Governance API service (WP-F08 R4, API-079..080).
 *
 * Backend contracts (verified against backend/apps/accounts/admin_views.py & admin_services.py):
 * - API-079: GET /api/v1/admin/accounts/{account_id}/permissions/
 *            Returns { baseline, allow, deny, effective } + strong quoted ETag header.
 * - API-080: PUT /api/v1/admin/accounts/{account_id}/permissions/
 *            Requires `If-Match: "<etag>"` header and body { permissions: [{ code, effect }] }.
 *            Returns updated { baseline, allow, deny, effective } + new strong ETag header.
 *            Stale ETag returns HTTP 409 with error.code === "ACCOUNT_STATE_CONFLICT".
 *
 * Architecture:
 * - Reuses the single shared authenticated `apiClient` without modifying global defaults
 *   or interceptors.
 * - Captures the ETag response header request-locally via Axios `transformResponse` before
 *   the shared response interceptor unwraps `response.data`.
 * - Never retries a stale PUT automatically; on 409 ACCOUNT_STATE_CONFLICT, refetches the
 *   latest permission matrix + ETag and requires explicit user review and resubmission.
 */
import apiClient from "./apiClient.js";

const STRONG_ETAG_RE = /^"[^"\r\n]+"$/;
const ALLOWED_PERMISSION_EFFECTS = new Set(["ALLOW", "DENY"]);

export const adminPermissionsQueryKeys = {
  all: ["admin", "accounts", "permissions"],
  byAccount: (accountId) => ["admin", "accounts", "permissions", Number(accountId)],
};

function normalizeAccountId(accountId) {
  const parsed = Number(accountId);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error("Admin account ID must be a positive integer.");
  }
  return parsed;
}

/**
 * Validates that an ETag is a non-empty strong quoted ETag (e.g. `"abc123..."`).
 * Weak ETags (`W/"..."`), unquoted strings, and empty values are rejected.
 */
export function isValidStrongEtag(etag) {
  return typeof etag === "string" && STRONG_ETAG_RE.test(etag.trim());
}

/**
 * Returns true if the normalized API error represents a stale ETag concurrency conflict
 * on API-080 (`409 ACCOUNT_STATE_CONFLICT`).
 */
export function isPermissionConcurrencyConflict(error) {
  return Boolean(error && error.status === 409 && error.code === "ACCOUNT_STATE_CONFLICT");
}

function readEtagHeader(headers) {
  if (!headers) return null;
  if (typeof headers.get === "function") {
    const val = headers.get("etag") ?? headers.get("ETag");
    return typeof val === "string" ? val.trim() : null;
  }
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === "etag") {
      const val = headers[key];
      return typeof val === "string" ? val.trim() : null;
    }
  }
  return null;
}

/**
 * Builds a request-local `transformResponse` array that preserves Axios's default JSON
 * transformation and captures the `ETag` header into a request-scoped callback before
 * `apiClient`'s response interceptor unwraps `response.data`.
 */
function buildEtagCapturingTransforms(onEtagCaptured) {
  const baseTransforms = apiClient.defaults.transformResponse;
  const normalizedBase = Array.isArray(baseTransforms)
    ? [...baseTransforms]
    : typeof baseTransforms === "function"
      ? [baseTransforms]
      : [];

  return [
    ...normalizedBase,
    function captureEtagTransform(data, headers) {
      const rawEtag = readEtagHeader(headers);
      if (typeof onEtagCaptured === "function") {
        onEtagCaptured(rawEtag);
      }
      return data;
    },
  ];
}

function normalizePermissionEntries(permissions) {
  if (!Array.isArray(permissions)) {
    throw new Error("permissions must be an array of { code, effect } entries.");
  }
  return permissions.map((entry) => {
    const code = typeof entry?.code === "string" ? entry.code.trim() : "";
    const effect = typeof entry?.effect === "string" ? entry.effect.trim().toUpperCase() : "";
    if (!code) {
      throw new Error("Each permission entry must include a non-empty code.");
    }
    if (!ALLOWED_PERMISSION_EFFECTS.has(effect)) {
      throw new Error(`Invalid permission effect "${entry?.effect}". Expected ALLOW or DENY.`);
    }
    return { code, effect };
  });
}

function createClientPreconditionError(code, message) {
  return {
    status: 0,
    code,
    message,
    details: {},
    isNetworkError: false,
  };
}

/**
 * API-079: Fetch an Admin account's permission matrix along with its strong ETag.
 *
 * Returns `{ accountId, permissions, etag, hasValidEtag }`.
 * If the response omits or returns a malformed/weak ETag, `etag` is `null` and
 * `hasValidEtag` is `false` so callers can block unsafe updates.
 */
export async function fetchAdminPermissions(accountId, { signal } = {}) {
  const id = normalizeAccountId(accountId);
  let capturedEtag = null;

  const data = await apiClient.get(`/admin/accounts/${id}/permissions/`, {
    signal,
    transformResponse: buildEtagCapturingTransforms((rawEtag) => {
      capturedEtag = rawEtag;
    }),
  });

  const validEtag = isValidStrongEtag(capturedEtag) ? capturedEtag.trim() : null;

  return {
    accountId: id,
    permissions: data,
    etag: validEtag,
    hasValidEtag: validEtag !== null,
  };
}

/**
 * API-080: Replace an Admin account's custom permissions using `If-Match`.
 *
 * - Refuses to send a PUT if `etag` is missing or not a valid strong quoted ETag.
 * - Refuses to send a PUT if `expectedAccountId` is provided and does not match `accountId`.
 * - After a successful PUT, returns the new authoritative ETag from the response header,
 *   or refetches API-079 if the PUT response did not include a valid strong ETag.
 */
export async function replaceAdminPermissions(
  accountId,
  { permissions, etag, expectedAccountId = null, signal } = {}
) {
  const id = normalizeAccountId(accountId);

  if (expectedAccountId !== null && expectedAccountId !== undefined) {
    const expectedId = normalizeAccountId(expectedAccountId);
    if (expectedId !== id) {
      throw createClientPreconditionError(
        "ETAG_ACCOUNT_MISMATCH",
        "The captured ETag belongs to a different admin account. Reload permissions before saving."
      );
    }
  }

  if (!isValidStrongEtag(etag)) {
    throw createClientPreconditionError(
      "ETAG_REQUIRED",
      "A valid strong ETag is required before updating permissions. Reload the latest permissions first."
    );
  }

  const normalizedPermissions = normalizePermissionEntries(permissions);
  let capturedEtag = null;

  const data = await apiClient.put(
    `/admin/accounts/${id}/permissions/`,
    { permissions: normalizedPermissions },
    {
      signal,
      headers: {
        "If-Match": etag.trim(),
      },
      transformResponse: buildEtagCapturingTransforms((rawEtag) => {
        capturedEtag = rawEtag;
      }),
    }
  );

  if (isValidStrongEtag(capturedEtag)) {
    return {
      accountId: id,
      permissions: data,
      etag: capturedEtag.trim(),
      hasValidEtag: true,
      refetched: false,
    };
  }

  const refreshed = await fetchAdminPermissions(id, { signal });
  return {
    ...refreshed,
    refetched: true,
  };
}

/**
 * Submits an API-080 permission update with explicit concurrency-conflict handling.
 *
 * - Never automatically retries a stale PUT.
 * - On `409 ACCOUNT_STATE_CONFLICT`, refetches the latest permission matrix + ETag and
 *   returns `{ status: "conflict", conflict: true, requiresExplicitResubmission: true, error, latest }`
 *   (or `status: "conflict_refresh_failed"` if the refetch fails) so the UI can display
 *   the latest state and require an explicit new decision from the Admin.
 * - Re-throws all non-conflict errors (400, 403, 404, network errors) unchanged.
 */
export async function submitAdminPermissionsWithConcurrencyHandling(
  accountId,
  { permissions, etag, expectedAccountId = null, signal } = {}
) {
  const id = normalizeAccountId(accountId);

  try {
    const updated = await replaceAdminPermissions(id, {
      permissions,
      etag,
      expectedAccountId,
      signal,
    });
    return {
      status: "saved",
      conflict: false,
      requiresExplicitResubmission: false,
      result: updated,
    };
  } catch (error) {
    if (!isPermissionConcurrencyConflict(error)) {
      throw error;
    }

    try {
      const latest = await fetchAdminPermissions(id, { signal });
      return {
        status: "conflict",
        conflict: true,
        requiresExplicitResubmission: true,
        error,
        latest,
      };
    } catch (refreshError) {
      return {
        status: "conflict_refresh_failed",
        conflict: true,
        requiresExplicitResubmission: true,
        error,
        refreshError,
        latest: null,
      };
    }
  }
}

export async function invalidateAdminPermissionsCache(queryClient, accountId) {
  if (!queryClient) return;
  const tasks = [queryClient.invalidateQueries({ queryKey: adminPermissionsQueryKeys.all })];
  if (accountId !== undefined && accountId !== null) {
    tasks.push(
      queryClient.invalidateQueries({ queryKey: adminPermissionsQueryKeys.byAccount(accountId) })
    );
  }
  await Promise.all(tasks);
}
