# ToolHub Phase 2 Implementation Plan (Backend APIs & Business Modules)

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce — الشركة المصرية المتحدة للتجارة) |
| Document | `docs/project-management/phase-2-implementation-plan.md` |
| Phase | Phase 2 — Backend API & Business Module Implementation Planning |
| Status | **Planning Artifact** (No Phase 2 application code authorized or implemented) |
| Date | 10 December 2026 |
| Repository Branch / HEAD | `main` (`origin/main`) at `f2e0402c076fd1cfd7c3ac6338739386a557374d` (`feat(backend): implement Phase 1 foundation`) |
| Authoritative Baselines | Requirements Baseline V3 (`toolhub-requirements-v2.md`, Rules 1–28), Database Design v1.2 (rev 8, 27 tables, 45 FKs), System Architecture v1.3.1 (`AD-01`–`AD-43`), API Contract v1.1.1 (`API-001`–`API-084`, `DM-01`–`DM-81`, 48 error codes, 18 permission codes, `AQ-01`–`AQ-17`), Use Cases Package v1.4 (`UC-AA-01`–`UC-AA-25`) |
| Phase 1 Verification Baseline | Formally accepted; 25/25 tests passed (including 6/6 PostgreSQL 16 integration tests) on both developer machines |

---

## 1. Phase 1 Implemented Baseline & Remaining Delta

Phase 1 (`f2e0402c076fd1cfd7c3ac6338739386a557374d`) established the Django 5.2 / DRF / PostgreSQL 16 skeleton and **10 of the 27 approved tables**:

| Component | What Phase 1 Already Implemented | What Remains for Phase 2 |
| --- | --- | --- |
| **Django Project & Settings** (`backend/config/`) | `settings/{base,dev,prod,test}.py` (PostgreSQL 16 only, `AUTH_USER_MODEL = "accounts.Account"`, `TIME_ZONE = "Africa/Cairo"`, `USE_TZ = True`, `COERCE_DECIMAL_TO_STRING = True`, `JWT_SIGNING_KEY`, SMTP env vars, dev-only `/django-admin/` per `AD-43`) | Add DB-backed `CACHES` (`AD-40`), DRF `DEFAULT_AUTHENTICATION_CLASSES`, `DEFAULT_PERMISSION_CLASSES` (including `PasswordChangeRequired`), DRF throttle rates, and module URL includes under `/api/v1/` |
| **Shared Infrastructure** (`backend/common/`) | `TimestampedModel`, `DefaultPagination`, `CatalogCursorPagination` (`-created_at`), basic `toolhub_exception_handler`, `HealthView` (`API-084`: `GET /api/v1/health/`) | Expand `common/exceptions.py` for all 48 approved error codes, `{field, code, message}` `field_errors` normalization, bilingual messages & `request_id`; create `common/permissions.py` & `common/localization.py`; parameterize `CatalogCursorPagination` ordering (`id` for catalog, `(placed_at, id)` for orders) |
| **`accounts` app** (`backend/apps/accounts/`) | All 8 models (`Account` custom User in Migration 1, `CustomerProfile`, `Address`, `Session`, `RefreshToken`, `AuditLog`, `AdminPermission`, `AccountToken`), migrations `0001`–`0003`, `managers.py`, `forms.py`, `admin.py`, model tests | Implement `services.py`, `selectors.py`, `permissions.py`, `serializers.py`, `views.py`, `urls.py`, `mail.py` (post-commit SMTP), and all 37 `accounts` endpoints (`API-001`–`025`, `API-070`–`081`) |
| **`localization` app** (`backend/apps/localization/`) | `Language` model + seed migration (`ar` default, `en`), `selectors.py`, `services.py` (`sync_default_language_flag`, `set_language_active`), model tests | Add `CategoryTranslation` & `ProductTranslation` (with `pg_trgm` GIN indexes), `upsert_translations`, `resolve_translation`, and `API-026` (`GET /api/v1/languages/`) |
| **`store_settings` app** (`backend/apps/store_settings/`) | `StoreSetting` singleton model + seed migration (`0.1400` VAT, `EGP`, `48`h, `'ar'`), `selectors.py`, `services.py` (`update_settings`), model tests | Add serializers/views/URLs for `API-082`, `API-083` (`GET`/`PATCH /api/v1/admin/settings/`), audit logging, and `API-069` (`GET /api/v1/admin/dashboard/summary/`) |
| **Uncreated Business Apps (6 apps, 17 tables)** | Not started | Create & migrate `products` (3 tables), `inventory` (2 tables), `cart` (2 tables), `orders` (2 tables), `quotations` (2 tables), `billing` (4 tables), plus `localization` translation models (2 tables); implement `API-027`–`API-068` and 2 scheduled management commands |
| **Dependencies** (`backend/requirements/`) | `Django`, `djangorestframework`, `psycopg[binary]`, `django-environ`, `django-cors-headers`, `pytest`, `pytest-django`, `gunicorn` | Add `PyJWT` (HS256 JWT), `Pillow` (image upload validation), and `fpdf2` + `uharfbuzz` (approved per `AD-24`; spike-tested baseline `fpdf2==2.9.0`, `uharfbuzz==0.57.0`; final production pins to be verified when implementation dependencies are introduced) |

---

## A. Phase 2 Scope and Boundaries

### A.1 Explicit In-Scope Modules and API Operations
Phase 2 covers all **9 backend modules** and all remaining **83 approved API operations (`API-001` through `API-083`)** under `/api/v1/` (`API-084` `GET /api/v1/health/` is already implemented in Phase 1):

1. **Authentication & Sessions (`accounts`, 15 ops):** `API-001`–`API-015` (registration, sign-in, refresh rotation/reuse detection, logout, logout-all, session list/revoke, password reset request/confirm, email change request/confirm, `auth/me`, password change, Super Admin-assisted reset, two-call customer self-reactivation).
2. **Profile, Addresses & Business Lifecycle (`accounts`, 10 ops):** `API-016`–`API-025` (`me/` read/update, `me/close/`, address book CRUD, business application submit/resubmit/status read).
3. **Administration, Governance & Store Settings (`accounts` & `store_settings`, 15 ops):** `API-069`–`API-083` (dashboard summary, customer list/detail/status, business review queue/approve/reject, admin accounts list/create/suspend-reinstate, custom `ALLOW`/`DENY` permissions, audit-log query, store settings read/update).
4. **Catalog & Localization (`localization` & `products`, 12 ops):** `API-026`–`API-037` (active languages, category list/detail/create/update, product list/search/detail with guest vs. customer serialization, product create/update/activate, product image upload/order/primary/delete).
5. **Inventory (`inventory`, 4 ops):** `API-038`–`API-041` (stock positions/low-stock list, single-SKU detail + recent movements, manual `ADMIN_ADJUSTMENT`, stock ledger query).
6. **Cart (`cart`, 5 ops):** `API-042`–`API-046` (server cart read, add/update/delete item, guest cart merge at sign-in).
7. **Orders (`orders`, 7 ops):** `API-047`–`API-053` (checkout from cart with stock reservation, order list/detail, confirm with atomic stock commit & invoice issuance, reject, cancel, mark delivered).
8. **Quotations / RFQ (`quotations`, 7 ops):** `API-054`–`API-060` (submit RFQ, list/detail, admin respond with quoted prices & validity, convert to order once, customer cancel, admin reject).
9. **Billing, Invoices, Payments & Refunds (`billing`, 8 ops):** `API-061`–`API-068` (invoice list/detail/on-demand PDF, payment attempts list/record, refund list/request with idempotency key/process).

### A.2 Explicit Out-of-Scope Functionality
Preserved verbatim from `architecture-overview.md` §8, `database-schema.md` §14, and `api-traceability-matrix.md` §8:
- **React Frontend (`frontend/`):** Explicitly outside Phase 2.
- **Legal company information change request & review flow (`AQ-06`):** Deferred; legal fields remain read-only (`400 FIELD_NOT_WRITABLE`), though `customers.legal.review` stays in the 18-code catalogue.
- **Real payment gateways & card storage:** Simulated methods only (`CASH_ON_DELIVERY`, `BANK_TRANSFER`, `SIMULATED_CARD`); zero PAN/CVV/expiry/gateway tokens stored (`RB-17`, `RB-18`).
- **Egyptian electronic invoicing & credit notes:** No tax authority submission payload or credit-note table (`R4`, `A31`, `A36`).
- **Customer returns & automatic restocking on refund:** Cancelling `DELIVERED` orders is refused (`A6`); refunds never touch `inventory` (`A35`).
- **Courier/shipping logistics & address-based shipping calculation:** Fixed/zero shipping fee only (`RB-06`); admin manually marks `DELIVERED`.
- **SMS, marketing emails, order/invoice email notifications:** Email is strictly limited to account-link flows (`AD-36`).
- **Multi-warehouse stock, multiple currencies, B2B price lists, sub-categories, non-HAZET brands, product variants, tool kits/sets.**
- **External breached-password API (`A-19`), multiple business contacts (`A-14`), Redis/Celery/Kubernetes/read-replicas (`AD-23`).**

