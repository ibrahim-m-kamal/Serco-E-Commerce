import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Alert, Badge } from "react-bootstrap";
import { useSearchParams } from "react-router";
import { toast } from "react-toastify";

import { AppModal } from "../../components/feedback/AppModal.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { TableSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { AppTextarea } from "../../components/ui/AppTextarea.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import {
  adminCatalogQueryKeys,
  fetchAdminCategories,
  MIN_SEARCH_LENGTH,
} from "../../services/adminCatalogService.js";
import { adminDashboardQueryKeys } from "../../services/adminDashboardService.js";
import {
  adjustInventory,
  adminInventoryQueryKeys,
  fetchAdminInventory,
  fetchInventoryBySku,
  fetchStockMovements,
  MAX_ADJUSTMENT_REASON_LENGTH,
  MOVEMENT_TYPES,
} from "../../services/adminInventoryService.js";
import { formatDateTime } from "../../utils/dates.js";
import { buildPageMeta } from "../../utils/seo.js";

const LEDGER_FILTER_DEBOUNCE_MS = 300;

export function meta({ params }) {
  return buildPageMeta({ title: "Admin Inventory", locale: params.lang || "ar", noindex: true });
}

function resolvePage(raw) {
  if (!raw || !/^[1-9]\d*$/.test(raw)) return 1;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : 1;
}

