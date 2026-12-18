import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { FiGlobe, FiLogOut, FiMenu, FiSearch, FiShoppingCart } from "react-icons/fi";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";

import { NavDrawer } from "../components/common/NavDrawer.jsx";
import { ThemeSwitcher } from "../components/common/ThemeSwitcher.jsx";
import { useAuth } from "../contexts/AuthContext.jsx";
import { useCart } from "../contexts/CartContext.jsx";
import { useLocale } from "../contexts/LocaleContext.jsx";
import { useTheme } from "../contexts/ThemeContext.jsx";
import { isSupportedLocale } from "../localization/localeConfig.js";
import { fetchQuotationEligibility, quotationQueryKeys } from "../services/quotationService.js";
import { notify } from "../utils/notify.js";

export function loader({ params }) {
  if (!isSupportedLocale(params.lang)) {
    throw new Response("Not Found", { status: 404 });
  }
  return { lang: params.lang };
}

export default function LanguageLayout() {
  const { locale, t, otherLocale, switchLocale } = useLocale();
  const { preference, resolvedTheme, setPreference } = useTheme();
  const { isAuthenticated, role, isSuperAdmin, user, logout } = useAuth();
  const { itemCount, canUseCart } = useCart();
  const location = useLocation();
  const navigate = useNavigate();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [isScrolled, setIsScrolled] = useState(false);

  const isHomeRoute = location.pathname === `/${locale}` || location.pathname === `/${locale}/`;

  useEffect(() => {
    if (!isHomeRoute) return undefined;

    const handleScroll = () => {
      const scrolled = window.scrollY > 24;
      setIsScrolled((prev) => (prev === scrolled ? prev : scrolled));
    };

    const rafId = window.requestAnimationFrame(handleScroll);
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", handleScroll);
    };
  }, [isHomeRoute]);

  const userId = user?.id ?? null;
  const isCustomer = isAuthenticated && role === "CUSTOMER";
  const isCustomerPortalRoute =
    isCustomer &&
    (location.pathname === `/${locale}/account` ||
      location.pathname.startsWith(`/${locale}/account/`) ||
      location.pathname === `/${locale}/products` ||
      location.pathname.startsWith(`/${locale}/products/`) ||
      location.pathname === `/${locale}/cart` ||
      location.pathname === `/${locale}/orders` ||
      location.pathname.startsWith(`/${locale}/orders/`) ||
      location.pathname === `/${locale}/invoices` ||
      location.pathname.startsWith(`/${locale}/invoices/`) ||
      location.pathname === `/${locale}/quotations` ||
      location.pathname.startsWith(`/${locale}/quotations/`));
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

  const themeLabels = {
    group: t("theme.label"),
    light: t("theme.light"),
    dark: t("theme.dark"),
    system: t("theme.system"),
  };

  async function handleSignOut() {
    setDrawerOpen(false);
    await logout();
    notify.success(t("common.toast.logoutSuccess"));
    navigate(`/${locale}/signin`);
  }

  function handleHeaderSearch(e) {
    e.preventDefault();
    const trimmed = searchTerm.trim();
    if (trimmed.length < 3) return;
    setDrawerOpen(false);
    navigate(`/${locale}/products?search=${encodeURIComponent(trimmed)}`);
  }

  if (isCustomerPortalRoute) {
    return <Outlet />;
  }

  return (
    <div className="th-shell">
      <a className="visually-hidden-focusable" href="#main-content">
        {t("nav.skipToContent")}
      </a>
      <header
        className={`th-header${isHomeRoute ? (isScrolled ? " th-header--scrolled" : " th-header--transparent") : ""}`}
      >
        <nav className="container th-navbar-inner" aria-label="Main navigation">
          <div className="d-flex align-items-center gap-2">
            <button
              type="button"
              className="btn btn-outline-secondary btn-sm d-lg-none d-inline-flex align-items-center"
              onClick={() => setDrawerOpen(true)}
              aria-label={t("nav.openMenu")}
              data-testid="mobile-nav-toggle"
            >
              <FiMenu size={18} aria-hidden="true" />
            </button>
            <Link to={`/${locale}/`} className="th-brand-logo-link" aria-label={t("brand.name")}>
              <img
                src="/images/Hazet-Logo.png"
                alt={t("brand.name")}
                className="th-brand-logo-img"
              />
            </Link>
          </div>

          <form
            className="th-header-search d-none d-md-flex"
            onSubmit={handleHeaderSearch}
            role="search"
            data-testid="header-search-form"
          >
            <input
              type="search"
              className="form-control form-control-sm"
              placeholder={t("nav.searchPlaceholder")}
              aria-label={t("nav.searchPlaceholder")}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-sm d-inline-flex align-items-center"
              aria-label={t("nav.searchPlaceholder")}
              disabled={searchTerm.trim().length < 3}
            >
              <FiSearch size={15} aria-hidden="true" />
            </button>
          </form>

          <div className="d-flex flex-wrap align-items-center gap-3">
            <NavLink to={`/${locale}/`} end className="th-nav-link">
              {t("nav.home")}
            </NavLink>
            <NavLink to={`/${locale}/products`} className="th-nav-link">
              {t("nav.catalog")}
            </NavLink>
            {canUseCart && (
              <NavLink
                to={`/${locale}/cart`}
                className="th-nav-link d-inline-flex align-items-center gap-1"
                data-testid="nav-cart-link"
              >
                <FiShoppingCart size={15} aria-hidden="true" />
                <span>{t("cart.navLabel")}</span>
                <span
                  className="badge bg-primary rounded-pill th-tabular"
                  data-testid="nav-cart-count"
                >
                  {itemCount}
                </span>
              </NavLink>
            )}
            {isAuthenticated ? (
              <>
                {isAdmin && (
                  <NavLink
                    to={`/${locale}/admin`}
                    className="th-nav-link fw-semibold text-primary"
                    data-testid="nav-admin-link"
                  >
                    {t("nav.admin")}
                  </NavLink>
                )}
                {role === "CUSTOMER" && (
                  <>
                    <NavLink
                      to={`/${locale}/orders`}
                      className="th-nav-link"
                      data-testid="nav-orders-link"
                    >
                      {t("nav.orders")}
                    </NavLink>
                    <NavLink
                      to={`/${locale}/invoices`}
                      className="th-nav-link"
                      data-testid="nav-invoices-link"
                    >
                      {t("nav.invoices")}
                    </NavLink>
                    {canAccessQuotations && (
                      <NavLink
                        to={`/${locale}/quotations`}
                        className="th-nav-link"
                        data-testid="nav-quotations-link"
                      >
                        {t("nav.quotations")}
                      </NavLink>
                    )}
                  </>
                )}
                <NavLink to={`/${locale}/account/security`} className="th-nav-link">
                  {t("nav.security")}
                </NavLink>
                <button
                  type="button"
                  className="btn btn-outline-secondary btn-sm d-inline-flex align-items-center gap-1"
                  onClick={handleSignOut}
                >
                  <FiLogOut size={14} aria-hidden="true" />
                  <span>{t("nav.signOut")}</span>
                </button>
              </>
            ) : (
              <>
                <NavLink to={`/${locale}/signin`} className="th-nav-link">
                  {t("nav.signIn")}
                </NavLink>
                <Link to={`/${locale}/register`} className="btn btn-primary btn-sm">
                  {t("nav.register")}
                </Link>
              </>
            )}
            <div className="d-none d-xl-inline-flex">
              <ThemeSwitcher
                preference={preference}
                resolvedTheme={resolvedTheme}
                onChange={setPreference}
                labels={themeLabels}
                testId="header-theme-switcher"
              />
            </div>
            <button
              type="button"
              className="th-locale-btn"
              onClick={() => switchLocale(otherLocale, `${location.pathname}${location.search}`)}
              data-testid="locale-switcher"
            >
              <FiGlobe size={14} aria-hidden="true" />
              <span>{t("nav.switchLanguage")}</span>
            </button>
          </div>
        </nav>
      </header>

      <NavDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={t("brand.name")}
        closeLabel={t("nav.closeMenu")}
        testId="mobile-nav-drawer"
      >
        <div className="d-flex flex-column gap-3">
          <form onSubmit={handleHeaderSearch} role="search" className="d-flex gap-2">
            <input
              type="search"
              className="form-control form-control-sm"
              placeholder={t("nav.searchPlaceholder")}
              aria-label={t("nav.searchPlaceholder")}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-sm th-btn-accent"
              aria-label={t("nav.searchPlaceholder")}
              disabled={searchTerm.trim().length < 3}
            >
              <FiSearch size={15} aria-hidden="true" />
            </button>
          </form>
          <Link to={`/${locale}/`} className="th-nav-link" onClick={() => setDrawerOpen(false)}>
            {t("nav.home")}
          </Link>
          <Link
            to={`/${locale}/products`}
            className="th-nav-link"
            onClick={() => setDrawerOpen(false)}
          >
            {t("nav.catalog")}
          </Link>
          <ThemeSwitcher
            preference={preference}
            resolvedTheme={resolvedTheme}
            onChange={setPreference}
            labels={themeLabels}
            testId="drawer-theme-switcher"
          />
        </div>
      </NavDrawer>

      <main id="main-content" className="th-main container py-4">
        <Outlet />
      </main>

      <footer className="th-footer">
        <div className="container py-5">
          <div className="row g-4">
            <div className="col-md-4">
              <Link
                to={`/${locale}/`}
                className="th-brand-logo-link mb-3 bg-white px-2 py-1 rounded-1"
                aria-label={t("brand.name")}
              >
                <img
                  src="/images/Hazet-Logo.png"
                  alt={t("brand.name")}
                  className="th-brand-logo-img"
                />
              </Link>
              <p className="small mb-2">{t("brand.tagline")}</p>
              <p className="small opacity-75 mb-0">{t("footer.copyright")}</p>
            </div>

            <div className="col-6 col-md-2">
              <h2 className="th-footer-heading">{t("footer.storefrontHeading")}</h2>
              <nav aria-label="Footer navigation">
                <ul className="th-footer-list">
                  <li>
                    <Link to={`/${locale}/`} className="th-nav-link">
                      {t("nav.home")}
                    </Link>
                  </li>
                  <li>
                    <Link to={`/${locale}/products`} className="th-nav-link">
                      {t("nav.catalog")}
                    </Link>
                  </li>
                  <li>
                    <Link to={`/${locale}/cart`} className="th-nav-link">
                      {t("cart.navLabel")}
                    </Link>
                  </li>
                </ul>
              </nav>
            </div>

            <div className="col-6 col-md-3">
              <h2 className="th-footer-heading">{t("footer.accountHeading")}</h2>
              <ul className="th-footer-list">
                <li>
                  <Link to={`/${locale}/signin`} className="th-nav-link">
                    {t("nav.signIn")}
                  </Link>
                </li>
                <li>
                  <Link to={`/${locale}/register`} className="th-nav-link">
                    {t("nav.register")}
                  </Link>
                </li>
                <li>
                  <Link to={`/${locale}/orders`} className="th-nav-link">
                    {t("nav.orders")}
                  </Link>
                </li>
                <li>
                  <Link to={`/${locale}/invoices`} className="th-nav-link">
                    {t("nav.invoices")}
                  </Link>
                </li>
              </ul>
            </div>

            <div className="col-md-3">
              <h2 className="th-footer-heading">{t("footer.b2bHeading")}</h2>
              <ul className="th-footer-list">
                <li>
                  <Link
                    to={canAccessQuotations ? `/${locale}/quotations` : `/${locale}/register`}
                    className="th-nav-link"
                  >
                    {t("nav.quotations")}
                  </Link>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
