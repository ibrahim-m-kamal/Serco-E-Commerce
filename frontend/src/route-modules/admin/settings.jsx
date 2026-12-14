import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Alert } from "react-bootstrap";

import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminStoreSettingsQueryKeys,
  fetchAdminStoreSettings,
  invalidateAdminStoreSettingsCache,
  updateAdminStoreSettings,
} from "../../services/adminStoreSettingsService.js";
import { buildPageMeta } from "../../utils/seo.js";

const CURRENCY_RE = /^[A-Z]{3}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function meta({ params }) {
  return buildPageMeta({
    title: "Store Settings",
    locale: params.lang || "ar",
    noindex: true,
  });
}

function toFormValues(data) {
  return {
    vat_rate: data?.vat_rate !== undefined && data?.vat_rate !== null ? String(data.vat_rate) : "",
    shipping_fee:
      data?.shipping_fee !== undefined && data?.shipping_fee !== null
        ? String(data.shipping_fee)
        : "",
    currency: data?.currency || "",
    default_language_code: data?.default_language_code || "ar",
    reservation_window_hours:
      data?.reservation_window_hours !== undefined && data?.reservation_window_hours !== null
        ? String(data.reservation_window_hours)
        : "",
    seller: {
      legal_name: data?.seller?.legal_name || "",
      address: data?.seller?.address || "",
      phone: data?.seller?.phone || "",
      email: data?.seller?.email || "",
    },
  };
}

function buildPatchFromDiff(initial, current) {
  const patch = {};
  if (current.vat_rate.trim() !== initial.vat_rate.trim()) {
    patch.vat_rate = current.vat_rate.trim();
  }
  if (current.shipping_fee.trim() !== initial.shipping_fee.trim()) {
    patch.shipping_fee = current.shipping_fee.trim();
  }
  if (current.currency.trim().toUpperCase() !== initial.currency.trim().toUpperCase()) {
    patch.currency = current.currency.trim().toUpperCase();
  }
  if (current.default_language_code !== initial.default_language_code) {
    patch.default_language_code = current.default_language_code;
  }
  if (current.reservation_window_hours.trim() !== initial.reservation_window_hours.trim()) {
    patch.reservation_window_hours = Number(current.reservation_window_hours.trim());
  }

  const sellerPatch = {};
  for (const key of ["legal_name", "address", "phone", "email"]) {
    if (current.seller[key].trim() !== initial.seller[key].trim()) {
      sellerPatch[key] = current.seller[key].trim();
    }
  }
  if (Object.keys(sellerPatch).length > 0) {
    patch.seller = sellerPatch;
  }

  return patch;
}