### A.3 External Integrations & Scheduled Operations
- **SMTP Mail Provider (`AD-36`):** The sole outbound network integration. Django's SMTP backend (`accounts/mail.py`) sends `PASSWORD_RESET`, `EMAIL_CHANGE`, and `REACTIVATION` links strictly inside `transaction.on_commit()` with 1 retry and error-level logging on failure (never rolling back the token row; endpoint still returns `202` or `200`).
- **Scheduled Management Commands (`AD-23`, `system-diagrams.md` Diagram 5):**
  1. `orders.expire_reservations` (run every ≤15 minutes): processes lapsed `PENDING_REVIEW` orders one transaction per order, releases `quantity_reserved`, writes `ORDER_RESERVATION_RELEASE`, cancels with `'reservation expired'`.
  2. `quotations.expire_lapsed` (periodic): transitions `QUOTED` RFQs past `valid_until` to `EXPIRED` one transaction per quotation.

---

## B. Module Dependency Analysis

### B.1 Per-Module Ownership, Dependencies & Boundaries

| Module | Owned Tables | Depends On (Code) | Dependents | Services & Selectors | APIs | Permissions & Audit | Transaction Boundaries |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `localization` | `language` *(P1)*, `category_translation`, `product_translation` | **None** (lazy FKs to `category`, `product`) | `accounts`, `store_settings`, `products`, `common/localization` | `sync_default_language_flag` *(P1)*, `set_language_active` *(P1)*, `upsert_translations`, `resolve_translation`, `list_active_languages` | `API-026` | `AllowAny` | `upsert_translations` runs in caller's (`products`) transaction |
| `store_settings` | `store_setting` *(P1)* | `localization` | `orders`, `quotations`, `billing` | `current()` (read-only), `update_settings()` *(P1)*, `dashboard_summary()` | `API-069`, `API-082`, `API-083` | `settings.manage`, `dashboard.read`; `SETTINGS_UPDATED` | `update_settings` locks row `pk=1` & syncs `language.is_default` atomically |
| `accounts` | `account`, `customer_profile`, `address`, `session`, `refresh_token`, `account_token`, `admin_permission`, `audit_log` *(all 8 P1)* | `localization` *(+ see §B.2 re: `cart`)* | `cart`, `orders`, `quotations`, `inventory` (FK), `billing` (FK) | `register_customer`, `sign_in`, `rotate_refresh_token`, `revoke_session`, `revoke_all_sessions`, `request_password_reset`, `confirm_password_reset`, `request_email_change`, `confirm_email_change`, `change_password`, `request_reactivation`, `confirm_reactivation`, `close_account`, `update_profile`, `address_*`, `submit_business_application`, `review_business_application`, `create_admin_account`, `set_admin_status`, `set_account_status`, `set_admin_permission`, `effective_permissions`, `record_audit`, `send_account_link` | `API-001`–`025`, `API-070`–`081` | `AllowAny`, `IsAuthenticated`, `PasswordChangeRequired`, `IsCustomer`, `IsAdmin`, `IsSuperAdmin`, `HasAdminPermission`; 25+ auth/governance audit codes | Atomic per operation; `send_account_link` via `on_commit`; `FAILURE` audit rows written on independent post-rollback connection |
| `products` | `category`, `product`, `product_image` | `localization`, `inventory` | `cart`, `orders`, `quotations`, `billing` (FK) | `create_category`, `update_category`, `create_product`, `update_product`, `set_product_active`, `upload_image`, `update_image`, `delete_image`, catalog selectors (guest vs. customer) | `API-027`–`037` | `AllowAny` (reads), `catalog.manage`; `CATEGORY_*`, `PRODUCT_*`, `PRODUCT_IMAGE_*` | `create_product` opens `inventory` position & writes translations in 1 `atomic()` tx |
| `inventory` | `inventory`, `stock_movement` | **None** in code (lazy FKs to `product`, `sales_order`, `account`) | `products`, `orders` | `open_stock_position`, `reserve`, `commit`, `release`, `restore`, `adjust`, stock/ledger selectors | `API-038`–`041` | `inventory.read`, `inventory.adjust`; `INVENTORY_ADJUSTED` | `open/reserve/commit/release/restore` run in **caller's transaction**; `SELECT FOR UPDATE` sorted ascending `product_id` |
| `cart` | `cart`, `cart_item` | `accounts`, `products` | `orders` | `ensure_cart`, `get_cart`, `add_item`, `update_item`, `remove_item`, `clear`, `merge_guest_cart` | `API-042`–`046` | `IsCustomer` (own only) | `clear` runs in `orders.place_order` tx; `merge_guest_cart` locks `cart` + `cart_item` |
| `orders` | `sales_order`, `sales_order_item` | `accounts`, `products`, `inventory`, `cart`, `store_settings`, `billing` *(lazy FK to `quotation`)* | `quotations`, `billing` (lazy FK) | `place_order`, `place_order_from_quotation`, `confirm_order`, `reject_order`, `cancel_order`, `mark_delivered`, `expire_reservations`, order selectors | `API-047`–`053` | `IsCustomer` (own), `orders.manage`; `ORDER_*` | `confirm_order` locks order + inventory ascending + calls `billing.issue_invoice`; `cancel_order` (`CONFIRMED`) restores stock + voids invoice + calls `billing.refund_remaining` |
| `quotations` | `quotation`, `quotation_item` | `accounts`, `products`, `store_settings`, `orders` | **None** (code) | `create_rfq`, `respond`, `convert`, `cancel`, `reject`, `expire_lapsed`, quotation selectors | `API-054`–`060` | `IsApprovedBusinessCustomer` (`AQ-03`), `quotations.manage`; `QUOTATION_*` | `convert` locks quotation, calls `orders.place_order_from_quotation`, sets `CONVERTED`; zero inventory access |
| `billing` | `invoice`, `invoice_item`, `payment`, `refund` | `store_settings` *(lazy FK to `orders`, receives `order` arg)* | `orders` | `issue_invoice`, `void_invoice`, `record_payment`, `request_refund`, `process_refund`, `refund_remaining`, `render_invoice_pdf`, billing selectors | `API-061`–`068` | Owner / `invoices.read`, `SIMULATED_CARD` (owner) or Admin (`COD`/`BANK_TRANSFER`), `refunds.process`; `INVOICE_*`, `PAYMENT_*`, `REFUND_*` | `issue_invoice`/`void_invoice`/`refund_remaining` run in `orders` tx; `request/process_refund` lock `payment`; PDF rendered outside tx |

### B.2 Module Dependency Graph & Circular Dependency Resolution

```mermaid
flowchart TB
    QUOT["quotations"] --> ORD["orders"]
    ORD --> BILL["billing"]
    ORD --> CART["cart"]
    ORD --> INV["inventory"]
    ORD --> PROD["products"]
    ORD --> ACCT["accounts"]
    ORD --> CFG["store_settings"]
    QUOT --> PROD
    QUOT --> ACCT
    QUOT --> CFG
    CART --> PROD
    CART --> ACCT
    PROD --> INV
    PROD --> L10N["localization"]
    BILL --> CFG
    ACCT --> L10N
    CFG --> L10N
    BILL -. "lazy FK only" .-> ORD
```

**Approved Cross-App Wiring Rules (Zero Top-Level Circular Imports, Zero Signals):**
1. **`accounts.register_customer` → `cart.services.ensure_cart(profile)`:** `accounts.register_customer` orchestrates `account`, `customer_profile`, and initial `cart` creation inside one `transaction.atomic()` block using a **function-local synchronous import** of `cart.services.ensure_cart(profile)`. If cart creation fails, the entire registration rolls back. No Django signals are used (`backend-modules.md` §7 Rule 5).
2. **Universal Audit Facade (`common.audit.record_audit`):** `AuditLog` remains owned strictly by `apps.accounts`. All 9 apps import `common.audit.record_audit(...)`, a dependency-neutral facade in `common/audit.py` that delegates lazily to `accounts.services.record_audit(...)`. `SUCCESS` audit rows write inside the caller's transaction; `FAILURE` audit rows that must survive rollback write in an independent transaction after rollback (accounting explicitly for audit-write failures rather than assuming guaranteed persistence).
3. **`billing → store_settings` (`backend-modules.md:347`):** `billing.issue_invoice` reads seller details from `store_settings.selectors.current()`. Because `store_settings` depends only on `localization`, this creates zero cycles.

