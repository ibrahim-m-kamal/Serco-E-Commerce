export const SUPPORTED_LOCALES = ["ar", "en"];
export const DEFAULT_LOCALE = "ar";
export const LOCALE_STORAGE_KEY = "toolhub_guest_locale";

export const LOCALE_META = {
  ar: { code: "ar", dir: "rtl", label: "العربية", htmlLang: "ar" },
  en: { code: "en", dir: "ltr", label: "English", htmlLang: "en" },
};

export function isSupportedLocale(locale) {
  return SUPPORTED_LOCALES.includes(locale);
}

export function getLocaleDir(locale) {
  return LOCALE_META[locale]?.dir || "rtl";
}

export function buildLocalizedPath(pathname, targetLocale) {
  if (!isSupportedLocale(targetLocale)) {
    return `/${DEFAULT_LOCALE}/`;
  }
  const clean = pathname || "/";
  const match = clean.match(/^\/(ar|en)(\/.*)?$/);
  if (!match) {
    return `/${targetLocale}/`;
  }
  const rest = match[2] || "/";
  return `/${targetLocale}${rest}`;
}