export default function AdminStoreSettingsRoute() {
  const { t } = useLocale();
  const queryClient = useQueryClient();

  const [draftEdits, setDraftEdits] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [bannerSuccess, setBannerSuccess] = useState(null);
  const [bannerError, setBannerError] = useState(null);

  const settingsQuery = useQuery({
    queryKey: adminStoreSettingsQueryKeys.singleton(),
    queryFn: ({ signal }) => fetchAdminStoreSettings({ signal }),
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const saveMutation = useMutation({
    mutationFn: (patch) => updateAdminStoreSettings(patch),
    onSuccess: async () => {
      setDraftEdits(null);
      setFieldErrors({});
      setBannerError(null);
      setBannerSuccess(t("admin.settings.saveSuccess"));
      await invalidateAdminStoreSettingsCache(queryClient);
    },
    onError: (err) => {
      setBannerSuccess(null);
      setBannerError(err?.message || t("common.errorGeneric"));
    },
  });

  const serverValues = settingsQuery.data ? toFormValues(settingsQuery.data) : null;
  const formValues = draftEdits ?? serverValues;
  const pendingPatch =
    serverValues && formValues ? buildPatchFromDiff(serverValues, formValues) : {};
  const isDirty = Object.keys(pendingPatch).length > 0;
  const isForbidden = settingsQuery.error?.status === 403;

  function updateField(field, value) {
    if (!formValues) return;
    setBannerSuccess(null);
    setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
    setDraftEdits({
      ...formValues,
      [field]: value,
    });
  }

  function updateSellerField(field, value) {
    if (!formValues) return;
    setBannerSuccess(null);
    setFieldErrors((prev) => ({ ...prev, [`seller.${field}`]: undefined }));
    setDraftEdits({
      ...formValues,
      seller: {
        ...formValues.seller,
        [field]: value,
      },
    });
  }

  function validateForm(values) {
    const errors = {};
    const vat = Number(values.vat_rate);
    if (values.vat_rate.trim() === "" || Number.isNaN(vat) || vat < 0 || vat > 1) {
      errors.vat_rate = t("admin.settings.validationVat");
    }

    const shipping = Number(values.shipping_fee);
    if (values.shipping_fee.trim() === "" || Number.isNaN(shipping) || shipping < 0) {
      errors.shipping_fee = t("admin.settings.validationShipping");
    }

    if (!CURRENCY_RE.test(values.currency.trim().toUpperCase())) {
      errors.currency = t("admin.settings.validationCurrency");
    }

    if (!["en", "ar"].includes(values.default_language_code)) {
      errors.default_language_code = t("admin.settings.validationLanguage");
    }

    const resHours = Number(values.reservation_window_hours);
    if (
      values.reservation_window_hours.trim() === "" ||
      !Number.isInteger(resHours) ||
      resHours < 1 ||
      resHours > 720
    ) {
      errors.reservation_window_hours = t("admin.settings.validationReservation");
    }

    if (values.seller.email.trim() && !EMAIL_RE.test(values.seller.email.trim())) {
      errors["seller.email"] = t("admin.settings.validationSellerEmail");
    }

    return errors;
  }

  function handleSubmit(e) {
    e.preventDefault();
    if (!formValues || !isDirty || saveMutation.isPending) return;

    const errors = validateForm(formValues);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setBannerError(null);
    saveMutation.mutate(pendingPatch);
  }

  function handleDiscard() {
    setDraftEdits(null);
    setFieldErrors({});
    setBannerError(null);
  }

  return (
    <div className="d-flex flex-column gap-4" data-testid="admin-settings-page">
      <div>
        <h1 className="h3 mb-1">{t("admin.settings.title")}</h1>
        <p className="text-muted mb-0">{t("admin.settings.subtitle")}</p>
      </div>

      <Alert variant="info" className="mb-0" data-testid="settings-historical-notice">
        {t("admin.settings.historicalNotice")}
      </Alert>

      {bannerSuccess ? (
        <Alert
          variant="success"
          dismissible
          onClose={() => setBannerSuccess(null)}
          data-testid="settings-success-alert"
        >
          {bannerSuccess}
        </Alert>
      ) : null}

      {bannerError ? (
        <Alert
          variant="danger"
          dismissible
          onClose={() => setBannerError(null)}
          data-testid="settings-error-alert"
        >
          {bannerError}
        </Alert>
      ) : null}

      {settingsQuery.isLoading ? (
        <TableSkeleton rows={5} cols={2} />
      ) : settingsQuery.isError ? (
        <ErrorState
          message={
            isForbidden
              ? t("admin.settings.forbiddenError")
              : settingsQuery.error?.message || t("admin.settings.loadError")
          }
          onRetry={isForbidden ? undefined : () => settingsQuery.refetch()}
        />
      ) : formValues ? (
        <form onSubmit={handleSubmit} noValidate data-testid="store-settings-form">
          <div className="d-flex flex-column gap-4">
            <div className="card border-0 shadow-sm">
              <div className="card-header bg-white">
                <h2 className="h6 mb-0">{t("admin.settings.financialSectionTitle")}</h2>
              </div>
              <div className="card-body">
                <div className="row g-3">
                  <div className="col-md-4">
                    <AppInput
                      id="settings-vat-rate"
                      label={t("admin.settings.vatRateLabel")}
                      hint={t("admin.settings.vatRateHelp")}
                      value={formValues.vat_rate}
                      onChange={(e) => updateField("vat_rate", e.target.value)}
                      error={fieldErrors.vat_rate}
                    />
                  </div>
                  <div className="col-md-4">
                    <AppInput
                      id="settings-shipping-fee"
                      label={t("admin.settings.shippingFeeLabel")}
                      value={formValues.shipping_fee}
                      onChange={(e) => updateField("shipping_fee", e.target.value)}
                      error={fieldErrors.shipping_fee}
                    />
                  </div>
                  <div className="col-md-4">
                    <AppInput
                      id="settings-currency"
                      label={t("admin.settings.currencyLabel")}
                      value={formValues.currency}
                      onChange={(e) => updateField("currency", e.target.value)}
                      error={fieldErrors.currency}
                    />
                  </div>
                  <div className="col-md-6">
                    <AppSelect
                      id="settings-default-language"
                      label={t("admin.settings.defaultLanguageLabel")}
                      value={formValues.default_language_code}
                      onChange={(e) => updateField("default_language_code", e.target.value)}
                      error={fieldErrors.default_language_code}
                      options={[
                        { value: "ar", label: t("admin.settings.languageArabic") },
                        { value: "en", label: t("admin.settings.languageEnglish") },
                      ]}
                    />
                  </div>
                  <div className="col-md-6">
                    <AppInput
                      id="settings-reservation-window"
                      type="number"
                      label={t("admin.settings.reservationWindowLabel")}
                      hint={t("admin.settings.reservationWindowHelp")}
                      value={formValues.reservation_window_hours}
                      onChange={(e) => updateField("reservation_window_hours", e.target.value)}
                      error={fieldErrors.reservation_window_hours}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="card border-0 shadow-sm">
              <div className="card-header bg-white">
                <h2 className="h6 mb-0">{t("admin.settings.sellerSectionTitle")}</h2>
              </div>
              <div className="card-body">
                <div className="row g-3">
                  <div className="col-md-6">
                    <AppInput
                      id="settings-seller-legal-name"
                      label={t("admin.settings.sellerLegalNameLabel")}
                      value={formValues.seller.legal_name}
                      onChange={(e) => updateSellerField("legal_name", e.target.value)}
                    />
                  </div>
                  <div className="col-md-6">
                    <AppInput
                      id="settings-seller-email"
                      type="email"
                      label={t("admin.settings.sellerEmailLabel")}
                      value={formValues.seller.email}
                      onChange={(e) => updateSellerField("email", e.target.value)}
                      error={fieldErrors["seller.email"]}
                    />
                  </div>
                  <div className="col-md-6">
                    <AppInput
                      id="settings-seller-phone"
                      label={t("admin.settings.sellerPhoneLabel")}
                      value={formValues.seller.phone}
                      onChange={(e) => updateSellerField("phone", e.target.value)}
                    />
                  </div>
                  <div className="col-md-6">
                    <AppInput
                      id="settings-seller-address"
                      label={t("admin.settings.sellerAddressLabel")}
                      value={formValues.seller.address}
                      onChange={(e) => updateSellerField("address", e.target.value)}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="d-flex justify-content-end gap-2">
              <AppButton
                type="button"
                variant="outline-secondary"
                disabled={!isDirty || saveMutation.isPending}
                onClick={handleDiscard}
                data-testid="settings-discard-btn"
              >
                {t("admin.settings.resetBtn")}
              </AppButton>
              <AppButton
                type="submit"
                variant="primary"
                loading={saveMutation.isPending}
                disabled={!isDirty}
                data-testid="settings-save-btn"
              >
                {t("admin.settings.saveBtn")}
              </AppButton>
            </div>
          </div>
        </form>
      ) : null}
    </div>
  );
}
