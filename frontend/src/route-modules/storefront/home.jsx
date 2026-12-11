import { useLocale } from "../../contexts/LocaleContext.jsx";
import { buildPageMeta } from "../../utils/seo.js";

export function meta({ params }) {
  const locale = params.lang === "en" ? "en" : "ar";
  return buildPageMeta({
    title: locale === "ar" ? "الرئيسية" : "Home",
    description:
      locale === "ar"
        ? "منصة ToolHub للأدوات الاحترافية — سيركو"
        : "ToolHub professional tools platform — Serco",
    locale,
    canonicalPath: `/${locale}/`,
    alternates: [
      { hrefLang: "ar", href: "/ar/" },
      { hrefLang: "en", href: "/en/" },
    ],
  });
}

export default function StorefrontHome() {
  const { t, locale, dir } = useLocale();

  return (
    <section className="py-4" data-testid="foundation-home" data-locale={locale} data-dir={dir}>
      <h1 className="h2 mb-2">{t("foundation.title")}</h1>
      <p className="text-muted mb-0">{t("foundation.subtitle")}</p>
    </section>
  );
}