export default function AdminInventoryRoute() {
  const { locale, t } = useLocale();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const activeTab = searchParams.get("tab") === "ledger" ? "ledger" : "positions";

  // Positions params
  const lowStock = searchParams.get("low_stock") || "";
  const category = searchParams.get("category") || "";
  const activeSearch = searchParams.get("search") || "";
  const posPage = resolvePage(searchParams.get("page"));

  const [searchInput, setSearchInput] = useState(activeSearch);
  const [lowStockInput, setLowStockInput] = useState(lowStock);
  const [searchHint, setSearchHint] = useState(null);

  // Adjustment modal state
  const [adjustTarget, setAdjustTarget] = useState(null);
  const [deltaInput, setDeltaInput] = useState("");
  const [reasonInput, setReasonInput] = useState("");
  const [adjustErrors, setAdjustErrors] = useState({});
  const [adjustSubmitError, setAdjustSubmitError] = useState(null);

  // Recent history modal state
  const [historySku, setHistorySku] = useState(null);

  // Ledger filters (product & order debounced to avoid per-keystroke requests)
  const [ledgerProductInput, setLedgerProductInput] = useState("");
  const [ledgerOrderInput, setLedgerOrderInput] = useState("");
  const [debouncedLedgerProduct, setDebouncedLedgerProduct] = useState("");
  const [debouncedLedgerOrder, setDebouncedLedgerOrder] = useState("");
  const [ledgerType, setLedgerType] = useState("");
  const [ledgerPage, setLedgerPage] = useState(1);

  useEffect(() => {
    if (
      ledgerProductInput === debouncedLedgerProduct &&
      ledgerOrderInput === debouncedLedgerOrder
    ) {
      return undefined;
    }
    const timerId = setTimeout(() => {
      setDebouncedLedgerProduct(ledgerProductInput);
      setDebouncedLedgerOrder(ledgerOrderInput);
      setLedgerPage(1);
    }, LEDGER_FILTER_DEBOUNCE_MS);
    return () => clearTimeout(timerId);
  }, [ledgerProductInput, ledgerOrderInput, debouncedLedgerProduct, debouncedLedgerOrder]);

  const categoriesQuery = useQuery({
    queryKey: adminCatalogQueryKeys.categoryList({ page: 1, pageSize: 100, lang: locale }),
    queryFn: () => fetchAdminCategories({ page: 1, pageSize: 100, lang: locale }),
    staleTime: 60_000,
  });

  const positionsQuery = useQuery({
    queryKey: adminInventoryQueryKeys.positionList({
      lowStock: lowStock || null,
      category: category || null,
      search: activeSearch || null,
      page: posPage,
      lang: locale,
    }),
    queryFn: () =>
      fetchAdminInventory({
        lowStock: lowStock || undefined,
        category: category || undefined,
        search: activeSearch || undefined,
        page: posPage,
        lang: locale,
      }),
    enabled: activeTab === "positions",
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const historyQuery = useQuery({
    queryKey: adminInventoryQueryKeys.positionDetail(historySku, locale),
    queryFn: () => fetchInventoryBySku(historySku, { lang: locale }),
    enabled: Boolean(historySku),
    retry: false,
  });

  const ledgerQuery = useQuery({
    queryKey: adminInventoryQueryKeys.movementList({
      product: debouncedLedgerProduct || null,
      order: debouncedLedgerOrder || null,
      movementType: ledgerType || null,
      page: ledgerPage,
    }),
    queryFn: () =>
      fetchStockMovements({
        product: debouncedLedgerProduct || undefined,
        order: debouncedLedgerOrder || undefined,
        movementType: ledgerType || undefined,
        page: ledgerPage,
      }),
    enabled: activeTab === "ledger",
    retry: (failureCount, err) => (!err?.status || err.status >= 500) && failureCount < 1,
  });

  const adjustMutation = useMutation({
    mutationFn: ({ sku, quantity_delta, reason }) =>
      adjustInventory(sku, { quantity_delta, reason }),
    onSuccess: async () => {
      setAdjustTarget(null);
      setDeltaInput("");
      setReasonInput("");
      setAdjustErrors({});
      setAdjustSubmitError(null);
      toast.success(t("admin.inventory.adjustSuccess"));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: adminInventoryQueryKeys.all }),
        queryClient.invalidateQueries({ queryKey: adminDashboardQueryKeys.summary() }),
      ]);
    },
    onError: (err) => {
      const msg =
        err?.code === "INSUFFICIENT_STOCK"
          ? err?.message || t("admin.inventory.insufficientStockError")
          : err?.message || t("common.errorGeneric");
      setAdjustSubmitError(msg);
    },
  });

  function updatePositionParams(overrides) {
    const next = {
      tab: activeTab,
      low_stock: lowStock,
      category,
      search: activeSearch,
      page: 1,
      ...overrides,
    };
    const params = new URLSearchParams();
    if (next.tab === "ledger") params.set("tab", "ledger");
    if (next.low_stock !== "" && next.low_stock !== null)
      params.set("low_stock", String(next.low_stock));
    if (next.category) params.set("category", next.category);
    if (next.search) params.set("search", next.search);
    if (next.page > 1) params.set("page", String(next.page));
    setSearchParams(params);
  }

  function handlePositionsFilterSubmit(event) {
    event.preventDefault();
    const cleaned = searchInput.trim();
    if (cleaned.length > 0 && cleaned.length < MIN_SEARCH_LENGTH) {
      setSearchHint(t("admin.inventory.searchMinHint"));
      return;
    }
    setSearchHint(null);
    updatePositionParams({
      search: cleaned,
      low_stock: lowStockInput.trim(),
      page: 1,
    });
  }

  function openAdjustModal(pos) {
    setAdjustTarget(pos);
    setDeltaInput("");
    setReasonInput("");
    setAdjustErrors({});
    setAdjustSubmitError(null);
  }

  function handleAdjustSubmit(event) {
    event.preventDefault();
    if (adjustMutation.isPending || !adjustTarget) return;
    setAdjustSubmitError(null);

    const errs = {};
    const parsedDelta = Number(deltaInput);
    if (deltaInput.trim() === "" || !Number.isSafeInteger(parsedDelta) || parsedDelta === 0) {
      errs.delta = t("admin.inventory.validationDeltaInvalid");
    }
    const trimmedReason = reasonInput.trim();
    if (!trimmedReason) {
      errs.reason = t("admin.inventory.validationReasonRequired");
    } else if (trimmedReason.length > MAX_ADJUSTMENT_REASON_LENGTH) {
      errs.reason = t("admin.inventory.validationReasonMax");
    }
    setAdjustErrors(errs);
    if (Object.keys(errs).length > 0) return;

    adjustMutation.mutate({
      sku: adjustTarget.sku,
      quantity_delta: parsedDelta,
      reason: trimmedReason,
    });
  }

  const categoryOptions = [
    { value: "", label: t("admin.inventory.allCategories") },
    ...(categoriesQuery.data?.results || []).map((cat) => ({
      value: String(cat.id),
      label: cat.name || `#${cat.id}`,
    })),
  ];

  const movementTypeOptions = [
    { value: "", label: t("admin.inventory.allTypes") },
    ...MOVEMENT_TYPES.map((code) => ({
      value: code,
      label: t(`admin.inventory.movementTypes.${code}`),
    })),
  ];

  const positions = positionsQuery.data?.results || [];
  const posHasPrev = Boolean(positionsQuery.data?.previous) && posPage > 1;
  const posHasNext = Boolean(positionsQuery.data?.next);

  const movements = ledgerQuery.data?.results || [];
  const ledgerHasPrev = Boolean(ledgerQuery.data?.previous) && ledgerPage > 1;
  const ledgerHasNext = Boolean(ledgerQuery.data?.next);

  const trimmedReasonLen = reasonInput.trim().length;

  return (
    <section data-testid="admin-inventory-page">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
        <h1 className="h2 mb-0">{t("admin.inventory.title")}</h1>
        <div className="btn-group" role="tablist" aria-label={t("admin.inventory.title")}>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "positions"}
            className={`btn btn-sm ${activeTab === "positions" ? "btn-primary" : "btn-outline-primary"}`}
            onClick={() => updatePositionParams({ tab: "positions" })}
            data-testid="inventory-tab-positions"
          >
            {t("admin.inventory.positionsTab")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "ledger"}
            className={`btn btn-sm ${activeTab === "ledger" ? "btn-primary" : "btn-outline-primary"}`}
            onClick={() => updatePositionParams({ tab: "ledger" })}
            data-testid="inventory-tab-ledger"
          >
            {t("admin.inventory.ledgerTab")}
          </button>
        </div>
      </div>

      {activeTab === "positions" ? (
        <>
          <div className="th-card p-3 mb-4">
            <form onSubmit={handlePositionsFilterSubmit} className="row g-3 align-items-end">
              <div className="col-12 col-lg-4">
                <AppInput
                  id="inv-search"
                  label={t("catalog.searchBtn")}
                  placeholder={t("admin.inventory.searchPlaceholder")}
                  value={searchInput}
                  onChange={(e) => {
                    setSearchInput(e.target.value);
                    if (searchHint) setSearchHint(null);
                  }}
                  error={searchHint}
                />
              </div>
              <div className="col-12 col-sm-6 col-lg-3">
                <AppSelect
                  id="inv-category"
                  label={t("admin.inventory.categoryFilter")}
                  value={category}
                  onChange={(e) => updatePositionParams({ category: e.target.value, page: 1 })}
                  options={categoryOptions}
                />
              </div>
              <div className="col-12 col-sm-6 col-lg-3">
                <AppInput
                  id="inv-low-stock"
                  type="number"
                  min="0"
                  label={t("admin.inventory.lowStockLabel")}
                  placeholder={t("admin.inventory.lowStockPlaceholder")}
                  value={lowStockInput}
                  onChange={(e) => setLowStockInput(e.target.value)}
                />
              </div>
              <div className="col-12 col-lg-2 mb-3">
                <AppButton type="submit" variant="primary" className="w-100">
                  {t("admin.inventory.applyFiltersBtn")}
                </AppButton>
              </div>
            </form>
          </div>

          {positionsQuery.isLoading ? (
            <div data-testid="admin-inventory-loading">
              <TableSkeleton rows={6} />
            </div>
          ) : positionsQuery.isError ? (
            <div data-testid="admin-inventory-error">
              <ErrorState
                title={
                  positionsQuery.error?.status === 403
                    ? t("admin.permissionDeniedTitle")
                    : t("admin.inventory.loadError")
                }
                message={
                  positionsQuery.error?.status === 403
                    ? positionsQuery.error?.message || t("admin.permissionDeniedBody")
                    : positionsQuery.error?.message || t("common.errorGeneric")
                }
                retryLabel={t("common.retry")}
                onRetry={
                  positionsQuery.error?.status === 403 ? undefined : () => positionsQuery.refetch()
                }
              />
            </div>
          ) : positions.length === 0 ? (
            <div data-testid="admin-inventory-empty">
              <EmptyState
                title={t("admin.inventory.emptyTitle")}
                description={t("admin.inventory.emptyBody")}
              />
            </div>
          ) : (
            <>
              <div className="th-card p-0 overflow-hidden">
                <div className="table-responsive">
                  <table
                    className="table table-hover align-middle mb-0"
                    data-testid="admin-inventory-table"
                  >
                    <thead className="table-light">
                      <tr>
                        <th scope="col">{t("admin.inventory.skuCol")}</th>
                        <th scope="col">{t("admin.inventory.productCol")}</th>
                        <th scope="col">{t("admin.inventory.onHandCol")}</th>
                        <th scope="col">{t("admin.inventory.reservedCol")}</th>
                        <th scope="col">{t("admin.inventory.availableCol")}</th>
                        <th scope="col">{t("admin.inventory.statusCol")}</th>
                        <th scope="col" className="text-end">
                          {t("admin.inventory.actionsCol")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {positions.map((pos) => (
                        <tr key={pos.sku} data-testid={`inventory-row-${pos.sku}`}>
                          <td className="fw-semibold">{pos.sku}</td>
                          <td>{pos.product_name}</td>
                          <td>{pos.quantity_on_hand}</td>
                          <td>{pos.quantity_reserved}</td>
                          <td className="fw-bold">{pos.available_quantity}</td>
                          <td>
                            {pos.available_quantity <= 0 ? (
                              <Badge bg="danger">{t("admin.inventory.outOfStockBadge")}</Badge>
                            ) : pos.is_low_stock ? (
                              <Badge bg="warning" text="dark">
                                {t("admin.inventory.lowStockBadge")}
                              </Badge>
                            ) : (
                              <Badge bg="success">{t("admin.inventory.healthyStockBadge")}</Badge>
                            )}
                          </td>
                          <td className="text-end">
                            <div className="d-inline-flex gap-2">
                              <AppButton
                                type="button"
                                variant="outline-primary"
                                size="sm"
                                onClick={() => openAdjustModal(pos)}
                                data-testid={`adjust-stock-${pos.sku}`}
                              >
                                {t("admin.inventory.adjustBtn")}
                              </AppButton>
                              <AppButton
                                type="button"
                                variant="outline-secondary"
                                size="sm"
                                onClick={() => setHistorySku(pos.sku)}
                                data-testid={`history-stock-${pos.sku}`}
                              >
                                {t("admin.inventory.historyBtn")}
                              </AppButton>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {(posHasPrev || posHasNext) && (
                <nav
                  aria-label={t("admin.inventory.paginationLabel")}
                  className="d-flex justify-content-between align-items-center mt-4"
                  data-testid="admin-inventory-pagination"
                >
                  <AppButton
                    type="button"
                    variant="outline-secondary"
                    disabled={positionsQuery.isFetching || !posHasPrev}
                    onClick={() => updatePositionParams({ page: Math.max(1, posPage - 1) })}
                  >
                    {t("catalog.previousPage")}
                  </AppButton>
                  <span className="small text-muted">
                    {t("admin.inventory.pageLabel")} {posPage}
                  </span>
                  <AppButton
                    type="button"
                    variant="outline-secondary"
                    disabled={positionsQuery.isFetching || !posHasNext}
                    onClick={() => updatePositionParams({ page: posPage + 1 })}
                  >
                    {t("catalog.nextPage")}
                  </AppButton>
                </nav>
              )}
            </>
          )}
        </>
      ) : (
        <div data-testid="admin-inventory-ledger-section">
          <div className="th-card p-3 mb-4">
            <div className="row g-3 align-items-end">
              <div className="col-12 col-md-4">
                <AppInput
                  id="ledger-product"
                  label={t("admin.inventory.filterProductLabel")}
                  value={ledgerProductInput}
                  onChange={(e) => setLedgerProductInput(e.target.value)}
                />
              </div>
              <div className="col-12 col-md-4">
                <AppInput
                  id="ledger-order"
                  label={t("admin.inventory.filterOrderLabel")}
                  value={ledgerOrderInput}
                  onChange={(e) => setLedgerOrderInput(e.target.value)}
                />
              </div>
              <div className="col-12 col-md-4">
                <AppSelect
                  id="ledger-type"
                  label={t("admin.inventory.filterTypeLabel")}
                  value={ledgerType}
                  onChange={(e) => {
                    setLedgerType(e.target.value);
                    setLedgerPage(1);
                  }}
                  options={movementTypeOptions}
                />
              </div>
            </div>
          </div>

          {ledgerQuery.isLoading ? (
            <div data-testid="admin-ledger-loading">
              <TableSkeleton rows={6} />
            </div>
          ) : ledgerQuery.isError ? (
            <div data-testid="admin-ledger-error">
              <ErrorState
                title={
                  ledgerQuery.error?.status === 403
                    ? t("admin.permissionDeniedTitle")
                    : t("admin.inventory.ledgerLoadError")
                }
                message={
                  ledgerQuery.error?.status === 403
                    ? ledgerQuery.error?.message || t("admin.permissionDeniedBody")
                    : ledgerQuery.error?.message || t("common.errorGeneric")
                }
                retryLabel={t("common.retry")}
                onRetry={
                  ledgerQuery.error?.status === 403 ? undefined : () => ledgerQuery.refetch()
                }
              />
            </div>
          ) : movements.length === 0 ? (
            <div data-testid="admin-ledger-empty">
              <EmptyState title={t("admin.inventory.noMovements")} />
            </div>
          ) : (
            <>
              <div className="th-card p-0 overflow-hidden">
                <div className="table-responsive">
                  <table
                    className="table table-hover align-middle mb-0 small"
                    data-testid="admin-ledger-table"
                  >
                    <thead className="table-light">
                      <tr>
                        <th scope="col">{t("admin.inventory.dateCol")}</th>
                        <th scope="col">{t("admin.inventory.skuCol")}</th>
                        <th scope="col">{t("admin.inventory.typeCol")}</th>
                        <th scope="col">{t("admin.inventory.deltaCol")}</th>
                        <th scope="col">{t("admin.inventory.onHandAfterCol")}</th>
                        <th scope="col">{t("admin.inventory.reservedAfterCol")}</th>
                        <th scope="col">{t("admin.inventory.orderCol")}</th>
                        <th scope="col">{t("admin.inventory.actorCol")}</th>
                        <th scope="col">{t("admin.inventory.reasonCol")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {movements.map((mov) => (
                        <tr key={mov.id} data-testid={`ledger-row-${mov.id}`}>
                          <td className="text-muted">
                            {formatDateTime(mov.created_at, { locale })}
                          </td>
                          <td className="fw-semibold">{mov.sku}</td>
                          <td>{t(`admin.inventory.movementTypes.${mov.movement_type}`)}</td>
                          <td
                            className={
                              mov.quantity_delta >= 0
                                ? "text-success fw-semibold"
                                : "text-danger fw-semibold"
                            }
                          >
                            {mov.quantity_delta > 0 ? `+${mov.quantity_delta}` : mov.quantity_delta}
                          </td>
                          <td>{mov.quantity_on_hand_after}</td>
                          <td>{mov.quantity_reserved_after}</td>
                          <td>{mov.order_number || "—"}</td>
                          <td>{mov.performed_by?.name || "—"}</td>
                          <td>{mov.reason || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {(ledgerHasPrev || ledgerHasNext) && (
                <nav
                  aria-label={t("admin.inventory.ledgerPaginationLabel")}
                  className="d-flex justify-content-between align-items-center mt-4"
                  data-testid="admin-ledger-pagination"
                >
                  <AppButton
                    type="button"
                    variant="outline-secondary"
                    disabled={ledgerQuery.isFetching || !ledgerHasPrev}
                    onClick={() => setLedgerPage((p) => Math.max(1, p - 1))}
                  >
                    {t("catalog.previousPage")}
                  </AppButton>
                  <span className="small text-muted">
                    {t("admin.inventory.pageLabel")} {ledgerPage}
                  </span>
                  <AppButton
                    type="button"
                    variant="outline-secondary"
                    disabled={ledgerQuery.isFetching || !ledgerHasNext}
                    onClick={() => setLedgerPage((p) => p + 1)}
                  >
                    {t("catalog.nextPage")}
                  </AppButton>
                </nav>
              )}
            </>
          )}
        </div>
      )}

      {/* Manual Stock Adjustment Modal (API-040) */}
      <AppModal
        show={Boolean(adjustTarget)}
        onHide={() => {
          if (!adjustMutation.isPending) setAdjustTarget(null);
        }}
        title={`${t("admin.inventory.adjustModalTitle")}: ${adjustTarget?.sku || ""}`}
        footer={
          <>
            <AppButton
              type="button"
              variant="outline-secondary"
              onClick={() => setAdjustTarget(null)}
              disabled={adjustMutation.isPending}
            >
              {t("common.cancel")}
            </AppButton>
            <AppButton
              type="submit"
              form="admin-adjust-stock-form"
              variant="primary"
              loading={adjustMutation.isPending}
              disabled={adjustMutation.isPending}
              data-testid="submit-stock-adjustment"
            >
              {adjustMutation.isPending
                ? t("admin.inventory.submittingAdjust")
                : t("admin.inventory.submitAdjustBtn")}
            </AppButton>
          </>
        }
      >
        <form id="admin-adjust-stock-form" onSubmit={handleAdjustSubmit} noValidate>
          {adjustSubmitError && (
            <Alert variant="danger" role="alert" className="mb-3" data-testid="adjust-stock-error">
              {adjustSubmitError}
            </Alert>
          )}
          <AppInput
            id="adjust-delta"
            type="number"
            step="1"
            label={t("admin.inventory.deltaLabel")}
            placeholder={t("admin.inventory.deltaPlaceholder")}
            value={deltaInput}
            onChange={(e) => setDeltaInput(e.target.value)}
            error={adjustErrors.delta}
            required
          />
          <AppTextarea
            id="adjust-reason"
            label={t("admin.inventory.reasonLabel")}
            placeholder={t("admin.inventory.reasonPlaceholder")}
            value={reasonInput}
            onChange={(e) => setReasonInput(e.target.value)}
            error={adjustErrors.reason}
            rows={3}
            required
          />
          <div
            className={`small text-end ${
              trimmedReasonLen > MAX_ADJUSTMENT_REASON_LENGTH
                ? "text-danger fw-semibold"
                : "text-muted"
            }`}
          >
            {trimmedReasonLen} / {MAX_ADJUSTMENT_REASON_LENGTH}
          </div>
        </form>
      </AppModal>

      {/* Single-SKU Recent Movements Modal (API-039) */}
      <AppModal
        show={Boolean(historySku)}
        onHide={() => setHistorySku(null)}
        size="lg"
        title={`${t("admin.inventory.recentMovementsTitle")}: ${historySku || ""}`}
        footer={
          <AppButton type="button" variant="outline-secondary" onClick={() => setHistorySku(null)}>
            {t("common.close")}
          </AppButton>
        }
      >
        {historyQuery.isLoading ? (
          <TableSkeleton rows={4} />
        ) : historyQuery.isError ? (
          <ErrorState
            title={t("admin.inventory.ledgerLoadError")}
            message={historyQuery.error?.message || t("common.errorGeneric")}
            retryLabel={t("common.retry")}
            onRetry={() => historyQuery.refetch()}
          />
        ) : (
          <div data-testid="sku-history-content">
            {Array.isArray(historyQuery.data?.movements) &&
            historyQuery.data.movements.length > 0 ? (
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0 small">
                  <thead>
                    <tr>
                      <th>{t("admin.inventory.dateCol")}</th>
                      <th>{t("admin.inventory.typeCol")}</th>
                      <th>{t("admin.inventory.deltaCol")}</th>
                      <th>{t("admin.inventory.onHandAfterCol")}</th>
                      <th>{t("admin.inventory.reasonCol")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyQuery.data.movements.map((mov) => (
                      <tr key={mov.id}>
                        <td>{formatDateTime(mov.created_at, { locale })}</td>
                        <td>{t(`admin.inventory.movementTypes.${mov.movement_type}`)}</td>
                        <td>
                          {mov.quantity_delta > 0 ? `+${mov.quantity_delta}` : mov.quantity_delta}
                        </td>
                        <td>{mov.quantity_on_hand_after}</td>
                        <td>{mov.reason || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-muted small mb-0">{t("admin.inventory.noMovements")}</p>
            )}
          </div>
        )}
      </AppModal>
    </section>
  );
}
