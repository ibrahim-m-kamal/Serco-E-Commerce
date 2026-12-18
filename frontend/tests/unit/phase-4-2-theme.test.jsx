import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ThemeSwitcher } from "../../src/components/common/ThemeSwitcher.jsx";
import { LocaleProvider, useLocale } from "../../src/contexts/LocaleContext.jsx";
import { THEME_STORAGE_KEY, ThemeProvider, useTheme } from "../../src/contexts/ThemeContext.jsx";

function createMockMatchMedia(initialDark = false) {
  let matches = initialDark;
  const listeners = new Set();
  const mql = {
    get matches() {
      return matches;
    },
    media: "(prefers-color-scheme: dark)",
    addEventListener: (_event, cb) => listeners.add(cb),
    removeEventListener: (_event, cb) => listeners.delete(cb),
  };
  return {
    mockFn: vi.fn(() => mql),
    setDark(nextDark) {
      matches = nextDark;
      listeners.forEach((cb) => cb({ matches: nextDark }));
    },
  };
}

function ThemeProbe() {
  const { preference, resolvedTheme } = useTheme();
  return (
    <div data-testid="theme-probe">
      {preference}:{resolvedTheme}
    </div>
  );
}

describe("Phase 4.2 Extension: Light / Dark / System Theme Architecture", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-bs-theme");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("defaults to system, resolves OS dark/light preference, and reacts to OS changes", () => {
    const mm = createMockMatchMedia(true);
    window.matchMedia = mm.mockFn;

    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>
    );

    expect(screen.getByTestId("theme-probe")).toHaveTextContent("system:dark");
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(document.documentElement).toHaveAttribute("data-bs-theme", "dark");

    act(() => mm.setDark(false));
    expect(screen.getByTestId("theme-probe")).toHaveTextContent("system:light");
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
  });

  it("restores saved light/dark preferences, falls back on invalid value, and ignores OS changes when explicit", () => {
    const mm = createMockMatchMedia(true);
    window.matchMedia = mm.mockFn;

    window.localStorage.setItem(THEME_STORAGE_KEY, "invalid-value");
    const { unmount } = render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>
    );
    expect(screen.getByTestId("theme-probe")).toHaveTextContent("system:dark");
    unmount();

    window.localStorage.setItem(THEME_STORAGE_KEY, "light");
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>
    );
    expect(screen.getByTestId("theme-probe")).toHaveTextContent("light:light");

    // OS dark change must NOT override explicit light preference
    act(() => mm.setDark(true));
    expect(screen.getByTestId("theme-probe")).toHaveTextContent("light:light");
  });

  function ConnectedThemeSwitcher() {
    const { t } = useLocale();
    const { preference, setPreference } = useTheme();
    return (
      <ThemeSwitcher
        preference={preference}
        onChange={setPreference}
        labels={{
          group: t("theme.label"),
          light: t("theme.light"),
          dark: t("theme.dark"),
          system: t("theme.system"),
        }}
      />
    );
  }

  it("ThemeSwitcher updates preference, persists to localStorage, syncs across tabs, and renders Arabic RTL", async () => {
    const user = userEvent.setup();
    const mm = createMockMatchMedia(false);
    window.matchMedia = mm.mockFn;

    render(
      <ThemeProvider>
        <LocaleProvider locale="ar">
          <ConnectedThemeSwitcher />
          <ThemeProbe />
        </LocaleProvider>
      </ThemeProvider>
    );

    expect(screen.getByRole("group", { name: "مظهر العرض" })).toBeInTheDocument();
    expect(screen.getByTestId("theme-switcher-light")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("theme-switcher-system")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("theme-switcher-dark"));
    expect(screen.getByTestId("theme-probe")).toHaveTextContent("dark:dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(screen.getByTestId("theme-switcher-dark")).toHaveAttribute("aria-pressed", "true");

    // Cross-tab storage event sync
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: THEME_STORAGE_KEY, newValue: "light" })
      );
    });
    expect(screen.getByTestId("theme-probe")).toHaveTextContent("light:light");
  });

  it("handles unavailable localStorage without crashing", () => {
    const mm = createMockMatchMedia(false);
    window.matchMedia = mm.mockFn;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });

    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>
    );
    expect(screen.getByTestId("theme-probe")).toHaveTextContent("system:light");
  });
});
