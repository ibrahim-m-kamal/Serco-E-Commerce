# WP-F06 Full Project Audit & Implementation Readiness Report

**Work Package:** WP-F06 — Admin Shell, Dashboard, Catalog & Inventory Management
**Audit Date:** 2026-12-13
**Audit Mode:** Strictly Read-Only Discovery & Readiness Assessment (zero application code or backend modifications)
**Target File:** `docs/project-management/WP-F06_AUDIT_REPORT.md`

---

## 1. Verified Repository Identity & Current Git State

- **Workspace Root:** `D:/Projects/Serco E-commerce` *(Note: differs in local folder path from the historical `D:\Serco E-commerce Project\Serco-E-Commerce` path, but verified to be the exact authoritative repository via remote and HEAD below.)*
- **Git Remote (`origin`):** `https://github.com/ibrahim-m-kamal/Serco-E-Commerce` (fetch & push) — **MATCH**
- **Current Branch:** `main` — **MATCH**
- **HEAD Commit:** `4a115f3 Complete WP-F05 payments, refunds, and quotations` — **MATCH**
  - Prior commits: `205db4b Implement customer invoice pages and PDF downloads`, `2e671d9 Complete customer orders and billing services`
- **Tracked Modifications:** None (clean working tree for tracked files).
- **Existing Untracked Root Files (preserved untouched):** `git`, `wp-f05-2-routing-review.txt` (plus zero-byte protected files `400`, `404`, `409`).
- **Environment Readiness (confirmed prior to audit):** Python `3.13.17` (`backend/.venv`, `stripe==17.1.0`, `Django==6.1.4`, `manage.py check` PASS), Node `v24.19.0` / npm `11.17.0` (`npm ls --depth=0`, `npm run lint`, `npm run build` PASS).

---

## 2. Executive Summary of WP-F06

- **Backend Readiness:** **100% IMPLEMENTED.** Every single backend endpoint required for WP-F06 (`API-027` through `API-041` and `API-069`) is already implemented, permission-enforced, audited, and covered by backend pytest suites (`test_languages_categories.py`, `test_products_api.py`, `test_product_images.py`, `test_api.py`, `test_services.py`, `test_payments_refunds_wp10.py`).
- **Frontend Readiness:** **NOT STARTED for Admin UI**, with strong reusable foundations from WP-F01–WP-F05 (`RequireAuth`, `AuthContext`, `LocaleContext`, `apiClient`, `apiErrors`, `catalogService`, `DataTable`, `AppModal`, `ConfirmDialog`, `StatusBadge`, `PriceDisplay`, `Skeletons`, `admin.css` placeholder).
- **Key Pre-Implementation Findings Requiring Human Decision (see §10 & §15):**
  1. **Currency Policy Conflict:** Docs (`api-architecture.md §12.4`) reference `EGP`, whereas live backend code (`backend/common/currency.py`, WP-F05-5 Task 4.6) enforces **`USD` for all newly created products** (`require_usd_currency`) while preserving historical `EGP` records.
  2. **Admin Permission Introspection Gap:** `GET /api/v1/auth/me/` (`serialize_account_summary`) returns `role` and `is_superuser`, **not** effective permission codes (`dashboard.read`, `catalog.manage`, `inventory.read`, `inventory.adjust`). Frontend must gate on `role === "ADMIN"` and handle per-endpoint `403 PERMISSION_DENIED` gracefully.
  3. **Category Multi-Language Edit Gap:** `CategorySerializer` (`API-027`/`API-028`) returns a single resolved `name`/`description` rather than a `translations[]` array (unlike `ProductDetailSerializer`, which returns `translations[]` for `ADMIN`).
  4. **Admin Route Prefix & Slash-SKU Pattern:** `api-architecture.md §12.2` shows `/admin/...`, whereas live `frontend/src/routes.js` scopes all routes under `/:lang/...` and uses a splat (`products/*`) for slash-containing SKUs like `HAZET-900/20`.

---

## 3. Authoritative Documents Reviewed

