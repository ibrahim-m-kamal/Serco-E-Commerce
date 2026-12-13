/**
 * UX route guard (WP-F02). Convenience only — backend enforces all security.
 */
import { useEffect } from "react";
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
  const { isInitializing, isAuthenticated, role, mustChangePassword } = useAuth();
  const { locale } = useLocale();
  const location = useLocation();
  const navigate = useNavigate();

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
    } else if (allowedRoles && !allowedRoles.includes(role)) {
      redirectTo = `/${locale}/forbidden`;
    }
  }

  const fromPathname = location.pathname;

  useEffect(() => {
    if (redirectTo) {
      navigate(redirectTo, {
        replace: true,
        state: includeFromState ? { from: fromPathname } : undefined,
      });
    }
  }, [navigate, redirectTo, includeFromState, fromPathname]);

  if (isInitializing || redirectTo) {
    return <PageSkeleton />;
  }

  return children;
}
