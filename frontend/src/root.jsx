import {
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  isRouteErrorResponse,
  useNavigate,
  useParams,
} from "react-router";

import "bootstrap/dist/css/bootstrap.min.css";
import "react-loading-skeleton/dist/skeleton.css";
import "react-toastify/dist/ReactToastify.css";
import "./styles/fonts.css";
import "./styles/variables.css";
import "./styles/global.css";
import "./styles/components.css";
import "./styles/animations.css";
import "./styles/landing.css";
import "./styles/customer.css";
import "./styles/admin.css";

import { AppErrorBoundary } from "./app/ErrorBoundary.jsx";
import { AppProviders } from "./app/providers.jsx";
import { DEFAULT_LOCALE, getLocaleDir, isSupportedLocale } from "./localization/localeConfig.js";
import { translate } from "./localization/translations.js";

const EARLY_THEME_SCRIPT = `(function(){try{var p=localStorage.getItem("toolhub.theme");var t=(p==="light"||p==="dark")?p:(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");var r=document.documentElement;r.setAttribute("data-theme",t);r.setAttribute("data-bs-theme",t);r.style.colorScheme=t;}catch(e){}})();`;

export function Layout({ children }) {
  const params = useParams();
  const locale = isSupportedLocale(params.lang) ? params.lang : DEFAULT_LOCALE;
  const dir = getLocaleDir(locale);

  return (
    <html lang={locale} dir={dir} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        <script dangerouslySetInnerHTML={{ __html: EARLY_THEME_SCRIPT }} />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function Root() {
  const params = useParams();
  const navigate = useNavigate();
  const locale = isSupportedLocale(params.lang) ? params.lang : DEFAULT_LOCALE;

  return (
    <AppErrorBoundary>
      <AppProviders locale={locale} onNavigateLocale={(path) => navigate(path)}>
        <Outlet />
      </AppProviders>
    </AppErrorBoundary>
  );
}

export function ErrorBoundary({ error }) {
  const params = useParams();
  const locale = isSupportedLocale(params.lang) ? params.lang : DEFAULT_LOCALE;
  const status = isRouteErrorResponse(error) ? error.status : 500;
  const is404 = status === 404;
  const is403 = status === 403;

  const title = is404
    ? translate(locale, "errors.notFoundTitle")
    : is403
      ? translate(locale, "errors.forbiddenTitle")
      : translate(locale, "errors.serverErrorTitle");

  const body = is404
    ? translate(locale, "errors.notFoundBody")
    : is403
      ? translate(locale, "errors.forbiddenBody")
      : translate(locale, "errors.serverErrorBody");

  return (
    <main className="container py-5 text-center" role="alert">
      <p className="display-6 fw-bold text-primary mb-2">{status}</p>
      <h1 className="h3 mb-3">{title}</h1>
      <p className="text-muted mb-4">{body}</p>
      <a className="btn btn-primary" href={`/${locale}/`}>
        {translate(locale, "errors.backHome")}
      </a>
    </main>
  );
}