| Document Path | Relevant Sections Inspected |
|---|---|
| `docs/architecture/api-architecture.md` | §12.1–12.6 (Frontend structure, routes, state, localization, Axios, security rules) |
| `docs/api/api-contract-specification.md` | API-027..041 (Categories, Products, Images, Inventory), API-069 (Dashboard Summary) |
| `docs/api/api-data-models.md` | DM-27..DM-39, DM-80 (verified directly against live Django serializers) |
| `docs/api/api-authentication-authorization.md` | Closed 18-code Admin permission catalogue (`dashboard.read`, `catalog.manage`, `inventory.read`, `inventory.adjust`) |
| `docs/use-cases/permission-matrix.md` | Role & Admin permission matrix |
| `docs/database/database-schema.md` | §3.10–3.11 (Inventory & StockMovement), Products & Categories tables |
| `docs/project-management/phase-2-implementation-plan.md` | Backend WP-05 (Catalog) & WP-06 (Inventory) implementation specifications |
| `docs/project-management/toolhub-requirements-v2.md` | Functional & non-functional requirements |

**Note on WP-F06 Written Spec:** There is no standalone `WP-F06` markdown specification file inside `docs/`; the WP-F06 scope is reconstructed from the previously approved Phase 3 Work Package breakdown combined with `docs/architecture/api-architecture.md §12.2` and the implemented backend APIs (`API-027..041`, `API-069`).

---

## 4. Confirmed Scope & Out-of-Scope Boundaries

### In Scope for WP-F06 (Admin Shell, Dashboard, Catalog & Inventory Management)
1. **Admin Shell / Layout & Navigation:** Role-based Admin layout (`RequireAuth allowedRoles={["ADMIN"]}`), responsive sidebar/topbar, locale/RTL switcher, sign-out, link back to storefront, and lazy-loaded Admin route bundle.
2. **Admin Dashboard (`/:lang/admin`):** Live KPI summary from `API-069` (`pending_orders`, `pending_quotations`, `low_stock_products`, `unpaid_confirmed_orders`, `revenue_current_month`), loading/error/403 states, and navigation cards to Admin sections.
3. **Category Management:** List active/inactive categories (`API-027` with `?is_active=`), create category with bilingual translations (`API-029`), edit category translations & activate/deactivate (`API-030`, surfacing `409 CATEGORY_IN_USE`).
4. **Product Management:** Admin product listing with `?is_active=`, `?category=`, `?search=` (min 3 chars), `?ordering=`, cursor pagination (`API-031`); create product with bilingual translations (`API-033`, `USD` currency policy, `409 SKU_ALREADY_EXISTS`, `409 TRANSLATION_REQUIRED`); product detail/edit page with immutable SKU, bilingual translations editor (`API-032`, `API-034`); product image upload (`multipart/form-data`, `.jpg/.jpeg/.png/.webp`, max 5 MB, progress/error handling), metadata edit (`alt_text`, `is_primary`, `display_order`), and delete (`API-035`, `API-036`, `API-037`).
5. **Inventory Management:** Stock positions list with `?low_stock=`, `?category=`, `?search=` (`API-038`); single-SKU stock position + 20 recent movements (`API-039`); manual stock adjustment modal/form (`quantity_delta` non-zero int, `reason` required max 200 chars, handling `409 INSUFFICIENT_STOCK`, `API-040`); read-only filterable Stock Movement ledger (`product`, `order`, `movement_type`, `created_after`, `created_before`, `API-041`).

### Explicitly Out of Scope (Belongs to WP-F07 / WP-F08)
- **WP-F07 (Admin Operations):** Admin Orders management (`/admin/orders`, `/admin/orders/:orderNumber`, confirm/reject/cancel/deliver), Admin Quotations (`/admin/quotations`, `/admin/quotations/:quotationNumber`), Admin Invoices (`/admin/invoices`), Admin Refunds (`/admin/refunds`).
- **WP-F08 (Admin Governance & Settings):** Customer directory & deactivation (`/admin/customers`, `/admin/customers/:id`), Business applications review queue (`/admin/applications`), Admin accounts & custom permissions (`/admin/accounts`, `/admin/accounts/:id`), Audit log viewer (`/admin/audit-log`), Store settings (`/admin/settings`).
- **Backend API changes:** Out of scope for WP-F06 unless explicitly approved.

---

## 5. Dependencies on WP-F01 / WP-F02 & Backend Packages

