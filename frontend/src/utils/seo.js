/**
 * SEO metadata helpers (canonical URLs, hreflang, Open Graph, robots noindex).
 */
export function buildPageMeta({
  title,
  description,
  locale = "ar",
  canonicalPath,
  noindex = false,
  alternates = [],
}) {
  const tags = [
    { title: title ? `${title} | ToolHub` : "ToolHub" },
    ...(description ? [{ name: "description", content: description }] : []),
    { property: "og:title", content: title ? `${title} | ToolHub` : "ToolHub" },
    ...(description ? [{ property: "og:description", content: description }] : []),
    { property: "og:locale", content: locale === "ar" ? "ar_EG" : "en_US" },
    { name: "robots", content: noindex ? "noindex, nofollow" : "index, follow" },
  ];

  if (canonicalPath) {
    tags.push({ tagName: "link", rel: "canonical", href: canonicalPath });
  }
  for (const alt of alternates) {
    tags.push({
      tagName: "link",
      rel: "alternate",
      hrefLang: alt.hrefLang,
      href: alt.href,
    });
  }
  return tags;
}

export function buildStructuredData(schemaObject) {
  return JSON.stringify(schemaObject);
}
