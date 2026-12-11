/**
 * LocaleContext (WP-F01): URL-driven Arabic (RTL) / English (LTR) localization.
 *
 * - URL parameter (:lang) is the primary source of truth.
 * - Updates document.documentElement.lang and document.documentElement.dir.
 * - Persists guest preference in localStorage safely.
 * - Syncs Accept-Language header on apiClient.
 */
import { createContext, useCallback, useContext, useEffect, useMemo } from "react";

import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  buildLocalizedPath,
  getLocaleDir,
  isSupportedLocale,
} from "../localization/localeConfig.js";
import { translate } from "../localization/translations.js";
import { setApiClientLocale } from "../services/apiClient.js";

const LocaleContext = createContext(null);

export function LocaleProvider({ locale = DEFAULT_LOCALE, onNavigateLocale, children }) {
  const activeLocale = isSupportedLocale(locale) ? locale : DEFAULT_LOCALE;
  const dir = getLocaleDir(activeLocale);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = activeLocale;
      document.documentElement.dir = dir;
    }
    setApiClientLocale(activeLocale);
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(LOCALE_STORAGE_KEY, activeLocale);
      }
    } catch {
      // Ignore storage errors in restricted browsing modes.
    }
  }, [activeLocale, dir]);

  const t = useCallback((key) => translate(activeLocale, key), [activeLocale]);

  const switchLocale = useCallback(
    (targetLocale, currentPathname = "/") => {
      if (!isSupportedLocale(targetLocale)) return;
      const targetPath = buildLocalizedPath(currentPathname, targetLocale);
      if (onNavigateLocale) {
        onNavigateLocale(targetPath, targetLocale);
      }
    },
    [onNavigateLocale]
  );

  const value = useMemo(
    () => ({
      locale: activeLocale,
      dir,
      isRtl: dir === "rtl",
      t,
      switchLocale,
      otherLocale: activeLocale === "ar" ? "en" : "ar",
    }),
    [activeLocale, dir, t, switchLocale]
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
  const ctx = useContext(LocaleContext);
  if (!ctx) {
    throw new Error("useLocale must be used within LocaleProvider.");
  }
  return ctx;
}