- **WP-F01 (Reused):** `AppProviders` (3 global contexts: `AuthContext`, `LocaleContext`, `CartContext` + `QueryClientProvider` + `ToastContainer`), `apiClient.js`, `apiErrors.js`, `DataTable`, `PriceDisplay`, `StatusBadge`, `AppModal`, `ConfirmDialog`, `EmptyState`, `ErrorState`, `Skeletons`, `AppButton`, `AppInput`, `AppSelect`, `AppTextarea`, `AppChecks`, `FormField`, `dates.js`, `money.js`, `mediaUrl.js`, `seo.js`, `styles/admin.css`.
- **WP-F02 (Reused):** `RequireAuth` (`allowedRoles={["ADMIN"]}`, `mustChangePassword` redirect to `/:lang/account/security`), `AuthContext` (`role`, `isSuperAdmin`, `isAuthenticated`, `logout`), single-flight JWT refresh + Web Locks + BroadcastChannel.
- **WP-F03 (Reused):** `catalogService.js` (`encodeSkuPath`, `extractCursorParam`, `normalizeProductMedia`, `fetchCategories`, `fetchProducts`, `fetchProductBySku`, `MIN_SEARCH_LENGTH`, `ALLOWED_PRODUCT_ORDERINGS`).
- **Backend Dependencies (Verified Installed & Implemented):** WP-04 (`common/permissions.py`), WP-05 (`apps/products/*`, `apps/localization/*`), WP-06 (`apps/inventory/*`), WP-10 (`apps/billing/views.py::AdminDashboardSummaryView`).

---

## 6. API Contract Mapping (API-027..041 & API-069)

Verified directly against `backend/config/urls.py`, `backend/apps/products/views.py`, `backend/apps/products/serializers.py`, `backend/apps/inventory/views.py`, `backend/apps/inventory/serializers.py`, `backend/apps/billing/views.py`, and `backend/apps/billing/selectors.py`.

