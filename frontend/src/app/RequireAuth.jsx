/**
 * UX route guard (WP-F02). Convenience only — backend enforces all security.
 *
 * Uses a guarded useEffect + useNavigate instead of render-time <Navigate> with
 * inline state objects to prevent SSR StaticRouter warnings and React Router v7
 * Single Fetch abort loops in production mode.
 */
import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";

import { PageSkeleton } from "../components/skeletons/Skeletons.jsx";
import { useAuth } from "../contexts/AuthContext.jsx";
import { useLocale } from "../contexts/LocaleContext.jsx";

export function RequireAuth({
  allowedRoles,
  allowMustChangePassword = false,
  unauthenticatedRedirect = null,
  children,
}) {
  const { isInitializing, isAuthenticated, role, isSuperAdmin, mustChangePassword } = useAuth();
  const { locale } = useLocale();
  const location = useLocation();
  const navigate = useNavigate();
  const lastRedirectKeyRef = useRef(null);

  const hasAllowedRole =
    !allowedRoles ||
    allowedRoles.includes(role) ||
    (isSuperAdmin && (allowedRoles.includes("SUPER_ADMIN") || allowedRoles.includes("ADMIN")));

  let redirectTo = null;
  let includeFromState = false;

  if (!isInitializing) {
    if (!isAuthenticated) {
      if (unauthenticatedRedirect) {
        redirectTo = unauthenticatedRedirect;
      } else {
        redirectTo = `/${locale}/signin`;
        includeFromState = true;
      }
    } else if (mustChangePassword && !allowMustChangePassword) {
      redirectTo = `/${locale}/account/security`;
    } else if (!hasAllowedRole) {
      redirectTo = `/${locale}/forbidden`;
    }
  }

  useEffect(() => {
    if (!redirectTo) {
      lastRedirectKeyRef.current = null;
      return;
    }

    if (location.pathname === redirectTo) {
      return;
    }

    const redirectKey = `${location.pathname}->${redirectTo}`;

    if (lastRedirectKeyRef.current === redirectKey) {
      return;
    }

    lastRedirectKeyRef.current = redirectKey;

    navigate(
      redirectTo,
      includeFromState ? { replace: true, state: { from: location.pathname } } : { replace: true }
    );
  }, [redirectTo, includeFromState, location.pathname, navigate]);

  if (isInitializing || redirectTo) {
    return <PageSkeleton />;
  }

  return children;
}
