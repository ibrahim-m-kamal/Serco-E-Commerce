/**
 * AuthContext (WP-F02): Hybrid JWT (in-memory) + HttpOnly refresh cookie lifecycle.
 *
 * Preserves WP-F01 interface: { user, status, isAuthenticated, role, isSuperAdmin, mustChangePassword }
 * Adds: isInitializing, login, register, logout, logoutAll, clearAuthState, refreshUser.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  broadcastAuthEvent,
  createAuthBroadcastChannel,
  registerAuthEventHandlers,
} from "../services/apiClient.js";
import {
  fetchCurrentUser,
  loginAccount,
  logoutAccount,
  logoutAllSessions,
  refreshSession,
  registerAccount,
} from "../services/authService.js";
import { clearAccessToken, setAccessToken } from "../services/tokenStore.js";

const INITIAL_AUTH_STATE = {
  user: null,
  status: "anonymous", // "initializing" | "anonymous" | "authenticated" | "password_change_required" | "restoration_failed"
  isAuthenticated: false,
  role: null,
  isSuperAdmin: false,
  mustChangePassword: false,
  lastAuthError: null,
};

function stateFromAccount(account) {
  if (!account) {
    return { ...INITIAL_AUTH_STATE };
  }
  const mustChange = Boolean(account.must_change_password);
  return {
    user: account,
    status: mustChange ? "password_change_required" : "authenticated",
    isAuthenticated: true,
    role: account.role || null,
    isSuperAdmin: Boolean(account.is_superuser),
    mustChangePassword: mustChange,
    lastAuthError: null,
  };
}

const AuthContext = createContext(null);

export function AuthProvider({ children, skipInitialRestore = false }) {
  const [authState, setAuthState] = useState(() =>
    typeof window === "undefined" || skipInitialRestore
      ? INITIAL_AUTH_STATE
      : { ...INITIAL_AUTH_STATE, status: "initializing" }
  );
  const authGenerationRef = useRef(0);

  const clearAuthState = useCallback((errorCode = null) => {
    authGenerationRef.current += 1;
    clearAccessToken();
    setAuthState({
      ...INITIAL_AUTH_STATE,
      lastAuthError: errorCode,
    });
  }, []);

  const refreshUser = useCallback(async () => {
    const gen = ++authGenerationRef.current;
    const account = await fetchCurrentUser();
    if (gen === authGenerationRef.current) {
      setAuthState(stateFromAccount(account));
    }
    return account;
  }, []);

  const login = useCallback(async ({ email, password }) => {
    const gen = ++authGenerationRef.current;
    const data = await loginAccount({ email, password });
    setAccessToken(data.access);
    if (gen === authGenerationRef.current) {
      setAuthState(stateFromAccount(data.account));
    }
    broadcastAuthEvent("SESSION_CHANGED", { reason: "LOGIN" });
    return data;
  }, []);

  const register = useCallback(async (payload) => {
    const gen = ++authGenerationRef.current;
    const data = await registerAccount(payload);
    setAccessToken(data.access);
    if (gen === authGenerationRef.current) {
      setAuthState(stateFromAccount(data.account));
    }
    broadcastAuthEvent("SESSION_CHANGED", { reason: "REGISTER" });
    return data;
  }, []);

  const logout = useCallback(async () => {
    clearAuthState();
    try {
      await logoutAccount();
    } catch {
      // Safe cleanup even if cookie/session already expired.
    } finally {
      broadcastAuthEvent("SESSION_CLEARED", { code: "LOGOUT" });
    }
  }, [clearAuthState]);

  const logoutAll = useCallback(async () => {
    try {
      await logoutAllSessions();
    } finally {
      clearAuthState();
      broadcastAuthEvent("SESSION_CLEARED", { code: "LOGOUT_ALL" });
    }
  }, [clearAuthState]);

  useEffect(() => {
    registerAuthEventHandlers({
      onSessionInvalidated: (code) => clearAuthState(code),
      onPasswordChangeRequired: () => {
        setAuthState((prev) =>
          prev.isAuthenticated
            ? { ...prev, status: "password_change_required", mustChangePassword: true }
            : prev
        );
      },
    });
    return () => registerAuthEventHandlers({});
  }, [clearAuthState]);

  // Cross-tab non-secret synchronization via BroadcastChannel("toolhub_auth")
  useEffect(() => {
    return createAuthBroadcastChannel((msg) => {
      if (msg.type === "SESSION_CLEARED") {
        clearAuthState(msg.code || null);
      } else if (msg.type === "SESSION_CHANGED") {
        const gen = ++authGenerationRef.current;
        refreshSession()
          .then(() => fetchCurrentUser())
          .then((account) => {
            if (gen === authGenerationRef.current) {
              setAuthState(stateFromAccount(account));
            }
          })
          .catch(() => {
            if (gen === authGenerationRef.current) {
              clearAuthState();
            }
          });
      }
    });
  }, [clearAuthState]);

  // Browser-only startup session restoration: POST /auth/refresh/ -> GET /auth/me/
  useEffect(() => {
    if (typeof window === "undefined" || skipInitialRestore) {
      return undefined;
    }
    let cancelled = false;
    const gen = ++authGenerationRef.current;

    async function restore() {
      try {
        await refreshSession();
        const account = await fetchCurrentUser();
        if (!cancelled && gen === authGenerationRef.current) {
          setAuthState(stateFromAccount(account));
        }
      } catch (err) {
        if (cancelled || gen !== authGenerationRef.current) return;
        if (err && err.code === "STALE_REFRESH") return;
        clearAccessToken();
        if (err && err.isNetworkError) {
          setAuthState({
            ...INITIAL_AUTH_STATE,
            status: "restoration_failed",
            lastAuthError: err.code,
          });
        } else {
          setAuthState({
            ...INITIAL_AUTH_STATE,
            status: "anonymous",
            lastAuthError: err?.code || null,
          });
        }
      }
    }

    restore();
    return () => {
      cancelled = true;
    };
  }, [skipInitialRestore]);

  const value = useMemo(
    () => ({
      ...authState,
      isInitializing: authState.status === "initializing",
      login,
      register,
      logout,
      logoutAll,
      clearAuthState,
      refreshUser,
    }),
    [authState, login, register, logout, logoutAll, clearAuthState, refreshUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider.");
  }
  return ctx;
}
