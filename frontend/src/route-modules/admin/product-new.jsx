import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "react-bootstrap";
import { Link, useNavigate } from "react-router";
import { toast } from "react-toastify";

import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppCheckbox } from "../../components/ui/AppChecks.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { AppTextarea } from "../../components/ui/AppTextarea.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminCatalogQueryKeys,
  createProduct,
  encodeSkuPath,
  fetchAdminCategories,
  NEW_PRODUCT_CURRENCY,
} from "../../services/adminCatalogService.js";
import { buildPageMeta } from "../../utils/seo.js";

export function meta({ params }) {
  return buildPageMeta({ title: "Create Product", locale: params.lang || "ar", noindex: true });
}

export default function AdminProductNewRoute() {
  const { locale, t } = useLocale();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [sku, setSku] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [price, setPrice] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [nameAr, setNameAr] = useState("");
  const [descriptionAr, setDescriptionAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [descriptionEn, setDescriptionEn] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);

  const categoriesQuery = useQuery({
    queryKey: adminCatalogQueryKeys.categoryList({
      isActive: true,
      page: 1,
      pageSize: 100,
      lang: locale,
    }),
    queryFn: () => fetchAdminCategories({ isActive: true, page: 1, pageSize: 100, lang: locale }),
  });

  const createMutation = useMutation({
    mutationFn: (payload) => createProduct(payload),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: adminCatalogQueryKeys.products() });
      toast.success(t("admin.products.createdSuccess"));
      navigate(`/${locale}/admin/products/${encodeSkuPath(created.sku)}`);
    },
    onError: (err) => {
      setSubmitError(err?.message || t("common.errorGeneric"));
    },
  });

  function validateForm() {
    const errs = {};
    if (!sku.trim()) errs.sku = t("admin.products.validationSkuRequired");
    if (!categoryId) errs.category_id = t("admin.products.validationCategoryRequired");
    const numericPrice = Number(price);
    if (price === "" || Number.isNaN(numericPrice) || numericPrice < 0) {
      errs.price = t("admin.products.validationPriceInvalid");
    }
    if (!nameAr.trim()) errs.name_ar = t("admin.products.validationArabicNameRequired");
    return errs;
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (createMutation.isPending) return;
    setSubmitError(null);
    const errs = validateForm();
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

    createMutation.mutate({
      sku: sku.trim(),
      category_id: Number(categoryId),
      price: Number(price).toFixed(2),
      is_active: isActive,
      translations,
    });
  }

  const categoryOptions = [
    { value: "", label: t("admin.products.selectCategory") },
    ...(categoriesQuery.data?.results || []).map((cat) => ({
      value: String(cat.id),
      label: cat.name || `#${cat.id}`,
    })),
  ];

  return (
    <section data-testid="admin-product-new-page">
      <div className="mb-3">
        <Link to={`/${locale}/admin/products`} className="btn btn-outline-secondary btn-sm">
          {t("admin.products.backToProducts")}
        </Link>
      </div>

      <h1 className="h2 mb-3">{t("admin.products.createTitle")}</h1>

      <Alert variant="info" className="small mb-4" data-testid="product-usd-policy-notice">
        {t("admin.products.currencyUsdNotice")}
      </Alert>

      {submitError && (
        <Alert variant="danger" role="alert" className="mb-4" data-testid="product-create-error">
          {submitError}
        </Alert>
      )}

      <form onSubmit={handleSubmit} noValidate className="th-card p-4">
        <div className="row g-3">
          <div className="col-12 col-md-6">
            <AppInput
              id="product-sku"
              label={t("admin.products.skuLabel")}
              helpText={t("admin.products.skuHint")}
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              error={fieldErrors.sku}
              required
            />
          </div>
          <div className="col-12 col-md-6">
            <AppSelect
              id="product-category"
              label={t("admin.products.categoryLabel")}
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              options={categoryOptions}
              error={fieldErrors.category_id}
              required
            />
          </div>
          <div className="col-12 col-md-6">
            <AppInput
              id="product-price"
              type="number"
              step="0.01"
              min="0"
              label={t("admin.products.priceLabel")}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              error={fieldErrors.price}
              required
            />
          </div>
          <div className="col-12 col-md-6">
            <AppInput
              id="product-currency"
              label={t("admin.products.currencyLabel")}
              value={NEW_PRODUCT_CURRENCY}
              readOnly
              disabled
            />
          </div>
          <div className="col-12">
            <AppCheckbox
              id="product-is-active"
              label={t("admin.products.activeLabel")}
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
          </div>
        </div>

        <hr className="my-4" />
        <h2 className="h5 mb-3">{t("admin.products.translationsTitle")}</h2>

        <div className="row g-3">
          <div className="col-12 col-lg-6">
            <h3 className="h6 text-muted mb-2">{t("admin.products.arabicTab")}</h3>
            <AppInput
              id="product-name-ar"
              label={t("admin.products.nameArLabel")}
              value={nameAr}
              onChange={(e) => setNameAr(e.target.value)}
              error={fieldErrors.name_ar}
              required
            />
            <AppTextarea
              id="product-desc-ar"
              label={t("admin.products.descriptionArLabel")}
              value={descriptionAr}
              onChange={(e) => setDescriptionAr(e.target.value)}
              rows={3}
            />
          </div>
          <div className="col-12 col-lg-6">
            <h3 className="h6 text-muted mb-2">{t("admin.products.englishTab")}</h3>
            <AppInput
              id="product-name-en"
              label={t("admin.products.nameEnLabel")}
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
            />
            <AppTextarea
              id="product-desc-en"
              label={t("admin.products.descriptionEnLabel")}
              value={descriptionEn}
              onChange={(e) => setDescriptionEn(e.target.value)}
              rows={3}
            />
          </div>
        </div>

        <div className="d-flex gap-2 mt-4">
          <AppButton
            type="submit"
            variant="primary"
            loading={createMutation.isPending}
            disabled={createMutation.isPending}
            data-testid="product-create-submit"
          >
            {createMutation.isPending ? t("admin.products.saving") : t("admin.products.createBtn")}
          </AppButton>
          <Link to={`/${locale}/admin/products`} className="btn btn-outline-secondary">
            {t("common.cancel")}
          </Link>
        </div>
      </form>
    </section>
  );
}
