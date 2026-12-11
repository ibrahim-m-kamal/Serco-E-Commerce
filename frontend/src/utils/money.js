/**
 * Format backend decimal money strings using Intl.NumberFormat (AD-20, api-architecture.md §12.4).
 */
export function formatMoney(amount, { currency = "EGP", locale = "ar" } = {}) {
  const numeric = typeof amount === "string" ? Number(amount) : amount;
  if (Number.isNaN(numeric) || numeric === null || numeric === undefined) {
    return "";
  }
  const intlLocale = locale === "ar" ? "ar-EG" : "en-EG";
  return new Intl.NumberFormat(intlLocale, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numeric);
}
