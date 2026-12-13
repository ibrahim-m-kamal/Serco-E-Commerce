import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useLocation, useNavigate } from "react-router";

import { useAuth } from "../contexts/AuthContext.jsx";
import { useCart } from "../contexts/CartContext.jsx";
import { useLocale } from "../contexts/LocaleContext.jsx";
import { isSupportedLocale } from "../localization/localeConfig.js";
import { fetchQuotationEligibility, quotationQueryKeys } from "../services/quotationService.js";

export function loader({ params }) {
  if (!isSupportedLocale(params.lang)) {
    throw new Response("Not Found", { status: 404 });
  }
  return { lang: params.lang };
}

export default function LanguageLayout() {
  const { locale, t, otherLocale, switchLocale } = useLocale();
  const { isAuthenticated, role, isSuperAdmin, user, logout } = useAuth();
  const { itemCount, canUseCart } = useCart();
  const location = useLocation();
  const navigate = useNavigate();

  const userId = user?.id ?? null;
  const isCustomer = isAuthenticated && role === "CUSTOMER";
  const isAdmin = isAuthenticated && (role === "ADMIN" || role === "SUPER_ADMIN" || isSuperAdmin);
  const eligibilityQuery = useQuery({
    queryKey: [...quotationQueryKeys.eligibility(), userId],
    queryFn: fetchQuotationEligibility,
    enabled: Boolean(isCustomer && userId !== null),
    retry: false,
    staleTime: 60_000,
  });
  const canAccessQuotations = Boolean(
    isCustomer && userId !== null && eligibilityQuery.data?.isEligible
  );

  async function handleSignOut() {
    await logout();
    navigate(`/${locale}/signin`);
  }

  return (
    <div className="th-shell">
      <a className="visually-hidden-focusable" href="#main-content">
        {t("nav.skipToContent")}
      </a>
      <header className="th-header border-bottom bg-white">
        <nav
          className="container d-flex flex-wrap align-items-center justify-content-between gap-3 py-3"
          aria-label="Main navigation"
        >
          <Link to={`/${locale}/`} className="fw-bold text-decoration-none text-dark fs-5">
            {t("brand.name")}
          </Link>
          <div className="d-flex flex-wrap align-items-center gap-3">
            <Link to={`/${locale}/`} className="text-decoration-none text-secondary">
              {t("nav.home")}
            </Link>
            <Link to={`/${locale}/products`} className="text-decoration-none text-secondary">
              {t("nav.catalog")}
            </Link>
            {canUseCart && (
              <Link
                to={`/${locale}/cart`}
                className="text-decoration-none text-secondary d-inline-flex align-items-center gap-1"
                data-testid="nav-cart-link"
              >
                <span>{t("cart.navLabel")}</span>
                <span className="badge bg-primary rounded-pill" data-testid="nav-cart-count">
                  {itemCount}
                </span>
              </Link>
            )}
            {isAuthenticated ? (
              <>
                {isAdmin && (
                  <Link
                    to={`/${locale}/admin`}
                    className="text-decoration-none fw-semibold text-primary"
                    data-testid="nav-admin-link"
                  >
                    {t("nav.admin")}
                  </Link>
                )}
                {role === "CUSTOMER" && (
                  <>
                    <Link
                      to={`/${locale}/orders`}
                      className="text-decoration-none text-secondary"
                      data-testid="nav-orders-link"
                    >
                      {t("nav.orders")}
                    </Link>
                    <Link
                      to={`/${locale}/invoices`}
                      className="text-decoration-none text-secondary"
                      data-testid="nav-invoices-link"
                    >
                      {t("nav.invoices")}
                    </Link>
                    {canAccessQuotations && (
                      <Link
                        to={`/${locale}/quotations`}
                        className="text-decoration-none text-secondary"
                        data-testid="nav-quotations-link"
                      >
                        {t("nav.quotations")}
                      </Link>
                    )}
                  </>
                )}
                <Link
                  to={`/${locale}/account/security`}
                  className="text-decoration-none text-secondary"
                >
                  {t("nav.security")}
                </Link>
                <button
                  type="button"
                  className="btn btn-outline-danger btn-sm"
                  onClick={handleSignOut}
                >
                  {t("nav.signOut")}
                </button>
              </>
            ) : (
              <>
                <Link to={`/${locale}/signin`} className="text-decoration-none text-secondary">
                  {t("nav.signIn")}
                </Link>
                <Link to={`/${locale}/register`} className="btn btn-primary btn-sm">
                  {t("nav.register")}
                </Link>
              </>
            )}
            <button
              type="button"
              className="btn btn-outline-secondary btn-sm"
              onClick={() => switchLocale(otherLocale, `${location.pathname}${location.search}`)}
              data-testid="locale-switcher"
            >
              {t("nav.switchLanguage")}
            </button>
          </div>
        </nav>
      </header>
      <main id="main-content" className="th-main container py-4">
        <Outlet />
      </main>
      <footer className="th-footer border-top bg-white mt-auto">
        <div className="container py-4 d-flex flex-wrap align-items-center justify-content-between gap-3">
          <div>
            <p className="fw-bold mb-1 text-dark">{t("brand.name")}</p>
            <p className="small text-muted mb-0">{t("brand.tagline")}</p>
          </div>
          <nav aria-label="Footer navigation" className="d-flex flex-wrap align-items-center gap-3">
            <Link to={`/${locale}/`} className="small text-decoration-none text-secondary">
              {t("nav.home")}
            </Link>
            <Link to={`/${locale}/products`} className="small text-decoration-none text-secondary">
              {t("nav.catalog")}
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