| API ID | Method & Endpoint | Permission | Query Params / Request Schema | Response Schema & Pagination | Errors | Backend / Frontend Status |
|---|---|---|---|---|---|---|
| **API-027** | `GET /api/v1/categories/` | Public (`is_active=false` requires active `ADMIN`) | `?is_active=true\|false`, `?page=`, `?page_size=`, `?lang=` | `DefaultPagination` (`count, next, previous, results[]`: `{id, name, description, is_active}`) | `400 VALIDATION_ERROR`, `403 PERMISSION_DENIED` | Backend: **IMPLEMENTED** / Frontend: Public helper in `catalogService.js` (missing `isActive` param) |
| **API-028** | `GET /api/v1/categories/{id}/` | Public (inactive visible to `ADMIN`) | `?lang=` | `{id, name, description, is_active}` *(no `translations[]`)* | `404 NOT_FOUND` | Backend: **IMPLEMENTED** / Frontend: `fetchCategoryById` in `catalogService.js` |
| **API-029** | `POST /api/v1/categories/` | `catalog.manage` | `{translations: [{language_code, name (<=150), description?}], is_active?}` (requires default lang) | `201` `{id, name, description, is_active}` | `400 VALIDATION_ERROR`, `403 PERMISSION_DENIED` | Backend: **IMPLEMENTED** / Frontend: **NOT STARTED** |
| **API-030** | `PATCH /api/v1/categories/{id}/` | `catalog.manage` | `{translations?: [...], is_active?: bool}` | `200` `{id, name, description, is_active}` | `400`, `403`, `404`, `409 CATEGORY_IN_USE` | Backend: **IMPLEMENTED** / Frontend: **NOT STARTED** |
| **API-031** | `GET /api/v1/products/` | Public (`is_active=false` requires `ADMIN`) | `?is_active=`, `?category=`, `?search=` (min 3), `?ordering=` (`id,-id,price,-price,created_at,-created_at`), `?cursor=`, `?page_size=`, `?lang=` | `CatalogCursorPagination` (`next, previous, results[]`: `ProductSummary` + `is_active` for `ADMIN`) | `400`, `403` | Backend: **IMPLEMENTED** / Frontend: Public `fetchProducts` (missing `isActive` param) |
| **API-032** | `GET /api/v1/products/<path:sku>/` | Public (inactive visible to `ADMIN`) | `?lang=` | `ProductDetail` + admin-only `{is_active, translations[], created_at, updated_at}` | `404 NOT_FOUND` | Backend: **IMPLEMENTED** / Frontend: `fetchProductBySku` in `catalogService.js` |
| **API-033** | `POST /api/v1/products/` | `catalog.manage` | `{sku (<=64), category_id, price (>=0), currency? ("USD" only), is_active?, translations: [{language_code, name, description?}]}` | `201` `ProductDetail` (atomically opens `Inventory(0,0)`) | `400`, `403`, `409 SKU_ALREADY_EXISTS`, `409 TRANSLATION_REQUIRED` | Backend: **IMPLEMENTED** / Frontend: **NOT STARTED** |
| **API-034** | `PATCH /api/v1/products/<path:sku>/` | `catalog.manage` | `{category_id?, price?, currency?, is_active?, translations?}` (`sku` immutable) | `200` `ProductDetail` | `400`, `403`, `404`, `409 TRANSLATION_REQUIRED` | Backend: **IMPLEMENTED** / Frontend: **NOT STARTED** |
| **API-035** | `POST /api/v1/products/<path:sku>/images/` | `catalog.manage` | `multipart/form-data`: `image` (required, `<=5MB`, `.jpg/.jpeg/.png/.webp`), `alt_text? (<=200)`, `is_primary?`, `display_order? (0..32767)` | `201` `{id, url, alt_text, is_primary, display_order}` | `400 VALIDATION_ERROR`, `400 IMAGE_INVALID`, `403`, `404` | Backend: **IMPLEMENTED** / Frontend: **NOT STARTED** |
| **API-036** | `PATCH /api/v1/products/<path:sku>/images/{id}/` | `catalog.manage` | `{alt_text?, is_primary?, display_order?}` | `200` `{id, url, alt_text, is_primary, display_order}` | `400`, `403`, `404` | Backend: **IMPLEMENTED** / Frontend: **NOT STARTED** |
| **API-037** | `DELETE /api/v1/products/<path:sku>/images/{id}/` | `catalog.manage` | *(empty)* | `204 No Content` | `403`, `404` | Backend: **IMPLEMENTED** / Frontend: **NOT STARTED** |
| **API-038** | `GET /api/v1/inventory/` | `inventory.read` | `?low_stock=` (>=0), `?category=` (>=1), `?search=` (min 3), `?page=`, `?page_size=`, `?lang=` | `DefaultPagination` (`results[]`: `{sku, product_name, quantity_on_hand, quantity_reserved, available_quantity, is_low_stock, updated_at}`) | `400`, `403` | Backend: **IMPLEMENTED** / Frontend: **NOT STARTED** |
| **API-039** | `GET /api/v1/inventory/<path:sku>/` | `inventory.read` | `?lang=` | `StockPosition` + `movements[]` (20 most recent `StockMovement` items) | `403`, `404` | Backend: **IMPLEMENTED** / Frontend: **NOT STARTED** |
| **API-040** | `POST /api/v1/inventory/<path:sku>/adjustments/` | `inventory.adjust` | `{quantity_delta: int != 0, reason: non-blank str <= 200}` | `201` `StockMovement` (`{id, sku, movement_type, quantity_delta, reserved_delta, quantity_on_hand_after, quantity_reserved_after, order_number, performed_by, reason, created_at}`) | `400`, `403`, `404`, `409 INSUFFICIENT_STOCK` | Backend: **IMPLEMENTED** / Frontend: **NOT STARTED** |
| **API-041** | `GET /api/v1/inventory/movements/` | `inventory.read` | `?product=` (SKU), `?order=` (order_number), `?movement_type=`, `?created_after=`, `?created_before=`, `?page=`, `?page_size=` | `DefaultPagination` (`results[]`: `StockMovement[]`) | `400`, `403` | Backend: **IMPLEMENTED** / Frontend: **NOT STARTED** |
| **API-069** | `GET /api/v1/admin/dashboard/summary/` | `dashboard.read` | *(none)* | `200` `{pending_orders, pending_quotations, low_stock_products, unpaid_confirmed_orders, revenue_current_month: {currency, gross_paid, refunded, net}}` | `403 PERMISSION_DENIED` | Backend: **IMPLEMENTED** / Frontend: **NOT STARTED** |

