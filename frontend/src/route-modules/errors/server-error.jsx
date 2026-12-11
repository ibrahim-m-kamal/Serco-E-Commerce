import { Link } from "react-router";

import { useLocale } from "../../contexts/LocaleContext.jsx";
import { buildPageMeta } from "../../utils/seo.js";

export function meta() {
  return buildPageMeta({ title: "500", noindex: true });
}

export default function ServerErrorRoute() {
  const { locale, t } = useLocale();
  return (
    <section className="py-5 text-center" role="alert">
      <h1 className="h3 mb-3">{t("errors.serverErrorTitle")}</h1>
      <p className="text-muted mb-4">{t("errors.serverErrorBody")}</p>
      <Link to={`/${locale}/`} className="btn btn-primary">
        {t("errors.backHome")}
      </Link>
    </section>
  );
}
