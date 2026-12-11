/**
 * Format UTC ISO-8601 timestamps in Africa/Cairo timezone (api-architecture.md §12.4).
 */
export function formatDateTime(isoString, { locale = "ar" } = {}) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";
  const intlLocale = locale === "ar" ? "ar-EG" : "en-GB";
  return new Intl.DateTimeFormat(intlLocale, {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}
