import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Alert } from "react-bootstrap";
import { Link, useNavigate } from "react-router";

import { RequireAuth } from "../../app/RequireAuth.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { PageSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppTextarea } from "../../components/ui/AppTextarea.jsx";
import { useAuth } from "../../contexts/AuthContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  catalogQueryKeys,
  fetchProductBySku,
  fetchProducts,
  MIN_SEARCH_LENGTH,
} from "../../services/catalogService.js";
import {
  createQuotation,
  fetchQuotationEligibility,
  quotationQueryKeys,
} from "../../services/quotationService.js";
import { buildPageMeta } from "../../utils/seo.js";

const SEARCH_DEBOUNCE_MS = 250;

export function meta({ params }) {
  return buildPageMeta({
    title: "Request a Quotation (RFQ)",
    locale: params.lang || "ar",
    noindex: true,
  });
}

function resolveEligibilityMessage(eligibility, t) {
  if (!eligibility || eligibility.customerType !== "BUSINESS") {
    return t("quotations.eligibilityIndividualBody");
  }
  if (eligibility.approvalStatus === "PENDING") {
    return t("quotations.eligibilityPendingBody");
  }
  return t("quotations.eligibilityRejectedBody");
}

function parsePositiveInteger(raw) {
  const str = String(raw ?? "").trim();
  if (!/^[1-9]\d*$/.test(str)) {
    return null;
  }
  const num = Number(str);
  return Number.isSafeInteger(num) && num >= 1 ? num : null;
}