---

## 7. Frontend Architecture & Existing Implementation Audit

- **Routing (`frontend/src/routes.js`):** Uses React Router Framework Mode with `route(":lang", "route-modules/language-layout.jsx", [...])`. Zero `/admin` routes exist yet. React Router Framework Mode automatically code-splits each route module into its own lazy chunk (confirmed in `npm run build` output).
- **Layouts & CSS:** `frontend/src/styles/admin.css` exists as a 5-line placeholder (`/* Admin dashboard layout tokens (populated in WP-F06..WP-F08) */`). `language-layout.jsx` currently renders the public/customer header and footer; Admin pages need a dedicated Admin shell/layout (`AdminLayout`) so Admin sidebar navigation does not pollute the customer header.
- **Data Fetching:** Uses `@tanstack/react-query` (`QueryClientProvider` in `providers.jsx`) + single shared `apiClient` (`services/apiClient.js`).
- **Uploads (`apiClient.js`):** Default `Content-Type: "application/json"` is set on `apiClient` (`apiClient.js:122`). When uploading `FormData` for `API-035`, Axios requires overriding or deleting `Content-Type` (`headers: { "Content-Type": "multipart/form-data" }` or `undefined` so the browser sets the boundary) — **must be handled carefully in `adminCatalogService.js`!**
- **Reusable Components Ready:** `DataTable`, `AppModal`, `ConfirmDialog`, `StatusBadge`, `PriceDisplay`, `EmptyState`, `ErrorState`, `PageSkeleton`, `TableSkeleton`, `CursorPagination`, `AppButton`, `AppInput`, `AppSelect`, `AppTextarea`, `AppChecks`, `FormField`.

---

## 8. Backend & Data Model Dependency Audit

- **Products (`apps/products/models.py`, `services.py`):**
  - `sku` is unique (`max_length=64`), may contain `/` (e.g., `HAZET-900/20`), and is **immutable** after creation (`ProductUpdateRequestSerializer` omits `sku`).
  - Creating a product atomically creates `Inventory(quantity_on_hand=0, quantity_reserved=0)` (`_open_inventory_position`).
  - Active products require a translation in the store's default language (`ar`), otherwise `409 TRANSLATION_REQUIRED`.
  - Creating an active product in an inactive category raises `400 VALIDATION_ERROR`.
  - New products MUST use `currency="USD"` (`require_usd_currency`).
- **Categories (`apps/products/services.py`):**
  - Creating a category requires a default-language translation (`400 VALIDATION_ERROR`).
  - Deactivating a category that still has active products raises `409 CATEGORY_IN_USE`.
  - `CategorySerializer` does **not** expose `translations[]` (only resolved `name`/`description`).
- **Product Images (`apps/products/image_services.py`):**
  - Strict limits: `<= 5 MB`, extensions `.jpg/.jpeg/.png/.webp`, MIME `image/jpeg`, `image/png`, `image/webp`; backend Pillow-verifies & re-encodes every upload to strip metadata.
  - `alt_text <= 200`, `display_order` `0..32767`, `is_primary` boolean.
- **Inventory & Ledger (`apps/inventory/models.py`, `services.py`):**
  - `available_quantity = quantity_on_hand - quantity_reserved` (computed server-side).
  - `adjust()` requires non-zero strict integer `quantity_delta` and non-blank `reason` (`<= 200` chars). Cannot reduce `quantity_on_hand` below `0` or below `quantity_reserved` (`409 INSUFFICIENT_STOCK`).
  - `StockMovement` is an immutable append-only ledger (`ADMIN_ADJUSTMENT`, `ORDER_RESERVATION`, `ORDER_COMMIT`, `ORDER_RELEASE`, `ORDER_CANCELLATION`, etc.).
- **Admin Permissions (`apps/accounts/services.py:29-63`):**
  - All 4 WP-F06 permissions (`dashboard.read`, `catalog.manage`, `inventory.read`, `inventory.adjust`) are in `ADMIN_BASELINE_PERMISSIONS` (granted by default to `ADMIN` unless explicitly denied by Super Admin). `Super Admin` (`is_superuser=True`) holds all 18 permissions.

---

## 9. WP-F06 Feature-by-Feature Status Matrix

