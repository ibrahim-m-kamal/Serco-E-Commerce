/**
 * TanStack Query client factory with strict SSR request isolation (WP-F01).
 *
 * - On the server (typeof window === "undefined"): ALWAYS returns a fresh
 *   QueryClient instance per request (never a shared module-level cache).
 * - In the browser: reuses one application-lifetime QueryClient.
 * - Mutations never auto-retry (prevents duplicate unsafe state transitions).
 */
import { QueryClient } from "@tanstack/react-query";

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60 * 1000,
        retry: 1,
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

let browserQueryClient = null;

export function getQueryClient() {
  if (typeof window === "undefined") {
    return createQueryClient();
  }
  if (!browserQueryClient) {
    browserQueryClient = createQueryClient();
  }
  return browserQueryClient;
}
