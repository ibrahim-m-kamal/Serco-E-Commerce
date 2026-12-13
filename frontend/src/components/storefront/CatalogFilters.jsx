
import { useState } from "react";

import { AppButton } from "../ui/AppButton.jsx";
import { AppInput } from "../ui/AppInput.jsx";
import { AppSelect } from "../ui/AppSelect.jsx";

const MIN_SEARCH_CHARS = 3;

export function CatalogFilters({
  categories = [],
  selectedCategory = "",
  searchValue = "",
  ordering = "id",
  showPriceSort = false,
  onSearchSubmit,
  onCategoryChange,
  onOrderingChange,
  onReset,
  t,
}) {
  const [prevSearchValue, setPrevSearchValue] = useState(searchValue);
  const [draftSearch, setDraftSearch] = useState(searchValue);
  const [searchError, setSearchError] = useState(null);

  if (searchValue !== prevSearchValue) {
    setPrevSearchValue(searchValue);
    setDraftSearch(searchValue);
    setSearchError(null);
  }

  const categoryOptions = [
    { value: "", label: t("catalog.allCategories") },
    ...categories.map((c) => ({ value: String(c.id), label: c.name })),
  ];

  const sortOptions = [
    { value: "id", label: t("catalog.sortDefault") },
    { value: "-created_at", label: t("catalog.sortNewest") },
    { value: "created_at", label: t("catalog.sortOldest") },
    ...(showPriceSort
      ? [
        { value: "price", label: t("catalog.sortPriceAsc") },
        { value: "-price", label: t("catalog.sortPriceDesc") },
      ]
      : []),
  ];

  const hasActiveFilters = Boolean(
    selectedCategory || searchValue || (ordering && ordering !== "id")
  );

  function handleSearchFormSubmit(e) {
    e.preventDefault();
    const trimmed = draftSearch.trim();

    if (trimmed.length > 0 && trimmed.length < MIN_SEARCH_CHARS) {
      setSearchError(t("catalog.searchMinHint"));
      return;
    }

    setSearchError(null);
    onSearchSubmit?.(trimmed);
  }

  return (
    <div className="th-card p-3 mb-4" data-testid="catalog-filters">
      <div className="row g-3 align-items-end">
        <div className="col-12 col-md-5">
          <form
            onSubmit={handleSearchFormSubmit}
            noValidate
            className="d-flex gap-2 align-items-start"
          >
            <div className="flex-grow-1">
              <AppInput
                id="catalog-search"
                type="search"
                label={t("catalog.searchBtn")}
                placeholder={t("catalog.searchPlaceholder")}
                value={draftSearch}
                onChange={(e) => {
                  setDraftSearch(e.target.value);
                  if (searchError) setSearchError(null);
                }}
                error={searchError}
              />
            </div>

            <div className="pt-4 mt-1">
              <AppButton type="submit" variant="primary">
                {t("catalog.searchBtn")}
              </AppButton>
            </div>
          </form>
        </div>

        <div className="col-12 col-sm-6 col-md-3">
          <AppSelect
            id="catalog-category"
            label={t("catalog.categoryLabel")}
            value={String(selectedCategory || "")}
            options={categoryOptions}
            onChange={(e) => onCategoryChange?.(e.target.value)}
          />
        </div>

        <div className="col-12 col-sm-6 col-md-3">
          <AppSelect
            id="catalog-sort"
            label={t("catalog.sortLabel")}
            value={ordering || "id"}
            options={sortOptions}
            onChange={(e) => onOrderingChange?.(e.target.value)}
          />
        </div>

        {hasActiveFilters && onReset && (
          <div className="col-12 col-md-1 d-grid pb-3">
            <AppButton
              type="button"
              variant="outline-secondary"
              size="sm"
              onClick={onReset}
            >
              {t("catalog.clearFilters")}
            </AppButton>
          </div>
        )}
      </div>
    </div>
  );
}
