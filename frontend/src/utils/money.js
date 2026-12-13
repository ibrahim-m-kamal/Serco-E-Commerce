/**
 * Format backend decimal money strings using Intl.NumberFormat (AD-20, api-architecture.md §12.4).
 */
export function formatMoney(amount, { currency = "USD", locale = "ar" } = {}) {
  if (amount === null || amount === undefined || amount === "") {
    return "";
  }
  const numeric = typeof amount === "string" ? Number(amount) : amount;
  if (typeof numeric !== "number" || !Number.isFinite(numeric)) {
    return "";
  }
  const intlLocale = locale === "ar" ? "ar" : "en-US";
  return new Intl.NumberFormat(intlLocale, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numeric);
}