| Feature | Requirement Source | Frontend Status | Backend/API Status | Tests Status | Missing Work | WP-F06 Scope? |
|---|---|---|---|---|---|---|
| Admin shell/layout | `api-architecture.md §12.1–12.2`, `admin.css` | NOT STARTED | N/A | NOT STARTED | Create `AdminLayout` + `admin.css` styles + lazy route nesting | **YES** |
| Admin navigation/sidebar | `api-architecture.md §12.2` | NOT STARTED | N/A | NOT STARTED | Sidebar links for Dashboard, Products, Categories, Inventory (+ disabled/future or omitted WP-F07/08 links) | **YES** |
| Admin dashboard | `API-069`, `api-architecture.md §12.2` | NOT STARTED | IMPLEMENTED | Backend only | `adminDashboardService` + Dashboard KPI cards + 403/error/loading states | **YES** |
| Product listing (admin) | `API-031` | PARTIALLY IMPLEMENTED (public only) | IMPLEMENTED | Public only | Admin table with `is_active` badge/filter, SKU, category, price, stock, edit link | **YES** |
| Product search/filtering | `API-031` | PARTIALLY IMPLEMENTED (public only) | IMPLEMENTED | Public only | Reuse 3-char search + category + `is_active` + ordering + cursor pagination | **YES** |
| Product creation/editing | `API-033`, `API-034` | NOT STARTED | IMPLEMENTED | Backend only | Create/edit forms with USD currency, immutable SKU on edit, `is_active`, category select | **YES** |
| Product details (admin) | `API-032` | NOT STARTED | IMPLEMENTED | Backend only | Admin product detail/edit screen supporting slash SKUs (`admin/products/*`) | **YES** |
| Product translations | `API-032`, `API-033`, `API-034` | NOT STARTED | IMPLEMENTED | Backend only | Bilingual (`ar`/`en`) translation tabs/inputs + default-lang requirement | **YES** |
| Product image upload | `API-035`, `API-036`, `API-037` | NOT STARTED | IMPLEMENTED | Backend only | Multipart upload (5MB/type validation + progress), set primary, alt_text/order edit, delete confirm | **YES** |
| Category listing | `API-027` | PARTIALLY IMPLEMENTED (public only) | IMPLEMENTED | Public only | Admin table with `is_active` filter & page-number pagination | **YES** |
| Category creation/editing | `API-028`, `API-029`, `API-030` | NOT STARTED | IMPLEMENTED *(no `translations[]` on GET)* | Backend only | Create/edit modal or form + `409 CATEGORY_IN_USE` handling | **YES** |
| Inventory overview | `API-038`, `API-039` | NOT STARTED | IMPLEMENTED | Backend only | Stock positions table (`low_stock`, `category`, `search`, page pagination) + SKU detail drawer/modal | **YES** |
| Stock adjustments | `API-040` | NOT STARTED | IMPLEMENTED | Backend only | Adjustment modal (`quantity_delta != 0`, `reason <= 200`), `409 INSUFFICIENT_STOCK` handling, cache invalidation | **YES** |
| Inventory ledger/history | `API-041` | NOT STARTED | IMPLEMENTED | Backend only | Read-only movement ledger table with `product`, `order`, `movement_type`, date range filters | **YES** |
| Loading/skeleton states | `api-architecture.md §12.5` | IMPLEMENTED (shared) | N/A | IMPLEMENTED | Wire `PageSkeleton`/`TableSkeleton` in all Admin screens | **YES** |
| Error states | `api-architecture.md §12.5` | IMPLEMENTED (shared) | IMPLEMENTED | IMPLEMENTED | Wire `ErrorState` + `403`/`404`/`409` handling per screen | **YES** |
| Empty states | `api-architecture.md §12.5` | IMPLEMENTED (shared) | N/A | IMPLEMENTED | Wire `EmptyState` in Dashboard/Products/Categories/Inventory/Ledger | **YES** |
| Localization (EN/AR + RTL) | `api-architecture.md §12.4` | PARTIALLY IMPLEMENTED (no `admin.*` keys) | IMPLEMENTED | IMPLEMENTED (parity test) | Add symmetric `admin.*` keys to `en.js` & `ar.js` | **YES** |
| Responsive behavior | Requirements | IMPLEMENTED (Bootstrap grid) | N/A | PARTIAL | Collapsible mobile Admin sidebar + responsive tables | **YES** |
| Role & permission handling | `api-architecture.md §12.2`, `RequireAuth.jsx` | PARTIALLY IMPLEMENTED (`role` only) | IMPLEMENTED | Customer/Guest only | `RequireAuth allowedRoles={["ADMIN"]}` + per-endpoint `403` handling | **YES** |
| Admin Orders / Quotations / Invoices / Refunds | `api-architecture.md §12.2` | NOT STARTED | IMPLEMENTED | Backend only | Deferred to WP-F07 | **OUT OF SCOPE (WP-F07)** |
| Admin Customers / Applications / Accounts / Audit / Settings | `api-architecture.md §12.2` | NOT STARTED | IMPLEMENTED | Backend only | Deferred to WP-F08 | **OUT OF SCOPE (WP-F08)** |

