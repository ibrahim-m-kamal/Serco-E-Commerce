# ToolHub Frontend Architecture (WP-F01)

## Framework & Runtime
- **React 19 (JSX, JavaScript only — no TypeScript)** with **Vite 6** and **React Router v7 Framework Mode** (`ssr: true`, `appDirectory: "src"`).
- **Entry points:** `src/root.jsx`, `src/routes.js`, `src/entry.client.jsx`, `src/entry.server.jsx`.

## Rendering Boundaries
- **Public storefront routes:** SSR-capable via React Router Framework Mode. Server-side public reads use `src/services/serverApiClient.js` (`INTERNAL_API_BASE_URL`), never forwarding cookies or auth headers.
- **Private Customer/Admin routes:** Client-side rendered (CSR) for private data; never prerendered or serialized into public HTML.

## Global Providers
Exactly **three** business React Contexts are registered in `src/app/providers.jsx`:
1. `AuthContext` (minimal foundation in WP-F01; full auth in WP-F02)
2. `LocaleContext` (URL-driven `ar` RTL / `en` LTR, `document.documentElement.lang`/`dir`, guest `localStorage`)
3. `CartContext` (minimal foundation in WP-F01; cart operations in WP-F04)

Infrastructure providers: `QueryClientProvider` (new `QueryClient` per SSR request via `createQueryClient()`; singleton in browser) and `ToastContainer` (`react-toastify`).

## API Client & Same-Origin Proxy
- Browser requests use `src/services/apiClient.js` with relative `baseURL: "/api/v1"`, `withCredentials: true`, and canonical `{ status, code, message, details, isNetworkError }` error normalization (`src/services/apiErrors.js`).
- `INTERNAL_API_BASE_URL` is strictly server-only (`src/services/serverApiClient.js`).
