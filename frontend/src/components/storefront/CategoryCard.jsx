import { Link } from "react-router";

export function CategoryCard({ category, locale = "ar", active = false }) {
  if (!category) return null;

  const href = `/${locale}/products?category=${encodeURIComponent(String(category.id))}`;

  return (
    <Link
      to={href}
      className={`th-card d-block h-100 text-decoration-none p-3 ${
        active ? "border-primary border-2" : ""
      }`}
      aria-current={active ? "page" : undefined}
      data-testid="category-card"
    >
      <h3 className="h6 text-dark mb-1 text-break">{category.name}</h3>
      {category.description && (
        <p className="small text-muted mb-0 text-break">{category.description}</p>
      )}
    </Link>
  );
}
