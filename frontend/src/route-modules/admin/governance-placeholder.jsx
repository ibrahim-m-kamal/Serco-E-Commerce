import { useLocale } from "../../contexts/LocaleContext.jsx";

export default function AdminGovernancePlaceholderRoute() {
  const { t } = useLocale();

  return (
    <section className="th-card" data-testid="admin-governance-placeholder">
      <h1 className="h4 mb-2">{t("admin.governancePlaceholder.title")}</h1>
      <p className="text-muted mb-0">{t("admin.governancePlaceholder.body")}</p>
    </section>
  );
}