---

## 10. Missing Requirements & Unresolved Conflicts

1. **Currency Policy Conflict (Docs vs. Backend):** `api-architecture.md §12.4` specifies `EGP`, while `backend/common/currency.py` enforces `USD` for all new products (`400 VALIDATION_ERROR` on `EGP`).
2. **Route Prefix Conflict (Docs vs. Live Router):** `api-architecture.md §12.2` lists `/admin/...`, whereas live `frontend/src/routes.js` nests all routes under `/:lang/...`.
3. **Slash-SKU Route Pattern:** `/admin/products/:sku` will 404 on SKUs containing `/` (e.g., `HAZET-900/20`) unless implemented as a splat route (`admin/products/*`, mirroring `products/*`).
4. **Category Edit Bilingual Pre-Fill:** `API-027`/`API-028` (`CategorySerializer`) do not return `translations[]`. Without backend changes, pre-populating both `ar` and `en` in the edit modal requires fetching `?lang=ar` and `?lang=en` in parallel.
5. **No Dedicated Written WP-F06 Acceptance Criteria Document:** Acceptance criteria must be derived from `api-architecture.md §12`, `api-contract-specification.md`, and the established WP-F02–WP-F05 testing standards (Vitest + MSW + ESLint + Prettier + Client/SSR build).

---

## 11. Testing & Acceptance Criteria

- **Existing Backend Tests (Verified Present):** `apps/products/tests/` (`test_languages_categories.py`, `test_products_api.py`, `test_product_images.py`), `apps/inventory/tests/` (`test_api.py`, `test_services.py`), `apps/billing/tests/` (`test_payments_refunds_wp10.py` covers API-069).
- **Existing Frontend Tests (Verified Present):** 16 Vitest files (104+ tests) + 7 Playwright E2E specs; **0 Admin tests exist yet**.
- **Required WP-F06 Frontend Test Coverage:**
  1. **Unit/Service tests:** `adminCatalogService.js`, `adminInventoryService.js`, `adminDashboardService.js` (query keys, `FormData` multipart upload headers, `encodeSkuPath` for slash SKUs, `quantity_delta != 0` & `reason` validation, `USD` currency default).
  2. **Route & Auth tests:** Guest → `/:lang/signin`, `CUSTOMER` → `/:lang/forbidden`, `ADMIN` with `must_change_password` → `/:lang/account/security`, `ADMIN` access to all WP-F06 routes, `403 PERMISSION_DENIED` graceful fallback per panel.
  3. **Feature Integration (MSW) tests:** Dashboard KPIs; Category CRUD + `409 CATEGORY_IN_USE`; Product list/filter/search/cursor pagination + create (`USD`, `409 SKU_ALREADY_EXISTS`) + edit translations + image upload/primary/delete; Inventory positions + adjustment (`409 INSUFFICIENT_STOCK`, query invalidation) + movement ledger filters; EN/AR RTL parity.
  4. **Quality Gates:** `npm run lint` (0 errors/warnings), `npm run format:check`, `npm run test`, `npm run build` (client + SSR, confirming Admin chunks are code-split).

---

## 12. Risks & Blockers