**Architecture-Preserving Implementation Sequence:**
`WP-01 (common + DB cache + DRF config)` → `WP-02 (accounts auth/sessions/tokens)` → `WP-03 (accounts profiles/addresses/business)` → `WP-04 (admin governance/audit/settings APIs)` → `WP-05 (products + localization translations)` → `WP-06 (inventory + ledger)` → `WP-07 (cart + guest merge)` → `WP-08 (orders + billing.issue_invoice/void_invoice + invoice PDF + expiry job)` → `WP-09 (quotations + order conversion + expiry job)` → `WP-10 (payments + refunds + dashboard summary + cross-module hardening)`.

---

## C. Implementation Work Packages

### WP-01: Shared API Infrastructure, Auth/Permission Primitives, Audit Helper, Post-Commit Mailer & Throttling
- **Objective:** Extend Phase 1 `common/` and `config/` into the full cross-cutting DRF/security/localization foundation required by `WP-02`–`WP-10`.
- **Exact Scope:** Error envelope & 48-code domain exceptions; `request_id` middleware/correlation; `common/permissions.py` base classes; `common/localization.py` fallback resolver; parameterized `CatalogCursorPagination`; `accounts/mail.py` SMTP post-commit helper; central `record_audit` + post-rollback `FAILURE` logger; Django DB cache table (`createcachetable`) & DRF throttle configuration.
- **API IDs:** Cross-cutting support for `API-001`–`API-083` (`API-084` unchanged).
- **Models & Tables:** Uses Phase 1 `audit_log`, `language`, `store_setting`, plus Django's `django_cache` table (`manage.py createcachetable`).
- **Services & Selectors:** `common.exceptions.ToolHubDomainError` subclasses (`400`..`409`..`429`), `common.localization.resolve_language_and_translation()`, `common.audit.record_audit()` (dependency-neutral facade delegating lazily to `accounts.services.record_audit()` — `SUCCESS` in caller's tx, `FAILURE` in independent post-rollback tx with explicit audit-write failure handling), `accounts.mail.send_account_link()` (`transaction.on_commit`, 1 retry, logged error).
- **Dependencies:** Phase 1 foundation (`f2e0402`).
- **Security Requirements:** Unknown fields rejected globally; zero stack traces/SQL/secrets in `500` responses; `ck_audit_log_no_secrets` respected; `X-Requested-With` & `Origin`/`Referer` helper for cookie endpoints.
- **Transaction & Concurrency Requirements:** `record_audit` `SUCCESS` executes inside caller's `atomic()` block; `FAILURE` writes outside rolled-back tx; SMTP never called inside `atomic()`.
- **Tests Required:** Unit + PG integration tests for all 48 error codes, `{field, code, message}` validation normalization, language fallback (`requested` → `store_setting.default_language_code` → any), `record_audit` rollback vs. failure persistence, `send_account_link` `on_commit` & retry behavior, DB-cache throttling across connections.
- **Acceptance Criteria:** `toolhub_exception_handler` formats all DRF & domain errors cleanly; `createcachetable` works on PG 16; audit & mailer helpers pass unit/PG tests.
- **Deliverables:** `common/audit.py` (dependency-neutral shared audit facade delegating lazily to `accounts.services.record_audit(...)`; `AuditLog` remains owned by `accounts`), `common/exceptions.py` (extended), `common/permissions.py`, `common/localization.py`, `common/middleware.py` (`request_id`), `common/pagination.py` (updated), `accounts/mail.py`, `accounts/services.py` (`record_audit`), `config/settings/base.py` (DRF/cache/throttling updates), tests in `common/tests/`.

### WP-02: Authentication, Sessions, Token Lifecycle & Account Recovery
- **Objective:** Implement the complete hybrid JWT + per-device session engine, CSRF-protected auth cookie lifecycle, password/email/reactivation token flows, and first-sign-in password gate.
- **Exact Scope:** All 15 Authentication & Sessions endpoints; `PyJWT` (`HS256`) minting/validation (`sub`, `sid`, `token_version`); per-request `sid` + `ACTIVE` + `PasswordChangeRequired` authentication/permission pipeline; single-use refresh rotation & `REUSE_DETECTED` session revocation; 15-min hashed `account_token` workflows.
- **API IDs:** `API-001`–`API-015`.
- **Models & Tables:** `account`, `customer_profile`, `session`, `refresh_token`, `account_token`, `audit_log`, `language`, `cart` (created on `API-001` registration).
- **Services & Selectors:** `register_customer`, `sign_in`, `rotate_refresh_token`, `revoke_session`, `revoke_all_sessions`, `request_password_reset`, `confirm_password_reset`, `request_email_change`, `confirm_email_change`, `change_password`, `request_reactivation`, `confirm_reactivation`, `list_live_sessions`.
- **Dependencies:** `WP-01`, Phase 1 `accounts` & `localization`.
- **Security Requirements:** Email+password login only; generic `401 INVALID_CREDENTIALS` for unknown email / wrong password / inactive account; `th_refresh` cookie (`Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth/`); 4-layer CSRF check on `API-001`–`API-004`; `403 PASSWORD_CHANGE_REQUIRED` gate (exempting `API-004, 009, 012, 013`); Super Admin-only `API-014` (`202`, admin never sees password); `API-015` refuses admins & `SUSPENDED`/admin-closed accounts (`403`) and opens no session; throttling per contract §8.
- **Transaction & Concurrency Requirements:** Atomic registration (`account`+`profile`+`cart` via function-local synchronous `cart.services.ensure_cart(profile)`+`session`+`refresh_token` with `password_changed_at=now()`; any failure rolls back all); `select_for_update()` on `refresh_token` during rotation (no grace window); conditional `UPDATE account_token SET consumed_at=now() WHERE id=? AND consumed_at IS NULL`.
- **Tests Required:** `UC-AA-01`, `UC-AA-02`, `UC-AA-04`–`09`, `UC-AA-12`, `13`, `20`, `25` API, permission, state-transition, PG concurrency (parallel refresh race -> `REUSE_DETECTED`, parallel token consume race), rollback, and security tests (no raw token/password in logs/responses/audit, role-injection refusal).
- **Acceptance Criteria:** All 15 endpoints match `DM-08`–`DM-19` schemas and status codes; immediate access revocation upon logout/suspension/password change verified; refresh replay ends only affected session.
- **Deliverables:** `apps/accounts/authentication.py`, auth serializers/views/URLs/services/selectors, `apps/accounts/tests/test_auth_*.py`.

### WP-03: Customer Profiles, Address Book & Business Application Lifecycle
- **Objective:** Implement customer self-service profile, multi-address book, business upgrade/resubmission, and voluntary account closure.
- **Exact Scope:** Customer profile read/update (`DM-20`, `DM-21`), address CRUD + atomic default switching (`DM-22`, `DM-23`), business application submit/resubmit/read (`DM-24`, `DM-25`), account closure (`API-018`) blocked by `PENDING_REVIEW` orders or unpaid invoices (`409 OBLIGATIONS_PENDING`). *(Note: closure obligation check hooks cleanly to `orders`/`billing` once `WP-08` lands.)*
- **API IDs:** `API-016`–`API-025`.
- **Models & Tables:** `account`, `customer_profile`, `address`, `language`, `audit_log` (plus read check against `sales_order` & `invoice` when available).
- **Services & Selectors:** `get_profile`, `update_profile`, `list_addresses`, `create_address`, `update_address`, `delete_address`, `submit_business_application`, `get_business_application`, `close_account`.
- **Dependencies:** `WP-01`, `WP-02`.
- **Security Requirements:** `IsCustomer` only; queryset scoped to `request.user.customer_profile` (other customer's address → `404`); legal company fields on `PATCH me/` rejected with `400 FIELD_NOT_WRITABLE` (`AQ-06`); `API-018` requires `current_password` and revokes all sessions (`ACCOUNT_DEACTIVATED`) + bumps `token_version`.
- **Transaction & Concurrency Requirements:** Atomic default-address switch (clear prior default before setting new to satisfy `uq_address_default_per_customer`); `close_account` locks `account` + checks obligations in `atomic()` tx.
- **Tests Required:** `UC-AA-10`, `11`, `14`, `15`, `16` tests; cross-customer `404` tests; legal field rejection; contact reachability (`ck_customer_profile_contact_reachable`); closure with/without pending obligations (stubbed/mocked until `WP-08`, then PG-integrated).
- **Acceptance Criteria:** All 10 endpoints match `DM-20`–`DM-25`; rejected registrations remain `BUSINESS`+`REJECTED` and can resubmit; `reviewed_by_id` omitted from customer responses.
- **Deliverables:** Profile/address/business serializers, views, URLs, services, selectors, and tests in `apps/accounts/`.

### WP-04: Administration, Custom Permissions, Audit Trail & Store Settings APIs
- **Objective:** Implement customer administration, business application review, Super Admin governance (admin accounts, `ALLOW`/`DENY` permissions), audit-log querying, and store settings endpoints.
- **Exact Scope:** Customer list/detail/status (`API-070`–`072`), business application queue/approve/reject (`API-073`–`075`), admin account list/create/suspend-reinstate (`API-076`–`078`), custom permission read/atomic replace (`API-079`–`080`), audit-log query (`API-081`), store settings read/update (`API-082`–`083`).
- **API IDs:** `API-070`–`API-083` (14 ops; `API-069` dashboard summary deferred to `WP-10` once orders/quotations/inventory/billing exist).
- **Models & Tables:** `account`, `customer_profile`, `address`, `admin_permission`, `audit_log`, `session`, `refresh_token`, `store_setting`, `language`.
- **Services & Selectors:** `list_customers`, `get_customer_detail`, `set_account_status`, `list_business_applications`, `review_business_application`, `list_admin_accounts`, `create_admin_account`, `set_admin_status`, `get_admin_permissions`, `set_admin_permission`, `effective_permissions`, `query_audit_log`, `store_settings` selectors/update.
- **Dependencies:** `WP-01`, `WP-02`, `WP-03`.
- **Security Requirements:** Closed 18-code catalogue in `accounts/permissions.py` (`DENY` > `ALLOW` > Baseline); `IsSuperAdmin` strictly required for `API-076`–`080` and customer reactivation from `SUSPENDED` on `API-072`; self-target (`409 SELF_TARGET_FORBIDDEN`), last active Super Admin (`409 LAST_SUPER_ADMIN`), self-grant (`400 SELF_GRANT_FORBIDDEN`), and unknown/Super-Admin permission codes (`400 PERMISSION_CODE_UNKNOWN`) refused; `API-081` enforces ≤90-day range (`400 AUDIT_RANGE_TOO_LARGE`) and records `AUDIT_LOG_READ`; `API-079` records `ADMIN_PERMISSIONS_READ`; `API-077` sets `password_changed_at = NULL`.
- **Transaction & Concurrency Requirements:** `review_business_application` locks `customer_profile` (`409 APPLICATION_STATE_CONFLICT` if not `PENDING_REVIEW`; rejected upgrade reverts to `INDIVIDUAL` clearing company fields); `set_admin_status` & `set_account_status` revoke sessions and bump `token_version` atomically with audit row; `API-083` syncs `language.is_default` atomically; **`API-079`/`API-080` optimistic concurrency (`UC-AA-18 E6`):** `API-079` returns a deterministic strong `ETag` (quoted SHA-256 of canonical sorted `(code, effect)` permission set, including empty set, no `W/` prefix); `API-080` requires `If-Match` (missing → `400 VALIDATION_ERROR`), locks target `account` row `SELECT ... FOR UPDATE`, recomputes live `ETag` under lock, rejects mismatch with `409 ACCOUNT_STATE_CONFLICT` + post-rollback `FAILURE` audit row, and returns updated set + new strong `ETag` on match; every permission-set writer must acquire the same target `account` row lock.
- **Tests Required:** `UC-AA-03`, `17`, `18`, `19`, `21` API/permission/audit tests; baseline vs `DENY` vs `ALLOW` precedence tests; Super Admin boundary tests; concurrent business review `409` test; `API-079`/`080` deterministic strong `ETag`, missing `If-Match` (`400`), and concurrent 2-Super-Admin stale `If-Match` (`409 ACCOUNT_STATE_CONFLICT` + `FAILURE` audit) tests; audit-log `FAILURE` logging tests.
- **Acceptance Criteria:** All 14 endpoints match `DM-67`–`DM-79`; every admin action produces an `audit_log` entry; no ordinary Admin can reach Super Admin endpoints even with custom rows.
- **Deliverables:** Admin & store settings serializers/views/URLs/services/selectors and tests.

### WP-05: Catalog, Translations (`pg_trgm`) & Product Images
- **Objective:** Create `apps.products` and extend `apps.localization` with category/product translation models, trigram search, image uploads, and role-based guest/customer/admin catalog endpoints.
- **Exact Scope:** `Category`, `Product`, `ProductImage` models + `CategoryTranslation`, `ProductTranslation` models + migrations (enabling `pg_trgm` PostgreSQL extension); all 12 catalog/language endpoints.
- **API IDs:** `API-026`–`API-037`.
- **Models & Tables:** `language`, `category`, `category_translation`, `product`, `product_translation`, `product_image` (plus read join to `inventory` once `WP-06` exists—or coordinate `WP-05`/`WP-06` models together as `products.create_product` opens `inventory`).
- **Services & Selectors:** `localization.upsert_translations`, `localization.resolve_translation`, `products.create_category`, `products.update_category`, `products.create_product`, `products.update_product`, `products.set_product_active`, `products.upload_image`, `products.update_image`, `products.delete_image`, public/customer/admin selectors.
- **Dependencies:** `WP-01`, `WP-04` (for admin `catalog.manage` permission & audit); closely paired with `WP-06` (`inventory.open_stock_position`).
- **Security Requirements:** Guest `API-031`/`032` serializer omits `price`, `currency`, `available_quantity`, `is_active`, `translations`, `created_at`, `updated_at`, returning only `availability` (`IN_STOCK` / `OUT_OF_STOCK` derived from `on_hand - reserved > 0`); inactive products/categories return `404` for non-admins; `API-035` validates `multipart/form-data`, image MIME/content via `Pillow`, max 5 MB (`400 IMAGE_INVALID`); writes require `catalog.manage`.
- **Transaction & Concurrency Requirements:** `create_product` writes `product`, `product_translation` rows, and opens `inventory` (0/0) in 1 `atomic()` tx; activation requires default-language translation (`409 TRANSLATION_REQUIRED`); primary image switch clears prior `is_primary` before setting new (`uq_product_image_primary`); cursor pagination ordered by `id` (no `COUNT(*)` on storefront); `?search=` min 3 chars (`400`) backed by `gin_trgm_ops`.
- **Tests Required:** Guest vs. customer vs. admin serializer field-absence tests (`RB-11`, `NFR-AA-15`); `assertNumQueries` N+1 checks; `pg_trgm` Arabic & English search PG integration tests; primary image & SKU uniqueness (`/` and `-` allowed) tests; `UC-AA-22` tests.
- **Acceptance Criteria:** Migrations create all 5 new tables + `pg_trgm` GIN indexes cleanly on PG 16; all 12 endpoints match `DM-26`–`DM-36`.
- **Deliverables:** `apps/products/` app, extended `apps/localization/`, `Pillow` requirement entry, tests.

### WP-06: Inventory & Append-Only Stock Ledger
- **Objective:** Create `apps.inventory` owning `inventory` and `stock_movement`, enforcing non-negative stock, partial unique ledger guarantees, deadlock-free ascending `product_id` row locks, and admin stock APIs.
- **Exact Scope:** `Inventory` and `StockMovement` models & migrations (all 6 `ck_` constraints + 4 partial unique indexes + `ix_inventory_available` expression index); internal stock mutation services (`open_stock_position`, `reserve`, `commit`, `release`, `restore`); admin inventory endpoints.
- **API IDs:** `API-038`–`API-041`.
- **Models & Tables:** `inventory`, `stock_movement`.
- **Services & Selectors:** `open_stock_position`, `reserve`, `commit`, `release`, `restore` (all caller's tx), `adjust` (atomic + `audit_log`), low-stock & movement selectors.
- **Dependencies:** `WP-05` (`product` lazy FK), `WP-01`, `WP-04` (`inventory.read`, `inventory.adjust`).
- **Security Requirements:** `inventory.read` for `API-038`/`039`/`041`; `inventory.adjust` for `API-040`; `ADMIN_ADJUSTMENT` requires non-empty `reason` (`ck_stock_movement_reason`) and writes `INVENTORY_ADJUSTED` audit row.
- **Transaction & Concurrency Requirements:** All stock transitions lock `Inventory` rows via `select_for_update().order_by("product_id")` to eliminate deadlocks; every quantity change inserts a `StockMovement` in the same tx; `ck_inventory_reserved_within_stock` & `ck_stock_movement_direction` enforced at DB level.
- **Tests Required:** PG integration tests for all 6 `ck_` constraints, 4 partial unique indexes (proving duplicate reserve/release/commit/restore fails at DB), low-stock `ix_inventory_available` ordering, negative/over-reserved adjustment `409 INSUFFICIENT_STOCK` / `VALIDATION_ERROR`, permission tests.
- **Acceptance Criteria:** Inventory never goes negative; `WP-05.create_product` wired to `open_stock_position`; all 4 endpoints match `DM-37`–`DM-39`.
- **Deliverables:** `apps/inventory/` app, migrations, tests.

### WP-07: Shopping Cart & Guest-Cart Merge
- **Objective:** Create `apps.cart` owning `cart` and `cart_item` for persistent customer carts and idempotent browser guest-cart merge at sign-in.
- **Exact Scope:** `Cart` & `CartItem` models/migrations; cart CRUD + `POST /api/v1/cart/merge/`; live-priced cart read & `clear()` service for checkout; registration service integration where `accounts.register_customer` orchestrates initial cart creation by invoking `cart.services.ensure_cart(profile)` via a function-local synchronous import inside the same `transaction.atomic()` registration workflow (no Django Signals or implicit registration hooks).
- **API IDs:** `API-042`–`API-046`.
- **Models & Tables:** `cart`, `cart_item`.
- **Services & Selectors:** `ensure_cart`, `get_cart`, `add_item`, `update_item`, `remove_item`, `clear` (caller's tx), `merge_guest_cart`.
- **Dependencies:** `WP-02` (`accounts`), `WP-05` (`products`), `WP-06` (`inventory` availability read for merge capping).
- **Security Requirements:** `IsCustomer` only; queryset scoped to `request.user.customer_profile` (`404` on other customer's `cart_item`); rejects zero/negative quantities and inactive products (`409 PRODUCT_INACTIVE`); stores quantities only—never client prices or totals.
- **Transaction & Concurrency Requirements:** `merge_guest_cart` locks `cart` and `cart_item` rows, sums duplicate SKUs, drops inactive/zero-stock items (reporting them in `DM-45`), caps quantities at `available_quantity`, re-prices live; `API-045` (`DELETE`) returns `200` with full recomputed `DM-40` (`AQ-08`).
- **Tests Required:** `UC-AA-23`, `UC-AA-24` API & PG tests; duplicate-SKU merge, inactive/out-of-stock drop reporting, stock capping, cross-customer `404`, cart persistence across logout/sessions (`D-59`).
- **Acceptance Criteria:** All 5 endpoints match `DM-40`–`DM-45`; `cart` contains zero price/session columns.
- **Deliverables:** `apps/cart/` app, migrations, registration service integration (`accounts.register_customer` → function-local synchronous `cart.services.ensure_cart(profile)` inside `transaction.atomic()`, no signals), tests.

### WP-08: Orders Lifecycle, Invoice Issuance Integration, Reservation Expiry Job & On-Demand PDF
- **Objective:** Implement `apps.orders` and the invoice/voiding slice of `apps.billing` so end-to-end checkout, stock reservation, admin confirmation (with atomic stock deduction + invoice issuance), cancellation/rejection/delivery, reservation expiry job, and invoice reading/PDF work atomically.
- **Exact Scope:** `SalesOrder`, `SalesOrderItem`, `Invoice`, `InvoiceItem` models & migrations (incl. PostgreSQL sequences for `TH-ORD-YYYY-NNNNNN` & `TH-INV-YYYY-NNNNNN`); order placement, confirmation, rejection, cancellation, delivery; `orders.expire_reservations` management command; `billing` invoice read + on-demand PDF endpoints; hook `accounts.close_account` (`WP-03`) to real `sales_order` & `invoice` obligation check.
- **API IDs:** `API-047`–`API-053` (Orders, 7 ops) + `API-061`–`API-063` (Invoices, 3 ops).
- **Models & Tables:** `sales_order`, `sales_order_item`, `invoice`, `invoice_item`.
- **Services & Selectors:** `orders`: `place_order`, `place_order_from_quotation` (interface ready for `WP-09`), `confirm_order`, `reject_order`, `cancel_order`, `mark_delivered`, `expire_reservations`; `billing`: `issue_invoice` (caller's tx), `void_invoice` (caller's tx), `render_invoice_pdf` (outside tx).
- **Dependencies:** `WP-03`, `WP-04`, `WP-05`, `WP-06`, `WP-07`, `store_settings.current()`, `AD-24` approved (`fpdf2` + `uharfbuzz`, spike-tested baseline `fpdf2==2.9.0`, `uharfbuzz==0.57.0`, initial font candidate Amiri Regular + Bold under SIL OFL 1.1; see `docs/project-management/technical-spikes/pdf-rendering-library-evaluation.md`).
- **PDF Implementation Constraints (`AD-24`):**
  - Programmatic Python layout via `fpdf2` (not Django HTML/CSS templates), returning in-memory PDF bytes strictly outside DB transactions.
  - Bundle font files with the application and preserve SIL OFL 1.1 license/attribution (never rely on OS-installed fonts).
  - Verify directional isolation (`U+2066`/`U+2069` proposed spike mitigation) with actual generated PDFs and regression tests for invoice numbers, SKUs, dates, tax registration numbers, and currency values inside RTL text.
  - Establish and verify production pins (spike baseline: `fpdf2==2.9.0`, `uharfbuzz==0.57.0`) when Phase 2 dependencies are introduced, and add a Linux smoke test to CI/acceptance before production readiness.
- **Security Requirements:** `IsCustomer` (own orders/invoices only, `404` otherwise); `orders.manage` for `API-050`–`053`; `invoices.read` for admin `API-061`–`063`; omit internal fields (`admin_note`, `confirmed_by`, `cancelled_by`, `stock_committed_at`) from customer responses (`AQ-11`); reject client-supplied prices/totals/VAT/shipping; `DELIVERED` cancellation refused.
- **Transaction & Concurrency Requirements:**
  - `place_order`: locks `cart` (`409 CART_EMPTY`), locks `inventory` ascending `product_id`, reserves stock (`ORDER_RESERVATION`), snapshots SKU/EN+AR names/prices/VAT/shipping/8 `ship_*` fields, sets `reservation_expires_at`, clears cart, commits.
  - `confirm_order`: locks `sales_order` (`409 ORDER_STATE_CONFLICT` if != `PENDING_REVIEW` or `stock_committed_at` set; `409 RESERVATION_EXPIRED` if lapsed), locks `inventory` ascending, commits stock (`ORDER_CONFIRMATION`), sets `CONFIRMED`+`confirmed_at`+`confirmed_by_id`+`stock_committed_at`, calls `billing.issue_invoice(order)` (copies seller & buyer snapshots) in **same tx**.
  - `cancel_order` (`CONFIRMED`): locks order + inventory, restores stock (`ORDER_CANCELLATION`), voids invoice (`VOID`, amounts unchanged), refunds completed payments via `billing.refund_remaining` (stubbed/empty until `WP-10`, fully wired in `WP-10`).
  - `expire_reservations`: uses `ix_sales_order_reservation_expiry`, 1 `atomic()` tx per order, re-checks status inside lock, releases reservation, cancels with `'reservation expired'`.
  - PDF rendered strictly outside DB transactions.
- **Tests Required:** PG concurrency tests (two admins confirming same order → 1 succeeds, 1 gets `409`; two customers ordering last unit → 1 succeeds, 1 gets `409 INSUFFICIENT_STOCK`; parallel `expire_reservations` runs); rollback tests (invoice error rolls back stock commit); half-up Decimal math & `ck_sales_order_total`/`ck_invoice_total` tests; immutability after product/setting edits; PDF Arabic/English BiDi & directional-isolation verification on actual generated PDFs + Linux smoke test; cursor `(placed_at, id)` vs admin pagination tests.
- **Acceptance Criteria:** Zero confirmed orders without an invoice; zero double stock deductions; all 10 endpoints match `DM-46`–`DM-52`, `DM-59`–`DM-61`; `API-063` bundles SIL OFL 1.1 fonts, passes bilingual PDF regression checks (including LTR-in-RTL isolates), and passes Linux smoke testing. *(WP-08 remains unstarted and unauthorized until explicitly assigned.)*
- **Deliverables:** `apps/orders/` app, invoice models/views/PDF in `apps/billing/`, `expire_reservations` management command, tests.

### WP-09: Quotations / RFQ Lifecycle, Order Conversion & Expiry Job
- **Objective:** Create `apps.quotations` owning `quotation` and `quotation_item` for bulk RFQ submission, admin quoting, validity expiry, and one-time conversion into an order without touching inventory during quoting.
- **Exact Scope:** `Quotation` & `QuotationItem` models/migrations (incl. `TH-RFQ-YYYY-NNNNNN` sequence); all 7 quotation endpoints; `quotations.expire_lapsed` management command.
- **API IDs:** `API-054`–`API-060`.
- **Models & Tables:** `quotation`, `quotation_item`.
- **Services & Selectors:** `create_rfq`, `respond`, `convert` (calls `orders.place_order_from_quotation`), `cancel`, `reject`, `expire_lapsed`, quotation selectors.
- **Dependencies:** `WP-03`, `WP-04`, `WP-05`, `WP-08` (`orders.place_order_from_quotation`), `store_settings.current()`.
- **Security Requirements:** `API-054` & `API-058` strictly require `customer_type == 'BUSINESS'` AND `approval_status == 'APPROVED'` (`403 BUSINESS_NOT_APPROVED`, `AQ-03`); `quotations.manage` for `API-057`/`060`; owner scoping (`404`); `admin_note` & `responded_by` omitted from customer responses (`AQ-11`).
- **Transaction & Concurrency Requirements:** Zero imports/reads/writes to `inventory` inside `quotations`; `respond` locks quotation (`SUBMITTED`/`UNDER_REVIEW` only), snapshots `store_setting.vat_rate` & quoted totals; `convert` locks quotation, rejects if `valid_until < today` (moving to `EXPIRED` in small tx), calls `orders.place_order_from_quotation` (reserves stock, copies `quotation.vat_rate` + current `store_setting.shipping_fee`, writes `sales_order.quotation_id` guarded by `uq_sales_order_quotation`), sets `CONVERTED` + `converted_at`.
- **Tests Required:** Business eligibility gating (`403` for Individual/Pending/Rejected); PG concurrency tests (two concurrent `convert` calls → `uq_sales_order_quotation` / lock allows 1 order only; two concurrent `respond` calls → `409`); expiry job + lazy expiry check; zero `stock_movement` rows created before confirmation.
- **Acceptance Criteria:** All 7 endpoints match `DM-53`–`DM-58`; quoted prices and VAT rate preserved intact on converted order.
- **Deliverables:** `apps/quotations/` app, `expire_lapsed` management command, tests.

### WP-10: Simulated Payments, Full/Partial Refunds, Dashboard Summary & Cross-Module Hardening
- **Objective:** Complete `apps.billing` (`Payment` and `Refund` models/workflows), wire confirmed-order cancellation auto-refunds, implement live `API-069` dashboard summary, and execute full cross-module end-to-end verification.
- **Exact Scope:** `Payment` & `Refund` models/migrations (incl. `TH-RFD-YYYY-NNNNNN` sequence, all 16 `ck_` checks, `uq_refund_idempotency`); simulated payment recording (`API-064`–`065`); refund request & process (`API-066`–`068`); `billing.refund_remaining` integration into `orders.cancel_order`; live `API-069` dashboard summary; end-to-end cross-module regression & concurrency verification.
- **API IDs:** `API-064`–`API-069` (6 ops).
- **Models & Tables:** `payment`, `refund` (plus read queries in `API-069` across `sales_order`, `quotation`, `inventory`, `payment`, `refund`).
- **Services & Selectors:** `record_payment`, `request_refund`, `process_refund`, `refund_remaining` (caller's tx, `idempotency_key = f"cancel-{order_number}"`), `recompute_order_payment_status`, `store_settings`/`dashboard` live summary query.
- **Dependencies:** `WP-04`, `WP-08`, `WP-09`.
- **Security Requirements:** `API-065` permits owner only for `SIMULATED_CARD` and Admin for `CASH_ON_DELIVERY`/`BANK_TRANSFER` (`403 PAYMENT_NOT_PERMITTED` otherwise); card-shaped fields rejected; `API-067` & `API-068` gated by `refunds.process` (`AQ-15`); `API-069` gated by `dashboard.read`; internal refund fields (`internal_note`, `failure_reason`, `requested_by`, `processed_by`, `idempotency_key`) omitted from customer `DM-64`; safe `failure_code` & `customer_message` exposed.
- **Transaction & Concurrency Requirements:**
  - `record_payment` (`API-065`, no payment `idempotency_key`): locks `sales_order` `SELECT ... FOR UPDATE`, refuses unless `CONFIRMED`/`DELIVERED` (`409 ORDER_STATE_CONFLICT`), refuses if a completed payment already covers the order (`409 PAYMENT_ALREADY_RECORDED`, including manual retries after a lost `201`; clients fetch state via `API-064` and never auto-retry `POST`), allows a new `201` attempt after a `FAILED` attempt, simulates outcome (`COMPLETED`/`FAILED`), updates `sales_order.payment_status`. Refund idempotency (`API-067`) remains separate and unchanged.
  - `request_refund`: locks `payment` `FOR UPDATE`, checks `COMPLETED`/`PARTIALLY_REFUNDED` (`409 PAYMENT_NOT_REFUNDABLE`), checks `uq_refund_idempotency` (returns `200` with existing row on repeat), checks remaining balance (`409 REFUND_EXCEEDS_BALANCE`), inserts `PENDING` refund.
  - `process_refund`: locks `payment` + `refund`, transitions `COMPLETED`/`FAILED`/`REJECTED`; only `COMPLETED` increments `payment.refunded_amount` & updates `payment.status` (`PARTIALLY_REFUNDED`/`REFUNDED`) + recomputes `sales_order.payment_status`. Never restocks inventory or edits `invoice`.
  - `API-069`: net revenue computed for current month in `Africa/Cairo` as `SUM(completed payments) - SUM(completed refunds)` by completion timestamps (`AQ-12`).
- **Tests Required:** Partial-then-final refund lifecycle; concurrent refund race against same remaining balance (`SELECT FOR UPDATE` + `ck_payment_refunded_amount_range`); idempotent replay (`200`); `CONFIRMED` paid-order cancellation full end-to-end test (stock restored + invoice `VOID` + `refund` completed + `payment_status = REFUNDED`); 3-column status independence tests; dashboard `Africa/Cairo` boundary tests.
- **Acceptance Criteria:** All 84/84 API endpoints and 27/27 DB tables implemented and verified against PostgreSQL 16.
- **Deliverables:** `Payment`/`Refund` models & APIs in `apps/billing/`, `cancel_order` refund hook, `API-069` dashboard view/selector, full E2E backend test suite.

---

## D. Cross-Cutting Engineering Requirements

1. **Authentication & JWT/Session Lifecycle (`AD-07, 25, 30, 31, 39`):** 15-min `HS256` access JWT in client memory (`sub`, `sid`, `token_version`, `iat`, `exp`; no role/permissions). Per-request validation checks: (a) signature/expiry/`token_version` == `account.token_version`, (b) `account.status == 'ACTIVE'`, (c) `session` for `sid` exists, belongs to `sub`, is unrevoked, and is within 1-day idle & 7-day absolute limits, (d) `account.password_changed_at IS NOT NULL` (else `403 PASSWORD_CHANGE_REQUIRED`; exempt: `API-004, 009, 012, 013`). Refresh cookie (`th_refresh`: `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth/`) holds 256-bit random token stored only as SHA-256 `CHAR(64)` hash; rotated single-use; no grace window (`A46`); replay revokes that `session` (`REUSE_DETECTED`).
2. **Account Tokens & Post-Commit SMTP (`AD-34, 36`, `AQ-16, 17`):** Single `account_token` table (`PASSWORD_RESET`, `EMAIL_CHANGE`, `REACTIVATION`), 15-min uniform TTL, SHA-256 hash, conditional single-use update, prior live tokens invalidated on reissue. Sent strictly via `transaction.on_commit()` with 1 retry & error logging.
3. **Authorization (Endpoint, Object, Field):** Closed 18-code permission catalogue (`DENY` > `ALLOW` > Baseline; `admins.*` & customer `SUSPENDED` reactivation strictly Super Admin-only); customer querysets start from `request.user.customer_profile` (`404` on other customer's object); serializer field omission for internal admin/audit/payment fields (`AQ-11`); explicit serializer field lists (no `__all__`, no writable privilege/financial fields).
4. **Audit Logging (`AD-32`, `api-authentication-authorization.md` §8):** Append-only `audit_log` recording all **49 registered action codes** (all admin actions + approved security/document events). `SUCCESS` written in same transaction; `FAILURE` written post-rollback with `new_values = NULL`. `ck_audit_log_no_secrets` blocks credentials. App DB role holds `INSERT`+`SELECT` only on `audit_log`.
5. **Standard Error Envelope (`AD-18`):** `{ "error": { "code", "message", "details?" } }` covering all **48 error codes** with 1:1 HTTP status mapping (`400, 401, 403, 404, 405, 409, 415, 429, 500`), bilingual `message`, `{field, code, message}` `field_errors` array, `request_id` correlation, zero schema/stack leakage.
6. **Idempotency & Concurrency:** Explicit `SELECT ... FOR UPDATE` (inventory locked ascending `product_id`); partial unique ledger indexes (`uq_stock_movement_order_*`), `uq_sales_order_quotation`, `uq_refresh_token_replaced`, `uq_refund_idempotency` (returning `200` on repeat `idempotency_key`).
7. **Scheduled Jobs & On-Demand PDF:** `orders.expire_reservations` (≤15 min) & `quotations.expire_lapsed` run 1 tx per record. Invoice PDF (`API-063`) renders programmatically in memory via `fpdf2` + `uharfbuzz` (`AD-24`, bundled SIL OFL 1.1 font) strictly outside DB transactions from immutable snapshot rows.
8. **Decimal Money Math & Snapshots:** Fixed-precision `Decimal` / `NUMERIC(12,2)` (and `NUMERIC(5,4)` VAT rates), half-up rounding per line (`line_subtotal = ROUND(unit_price * qty, 2)`, `line_vat = ROUND(line_subtotal * vat_rate, 2)`), totals summed from lines. Order/invoice/quotation lines snapshot SKU, EN+AR names, prices, VAT, shipping, delivery address (`ship_*`), buyer & 4 seller details.

---

## E. Testing Strategy & Traceability

**Mandatory Rule (`AD-03`, `backend/config/settings/test.py`):** **PostgreSQL 16 ONLY** for all DB-backed tests (`@pytest.mark.django_db` / `@pytest.mark.postgres_integration`). **SQLite is strictly prohibited** because the design relies on `pg_trgm` GIN indexes, partial unique indexes, `INTERVAL` check constraints, `JSONB` checks, and `SELECT ... FOR UPDATE` row locking.

### E.1 Required Test Layers (`apps/<module>/tests/{test_services.py, test_api.py, test_permissions.py}` + `common/tests/`)
1. **Unit Tests:** Pure `Decimal` half-up rounding, JWT claim validation, permission precedence (`DENY` > `ALLOW` > Baseline), language fallback resolution, `ToolHubDomainError` formatting.
2. **PostgreSQL 16 Integration Tests:** All 106 `ck_` checks, 30 `uq_` (including partial unique indexes), `pg_trgm` Arabic/English search, `ON DELETE RESTRICT` financial protection, sequence generation.
3. **API Contract Tests:** Exact URL paths, trailing slashes, HTTP status codes, `DM-01`–`DM-81` response shapes, `2-decimal`/`4-decimal` string serialization, cursor vs. numbered pagination, unknown/non-writable field rejection (`400`), `Accept-Language` / `Content-Language`.
4. **Permission & Authorization Tests:** Guest `401` on protected routes; Guest absent `price`/`currency`/`available_quantity` (`NFR-AA-15`); cross-customer `404` on addresses/cart/orders/quotations/invoices/payments/refunds; `403 BUSINESS_NOT_APPROVED` for Individual/Pending/Rejected on RFQs; `403 PASSWORD_CHANGE_REQUIRED` gate & 4 exemptions; `DENY`/`ALLOW`/Super-Admin isolation; privilege-field mass-assignment rejection.
5. **State-Transition Tests:** Order 5-state machine (refuse invalid transitions & `DELIVERED` cancel); Quotation 7-state machine (incl. expired conversion → `EXPIRED`); Payment/Refund 3-column independence (`BR-27`); Account `ACTIVE`/`SUSPENDED`/`DEACTIVATED` + business `approval_status` (registration vs. upgrade rejection).
6. **Idempotency Tests:** `API-067` repeat `idempotency_key` returns `200` without second row; repeat `confirm`/`reject`/`cancel`/`deliver`/`convert`/`checkout` returns `409`; `cart/merge/` repeat with empty list is harmless.
7. **Transaction Rollback Tests:** Simulated DB/service failures inside `place_order`, `confirm_order` (invoice fail rolls back stock deduction), `cancel_order` (`CONFIRMED`), `register_customer`, `review_business_application`, and `process_refund`; post-commit SMTP failure leaves `account_token` intact and returns `202`.
8. **Concurrency Tests (Multi-Thread / Two-Connection PG 16):** Simultaneous `confirm_order` on same order (1 `200`, 1 `409`); simultaneous checkout for last stock unit (1 `201`, 1 `409 INSUFFICIENT_STOCK`); simultaneous `quotations/{num}/convert/`; simultaneous `request_refund` competing for remaining balance; simultaneous `auth/refresh/` triggers `REUSE_DETECTED`; simultaneous `account_token` consumption.
9. **Audit-Log Tests:** Every audited admin/security action creates 1 `audit_log` row with accurate `previous_values`/`new_values`; refused actions log `FAILURE` post-rollback; `API-081` & `API-079` reads are audited; zero credentials/hashes in `audit_log`.
10. **Security & Sensitive-Data Exposure Tests:** No raw refresh/account tokens or passwords in DB/logs/responses; 4-layer CSRF checks (`Origin`/`Referer`/`X-Requested-With`); `th_refresh` cookie flags; `ADMIN` attempt on `API-015` → `403` + `FAILURE` audit; internal fields absent from customer payloads; `assertNumQueries` N+1 prevention on catalog/order lists.
11. **Cross-Module Workflow Tests:** Full E2E chains: Guest Cart → Register/Login → Merge → Checkout → Confirm + Invoice + PDF → Payment → Partial/Final Refund; Business Register → Approve → RFQ → Quote → Convert → Confirm → Cancel (`CONFIRMED`: stock restored + invoice `VOID` + auto-refund); Reservation & Quotation expiry commands.

### E.2 Traceability Matrix (WPs → APIs → Business Rules → Use Cases → Tests)

| WP | API IDs | Baseline Rules Covered | Use Cases Covered | Core Test Suites |
|---|---|---|---|---|
| `WP-01` | Cross-cutting (`API-001`–`083`) | `RB-13, 22, 25` | `UC-AA-*` cross-cutting §5 | `common/tests/test_exceptions.py`, `test_localization.py`, `test_audit.py`, `test_mailer.py` |
| `WP-02` | `API-001`–`015` | `RB-07, 08, 28` | `UC-AA-01, 02, 04–09, 12, 13, 20, 25` | `accounts/tests/test_auth_api.py`, `test_sessions_concurrency.py`, `test_tokens.py` |
| `WP-03` | `API-016`–`025` | `RB-14, 16, 21` | `UC-AA-10, 11, 14–16` | `accounts/tests/test_profile_api.py`, `test_addresses_api.py`, `test_permissions.py` |
| `WP-04` | `API-070`–`083` | `RB-09, 14, 19, 21` | `UC-AA-03, 17–19, 21` | `accounts/tests/test_admin_api.py`, `test_audit_api.py`, `store_settings/tests/test_api.py` |
| `WP-05` | `API-026`–`037` | `RB-01, 10–12, 19, 22, 23` | `UC-AA-22` | `products/tests/test_api.py`, `test_search_pg.py`, `test_images.py`, `localization/tests/` |
| `WP-06` | `API-038`–`041` | `RB-10, 15` | — (Inventory domain) | `inventory/tests/test_services.py`, `test_ledger_pg.py`, `test_api.py` |
| `WP-07` | `API-042`–`046` | `RB-13, 15` | `UC-AA-23, 24` | `cart/tests/test_services.py`, `test_api.py`, `test_merge.py` |
| `WP-08` | `API-047`–`053`, `API-061`–`063` | `RB-03, 04, 06, 13–16, 19, 20, 24, 25` | — (Orders/Billing domain) | `orders/tests/test_checkout.py`, `test_confirm_concurrency.py`, `test_expiry_cmd.py`, `billing/tests/test_invoices.py` |
| `WP-09` | `API-054`–`060` | `RB-02, 05, 14, 19, 20, 25` | — (Quotations domain) | `quotations/tests/test_rfq_api.py`, `test_conversion_concurrency.py`, `test_expiry_cmd.py` |
| `WP-10` | `API-064`–`069` | `RB-17, 18, 25, 26, 27` | — (Billing/Dashboard domain) | `billing/tests/test_payments.py`, `test_refunds_concurrency.py`, `test_e2e_workflows.py` |

---

## F. Acceptance and Completion Criteria

- **Per-Work-Package Criteria:**
  1. All models/migrations in the WP match `database-schema.md` rev 8 (columns, types, defaults, `ck_`/`uq_`/`ix_`, `ON DELETE`) and pass `manage.py check` + `makemigrations --check --dry-run`.
  2. All endpoints in the WP match `api-contract-specification.md` v1.1.1, `api-data-models.md`, and `api-error-handling.md` (status codes, envelope, Decimal strings, field visibility).
  3. All permission classes, object scoping (`404`), and `audit_log` actions match `api-authentication-authorization.md` §7–§8.
  4. All WP unit, API, permission, rollback, and PG 16 integration/concurrency tests pass against PostgreSQL 16 with zero SQLite usage.
- **Per-Module Criteria:** Clean separation (`models`, `selectors`, `services`, `serializers`, `views`, `permissions`, `urls`, `tests`); zero cross-module `models` imports for writes; all cross-module FKs use lazy string references; zero N+1 query regressions on list views.
- **Overall Phase 2 Completion Criteria:**
  1. All **27/27** database tables migrated cleanly on PostgreSQL 16 from scratch (`migrate`) and all **84/84** API endpoints (`API-001`–`API-084`) operational under `/api/v1/`.
  2. Both scheduled management commands (`orders.expire_reservations`, `quotations.expire_lapsed`) and `createcachetable` verified end-to-end.
  3. Full pytest suite (unit + PG 16 integration + concurrency + security + E2E cross-module workflows) passes 100% on PostgreSQL 16 with zero skipped security/concurrency assertions.
  4. **Proposed Engineering Targets *(Proposal Only — Not Approved Requirements, Requires Owner Approval)*:**
     - Maintain `AD-42` deployment targets as baseline benchmarks during load verification (catalog reads p95 < 800 ms, checkout p95 < 1.5 s, PG slow-query threshold 200 ms).
     - Propose minimum code-coverage threshold (e.g., ≥85% line coverage on `services.py` and `permissions.py`) and zero `N+1` query assertions (`assertNumQueries`) on all list endpoints.

---

## G. Risks, Documentation Inconsistencies & Decisions Requiring Owner Input

### G.1 Resolved Owner Decisions (All Phase 2 Planning Decisions Closed)

All four Phase 2 planning decisions have been formally approved by the project owner (10 December 2026). **No Phase 2 Work Package (`WP-01`–`WP-10`) has been started or authorized for implementation yet.**

1. **Invoice PDF Rendering Library (`AD-24` / `O6`):** **Resolved — Owner Approved.** Approved **`fpdf2` + `uharfbuzz`** (spike-tested baseline `fpdf2==2.9.0`, `uharfbuzz==0.57.0`; initial font candidate Amiri Regular + Bold under SIL OFL 1.1; spike report: [pdf-rendering-library-evaluation.md](file:///d:/Serco%20E-commerce%20Project/Serco-E-Commerce/docs/project-management/technical-spikes/pdf-rendering-library-evaluation.md)), programmatic Python layout in memory outside DB transactions, with bundled fonts, verified directional isolation (`U+2066`/`U+2069`), production dependency pinning, and a pre-production Linux smoke test.
2. **Payment Idempotency on `API-065` (Option A):** **Resolved — Owner Approved.** No `idempotency_key` on `payment` / `DM-63` / `API-065`. Lock `sales_order` `SELECT ... FOR UPDATE`, validate `CONFIRMED`/`DELIVERED`, return `409 PAYMENT_ALREADY_RECORDED` if already paid (including manual retry after lost `201`; clients fetch via `API-064`, no blind `POST` retries), allow new `201` attempt after `FAILED`. Refund idempotency (`API-067`) remains unchanged.
3. **Cross-App Dependency Wiring & Audit Facade:** **Resolved — Owner Approved.** `accounts.register_customer` invokes `cart.services.ensure_cart(profile)` synchronously via function-local import inside `transaction.atomic()`. All 9 apps invoke `common.audit.record_audit(...)` delegating lazily to `accounts.services.record_audit(...)` (`AuditLog` stays owned by `accounts`; `SUCCESS` in caller's tx; `FAILURE` in independent post-rollback tx; no Django signals).
4. **`API-080` Optimistic Concurrency (`UC-AA-18 E6`, Option B):** **Resolved — Owner Approved.** Strong `ETag` (quoted SHA-256 of canonical sorted `(code, effect)` set, no `W/`) on `API-079`/`080` + required `If-Match` on `API-080` (missing → `400 VALIDATION_ERROR`) + `SELECT ... FOR UPDATE` on target `account` row (stale mismatch → `409 ACCOUNT_STATE_CONFLICT` + post-rollback `FAILURE` audit row; all permission writers use the same account-row lock; zero DB migrations).

*(Unresolved owner decisions for Phase 2 planning: **None.** Proposed engineering targets in §F item 4 remain proposals requiring owner sign-off.)*

### G.2 Known Documentation Inconsistencies (Recorded Without Altering Approved Docs)
- **`docs/api/api-authentication-authorization.md`:** §5 Actor Matrix still cites removed `refunds.request` on `API-067` (vs. `refunds.process` in §7.1 & `AQ-15`), writes `catalog.write` instead of `catalog.manage` on `API-029..037`, omits `invoices.read` on `API-061..063`, and §7.2 mislabels `API-066` (`GET`) as a customer refund request.
- **`docs/api/api-contract-specification.md`:** `API-014` & `AQ-07` cite `API-011` (`email/change/confirm/`) instead of `API-009` (`password/reset/confirm/`); `AQ-04` cites `API-078` instead of `API-072`; Sec 5.8 banner still reads `"blocked beyond AQ-01"`.
- **`docs/api/api-data-models.md`:** Sec 15 omits the `refund` table (26/27); `DM-20` cites `DM-34` instead of `DM-68`.
- **`docs/use-cases/permission-matrix.md`:** Axis C (line 159) marks legal company info change `Y` while Axis B (lines 97, 104) correctly marks it `N` (deferred per `AQ-06`).
- **`docs/architecture/`:** `architecture-overview.md` lines 107–108 duplicate `Super Admin` and contradict `audit.read` delegability; `key-workflows.md` §3.2 still omits `availability` on guest rows.
- **`tools/check_docs.py`:** Fails on Windows (`KeyError` due to `os.path.relpath` backslashes vs. POSIX forward-slash constants).

### G.3 Technical & Integration Risks
- **Inventory Row Lock Contention (`WP-08`):** Long work inside `confirm_order` or `place_order` blocks concurrent orders for popular SKUs; strict discipline keeping transactions DB-only and locking ascending `product_id` is mandatory.
- **Cross-Module `close_account` & `cancel_order` Coupling (`WP-03` → `WP-08` → `WP-10`):** `close_account` (`WP-03`) depends on order/invoice obligation queries (`WP-08`), and `cancel_order` (`WP-08`) depends on `billing.refund_remaining` (`WP-10`). Each WP must implement clean service interfaces and re-verify integration tests once downstream WPs land.
- **Missing Non-Accounts Use Case Docs & UI/UX Specs:** Catalog, Inventory, Orders, Quotations, and Billing lack formal `UC-*` files (their specs live in `key-workflows.md`, `database-schema.md`, and `api-contract-specification.md`); Phase 2 must follow the API Contract & Database Schema strictly without inventing undocumented flows.
