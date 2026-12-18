import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

export const THEME_STORAGE_KEY = "toolhub.theme";
export const ALLOWED_THEME_PREFERENCES = Object.freeze(["light", "dark", "system"]);

const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";

export function normalizeThemePreference(raw) {
  return ALLOWED_THEME_PREFERENCES.includes(raw) ? raw : "system";
}

export function readStoredThemePreference() {
  if (typeof window === "undefined") return "system";
  try {
    return normalizeThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

export function writeStoredThemePreference(pref) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, normalizeThemePreference(pref));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function getSystemTheme() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "light";
  }
  try {
    return window.matchMedia(DARK_MEDIA_QUERY).matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function resolveTheme(preference, systemTheme = getSystemTheme()) {
  if (preference === "light" || preference === "dark") {
    return preference;
  }
  return systemTheme === "dark" ? "dark" : "light";
}

function applyThemeToDocument(resolvedTheme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-theme", resolvedTheme);
  root.setAttribute("data-bs-theme", resolvedTheme);
  root.style.colorScheme = resolvedTheme;
}

const ThemeContext = createContext({
  preference: "system",
  resolvedTheme: "light",
  setPreference: () => {},
});

export function ThemeProvider({ children }) {
  const [preference, setPreferenceState] = useState(() => readStoredThemePreference());
  const [systemTheme, setSystemTheme] = useState(() => getSystemTheme());

  const resolvedTheme = resolveTheme(preference, systemTheme);

  const setPreference = useCallback((nextPref) => {
    const normalized = normalizeThemePreference(nextPref);
    setPreferenceState(normalized);
    writeStoredThemePreference(normalized);
  }, []);

  useEffect(() => {
    applyThemeToDocument(resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }
    const mql = window.matchMedia(DARK_MEDIA_QUERY);
    const handleChange = (e) => {
      setSystemTheme(e.matches ? "dark" : "light");
    };
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", handleChange);
      return () => mql.removeEventListener("change", handleChange);
    }
    return undefined;
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleStorage = (e) => {
      if (e.key === THEME_STORAGE_KEY) {
        setPreferenceState(normalizeThemePreference(e.newValue));
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const value = useMemo(
    () => ({ preference, resolvedTheme, setPreference }),
    [preference, resolvedTheme, setPreference]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
