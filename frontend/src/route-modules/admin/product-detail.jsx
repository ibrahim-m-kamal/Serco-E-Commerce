import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Alert, Badge } from "react-bootstrap";
import { Link, useParams } from "react-router";
import { toast } from "react-toastify";

import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { StatusBadge } from "../../components/common/StatusBadge.jsx";
import { ConfirmDialog } from "../../components/feedback/ConfirmDialog.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { PageSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppCheckbox } from "../../components/ui/AppChecks.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { AppTextarea } from "../../components/ui/AppTextarea.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminCatalogQueryKeys,
  deleteProductImage,
  fetchAdminCategories,
  fetchAdminProductBySku,
  updateProduct,
  updateProductImage,
  uploadProductImage,
  validateProductImageFile,
} from "../../services/adminCatalogService.js";
import { buildPageMeta } from "../../utils/seo.js";

function extractSplatSku(rawSplat) {
  if (!rawSplat || typeof rawSplat !== "string") return "";
  try {
    return rawSplat
      .split("/")
      .map((seg) => decodeURIComponent(seg))
      .join("/")
      .trim();
  } catch {
    return rawSplat.trim();
  }
}

export function meta({ params }) {
  const sku = extractSplatSku(params["*"]);
  return buildPageMeta({
    title: sku ? `Edit ${sku}` : "Edit Product",
    locale: params.lang || "ar",
    noindex: true,
  });
}