- **Blockers:** **None.** All backend APIs are implemented and tested; local environment is verified.
- **Technical Risks:**
  1. `apiClient` default `Content-Type: "application/json"` breaking `multipart/form-data` boundary on `API-035` if not explicitly unset/overridden.
  2. Slash-containing SKUs breaking `:sku` route matching if splat `admin/products/*` is not used.
  3. Sending `"EGP"` on `POST /api/v1/products/` failing with `400 VALIDATION_ERROR` under the `USD` currency policy.
  4. Category edit overwriting the other language or showing stale values if dual-lang fetch (`ar` + `en`) is not handled cleanly.

---

## 13. Recommended Implementation Sequence

1. **WP-F06-1 — Services, Query Keys & Localization:** Add `adminDashboardService.js`, `adminCatalogService.js`, `adminInventoryService.js`, symmetric `admin.*` EN/AR keys, and unit/MSW service tests.
2. **WP-F06-2 — Admin Shell, Navigation & Dashboard:** Build `AdminLayout` (`RequireAuth allowedRoles={["ADMIN"]}`), `admin.css`, register routes in `routes.js`, add Admin link in `language-layout.jsx` for `role === "ADMIN"`, and implement Dashboard (`API-069`).
3. **WP-F06-3 — Categories & Products CRUD + Translations + Image Manager:** Implement Categories management (`API-027..030`), Admin Products list (`API-031`), Product Create (`API-033`), Product Detail/Edit + Translations (`API-032`, `API-034`), and Image Upload/Edit/Delete (`API-035..037`).
4. **WP-F06-4 — Inventory Overview, Stock Adjustments & Movement Ledger:** Implement Inventory positions (`API-038`, `API-039`), Stock Adjustment modal (`API-040`), and Movement Ledger (`API-041`), followed by full MSW integration tests and regression/build verification.

---

## 14. Exact Files / Modules Expected in WP-F06

- **New Services:** `frontend/src/services/adminDashboardService.js`, `frontend/src/services/adminCatalogService.js`, `frontend/src/services/adminInventoryService.js`
- **New Route Modules:**
  - `frontend/src/route-modules/admin/admin-layout.jsx`
  - `frontend/src/route-modules/admin/dashboard.jsx`
  - `frontend/src/route-modules/admin/categories.jsx` *(or tab in products — pending Decision #3)*
  - `frontend/src/route-modules/admin/products.jsx`
  - `frontend/src/route-modules/admin/product-new.jsx` *(or modal — pending Decision #4)*
  - `frontend/src/route-modules/admin/product-detail.jsx`
  - `frontend/src/route-modules/admin/inventory.jsx`
- **Modified Existing Files:** `frontend/src/routes.js`, `frontend/src/route-modules/language-layout.jsx` (Admin portal link for `ADMIN`), `frontend/src/styles/admin.css`, `frontend/src/localization/en.js`, `frontend/src/localization/ar.js`
- **New Tests:** `frontend/tests/unit/wp-f06-admin-services.test.js`, `frontend/tests/integration/admin-dashboard-and-shell.test.jsx`, `frontend/tests/integration/admin-catalog.test.jsx`, `frontend/tests/integration/admin-inventory.test.jsx`

---

## 15. Decisions Requiring Human Approval Before Implementation

1. **Admin Route Prefix:** Confirm `/:lang/admin/*` (consistent with current React Router localized SSR/RTL architecture) vs. non-localized `/admin/*`.
2. **Slash-SKU Route Pattern:** Confirm using splat `admin/products/*` (matching storefront `products/*`) so slash-containing SKUs (`HAZET-900/20`) route cleanly without 404s.
3. **Categories UI Placement:** Dedicated route `/:lang/admin/categories` (recommended for clean UX & sidebar nav) vs. a tab inside `/:lang/admin/products`.
4. **Category Bilingual Edit Strategy (without backend changes):** Confirm fetching `GET /api/v1/categories/{id}/?lang=ar` and `?lang=en` in parallel to pre-populate both languages in the edit form.
5. **Product Creation Currency:** Confirm locking/defaulting new product creation to `USD` (matching `backend/common/currency.py`) while displaying each record's returned `currency` (`USD` or historical `EGP`) on read views and Dashboard.
6. **Admin Navigation Entry Point:** Confirm adding an "Admin Dashboard" link in `language-layout.jsx` visible only when `isAuthenticated && role === "ADMIN"`.
