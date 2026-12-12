/**
 * UX route guard (WP-F02). Convenience only — backend enforces all security.
 */
import { Navigate, useLocation } from "react-router";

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

  if (isInitializing) {
    return <PageSkeleton />;
  }

  if (!isAuthenticated) {
    if (unauthenticatedRedirect) {
      return <Navigate to={unauthenticatedRedirect} replace />;
    }
    return <Navigate to={`/${locale}/signin`} state={{ from: location.pathname }} replace />;
  }

  if (mustChangePassword && !allowMustChangePassword) {
    return <Navigate to={`/${locale}/account/security`} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(role)) {
    return <Navigate to={`/${locale}/forbidden`} replace />;
  }

  return children;
}