export default function AdminProductDetailRoute() {
  const { locale, t } = useLocale();
  const params = useParams();
  const queryClient = useQueryClient();

  const sku = extractSplatSku(params["*"]);

  const [formOverrides, setFormOverrides] = useState({});
  const [fieldErrors, setFieldErrors] = useState({});
  const [saveFeedback, setSaveFeedback] = useState(null);

  // Image upload state
  const fileInputRef = useRef(null);
  const [imageFile, setImageFile] = useState(null);
  const [imageAltText, setImageAltText] = useState("");
  const [imageOrder, setImageOrder] = useState("0");
  const [imageIsPrimary, setImageIsPrimary] = useState(false);
  const [imageError, setImageError] = useState(null);
  const [imageToDelete, setImageToDelete] = useState(null);

  const categoriesQuery = useQuery({
    queryKey: adminCatalogQueryKeys.categoryList({ page: 1, pageSize: 100, lang: locale }),
    queryFn: () => fetchAdminCategories({ page: 1, pageSize: 100, lang: locale }),
  });

  const detailQuery = useQuery({
    queryKey: adminCatalogQueryKeys.productDetail(sku, locale),
    queryFn: () => fetchAdminProductBySku(sku, { lang: locale }),
    enabled: Boolean(sku),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const fetchedProduct = detailQuery.data;
  const fetchedTranslations = Array.isArray(fetchedProduct?.translations)
    ? fetchedProduct.translations
    : [];
  const fetchedAr = fetchedTranslations.find((row) => row.language_code === "ar");
  const fetchedEn = fetchedTranslations.find((row) => row.language_code === "en");

  const activeOverrides = formOverrides.sku === sku ? formOverrides : {};
  const categoryId =
    activeOverrides.categoryId ??
    (fetchedProduct?.category?.id ? String(fetchedProduct.category.id) : "");
  const price =
    activeOverrides.price ??
    (fetchedProduct?.price !== undefined && fetchedProduct?.price !== null
      ? String(fetchedProduct.price)
      : "");
  const isActive = activeOverrides.isActive ?? Boolean(fetchedProduct?.is_active ?? true);
  const nameAr = activeOverrides.nameAr ?? (fetchedAr?.name || "");
  const descriptionAr = activeOverrides.descriptionAr ?? (fetchedAr?.description || "");
  const nameEn = activeOverrides.nameEn ?? (fetchedEn?.name || "");
  const descriptionEn = activeOverrides.descriptionEn ?? (fetchedEn?.description || "");

  function patchForm(patch) {
    setFormOverrides((prev) => ({
      ...(prev.sku === sku ? prev : { sku }),
      ...patch,
    }));
  }

  const updateMutation = useMutation({
    mutationFn: (payload) => updateProduct(sku, payload),
    onSuccess: async () => {
      setFormOverrides({});
      setSaveFeedback({ type: "success", message: t("admin.products.updatedSuccess") });
      toast.success(t("admin.products.updatedSuccess"));
      await queryClient.invalidateQueries({ queryKey: adminCatalogQueryKeys.products() });
    },
    onError: (err) => {
      setSaveFeedback({
        type: "danger",
        message: err?.message || t("common.errorGeneric"),
      });
    },
  });

  const uploadImageMutation = useMutation({
    mutationFn: (payload) => uploadProductImage(sku, payload),
    onSuccess: async () => {
      setImageFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setImageAltText("");
      setImageOrder("0");
      setImageIsPrimary(false);
      setImageError(null);
      toast.success(t("admin.products.imageUploadedSuccess"));
      await queryClient.invalidateQueries({ queryKey: adminCatalogQueryKeys.products() });
    },
    onError: (err) => {
      setImageError(err?.message || t("common.errorGeneric"));
    },
  });

  const setPrimaryMutation = useMutation({
    mutationFn: (imageId) => updateProductImage(sku, imageId, { is_primary: true }),
    onSuccess: async () => {
      toast.success(t("admin.products.imageUpdatedSuccess"));
      await queryClient.invalidateQueries({ queryKey: adminCatalogQueryKeys.products() });
    },
    onError: (err) => {
      setImageError(err?.message || t("common.errorGeneric"));
    },
  });

  const deleteImageMutation = useMutation({
    mutationFn: (imageId) => deleteProductImage(sku, imageId),
    onSuccess: async () => {
      setImageToDelete(null);
      toast.success(t("admin.products.imageDeletedSuccess"));
      await queryClient.invalidateQueries({ queryKey: adminCatalogQueryKeys.products() });
    },
    onError: (err) => {
      setImageToDelete(null);
      setImageError(err?.message || t("common.errorGeneric"));
    },
  });

  function handleSaveSubmit(event) {
    event.preventDefault();
    if (updateMutation.isPending) return;
    setSaveFeedback(null);

    const errs = {};
    if (!categoryId) errs.category_id = t("admin.products.validationCategoryRequired");
    const numericPrice = Number(price);
    if (price === "" || Number.isNaN(numericPrice) || numericPrice < 0) {
      errs.price = t("admin.products.validationPriceInvalid");
    }
    if (!nameAr.trim()) errs.name_ar = t("admin.products.validationArabicNameRequired");
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    const translations = [
      { language_code: "ar", name: nameAr.trim(), description: descriptionAr.trim() || null },
    ];
    if (nameEn.trim()) {
      translations.push({
        language_code: "en",
        name: nameEn.trim(),
        description: descriptionEn.trim() || null,
      });
    }

    updateMutation.mutate({
      category_id: Number(categoryId),
      price: Number(price).toFixed(2),
      is_active: isActive,
      translations,
    });
  }

  function handleUploadImage(event) {
    event.preventDefault();
    if (uploadImageMutation.isPending) return;
    const errKey = validateProductImageFile(imageFile);
    if (errKey === "required") {
      setImageError(t("admin.products.imageValidationRequired"));
      return;
    }
    if (errKey === "size") {
      setImageError(t("admin.products.imageValidationSize"));
      return;
    }
    if (errKey === "type") {
      setImageError(t("admin.products.imageValidationType"));
      return;
    }

    setImageError(null);
    uploadImageMutation.mutate({
      file: imageFile,
      alt_text: imageAltText,
      is_primary: imageIsPrimary,
      display_order: imageOrder === "" ? undefined : Number(imageOrder),
    });
  }

  const backLink = (
    <Link
      to={`/${locale}/admin/products`}
      className="btn btn-outline-secondary btn-sm"
      data-testid="admin-back-to-products"
    >
      {t("admin.products.backToProducts")}
    </Link>
  );

  if (!sku) {
    return (
      <section data-testid="admin-product-invalid">
        <div className="mb-3">{backLink}</div>
        <ErrorState title={t("admin.products.notFound")} />
      </section>
    );
  }

  if (detailQuery.isLoading) {
    return (
      <section data-testid="admin-product-detail-loading">
        <PageSkeleton />
      </section>
    );
  }

  if (detailQuery.isError) {
    const err = detailQuery.error;
    const isNotFound = err?.status === 404 || err?.code === "NOT_FOUND";
    const isForbidden = err?.status === 403 || err?.code === "PERMISSION_DENIED";

    return (
      <section data-testid="admin-product-detail-error">
        <div className="mb-3">{backLink}</div>
        <ErrorState
          title={
            isNotFound
              ? t("admin.products.notFound")
              : isForbidden
                ? t("admin.permissionDeniedTitle")
                : t("errors.serverErrorTitle")
          }
          message={
            isNotFound
              ? undefined
              : isForbidden
                ? err?.message || t("admin.permissionDeniedBody")
                : err?.message || t("common.errorGeneric")
          }
          retryLabel={t("common.retry")}
          onRetry={isNotFound || isForbidden ? undefined : () => detailQuery.refetch()}
        />
      </section>
    );
  }

  const product = detailQuery.data;
  const images = Array.isArray(product?.images) ? product.images : [];
  const productCurrency = product?.currency || "USD";

  const categoryOptions = [
    { value: "", label: t("admin.products.selectCategory") },
    ...(categoriesQuery.data?.results || []).map((cat) => ({
      value: String(cat.id),
      label: cat.name || `#${cat.id}`,
    })),
  ];

  return (
    <section data-testid="admin-product-detail-page">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
        <div>
          <div className="mb-2">{backLink}</div>
          <h1 className="h2 mb-1" data-testid="admin-product-detail-sku">
            {t("admin.products.detailTitle")}: {product.sku}
          </h1>
          <div className="d-flex flex-wrap align-items-center gap-2 mt-2">
            <StatusBadge
              status={product.is_active ? "ACTIVE" : "DEACTIVATED"}
              label={
                product.is_active
                  ? t("admin.products.statusActive")
                  : t("admin.products.statusInactive")
              }
            />
            <span className="small text-muted" data-testid="admin-product-current-price">
              <PriceDisplay amount={product.price} currency={productCurrency} locale={locale} />
            </span>
          </div>
        </div>
      </div>

      {saveFeedback && (
        <Alert
          variant={saveFeedback.type}
          role="alert"
          className="mb-4"
          data-testid="product-save-feedback"
        >
          {saveFeedback.message}
        </Alert>
      )}

      <form onSubmit={handleSaveSubmit} noValidate className="th-card p-4 mb-4">
        <div className="row g-3">
          <div className="col-12 col-md-6">
            <AppInput
              id="edit-product-sku"
              label={t("admin.products.skuLabel")}
              value={product.sku}
              readOnly
              disabled
            />
          </div>
          <div className="col-12 col-md-6">
            <AppSelect
              id="edit-product-category"
              label={t("admin.products.categoryLabel")}
              value={categoryId}
              onChange={(e) => patchForm({ categoryId: e.target.value })}
              options={categoryOptions}
              error={fieldErrors.category_id}
              required
            />
          </div>
          <div className="col-12 col-md-6">
            <AppInput
              id="edit-product-price"
              type="number"
              step="0.01"
              min="0"
              label={t("admin.products.priceLabel")}
              value={price}
              onChange={(e) => patchForm({ price: e.target.value })}
              error={fieldErrors.price}
              required
            />
          </div>
          <div className="col-12 col-md-6">
            <AppInput
              id="edit-product-currency"
              label={t("admin.products.currencyLabel")}
              value={productCurrency}
              readOnly
              disabled
            />
          </div>
          <div className="col-12">
            <AppCheckbox
              id="edit-product-active"
              label={t("admin.products.activeLabel")}
              checked={isActive}
              onChange={(e) => patchForm({ isActive: e.target.checked })}
            />
          </div>
        </div>

        <hr className="my-4" />
        <h2 className="h5 mb-3">{t("admin.products.translationsTitle")}</h2>

        <div className="row g-3">
          <div className="col-12 col-lg-6">
            <h3 className="h6 text-muted mb-2">{t("admin.products.arabicTab")}</h3>
            <AppInput
              id="edit-product-name-ar"
              label={t("admin.products.nameArLabel")}
              value={nameAr}
              onChange={(e) => patchForm({ nameAr: e.target.value })}
              error={fieldErrors.name_ar}
              required
            />
            <AppTextarea
              id="edit-product-desc-ar"
              label={t("admin.products.descriptionArLabel")}
              value={descriptionAr}
              onChange={(e) => patchForm({ descriptionAr: e.target.value })}
              rows={3}
            />
          </div>
          <div className="col-12 col-lg-6">
            <h3 className="h6 text-muted mb-2">{t("admin.products.englishTab")}</h3>
            <AppInput
              id="edit-product-name-en"
              label={t("admin.products.nameEnLabel")}
              value={nameEn}
              onChange={(e) => patchForm({ nameEn: e.target.value })}
            />
            <AppTextarea
              id="edit-product-desc-en"
              label={t("admin.products.descriptionEnLabel")}
              value={descriptionEn}
              onChange={(e) => patchForm({ descriptionEn: e.target.value })}
              rows={3}
            />
          </div>
        </div>

        <div className="mt-4">
          <AppButton
            type="submit"
            variant="primary"
            loading={updateMutation.isPending}
            disabled={updateMutation.isPending}
            data-testid="product-save-submit"
          >
            {updateMutation.isPending ? t("admin.products.saving") : t("admin.products.saveBtn")}
          </AppButton>
        </div>
      </form>

      <div className="th-card p-4" data-testid="admin-product-images-section">
        <h2 className="h5 mb-3">{t("admin.products.imagesTitle")}</h2>

        {imageError && (
          <Alert variant="danger" role="alert" className="mb-3" data-testid="product-image-error">
            {imageError}
          </Alert>
        )}

        {images.length === 0 ? (
          <p className="text-muted small mb-4">{t("admin.products.noImages")}</p>
        ) : (
          <div className="row g-3 mb-4">
            {images.map((img) => (
              <div key={img.id} className="col-12 col-md-6" data-testid={`product-image-${img.id}`}>
                <div className="border rounded p-2 d-flex align-items-center justify-content-between gap-3">
                  <div className="d-flex align-items-center gap-3 min-w-0">
                    <img
                      src={img.url}
                      alt={img.alt_text || product.name}
                      className="th-admin-image-thumb"
                    />
                    <div className="small min-w-0">
                      {img.is_primary && (
                        <Badge bg="primary" className="mb-1">
                          {t("admin.products.imagePrimaryBadge")}
                        </Badge>
                      )}
                      <div className="text-truncate">{img.alt_text || "—"}</div>
                      <div className="text-muted">#{img.display_order}</div>
                    </div>
                  </div>
                  <div className="d-flex flex-column gap-1">
                    {!img.is_primary && (
                      <AppButton
                        type="button"
                        variant="outline-primary"
                        size="sm"
                        disabled={setPrimaryMutation.isPending}
                        onClick={() => setPrimaryMutation.mutate(img.id)}
                        data-testid={`set-primary-image-${img.id}`}
                      >
                        {t("admin.products.setPrimaryBtn")}
                      </AppButton>
                    )}
                    <AppButton
                      type="button"
                      variant="outline-danger"
                      size="sm"
                      disabled={deleteImageMutation.isPending}
                      onClick={() => setImageToDelete(img)}
                      data-testid={`delete-image-${img.id}`}
                    >
                      {t("admin.products.deleteImageBtn")}
                    </AppButton>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={handleUploadImage} noValidate className="border-top pt-3">
          <div className="row g-3 align-items-end">
            <div className="col-12 col-md-5">
              <label htmlFor="product-image-file" className="form-label th-field-label">
                {t("admin.products.imageFileLabel")}
              </label>
              <input
                ref={fileInputRef}
                id="product-image-file"
                type="file"
                accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                className="form-control mb-3"
                onChange={(e) => {
                  setImageFile(e.target.files?.[0] || null);
                  if (imageError) setImageError(null);
                }}
                data-testid="product-image-file-input"
              />
            </div>
            <div className="col-12 col-md-4">
              <AppInput
                id="product-image-alt"
                label={t("admin.products.imageAltLabel")}
                value={imageAltText}
                onChange={(e) => setImageAltText(e.target.value)}
              />
            </div>
            <div className="col-12 col-md-3">
              <AppInput
                id="product-image-order"
                type="number"
                min="0"
                max="32767"
                label={t("admin.products.imageOrderLabel")}
                value={imageOrder}
                onChange={(e) => setImageOrder(e.target.value)}
              />
            </div>
            <div className="col-12">
              <AppCheckbox
                id="product-image-primary"
                label={t("admin.products.imagePrimaryLabel")}
                checked={imageIsPrimary}
                onChange={(e) => setImageIsPrimary(e.target.checked)}
              />
            </div>
            <div className="col-12">
              <AppButton
                type="submit"
                variant="outline-primary"
                loading={uploadImageMutation.isPending}
                disabled={uploadImageMutation.isPending}
                data-testid="product-image-upload-submit"
              >
                {uploadImageMutation.isPending
                  ? t("admin.products.uploadingImage")
                  : t("admin.products.uploadImageBtn")}
              </AppButton>
            </div>
          </div>
        </form>
      </div>

      <ConfirmDialog
        show={Boolean(imageToDelete)}
        title={t("admin.products.deleteImageConfirmTitle")}
        message={t("admin.products.deleteImageConfirmMessage")}
        confirmLabel={t("admin.products.deleteImageBtn")}
        cancelLabel={t("common.cancel")}
        loading={deleteImageMutation.isPending}
        onCancel={() => setImageToDelete(null)}
        onConfirm={() => {
          if (imageToDelete) deleteImageMutation.mutate(imageToDelete.id);
        }}
      />
    </section>
  );
}
