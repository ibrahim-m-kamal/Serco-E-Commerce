import { AppButton } from "../ui/AppButton.jsx";

export function CursorPagination({
  hasPrevious = false,
  hasNext = false,
  onPrevious,
  onNext,
  disabled = false,
  ariaLabel = "Catalog pagination",
  t,
}) {
  if (!hasPrevious && !hasNext) {
    return null;
  }

  return (
    <nav
      aria-label={ariaLabel}
      className="d-flex justify-content-between align-items-center mt-4"
      data-testid="cursor-pagination"
    >
      <AppButton
        type="button"
        variant="outline-secondary"
        disabled={disabled || !hasPrevious}
        onClick={onPrevious}
      >
        {t("catalog.previousPage")}
      </AppButton>
      <AppButton
        type="button"
        variant="outline-secondary"
        disabled={disabled || !hasNext}
        onClick={onNext}
      >
        {t("catalog.nextPage")}
      </AppButton>
    </nav>
  );
}
