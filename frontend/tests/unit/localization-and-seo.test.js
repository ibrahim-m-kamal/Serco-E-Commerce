import {
  DEFAULT_LOCALE,
  buildLocalizedPath,
  getLocaleDir,
  isSupportedLocale,
} from "../../src/localization/localeConfig.js";
import { translate } from "../../src/localization/translations.js";
import { formatDateTime } from "../../src/utils/dates.js";
import { formatMoney } from "../../src/utils/money.js";
import { buildPageMeta } from "../../src/utils/seo.js";

describe("Localization, SEO, and formatting utilities", () => {
  it("defaults to Arabic (RTL) and supports English (LTR)", () => {
    expect(DEFAULT_LOCALE).toBe("ar");
    expect(isSupportedLocale("ar")).toBe(true);
    expect(isSupportedLocale("en")).toBe(true);
    expect(isSupportedLocale("fr")).toBe(false);
    expect(getLocaleDir("ar")).toBe("rtl");
    expect(getLocaleDir("en")).toBe("ltr");
  });

  it("switches localized paths cleanly and falls back on non-localized paths", () => {
    expect(buildLocalizedPath("/ar/products", "en")).toBe("/en/products");
    expect(buildLocalizedPath("/en/", "ar")).toBe("/ar/");
    expect(buildLocalizedPath("/unknown", "en")).toBe("/en/");
  });

  it("translates keys with English fallback", () => {
    expect(translate("ar", "brand.name")).toBe("ToolHub");
    expect(translate("en", "nav.home")).toBe("Home");
    expect(translate("ar", "missing.key")).toBe("missing.key");
  });

  it("builds canonical, hreflang, and noindex SEO metadata", () => {
    const pub = buildPageMeta({
      title: "Home",
      locale: "ar",
      canonicalPath: "/ar/",
      alternates: [{ hrefLang: "en", href: "/en/" }],
    });
    expect(pub.find((t) => t.name === "robots").content).toBe("index, follow");
    expect(pub.find((t) => t.rel === "canonical").href).toBe("/ar/");
    expect(pub.find((t) => t.hrefLang === "en").href).toBe("/en/");

    const priv = buildPageMeta({ title: "Admin", noindex: true });
    expect(priv.find((t) => t.name === "robots").content).toBe("noindex, nofollow");
  });

  it("formats EGP money and Africa/Cairo dates", () => {
    expect(formatMoney("1450.00", { currency: "EGP", locale: "en" })).toContain("1,450.00");
    expect(formatDateTime("2026-12-10T12:00:00Z", { locale: "en" })).toContain("2026");
  });
});
