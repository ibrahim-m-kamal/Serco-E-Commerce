/**
 * Global application providers (WP-F01).
 *
 * Exactly THREE business React Contexts:
 *   1. AuthProvider
 *   2. LocaleProvider
 *   3. CartProvider
 * Plus infrastructure providers: QueryClientProvider and ToastContainer.
 */
import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { ToastContainer } from "react-toastify";

import { AuthProvider } from "../contexts/AuthContext.jsx";
import { CartProvider } from "../contexts/CartContext.jsx";
import { LocaleProvider } from "../contexts/LocaleContext.jsx";
import { ThemeProvider } from "../contexts/ThemeContext.jsx";
import { DEFAULT_LOCALE, getLocaleDir } from "../localization/localeConfig.js";
import { ToastCloseButton } from "../utils/notify.js";
import { createQueryClient, getQueryClient } from "./queryClient.js";

export function AppProviders({
  locale = DEFAULT_LOCALE,
  onNavigateLocale,
  queryClient: injectedQueryClient,
  skipInitialRestore = false,
  children,
}) {
  const [client] = useState(
    () =>
      injectedQueryClient ||
      (typeof window === "undefined" ? createQueryClient() : getQueryClient())
  );
  const dir = getLocaleDir(locale);

  return (
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <LocaleProvider locale={locale} onNavigateLocale={onNavigateLocale}>
          <AuthProvider skipInitialRestore={skipInitialRestore}>
            <CartProvider>
              {children}
              <ToastContainer
                position="top-right"
                rtl={dir === "rtl"}
                autoClose={2400}
                limit={3}
                newestOnTop
                closeOnClick={false}
                closeButton={ToastCloseButton}
                pauseOnHover
                hideProgressBar
                className="th-toast-container"
                toastClassName="th-toast"
              />
            </CartProvider>
          </AuthProvider>
        </LocaleProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
