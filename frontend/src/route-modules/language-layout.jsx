import { Link, Outlet, useLocation, useNavigate } from "react-router";

import { useAuth } from "../contexts/AuthContext.jsx";
import { useLocale } from "../contexts/LocaleContext.jsx";
import { isSupportedLocale } from "../localization/localeConfig.js";

export function loader({ params }) {
  if (!isSupportedLocale(params.lang)) {
    throw new Response("Not Found", { status: 404 });
  }
  return { lang: params.lang };
}

export default function LanguageLayout() {
  const { locale, t, otherLocale, switchLocale } = useLocale();
  const { isAuthenticated, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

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
          className="container d-flex align-items-center justify-content-between py-3"
          aria-label="Main navigation"
        >
          <Link to={`/${locale}/`} className="fw-bold text-decoration-none text-dark fs-5">
            {t("brand.name")}
          </Link>
          <div className="d-flex align-items-center gap-3">
            <Link to={`/${locale}/`} className="text-decoration-none text-secondary">
              {t("nav.home")}
            </Link>
            {isAuthenticated ? (
              <>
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
              onClick={() => switchLocale(otherLocale, location.pathname)}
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
    </div>
  );
}
