/**
 * Centralized product media URL resolution utility (WP-F03-1).
 *
 * - Normalizes internal localhost/127.0.0.1 `/media/...` URLs (produced by Django's
 *   `request.build_absolute_uri()` during SSR) to same-origin relative `/media/...`
 *   so SSR HTML never leaks internal backend origins.
 * - Preserves valid external `http://` and `https://` URLs.
 * - Resolves bare relative storage paths (e.g. `products/img.jpg`) under `/media/`.
 * - Safely returns `null` for missing, empty, malformed, traversal, or unsafe-scheme values.
 */

const MEDIA_PREFIX = "/media/";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export function resolveMediaUrl(rawUrl) {
  if (typeof rawUrl !== "string") {
    return null;
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  // Reject protocol-relative URLs (e.g. //evil.example/x.jpg) and path traversal.
  if (trimmed.startsWith("//") || trimmed.includes("..")) {
    return null;
  }

  // Handle explicit schemes safely.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }

    if (LOCAL_HOSTS.has(parsed.hostname) && parsed.pathname.startsWith(MEDIA_PREFIX)) {
      return `${parsed.pathname}${parsed.search}`;
    }

    return parsed.toString();
  }

  // Already a root-relative path.
  if (trimmed.startsWith("/")) {
    return trimmed;
  }

  // Bare relative storage path (e.g. "products/hazet-900.jpg").
  return `${MEDIA_PREFIX}${trimmed.replace(/^\/+/, "")}`;
}
