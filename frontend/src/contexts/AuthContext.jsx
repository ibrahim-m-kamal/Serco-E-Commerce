/**
 * AuthContext foundation (WP-F01).
 *
 * Strictly minimal safe interface only — login, registration, token refresh,
 * session restoration, and logout belong to WP-F02.
 */
import { createContext, useContext, useMemo, useState } from "react";

const INITIAL_AUTH_STATE = {
  user: null,
  status: "anonymous", // "anonymous" | "authenticated"
  isAuthenticated: false,
  role: null,
  isSuperAdmin: false,
  mustChangePassword: false,
};

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [authState] = useState(INITIAL_AUTH_STATE);

  const value = useMemo(() => ({ ...authState }), [authState]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider.");
  }
  return ctx;
}
