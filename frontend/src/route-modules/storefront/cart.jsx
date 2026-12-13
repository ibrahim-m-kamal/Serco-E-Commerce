import { useState } from "react";
import { Alert } from "react-bootstrap";
import { Link } from "react-router";

import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { ErrorState } from "../../components/feedback/ErrorState.jsx";
import { PageSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { useCart } from "../../contexts/CartContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { encodeSkuPath } from "../../services/catalogService.js";
import { resolveMediaUrl } from "../../utils/mediaUrl.js";
import { buildPageMeta } from "../../utils/seo.js";

export function meta({ params }) {
  return buildPageMeta({ title: "Shopping Cart", locale: params.lang || "ar", noindex: true });
}

export default function CartRoute() {
  const { locale, t } = useLocale();
  const {
    isGuest,
    isCustomer,
    canUseCart,
    lines,
    serverCart,
    isLoading,
    error,
    mergeNotice,
    mergeUncertain,
    updateQuantity,
    removeItem,
    refreshCart,
    retryGuestMerge,
    dismissGuestCart,
    clearMergeNotice,
  } = useCart();

  const [busyId, setBusyId] = useState(null);
  const [actionError, setActionError] = useState(null);

  if (!canUseCart) {
    return (
      <section data-testid="cart-page">
        <h1 className="h2 mb-3">{t("cart.title")}</h1>
        <Alert variant="info">{t("cart.adminCartDisabled")}</Alert>
      </section>
    );
  }

  async function handleQtyChange(lineKey, nextQty) {
    if (nextQty < 1 || busyId !== null) return;
    setActionError(null);
    setBusyId(lineKey);
    try {
      await updateQuantity(lineKey, nextQty);
    } catch (err) {
      setActionError(err?.message || t("cart.loadError"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleRemove(lineKey) {
    if (busyId !== null) return;
    setActionError(null);
    setBusyId(lineKey);
    try {
      await removeItem(lineKey);
    } catch (err) {
      setActionError(err?.message || t("cart.loadError"));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section data-testid="cart-page">
      <h1 className="h2 mb-3">{t("cart.title")}</h1>

      {mergeUncertain && (
        <Alert variant="warning" className="mb-3" data-testid="merge-uncertain-banner">
          <div className="fw-semibold mb-1">{t("cart.mergeUncertainTitle")}</div>
          <p className="mb-2 small">{t("cart.mergeUncertainBody")}</p>
          <div className="d-flex flex-wrap gap-2">
            <AppButton type="button" size="sm" variant="warning" onClick={retryGuestMerge}>
              {t("cart.retryMerge")}
            </AppButton>
            <AppButton type="button" size="sm" variant="outline-secondary" onClick={dismissGuestCart}>
              {t("cart.dismissGuestCart")}
            </AppButton>
          </div>
        </Alert>
      )}

      {mergeNotice && (
        <Alert
          variant="info"
          dismissible
          onClose={clearMergeNotice}
          className="mb-3"
          data-testid="merge-notice-banner"
        >
          <div className="fw-semibold mb-1">{t("cart.mergeNoticeTitle")}</div>
          {mergeNotice.dropped.length > 0 && (
            <p className="mb-1 small">
              {t("cart.mergeDroppedLabel")}:{" "}
              {mergeNotice.dropped.map((d) => d.sku || `#${d.product_id}`).join(", ")}
            </p>
          )}
          {mergeNotice.capped.length > 0 && (
            <p className="mb-0 small">
              {t("cart.mergeCappedLabel")}:{" "}
              {mergeNotice.capped.map((c) => `${c.sku} (${c.final_quantity ?? c.quantity})`).join(", ")}
            </p>
          )}
        </Alert>
      )}

      {actionError && (
        <Alert variant="danger" role="alert" className="mb-3">
          {actionError}
        </Alert>
      )}

      {isLoading && lines.length === 0 ? (
        <PageSkeleton />
      ) : error && !mergeUncertain && lines.length === 0 ? (
        <ErrorState message={error.message || t("cart.loadError")} onRetry={refreshCart} />
      ) : lines.length === 0 ? (
        <EmptyState
          title={t("cart.emptyTitle")}
          description={t("cart.emptyBody")}
          action={
            <Link to={`/${locale}/products`} className="btn btn-primary">
              {t("cart.browseCatalog")}
            </Link>
          }
        />
      ) : (
        <div className="row g-4">
          <div className="col-12 col-lg-8">
            <div className="d-flex flex-column gap-3">
              {lines.map((line) => {
                const lineKey = isCustomer ? line.id : line.product_id;
                const sku = line.sku;
                const name = line.name || sku;
                const imgUrl = resolveMediaUrl(line.image_url || line.primary_image?.url);
                const href = `/${locale}/products/${encodeSkuPath(sku)}`;
                const isBusy = busyId === lineKey;

                return (
                  <div
                    key={lineKey}
                    className="th-card p-3 d-flex flex-wrap align-items-center justify-content-between gap-3"
                    data-testid="cart-line"
                  >
                    <div className="d-flex align-items-center gap-3">
                      {imgUrl && (
                        <img
                          src={imgUrl}
                          alt={name}
                          width={64}
                          height={64}
                          className="rounded bg-light"
                          style={{ objectFit: "contain" }}
                        />
                      )}
                      <div>
                        <Link to={href} className="fw-semibold text-decoration-none text-dark d-block">
                          {name}
                        </Link>
                        <span className="small text-muted d-block">{sku}</span>
                        {isCustomer && line.unit_price && (
                          <PriceDisplay
                            amount={line.unit_price}
                            currency={serverCart?.currency || "EGP"}
                            locale={locale}
                            className="small fw-semibold"
                          />
                        )}
                      </div>
                    </div>

                    <div className="d-flex align-items-center gap-2">
                      <AppButton
                        type="button"
                        size="sm"
                        variant="outline-secondary"
                        disabled={isBusy || line.quantity <= 1}
                        aria-label={`${t("cart.quantityLabel")} -`}
                        onClick={() => handleQtyChange(lineKey, line.quantity - 1)}
                      >
                        -
                      </AppButton>
                      <span className="px-2 fw-semibold" data-testid="cart-line-qty">
                        {line.quantity}
                      </span>
                      <AppButton
                        type="button"
                        size="sm"
                        variant="outline-secondary"
                        disabled={isBusy}
                        aria-label={`${t("cart.quantityLabel")} +`}
                        onClick={() => handleQtyChange(lineKey, line.quantity + 1)}
                      >
                        +
                      </AppButton>
                      <AppButton
                        type="button"
                        size="sm"
                        variant="outline-danger"
                        disabled={isBusy}
                        onClick={() => handleRemove(lineKey)}
                      >
                        {t("cart.remove")}
                      </AppButton>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="col-12 col-lg-4">
            <div className="th-card p-3" data-testid="cart-summary">
              <h2 className="h5 mb-3">{t("checkout.orderSummary")}</h2>
              {isCustomer && serverCart ? (
                <dl className="row mb-3 small">
                  <dt className="col-6 text-muted">{t("cart.subtotal")}</dt>
                  <dd className="col-6 text-end">
                    <PriceDisplay
                      amount={serverCart.subtotal}
                      currency={serverCart.currency || "EGP"}
                      locale={locale}
                    />
                  </dd>
                  {serverCart.vat_amount !== undefined && (
                    <>
                      <dt className="col-6 text-muted">{t("cart.vat")}</dt>
                      <dd className="col-6 text-end">
                        <PriceDisplay
                          amount={serverCart.vat_amount}
                          currency={serverCart.currency || "EGP"}
                          locale={locale}
                        />
                      </dd>
                    </>
                  )}
                  {serverCart.shipping_fee !== undefined && (
                    <>
                      <dt className="col-6 text-muted">{t("cart.shippingFee")}</dt>
                      <dd className="col-6 text-end">
                        <PriceDisplay
                          amount={serverCart.shipping_fee}
                          currency={serverCart.currency || "EGP"}
                          locale={locale}
                        />
                      </dd>
                    </>
                  )}
                  {serverCart.total !== undefined && (
                    <>
                      <dt className="col-6 fw-bold border-top pt-2">{t("cart.total")}</dt>
                      <dd className="col-6 text-end fw-bold border-top pt-2">
                        <PriceDisplay
                          amount={serverCart.total}
                          currency={serverCart.currency || "EGP"}
                          locale={locale}
                        />
                      </dd>
                    </>
                  )}
                </dl>
              ) : (
                <p className="small text-muted mb-3" data-testid="guest-cart-price-hint">
                  {t("cart.guestPriceHint")}
                </p>
              )}

              {isGuest ? (
                <Link
                  to={`/${locale}/signin`}
                  state={{ from: `/${locale}/checkout` }}
                  className="btn btn-primary w-100"
                  data-testid="cart-signin-checkout"
                >
                  {t("cart.signInToCheckout")}
                </Link>
              ) : (
                <Link
                  to={`/${locale}/checkout`}
                  className="btn btn-primary w-100"
                  data-testid="proceed-to-checkout"
                >
                  {t("cart.proceedToCheckout")}
                </Link>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