function QuotationNewContent() {
  const { locale, t } = useLocale();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const userId = user?.id ?? null;
  const isMountedRef = useRef(true);

  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [manualSku, setManualSku] = useState("");
  const [skuLookupError, setSkuLookupError] = useState(null);
  const [isLookingUpSku, setIsLookingUpSku] = useState(false);

  const [lines, setLines] = useState([]);
  const [customerNote, setCustomerNote] = useState("");
  const [formError, setFormError] = useState(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const trimmedSearch = searchTerm.trim();

  useEffect(() => {
    if (trimmedSearch.length < MIN_SEARCH_LENGTH) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmedSearch);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [trimmedSearch]);

  const effectiveSearch =
    trimmedSearch.length >= MIN_SEARCH_LENGTH && debouncedSearch === trimmedSearch
      ? debouncedSearch
      : "";

  const eligibilityQuery = useQuery({
    queryKey: [...quotationQueryKeys.eligibility(), userId],
    queryFn: fetchQuotationEligibility,
    enabled: userId !== null,
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const isEligible = Boolean(
    userId !== null && !eligibilityQuery.isLoading && eligibilityQuery.data?.isEligible
  );

  const searchQuery = useQuery({
    queryKey: catalogQueryKeys.products({
      search: effectiveSearch,
      pageSize: 10,
      lang: locale,
      isAuthenticated: true,
    }),
    queryFn: () => fetchProducts({ search: effectiveSearch, pageSize: 10, lang: locale }),
    enabled: isEligible && effectiveSearch.length >= MIN_SEARCH_LENGTH,
    retry: false,
  });

  const createMutation = useMutation({
    mutationFn: (payload) => createQuotation(payload),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: quotationQueryKeys.lists() });
      navigate(`/${locale}/quotations/${encodeURIComponent(created.quotation_number)}`, {
        state: { createdSuccess: true },
      });
    },
    onError: (err) => {
      if (err?.status === 403 || err?.code === "BUSINESS_NOT_APPROVED") {
        setFormError(err?.message || t("quotations.errorNotApproved"));
        return;
      }
      setFormError(err?.message || t("common.errorGeneric"));
    },
  });

  function addProductLine(product) {
    const sku = String(product?.sku || "").trim();
    if (!sku) {
      setFormError(t("quotations.validationSkuRequired"));
      return false;
    }
    if (lines.some((item) => item.sku === sku)) {
      setFormError(t("quotations.validationDuplicateSku"));
      return false;
    }
    setFormError(null);
    setSkuLookupError(null);
    setLines((prev) => [
      ...prev,
      {
        sku,
        name: product?.name || sku,
        quantityInput: "1",
      },
    ]);
    return true;
  }

  function handleSelectSearchResult(product) {
    if (addProductLine(product)) {
      setSearchTerm("");
      setDebouncedSearch("");
    }
  }

  async function handleManualSkuLookup() {
    if (isLookingUpSku) return;
    const trimmed = manualSku.trim();
    if (!trimmed) {
      setSkuLookupError(t("quotations.validationSkuRequired"));
      return;
    }
    if (lines.some((item) => item.sku === trimmed)) {
      setSkuLookupError(t("quotations.validationDuplicateSku"));
      return;
    }

    setIsLookingUpSku(true);
    setSkuLookupError(null);
    setFormError(null);
    try {
      const product = await fetchProductBySku(trimmed, { lang: locale });
      if (!isMountedRef.current) return;
      if (addProductLine(product)) {
        setManualSku("");
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      if (err?.status === 404 || err?.code === "NOT_FOUND") {
        setSkuLookupError(t("quotations.skuNotFound"));
      } else {
        setSkuLookupError(err?.message || t("common.errorGeneric"));
      }
    } finally {
      if (isMountedRef.current) {
        setIsLookingUpSku(false);
      }
    }
  }

  function handleQuantityChange(sku, value) {
    setFormError(null);
    setLines((prev) =>
      prev.map((item) => (item.sku === sku ? { ...item, quantityInput: value } : item))
    );
  }

  function handleRemoveLine(sku) {
    setFormError(null);
    setLines((prev) => prev.filter((item) => item.sku !== sku));
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (createMutation.isPending) return;

    if (lines.length === 0) {
      setFormError(t("quotations.validationLinesRequired"));
      return;
    }

    const seenSkus = new Set();
    const payloadLines = [];

    for (const line of lines) {
      const sku = line.sku.trim();
      if (!sku) {
        setFormError(t("quotations.validationSkuRequired"));
        return;
      }
      if (seenSkus.has(sku)) {
        setFormError(t("quotations.validationDuplicateSku"));
        return;
      }
      seenSkus.add(sku);

      const qty = parsePositiveInteger(line.quantityInput);
      if (qty === null) {
        setFormError(t("quotations.validationQuantityPositive"));
        return;
      }
      payloadLines.push({ sku, requested_quantity: qty });
    }

    setFormError(null);
    createMutation.mutate({
      lines: payloadLines,
      customer_note: customerNote.trim() ? customerNote.trim() : undefined,
    });
  }

  const backLink = (
    <Link
      to={`/${locale}/quotations`}
      className="btn btn-outline-secondary btn-sm"
      data-testid="back-to-quotations-link"
    >
      {t("quotations.backToQuotations")}
    </Link>
  );

  if (eligibilityQuery.isLoading) {
    return (
      <section data-testid="quotation-new-loading">
        <PageSkeleton />
      </section>
    );
  }

  if (eligibilityQuery.isError) {
    return (
      <section data-testid="quotation-new-error">
        <div className="mb-3">{backLink}</div>
        <ErrorState
          title={t("errors.serverErrorTitle")}
          message={
            eligibilityQuery.error?.isNetworkError
              ? t("common.networkError")
              : eligibilityQuery.error?.message || t("common.errorGeneric")
          }
          retryLabel={t("common.retry")}
          onRetry={() => eligibilityQuery.refetch()}
        />
      </section>
    );
  }

  if (!isEligible) {
    return (
      <section data-testid="quotation-new-ineligible">
        <div className="mb-3">{backLink}</div>
        <h1 className="h2 mb-4">{t("quotations.newTitle")}</h1>
        <Alert variant="warning" role="alert" data-testid="quotation-eligibility-blocked">
          <div className="fw-semibold mb-1">{t("quotations.eligibilityTitle")}</div>
          <p className="mb-0 small">{resolveEligibilityMessage(eligibilityQuery.data, t)}</p>
        </Alert>
      </section>
    );
  }

  const searchResults = searchQuery.data?.results || [];

  return (
    <section data-testid="quotation-new-page">
      <div className="mb-2">{backLink}</div>
      <h1 className="h2 mb-4">{t("quotations.newTitle")}</h1>

      {formError && (
        <Alert variant="danger" role="alert" className="mb-4" data-testid="quotation-form-error">
          {formError}
        </Alert>
      )}

      <div className="th-card p-3 mb-4">
        <h2 className="h5 mb-3">{t("quotations.addLineBtn")}</h2>
        <div className="row g-3">
          <div className="col-12 col-lg-7">
            <AppInput
              id="rfq-product-search"
              label={t("quotations.skuLabel")}
              placeholder={t("quotations.searchProductPlaceholder")}
              value={searchTerm}
              onChange={(e) => {
                const nextValue = e.target.value;
                setSearchTerm(nextValue);
                if (nextValue.trim().length < MIN_SEARCH_LENGTH) {
                  setDebouncedSearch("");
                }
              }}
              helpText={
                trimmedSearch.length > 0 && trimmedSearch.length < MIN_SEARCH_LENGTH
                  ? t("quotations.searchMinCharsHint")
                  : undefined
              }
              data-testid="rfq-product-search-input"
            />

            {effectiveSearch.length >= MIN_SEARCH_LENGTH && (
              <div className="border rounded mt-2 bg-white" data-testid="rfq-search-results">
                {searchQuery.isFetching ? (
                  <div className="p-2 small text-muted">{t("quotations.searchingCatalog")}</div>
                ) : searchQuery.isError ? (
                  <div className="p-2 small text-danger">
                    {searchQuery.error?.message || t("common.errorGeneric")}
                  </div>
                ) : searchResults.length === 0 ? (
                  <div className="p-2 small text-muted">{t("quotations.noSearchResults")}</div>
                ) : (
                  <ul className="list-group list-group-flush mb-0">
                    {searchResults.map((product) => (
                      <li
                        key={product.sku}
                        className="list-group-item d-flex align-items-center justify-content-between gap-2"
                      >
                        <div>
                          <div className="fw-medium">{product.name}</div>
                          <div className="small text-muted">{product.sku}</div>
                        </div>
                        <AppButton
                          type="button"
                          size="sm"
                          variant="outline-primary"
                          onClick={() => handleSelectSearchResult(product)}
                          data-testid={`select-product-${product.sku}`}
                        >
                          {t("quotations.addLineBtn")}
                        </AppButton>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="col-12 col-lg-5">
            <div className="d-flex align-items-end gap-2">
              <div className="flex-grow-1">
                <AppInput
                  id="rfq-manual-sku"
                  label={t("quotations.manualSkuTitle")}
                  placeholder={t("quotations.skuPlaceholder")}
                  value={manualSku}
                  onChange={(e) => {
                    setManualSku(e.target.value);
                    if (skuLookupError) setSkuLookupError(null);
                  }}
                  error={skuLookupError}
                  disabled={isLookingUpSku || createMutation.isPending}
                  data-testid="rfq-manual-sku-input"
                />
              </div>
              <div className="mb-3">
                <AppButton
                  type="button"
                  variant="outline-secondary"
                  onClick={handleManualSkuLookup}
                  loading={isLookingUpSku}
                  disabled={isLookingUpSku || createMutation.isPending}
                  data-testid="rfq-manual-sku-lookup-btn"
                >
                  {isLookingUpSku
                    ? t("quotations.lookingUpSku")
                    : t("quotations.manualSkuLookupBtn")}
                </AppButton>
              </div>
            </div>
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit} noValidate data-testid="quotation-create-form">
        <div className="th-card p-3 mb-4">
          <h2 className="h5 mb-3">{t("quotations.linesTitle")}</h2>
          {lines.length === 0 ? (
            <p className="small text-muted mb-0" data-testid="rfq-lines-empty">
              {t("quotations.validationLinesRequired")}
            </p>
          ) : (
            <div className="table-responsive">
              <table className="table align-middle mb-0" data-testid="rfq-lines-table">
                <thead className="table-light">
                  <tr>
                    <th scope="col">{t("quotations.linesTitle")}</th>
                    <th scope="col">{t("quotations.skuLabel")}</th>
                    <th scope="col" style={{ width: "180px" }}>
                      {t("quotations.quantityLabel")}
                    </th>
                    <th scope="col" className="text-end">
                      <span className="visually-hidden">{t("quotations.removeLineBtn")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.sku} data-testid={`rfq-line-${line.sku}`}>
                      <td className="fw-medium">{line.name}</td>
                      <td className="text-muted small">{line.sku}</td>
                      <td>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          className="form-control form-control-sm"
                          aria-label={`${t("quotations.quantityLabel")} ${line.sku}`}
                          value={line.quantityInput}
                          onChange={(e) => handleQuantityChange(line.sku, e.target.value)}
                          disabled={createMutation.isPending}
                          data-testid={`rfq-qty-${line.sku}`}
                        />
                      </td>
                      <td className="text-end">
                        <AppButton
                          type="button"
                          size="sm"
                          variant="outline-danger"
                          onClick={() => handleRemoveLine(line.sku)}
                          disabled={createMutation.isPending}
                          data-testid={`rfq-remove-${line.sku}`}
                        >
                          {t("quotations.removeLineBtn")}
                        </AppButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="th-card p-3 mb-4">
          <AppTextarea
            id="rfq-customer-note"
            label={t("quotations.customerNote")}
            placeholder={t("quotations.customerNotePlaceholder")}
            value={customerNote}
            onChange={(e) => setCustomerNote(e.target.value)}
            rows={3}
            disabled={createMutation.isPending}
            data-testid="rfq-customer-note-input"
          />
        </div>

        <div className="d-flex justify-content-end gap-2">
          <AppButton
            type="submit"
            variant="primary"
            loading={createMutation.isPending}
            disabled={createMutation.isPending}
            data-testid="submit-rfq-button"
          >
            {createMutation.isPending
              ? t("quotations.submittingRfq")
              : t("quotations.submitRfqBtn")}
          </AppButton>
        </div>
      </form>
    </section>
  );
}

export default function QuotationNewRoute() {
  return (
    <RequireAuth allowedRoles={["CUSTOMER"]}>
      <QuotationNewContent />
    </RequireAuth>
  );
}
