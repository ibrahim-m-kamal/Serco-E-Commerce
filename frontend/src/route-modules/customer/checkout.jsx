import { useEffect, useState } from "react";
import { Alert } from "react-bootstrap";
import { Link } from "react-router";

import { RequireAuth } from "../../app/RequireAuth.jsx";
import { PriceDisplay } from "../../components/common/PriceDisplay.jsx";
import { EmptyState } from "../../components/feedback/EmptyState.jsx";
import { PageSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { AppTextarea } from "../../components/ui/AppTextarea.jsx";
import { useCart } from "../../contexts/CartContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { listMyAddresses, placeOrder } from "../../services/orderService.js";
import { buildPageMeta } from "../../utils/seo.js";

export function meta({ params }) {
  return buildPageMeta({ title: "Checkout", locale: params.lang || "ar", noindex: true });
}

function CheckoutContent() {
  const { locale, t } = useLocale();
  const { lines, serverCart, isLoading: cartLoading, clearAfterCheckout } = useCart();

  const [addresses, setAddresses] = useState([]);
  const [addressMode, setAddressMode] = useState("inline");
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [delivery, setDelivery] = useState({
    recipient_name: "",
    phone: "",
    line1: "",
    line2: "",
    city: "",
    governorate: "",
    postal_code: "",
    country: "Egypt",
  });
  const [customerNote, setCustomerNote] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmedOrder, setConfirmedOrder] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await listMyAddresses();
        if (cancelled) return;
        const list = Array.isArray(res) ? res : Array.isArray(res?.results) ? res.results : [];
        setAddresses(list);
        if (list.length > 0) {
          const def = list.find((a) => a.is_default) || list[0];
          setSelectedAddressId(String(def.id));
          setAddressMode("saved");
        }
      } catch {
        // Fallback cleanly to inline delivery form if addresses cannot be loaded.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (confirmedOrder) {
    return (
      <section className="th-card p-4" data-testid="order-confirmation">
        <h1 className="h2 text-success mb-2">{t("checkout.confirmedTitle")}</h1>
        <p className="text-muted mb-3">{t("checkout.confirmedSubtitle")}</p>
        <dl className="row mb-4">
          <dt className="col-sm-4">{t("checkout.orderNumberLabel")}</dt>
          <dd className="col-sm-8 fw-bold" data-testid="confirmed-order-number">
            {confirmedOrder.order_number}
          </dd>
          <dt className="col-sm-4">{t("checkout.statusLabel")}</dt>
          <dd className="col-sm-8" data-testid="confirmed-order-status">
            {confirmedOrder.status}
          </dd>
          <dt className="col-sm-4">{t("cart.total")}</dt>
          <dd className="col-sm-8 fw-bold">
            <PriceDisplay
              amount={confirmedOrder.total}
              currency={confirmedOrder.currency || "EGP"}
              locale={locale}
            />
          </dd>
        </dl>
        <Link to={`/${locale}/products`} className="btn btn-primary">
          {t("checkout.continueShopping")}
        </Link>
      </section>
    );
  }

  if (cartLoading && lines.length === 0) {
    return <PageSkeleton />;
  }

  if (lines.length === 0) {
    return (
      <EmptyState
        title={t("cart.emptyTitle")}
        description={t("cart.emptyBody")}
        action={
          <Link to={`/${locale}/products`} className="btn btn-primary">
            {t("cart.browseCatalog")}
          </Link>
        }
      />
    );
  }

  function validateForm() {
    const errs = {};
    if (addressMode === "saved") {
      if (!selectedAddressId) {
        errs.address_id = t("checkout.selectAddressRequired");
      }
    } else {
      for (const key of ["recipient_name", "phone", "line1", "city", "governorate"]) {
        if (!delivery[key] || !delivery[key].trim()) {
          errs[key] = t("checkout.validationRequired");
        }
      }
    }
    return errs;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (submitting) return;
    setSubmitError(null);
    const errs = validateForm();
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSubmitting(true);
    try {
      const payload =
        addressMode === "saved"
          ? { address_id: Number(selectedAddressId), customer_note: customerNote }
          : { delivery, customer_note: customerNote };
      const order = await placeOrder(payload);
      clearAfterCheckout();
      setConfirmedOrder(order);
    } catch (err) {
      setSubmitError(err?.message || t("cart.loadError"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section data-testid="checkout-page">
      <h1 className="h2 mb-3">{t("checkout.title")}</h1>
      <Alert variant="info" className="small mb-4">
        {t("checkout.paymentNotice")}
      </Alert>

      {submitError && (
        <Alert variant="danger" role="alert" className="mb-3" data-testid="checkout-error">
          {submitError}
        </Alert>
      )}

      <div className="row g-4">
        <div className="col-12 col-lg-7">
          <form onSubmit={handleSubmit} noValidate className="th-card p-3">
            <h2 className="h5 mb-3">{t("checkout.shippingSection")}</h2>

            {addresses.length > 0 && (
              <div className="d-flex flex-wrap gap-3 mb-3">
                <div className="form-check">
                  <input
                    id="addr-mode-saved"
                    type="radio"
                    name="addressMode"
                    className="form-check-input"
                    checked={addressMode === "saved"}
                    onChange={() => setAddressMode("saved")}
                  />
                  <label htmlFor="addr-mode-saved" className="form-check-label">
                    {t("checkout.savedAddressOption")}
                  </label>
                </div>
                <div className="form-check">
                  <input
                    id="addr-mode-inline"
                    type="radio"
                    name="addressMode"
                    className="form-check-input"
                    checked={addressMode === "inline"}
                    onChange={() => setAddressMode("inline")}
                  />
                  <label htmlFor="addr-mode-inline" className="form-check-label">
                    {t("checkout.newAddressOption")}
                  </label>
                </div>
              </div>
            )}

            {addressMode === "saved" && addresses.length > 0 ? (
              <AppSelect
                id="checkout-address-id"
                label={t("checkout.selectAddressLabel")}
                value={selectedAddressId}
                error={fieldErrors.address_id}
                onChange={(e) => setSelectedAddressId(e.target.value)}
                options={addresses.map((a) => ({
                  value: String(a.id),
                  label: `${a.label || a.recipient_name} — ${a.line1}, ${a.city}`,
                }))}
              />
            ) : (
              <div className="row g-2">
                <div className="col-12 col-md-6">
                  <AppInput
                    id="delivery-recipient"
                    label={t("checkout.recipientName")}
                    value={delivery.recipient_name}
                    error={fieldErrors.recipient_name}
                    onChange={(e) => setDelivery((p) => ({ ...p, recipient_name: e.target.value }))}
                  />
                </div>
                <div className="col-12 col-md-6">
                  <AppInput
                    id="delivery-phone"
                    label={t("checkout.phone")}
                    value={delivery.phone}
                    error={fieldErrors.phone}
                    onChange={(e) => setDelivery((p) => ({ ...p, phone: e.target.value }))}
                  />
                </div>
                <div className="col-12">
                  <AppInput
                    id="delivery-line1"
                    label={t("checkout.line1")}
                    value={delivery.line1}
                    error={fieldErrors.line1}
                    onChange={(e) => setDelivery((p) => ({ ...p, line1: e.target.value }))}
                  />
                </div>
                <div className="col-12">
                  <AppInput
                    id="delivery-line2"
                    label={t("checkout.line2")}
                    value={delivery.line2}
                    onChange={(e) => setDelivery((p) => ({ ...p, line2: e.target.value }))}
                  />
                </div>
                <div className="col-12 col-md-6">
                  <AppInput
                    id="delivery-city"
                    label={t("checkout.city")}
                    value={delivery.city}
                    error={fieldErrors.city}
                    onChange={(e) => setDelivery((p) => ({ ...p, city: e.target.value }))}
                  />
                </div>
                <div className="col-12 col-md-6">
                  <AppInput
                    id="delivery-governorate"
                    label={t("checkout.governorate")}
                    value={delivery.governorate}
                    error={fieldErrors.governorate}
                    onChange={(e) => setDelivery((p) => ({ ...p, governorate: e.target.value }))}
                  />
                </div>
                <div className="col-12 col-md-6">
                  <AppInput
                    id="delivery-postal"
                    label={t("checkout.postalCode")}
                    value={delivery.postal_code}
                    onChange={(e) => setDelivery((p) => ({ ...p, postal_code: e.target.value }))}
                  />
                </div>
                <div className="col-12 col-md-6">
                  <AppInput
                    id="delivery-country"
                    label={t("checkout.country")}
                    value={delivery.country}
                    onChange={(e) => setDelivery((p) => ({ ...p, country: e.target.value }))}
                  />
                </div>
              </div>
            )}

            <div className="mt-2">
              <AppTextarea
                id="checkout-note"
                label={t("checkout.customerNote")}
                value={customerNote}
                onChange={(e) => setCustomerNote(e.target.value)}
                rows={2}
              />
            </div>

            <div className="d-flex flex-wrap gap-2 mt-3">
              <AppButton
                type="submit"
                variant="primary"
                disabled={submitting}
                data-testid="place-order-button"
              >
                {submitting ? t("checkout.placingOrder") : t("checkout.placeOrder")}
              </AppButton>
              <Link to={`/${locale}/cart`} className="btn btn-outline-secondary">
                {t("checkout.backToCart")}
              </Link>
            </div>
          </form>
        </div>

        <div className="col-12 col-lg-5">
          <div className="th-card p-3" data-testid="checkout-summary">
            <h2 className="h5 mb-3">{t("checkout.orderSummary")}</h2>
            <ul className="list-unstyled mb-3 small">
              {lines.map((line) => (
                <li key={line.id || line.product_id} className="d-flex justify-content-between mb-1">
                  <span>
                    {line.name || line.sku} × {line.quantity}
                  </span>
                  {line.line_total && (
                    <PriceDisplay
                      amount={line.line_total}
                      currency={serverCart?.currency || "EGP"}
                      locale={locale}
                    />
                  )}
                </li>
              ))}
            </ul>
            {serverCart && (
              <dl className="row mb-0 small border-top pt-2">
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
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export default function CheckoutRoute() {
  return (
    <RequireAuth allowedRoles={["CUSTOMER"]}>
      <CheckoutContent />
    </RequireAuth>
  );
}
