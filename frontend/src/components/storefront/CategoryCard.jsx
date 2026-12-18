import { FiArrowRight } from "react-icons/fi";
import { Link } from "react-router";

export function CategoryCard({ category, locale = "ar", active = false }) {
  if (!category) return null;

  const href = `/${locale}/products?category=${encodeURIComponent(String(category.id))}`;

  return (
    <Link
      to={href}
      className={`th-category-card d-flex flex-column justify-content-between h-100 text-decoration-none ${
        active ? "th-category-card--active" : ""
      }`}
      aria-current={active ? "page" : undefined}
      data-testid="category-card"
    >
      <div>
        <h3 className="th-category-card__title text-break">{category.name}</h3>
        {category.description && (
          <p className="th-category-card__desc text-break mb-0">{category.description}</p>
        )}
      </div>
      <span className="th-category-card__arrow" aria-hidden="true">
        <FiArrowRight size={15} />
      </span>
    </Link>
  );
}
