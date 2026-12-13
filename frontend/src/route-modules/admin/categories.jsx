import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "react-bootstrap";
import { useSearchParams } from "react-router";
import { toast } from "react-toastify";

import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { AppModal } from "../../components/feedback/AppModal.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppCheckbox } from "../../components/ui/AppChecks.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { AppTextarea } from "../../components/ui/AppTextarea.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminCatalogQueryKeys,
  createCategory,
  fetchAdminCategories,
  fetchCategoryBilingual,
  updateCategory,
} from "../../services/adminCatalogService.js";
import { buildPageMeta } from "../../utils/seo.js";

export function meta({ params }) {
  return buildPageMeta({ title: "Admin Categories", locale: params.lang || "ar", noindex: true });
}

function resolveIsActive(raw) {
  if (raw === "true") return true;
  if (raw === "false") return false;
  return null;
}

function resolvePage(raw) {
  if (!raw || !/^[1-9]\d*$/.test(raw)) return 1;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : 1;
}

export default function AdminCategoriesRoute() {
  const { locale, t } = useLocale();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const isActive = resolveIsActive(searchParams.get("is_active"));
  const page = resolvePage(searchParams.get("page"));

  // Modal state: mode = null | "create" | "edit"
  const [modalMode, setModalMode] = useState(null);
  const [editingCategoryId, setEditingCategoryId] = useState(null);
  const [formOverrides, setFormOverrides] = useState({});
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const listQuery = useQuery({
    queryKey: adminCatalogQueryKeys.categoryList({ isActive, page, lang: locale }),
    queryFn: () => fetchAdminCategories({ isActive, page, lang: locale }),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  // Decision 4: Fetch Arabic (?lang=ar) and English (?lang=en) in parallel when editing
  const bilingualQuery = useQuery({
    queryKey: adminCatalogQueryKeys.categoryBilingual(editingCategoryId),
    queryFn: () => fetchCategoryBilingual(editingCategoryId),
    enabled: modalMode === "edit" && Boolean(editingCategoryId),
    retry: false,
  });

  const serverDefaults =
    modalMode === "edit" && bilingualQuery.data
      ? {
          isActive: Boolean(bilingualQuery.data.is_active),
          nameAr: bilingualQuery.data.ar?.name || "",
          descriptionAr: bilingualQuery.data.ar?.description || "",
          nameEn: bilingualQuery.data.en?.name || "",
          descriptionEn: bilingualQuery.data.en?.description || "",
        }
      : {
          isActive: true,
          nameAr: "",
          descriptionAr: "",
          nameEn: "",
          descriptionEn: "",
        };

  const nameAr = formOverrides.nameAr ?? serverDefaults.nameAr;
  const descriptionAr = formOverrides.descriptionAr ?? serverDefaults.descriptionAr;
  const nameEn = formOverrides.nameEn ?? serverDefaults.nameEn;
  const descriptionEn = formOverrides.descriptionEn ?? serverDefaults.descriptionEn;
  const formActive = formOverrides.isActive ?? serverDefaults.isActive;

  function patchForm(patch) {
    setFormOverrides((prev) => ({ ...prev, ...patch }));
  }

  const createMutation = useMutation({
    mutationFn: (payload) => createCategory(payload),
    onSuccess: async () => {
      setModalMode(null);
      toast.success(t("admin.categories.createdSuccess"));
      await queryClient.invalidateQueries({ queryKey: adminCatalogQueryKeys.categories() });
    },
    onError: (err) => {
      setFormError(err?.message || t("common.errorGeneric"));
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }) => updateCategory(id, payload),
    onSuccess: async () => {
      setModalMode(null);
      setEditingCategoryId(null);
      toast.success(t("admin.categories.updatedSuccess"));
      await queryClient.invalidateQueries({ queryKey: adminCatalogQueryKeys.categories() });
    },
    onError: (err) => {
      const msg =
        err?.code === "CATEGORY_IN_USE"
          ? err?.message || t("admin.categories.inUseError")
          : err?.message || t("common.errorGeneric");
      setFormError(msg);
    },
  });

  function updateParams({ nextIsActive = isActive, nextPage = 1 }) {
    const params = new URLSearchParams();
    if (nextIsActive === true || nextIsActive === false) {
      params.set("is_active", String(nextIsActive));
    }
    if (nextPage > 1) params.set("page", String(nextPage));
    setSearchParams(params);
  }

  function openCreateModal() {
    setEditingCategoryId(null);
    setFormOverrides({});
    setFieldErrors({});
    setFormError(null);
    setModalMode("create");
  }

  function openEditModal(category) {
    setEditingCategoryId(category.id);
    setFormOverrides({});
    setFieldErrors({});
    setFormError(null);
    setModalMode("edit");
  }

  function closeModal() {
    if (createMutation.isPending || updateMutation.isPending) return;
    setModalMode(null);
    setEditingCategoryId(null);
    setFormOverrides({});
    setFormError(null);
    setFieldErrors({});
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    if (createMutation.isPending || updateMutation.isPending) return;
    setFormError(null);

    const errs = {};
    if (modalMode === "create" && !nameAr.trim()) {
      errs.name_ar = t("admin.categories.validationArabicNameRequired");
    }
    if (modalMode === "edit" && !nameAr.trim() && !nameEn.trim()) {
      errs.name_ar = t("admin.categories.validationArabicNameRequired");
    }
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    const translations = [];
    if (nameAr.trim()) {
      translations.push({
        language_code: "ar",
        name: nameAr.trim(),
        description: descriptionAr.trim() || null,
      });
    }
    if (nameEn.trim()) {
      translations.push({
        language_code: "en",
        name: nameEn.trim(),
        description: descriptionEn.trim() || null,
      });
    }

    if (modalMode === "create") {
      createMutation.mutate({ translations, is_active: formActive });
    } else if (modalMode === "edit" && editingCategoryId) {
      updateMutation.mutate({
        id: editingCategoryId,
        payload: { translations, is_active: formActive },
      });
    }
  }

  const statusOptions = [
    { value: "", label: t("admin.categories.allStatuses") },
    { value: "true", label: t("admin.categories.activeOnly") },
    { value: "false", label: t("admin.categories.inactiveOnly") },
  ];

  const data = listQuery.data;
  const results = data?.results || [];
  const hasPrevious = Boolean(data?.previous) && page > 1;
  const hasNext = Boolean(data?.next);
  const isSubmitting = createMutation.isPending || updateMutation.isPending;
  const hasPartialFailure = Boolean(
    modalMode === "edit" &&
    bilingualQuery.data &&
    (bilingualQuery.data.partialErrors?.ar || bilingualQuery.data.partialErrors?.en)
  );

  return (
    <section data-testid="admin-categories-page">
      <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 mb-4">
        <h1 className="h2 mb-0">{t("admin.categories.title")}</h1>
        <div className="d-flex flex-wrap align-items-end gap-3">
          <div style={{ minWidth: "180px" }}>
            <AppSelect
              id="admin-categories-status"
              label={t("admin.categories.statusFilter")}
              value={isActive === null ? "" : String(isActive)}
              onChange={(e) =>
                updateParams({ nextIsActive: resolveIsActive(e.target.value), nextPage: 1 })
              }
              options={statusOptions}
              disabled={listQuery.isFetching}
            />
          </div>
          <div className="mb-3">
            <AppButton
              type="button"
              variant="primary"
              onClick={openCreateModal}
              data-testid="admin-new-category-button"
            >
              {t("admin.categories.newCategoryBtn")}
            </AppButton>
          </div>
        </div>
      </div>

      {listQuery.isLoading ? (
        <div data-testid="admin-categories-loading">
          <TableSkeleton rows={5} />
        </div>
      ) : listQuery.isError ? (
        <div data-testid="admin-categories-error">
          <ErrorState
            title={
              listQuery.error?.status === 403
                ? t("admin.permissionDeniedTitle")
                : t("admin.categories.loadError")
            }
            message={
              listQuery.error?.status === 403
                ? listQuery.error?.message || t("admin.permissionDeniedBody")
                : listQuery.error?.message || t("common.errorGeneric")
            }
            retryLabel={t("common.retry")}
            onRetry={listQuery.error?.status === 403 ? undefined : () => listQuery.refetch()}
          />
        </div>
      ) : results.length === 0 ? (
        <div data-testid="admin-categories-empty">
          <EmptyState
            title={t("admin.categories.emptyTitle")}
            description={t("admin.categories.emptyBody")}
          />
        </div>
      ) : (
        <>
          <div className="th-card p-0 overflow-hidden">
            <div className="table-responsive">
              <table
                className="table table-hover align-middle mb-0"
                data-testid="admin-categories-table"
              >
                <thead className="table-light">
                  <tr>
                    <th scope="col">{t("admin.categories.idCol")}</th>
                    <th scope="col">{t("admin.categories.nameCol")}</th>
                    <th scope="col">{t("admin.categories.descriptionCol")}</th>
                    <th scope="col">{t("admin.categories.statusCol")}</th>
                    <th scope="col" className="text-end">
                      {t("admin.categories.actionsCol")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((cat) => (
                    <tr key={cat.id} data-testid={`admin-category-row-${cat.id}`}>
                      <td className="text-muted">#{cat.id}</td>
                      <td className="fw-semibold">{cat.name}</td>
                      <td className="text-muted small">{cat.description || "—"}</td>
                      <td>
                        <StatusBadge
                          status={cat.is_active ? "ACTIVE" : "DEACTIVATED"}
                          label={
                            cat.is_active
                              ? t("admin.categories.activeOnly")
                              : t("admin.categories.inactiveOnly")
                          }
                        />
                      </td>
                      <td className="text-end">
                        <AppButton
                          type="button"
                          variant="outline-primary"
                          size="sm"
                          onClick={() => openEditModal(cat)}
                          data-testid={`admin-edit-category-${cat.id}`}
                        >
                          {t("admin.categories.editBtn")}
                        </AppButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {(hasPrevious || hasNext) && (
            <nav
              aria-label={t("admin.categories.paginationLabel")}
              className="d-flex justify-content-between align-items-center mt-4"
              data-testid="admin-categories-pagination"
            >
              <AppButton
                type="button"
                variant="outline-secondary"
                disabled={listQuery.isFetching || !hasPrevious}
                onClick={() => updateParams({ nextPage: Math.max(1, page - 1) })}
              >
                {t("catalog.previousPage")}
              </AppButton>
              <span className="small text-muted">
                {t("admin.categories.pageLabel")} {page}
              </span>
              <AppButton
                type="button"
                variant="outline-secondary"
                disabled={listQuery.isFetching || !hasNext}
                onClick={() => updateParams({ nextPage: page + 1 })}
              >
                {t("catalog.nextPage")}
              </AppButton>
            </nav>
          )}
        </>
      )}

      <AppModal
        show={Boolean(modalMode)}
        onHide={closeModal}
        size="lg"
        title={
          modalMode === "edit"
            ? t("admin.categories.editModalTitle")
            : t("admin.categories.createModalTitle")
        }
        footer={
          <>
            <AppButton
              type="button"
              variant="outline-secondary"
              onClick={closeModal}
              disabled={isSubmitting}
            >
              {t("common.cancel")}
            </AppButton>
            <AppButton
              type="submit"
              form="admin-category-form"
              variant="primary"
              loading={isSubmitting}
              disabled={
                isSubmitting ||
                (modalMode === "edit" && (bilingualQuery.isLoading || bilingualQuery.isError))
              }
              data-testid="admin-category-submit"
            >
              {isSubmitting
                ? t("admin.categories.saving")
                : modalMode === "edit"
                  ? t("admin.categories.saveBtn")
                  : t("admin.categories.createBtn")}
            </AppButton>
          </>
        }
      >
        {modalMode === "edit" && bilingualQuery.isLoading ? (
          <div className="py-3 text-muted small" data-testid="category-bilingual-loading">
            {t("admin.categories.loadingBilingual")}
          </div>
        ) : modalMode === "edit" && bilingualQuery.isError ? (
          <div data-testid="category-bilingual-error">
            <ErrorState
              title={t("admin.categories.loadError")}
              message={bilingualQuery.error?.message || t("common.errorGeneric")}
              retryLabel={t("common.retry")}
              onRetry={() => bilingualQuery.refetch()}
            />
          </div>
        ) : (
          <form id="admin-category-form" onSubmit={handleFormSubmit} noValidate>
            {hasPartialFailure && (
              <Alert
                variant="warning"
                role="alert"
                className="small mb-3 d-flex justify-content-between align-items-center gap-2"
                data-testid="category-bilingual-partial-warning"
              >
                <span>{t("admin.categories.partialLoadWarning")}</span>
                <AppButton
                  type="button"
                  variant="outline-warning"
                  size="sm"
                  onClick={() => bilingualQuery.refetch()}
                >
                  {t("common.retry")}
                </AppButton>
              </Alert>
            )}

            {formError && (
              <Alert
                variant="danger"
                role="alert"
                className="mb-3"
                data-testid="category-form-error"
              >
                {formError}
              </Alert>
            )}

            <div className="row g-3">
              <div className="col-12 col-md-6">
                <AppInput
                  id="cat-name-ar"
                  label={t("admin.categories.nameArLabel")}
                  value={nameAr}
                  onChange={(e) => patchForm({ nameAr: e.target.value })}
                  error={fieldErrors.name_ar}
                  required={modalMode === "create"}
                />
                <AppTextarea
                  id="cat-desc-ar"
                  label={t("admin.categories.descriptionArLabel")}
                  value={descriptionAr}
                  onChange={(e) => patchForm({ descriptionAr: e.target.value })}
                  rows={3}
                />
              </div>
              <div className="col-12 col-md-6">
                <AppInput
                  id="cat-name-en"
                  label={t("admin.categories.nameEnLabel")}
                  value={nameEn}
                  onChange={(e) => patchForm({ nameEn: e.target.value })}
                />
                <AppTextarea
                  id="cat-desc-en"
                  label={t("admin.categories.descriptionEnLabel")}
                  value={descriptionEn}
                  onChange={(e) => patchForm({ descriptionEn: e.target.value })}
                  rows={3}
                />
              </div>
              <div className="col-12">
                <AppCheckbox
                  id="cat-is-active"
                  label={t("admin.categories.activeLabel")}
                  checked={formActive}
                  onChange={(e) => patchForm({ isActive: e.target.checked })}
                />
              </div>
            </div>
          </form>
        )}
      </AppModal>
    </section>
  );
}
