# Phase 2 Remaining Architecture Decisions — Consolidated Review Package

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce — الشركة المصرية المتحدة للتجارة) |
| Document | `docs/project-management/technical-spikes/phase-2-remaining-decisions-review.md` |
| Scope | Parallel technical investigation of all 3 remaining unresolved Phase 2 decisions (`phase-2-implementation-plan.md` §G.1) |
| Date | 10 December 2026 |
| Status | **Review Package — Recommendations Only (All 3 Decisions Pending Project Owner Approval)** |

---

## 1. Executive Summary

Following the owner's approval of `AD-24` (`fpdf2` + `uharfbuzz`), exactly **three** unresolved Phase 2 architectural/contract decisions remain in `docs/project-management/phase-2-implementation-plan.md` (§G.1):

1. **Decision 1 — `API-065` Payment Idempotency:** Resolve the contradiction between `API-065` prose (mentioning an idempotency key on payment retry) and `DM-63` / `database-schema.md` / `api-contract-specification.md` §7 (which omit `idempotency_key` on `payment`).
2. **Decision 2 — Dependency Wiring (`accounts → cart` & universal `record_audit`):** Define clean, cycle-free Python wiring for atomic cart creation during customer registration and mandatory audit logging across all 9 Django apps without altering table ownership.
3. **Decision 3 — `API-080` Optimistic Concurrency Strategy (`UC-AA-18 E6`):** Determine whether `SELECT ... FOR UPDATE` alone is sufficient or whether stale-client detection (`ETag`/`If-Match` or a version field) is needed when two Super Admins edit the same administrator's custom permissions concurrently.

### Summary of Technical Recommendations *(Pending Owner Approval)*
- **Decision 1 (`API-065`):** **Recommend Option A** — **No `idempotency_key` on `API-065`**. Rely on `SELECT ... FOR UPDATE` on `sales_order` + the `409 PAYMENT_ALREADY_RECORDED` guard, and remove the two contradictory "same idempotency key" sentences from `api-contract-specification.md` and `api-error-handling.md`.
- **Decision 2 (Dependency Wiring):** **Recommend** (a) **explicit synchronous function-local import of `cart.services.ensure_cart(profile)` inside `accounts.register_customer`'s `transaction.atomic()`**, and (b) **a dependency-neutral facade `common.audit.record_audit(...)` delegating to `accounts.services.record_audit`** (keeping `AuditLog` owned by `accounts`, `SUCCESS` in caller's tx, `FAILURE` post-rollback).
- **Decision 3 (`API-080`):** **Recommend Option B (`ETag` on `API-079` + `If-Match` on `API-080` + `SELECT ... FOR UPDATE` on target `account`)** — satisfies `UC-AA-18 E6`'s stale-client `409` requirement with **zero database schema changes**. *(Option A — `SELECT ... FOR UPDATE` only — is documented as the zero-API-change alternative if `UC-AA-18 E6` is relaxed to serialization-only.)*

---

## 2. Repository and Document Baseline Inspected

- **Git State:** Branch `main` tracking `origin/main`; `HEAD` = `f2e0402c076fd1cfd7c3ac6338739386a557374d` (`feat(backend): implement Phase 1 foundation`). Uncommitted local files preserved intact: `M docs/architecture/architecture-decisions.md`, `M docs/architecture/architecture-overview.md`, `?? docs/project-management/phase-2-implementation-plan.md`, `?? docs/project-management/technical-spikes/pdf-rendering-library-evaluation.md`, and pre-existing `D docs/architecture/.gitkeep`.
- **Approved Design Packages Inspected:**
  - `docs/project-management/toolhub-requirements-v2.md` (Baseline V3, Rules 1–28)
  - `docs/database/database-schema.md` (v1.2 rev 8 — §3.1, §3.18, §3.23, §3.25, §3.26, §4.7)
  - `docs/api/api-contract-specification.md` (v1.1.1 — §3, §5.8 `API-065`/`067`, §5.9 `API-079`/`080`, §7)
  - `docs/api/api-data-models.md` (v1.1.1 — `DM-62`, `DM-63`, `DM-64`, `DM-65`, `DM-75`, `DM-76`)
  - `docs/api/api-error-handling.md` (v1.1.1 — §4 `PAYMENT_ALREADY_RECORDED`, `ACCOUNT_STATE_CONFLICT`)
  - `docs/architecture/backend-modules.md` (v1.3.1 — §4.1, §4.5, §4.8, §6–§8)
  - `docs/architecture/ERD-architecture-mapping.md` (v1.3.1 — §3 rows 12 & 25, §6)
  - `docs/architecture/key-workflows.md` (v1.3.1 — §7.1, §9.1)
  - `docs/use-cases/accounts-authentication-use-case-specification.md` (v1.4 — `UC-AA-01`, `UC-AA-18 E6`)
- **Phase 1 Code Inspected:** `backend/apps/accounts/models.py` (`Account`, `CustomerProfile`, `AuditLog`, `AdminPermission`), `backend/apps/localization/services.py`, `backend/apps/store_settings/services.py`, `backend/common/{exceptions,pagination,views}.py`, `backend/config/settings/base.py`.

---

## 3. The Three Decision Questions

1. **Decision 1 (`API-065` Payment Idempotency):** Should `POST /api/v1/orders/{order_number}/payments/` (`API-065`) operate **without** a payment `idempotency_key` (relying on `SELECT ... FOR UPDATE` on `sales_order` + `409 PAYMENT_ALREADY_RECORDED`), or should an `idempotency_key` column/field and `uq_payment_idempotency` constraint be added to `payment` and `DM-63`?
2. **Decision 2 (Dependency Wiring):** How should (a) `accounts.register_customer` atomically initialize a customer's `cart` without a top-level circular import with `apps.cart`, and (b) all 9 Django apps invoke `record_audit` reliably without hidden signals or undocumented circular module imports?
3. **Decision 3 (`API-080` Optimistic Concurrency):** For `PUT /api/v1/admin/accounts/{id}/permissions/` (`API-080`, `UC-AA-18 E6`), should concurrency be protected by `SELECT ... FOR UPDATE` alone, `ETag`/`If-Match` + `SELECT ... FOR UPDATE`, or an explicit database version counter?

---

## 4. Existing Design and Code Evidence

### 4.1 Evidence for Decision 1 (`API-065`)
- **Contradictory prose:** `api-contract-specification.md:333` (`API-065`) and `api-error-handling.md:94` (`PAYMENT_ALREADY_RECORDED`) state: *"a retry of the same request with the same idempotency key returns the first response instead of creating a second row."*
- **Authoritative schema & model evidence against a payment key:**
  - `database-schema.md` §3.18 (`payment`, 12 columns): **no `idempotency_key` column** and **no unique index** on idempotency (unlike `refund` in §3.23 which has `idempotency_key VARCHAR(64)` and `uq_refund_idempotency`).
  - `api-data-models.md:769–776` (`DM-63 PaymentCreateRequest`): contains only `method` and optional `amount` (**no `idempotency_key`**).
  - `api-contract-specification.md:82`: explicitly states `idempotency_key` is used by `POST payments/{payment_id}/refunds/` **only**.
  - `api-contract-specification.md:409` (§7 Idempotency table): states recording a payment retry is **"Allowed by design: an attempt is a row ... `201` with a second attempt"**, and §7 line 417 forbids automatic client `POST` retries.
  - `key-workflows.md:354–374` (§7.1): locks `sales_order` `FOR UPDATE`, verifies `CONFIRMED`/`DELIVERED`, and refuses a second completed payment with `409 PAYMENT_ALREADY_RECORDED`.

### 4.2 Evidence for Decision 2 (Dependency Wiring)
- **Registration → Cart:** `backend-modules.md:473` (`accounts.register_customer` creates account, profile, and cart in one `atomic()` tx), `ERD-architecture-mapping.md:46` (`accounts` calls `cart` once at registration), `UC-AA-01` step 3 (atomic rollback on any failure). Meanwhile `cart` depends on `accounts` (`backend-modules.md:439`, `cart.customer_id` FK).
- **Signals prohibited:** `backend-modules.md` §7 Rule 5 explicitly forbids Django signals that mutate another module's data (*"no event bus and no signal that mutates another module's data. If a change must reach a second module, the orchestrating service calls it explicitly, inside the same transaction"*).
- **Universal `record_audit`:** `ERD-architecture-mapping.md:59` states every module calls `accounts.record_audit` inside its own transaction (`AuditLog` is already implemented in Phase 1 `backend/apps/accounts/models.py`). Phase 1 `store_settings/services.py` and `localization/services.py` do not yet invoke `record_audit`. `products`, `inventory`, `billing`, and `store_settings` have no edge to `accounts` in Diagram 4 (`system-diagrams.md:175–191`).

### 4.3 Evidence for Decision 3 (`API-080`)
- **`API-080` (`api-contract-specification.md:353`, `DM-75`/`DM-76` `api-data-models.md:912–930`):** `PUT admin/accounts/{id}/permissions/` atomically replaces all `admin_permission` rows for the target administrator and logs `ADMIN_PERMISSIONS_REPLACED`. Neither `DM-75` nor `DM-76` carries a version field, and `account` has no `permissions_version` column in Phase 1 `backend/apps/accounts/models.py`.
- **`UC-AA-18 E6` (`accounts-authentication-use-case-specification.md:1273`):** Explicitly requires stale-client detection: *"two Super Admins edit the same administrator at once. The second write is refused with 409 by comparing the permission set it was based on, so a change is never applied on top of a set the actor did not see."*

---

## 5. Options Comparison Tables

### 5.1 Decision 1 — `API-065` Payment Idempotency

| Dimension | Option A: No Payment `idempotency_key` *(Recommended)* | Option B: Add `payment.idempotency_key` + `uq_payment_idempotency` |
| --- | --- | --- |
| **Database impact** | **Zero** — `payment` table (`database-schema.md` §3.18) unchanged | Requires schema revision + new column `idempotency_key VARCHAR(64) NULL` + `uq_payment_idempotency (sales_order_id, idempotency_key) WHERE idempotency_key IS NOT NULL` |
| **API Contract impact** | Minor doc cleanup only: remove 2 stale "same idempotency key" clauses (`spec:333`, `err:94`); `DM-63` unchanged | Adds `idempotency_key` to `DM-63` & `DM-62`, updates `spec:82,409`, adds `200` replay + payload-mismatch `400`/`409` rule |
| **Duplicate-payment prevention** | **Fully prevented** for completed payments via `SELECT ... FOR UPDATE` on `sales_order` + `409 PAYMENT_ALREADY_RECORDED` | Prevented for both completed and failed attempts carrying the same key |
| **Retry after lost `201` / timeout / concurrent identical POST** | If attempt 1 succeeded → `409 PAYMENT_ALREADY_RECORDED` (zero double-counting; client refreshes `GET orders/{num}/payments/`). If attempt 1 failed → `201` new attempt (allowed by design). Concurrent POSTs serialize on `sales_order` lock. | Returns `200` with original `DM-62` if same key + same payload; rejects with `409` if same key reused with different `method`/`amount` |
| **Refund compatibility** | Clean: `refund` keeps `uq_refund_idempotency` because multiple partial refunds against 1 payment genuinely need per-request deduplication, whereas an order only allows 1 covering payment | Symmetric with `refund`, but adds schema/API surface for simulated payments |
| **Test requirements** | PG concurrency test (2 simultaneous `API-065` → 1 `201`, 1 `409`); failed-then-succeeded retry test | All Option A tests + key replay (`200`), key-with-different-payload mismatch, DB unique index test |
| **Risks & limitations** | A lost `201` response on a succeeded payment returns `409` on manual retry rather than `200` (harmless for accounting; frontend handles `409` by reloading payment state) | Requires modifying approved DB v1.2 rev 8 & API v1.1.1 before `WP-10` |

### 5.2 Decision 2 — Dependency Wiring (`accounts → cart` & `record_audit`)

| Pattern | Applicability | Transaction & Rollback Safety | Circular Import Risk | Maintainability / Architecture Fit |
| --- | --- | --- | --- | --- |
| **Function-local synchronous service call (`cart.services.ensure_cart`)** *(Recommended for `accounts → cart`)* | `accounts.register_customer` → `cart` | Runs inside `register_customer`'s `transaction.atomic()`; any failure rolls back `account` + `profile` + `cart` together | **Zero** top-level import cycle (`cart.models` uses lazy string FK `'accounts.CustomerProfile'`) | Explicit, readable, obeys `backend-modules.md` §7 Rule 5 |
| **Dependency-neutral facade (`common/audit.py`) delegating to `accounts.services.record_audit`** *(Recommended for `record_audit`)* | All 9 apps → `audit_log` | `SUCCESS` runs in caller's `atomic()` tx; `FAILURE` runs on independent post-rollback helper | **Zero** (`common` has no models/tables; delegates lazily to `accounts.services.record_audit`) | Single uniform import (`from common.audit import record_audit`); keeps `AuditLog` owned by `accounts` |
| **Django Signals (`post_save`)** *(Rejected)* | Either | Fragile implicit execution; hidden side effects; harder to trace rollback/test failures | Avoids import, hides coupling | **Explicitly forbidden** by `backend-modules.md` §7 Rule 5 |
| **Separate Orchestration App** | Either | Safe | None | Over-engineered; violates `AD-06` (strictly 9 apps) |

**Illustrative Pseudocode (Not Production Code):**
```python
# apps/accounts/services.py (inside register_customer)
with transaction.atomic():
    account = Account.objects.create_user(...)
    profile = CustomerProfile.objects.create(account=account, ...)
    from apps.cart.services import ensure_cart  # function-local import avoids cycle
    ensure_cart(profile)  # runs in same atomic() block

# common/audit.py (dependency-neutral facade; no models/tables)
def record_audit(*, actor, action, target_type, target_id, outcome, ...):
    from apps.accounts.services import record_audit as _record_audit
    return _record_audit(actor=actor, action=action, ...)
```

### 5.3 Decision 3 — `API-080` Optimistic Concurrency (`UC-AA-18 E6`)

| Dimension | Option A: `SELECT FOR UPDATE` Only | Option B: `ETag` (`API-079`) + `If-Match` (`API-080`) + `SELECT FOR UPDATE` *(Recommended)* | Option C: `permissions_version` Column + `SELECT FOR UPDATE` | Option D: Payload `expected_permissions` Compare + Lock |
| --- | --- | --- | --- | --- |
| **Database changes** | **None** | **None** (`ETag` computed deterministically from sorted `(code, effect)` + `updated_at` of target's `admin_permission` rows) | Requires new `permissions_version INT` column + migration on `account` | **None** |
| **API Contract changes** | None (`DM-75`/`DM-76` unchanged), **but relaxes `UC-AA-18 E6`** | Adds standard `ETag` response header on `API-079`/`080` and `If-Match` header on `API-080` + `409` on mismatch (`DM-75`/`DM-76` JSON unchanged) | Adds `version` field to `DM-75` and `DM-76` | Adds `expected_permissions` field to `DM-76` (verbose) |
| **Stale-client detection (`UC-AA-18 E6`)** | **No** — second Super Admin silently overwrites first Super Admin's commit | **Yes** — stale `If-Match` rejected with `409` before writing | **Yes** — stale `version` rejected with `409` | **Yes**, but brittle/verbose |
| **Concurrent request behavior** | Serialized; last writer wins silently | Serialized on target `account` row lock; second writer's `If-Match` fails against updated `ETag` → `409` | Serialized; second writer's `version` fails → `409` | Serialized; second writer fails → `409` |
| **Audit & security** | Both writes audited, but silent overwrite risks unintended privilege grant/revocation | Prevents silent privilege overwrite; rejected stale attempt writes `FAILURE` audit row | Same as Option B | Same as Option B |
| **Complexity & Tests** | Lowest; PG lock test only | Low; deterministic ETag unit test + 2-Super-Admin PG concurrency `409` test | Medium (migration + serializer + lock tests) | Medium (payload bloat) |

---

## 6. Recommended Options & Technical Rationale

1. **Decision 1 (`API-065` Payment Idempotency) → Option A (No Payment `idempotency_key`):**
   - *Exact behavior:* `API-065` locks `sales_order` `FOR UPDATE`, refuses non-`CONFIRMED`/`DELIVERED` orders (`409 ORDER_STATE_CONFLICT`), refuses a second completed payment (`409 PAYMENT_ALREADY_RECORDED`), and allows retrying after a `FAILED` attempt (`201`). No `idempotency_key` column is added to `payment`.
   - *Rationale:* Preserves approved DB v1.2 rev 8 and `DM-63` intact, guarantees zero double-counting of completed payments under concurrency, and aligns with `api-contract-specification.md:82,409` and `key-workflows.md` §7.1.
2. **Decision 2 (Dependency Wiring) → Function-Local `ensure_cart` + `common.audit.record_audit` Facade:**
   - *Exact behavior:* `accounts.register_customer` calls `apps.cart.services.ensure_cart(profile)` synchronously inside `transaction.atomic()` via function-local import. All 9 apps import `from common.audit import record_audit`, which delegates to `accounts.services.record_audit` (`SUCCESS` in caller's tx; `FAILURE` post-rollback).
   - *Rationale:* Respects `AD-06` (9 apps, unchanged ownership), obeys `backend-modules.md` §7 Rule 5 (no cross-module signals), prevents top-level circular imports, and guarantees atomic registration and non-bypassable audit logging.
3. **Decision 3 (`API-080` Concurrency) → Option B (`ETag` + `If-Match` + `SELECT ... FOR UPDATE` on target `account`):**
   - *Exact behavior:* `API-079` (`GET`) and `API-080` (`PUT`) return a strong `ETag` derived from the target admin's current `admin_permission` rows. `API-080` locks the target `account` row `FOR UPDATE`, compares `If-Match` against the live `ETag`, and returns `409` (with `FAILURE` audit row) on mismatch; on match, replaces permissions atomically and logs `ADMIN_PERMISSIONS_REPLACED`.
   - *Rationale:* Satisfies `UC-AA-18 E6` (preventing silent privilege overwrites between two Super Admins) with **zero database migrations** and **zero JSON model changes**. *(If Ibrahim prefers zero header changes and agrees to relax `UC-AA-18 E6` to serialization-only, Option A is the minimal fallback.)*

---

## 7. Database, API, Architecture, and Testing Impact

| Decision (Recommended Option) | Database Impact | API Contract Impact | Architecture Impact | Testing Impact |
| --- | --- | --- | --- | --- |
| **D1: Option A** | None (`payment` unchanged) | Remove 2 contradictory idempotency-key clauses (`spec:333`, `err:94`) | None | PG concurrent `API-065` test (`201` + `409`) |
| **D2: Local `ensure_cart` + `common.audit`** | None (`cart` & `audit_log` unchanged) | None | Add `common/audit.py` facade; document edges in `backend-modules.md` §6 | Atomic rollback test on cart failure; audit tests across all 9 apps |
| **D3: Option B (`ETag`/`If-Match` + Lock)** | None (`account` & `admin_permission` unchanged) | Document `ETag` on `API-079`/`080` & `If-Match` + `409` on `API-080` | None | ETag unit test + 2-Super-Admin PG concurrency `409` + `FAILURE` audit test |

---

## 8. Cross-Decision Consistency Analysis

- **Payment/Refund Accounting (`RB-26`, `RB-27`):** Option A on `API-065` keeps `sales_order.payment_status`, `payment.status`, and `refund.status` strictly independent and leaves `refund`'s `uq_refund_idempotency` untouched.
- **Registration & Cart Integrity:** Synchronous `ensure_cart` inside `register_customer`'s `atomic()` guarantees no `CustomerProfile` exists without a `Cart` and no orphaned `Cart` exists on failure.
- **Audit Reliability & Governance (`AD-32`, `AD-33`):** `common.audit.record_audit` ensures `API-065` (`PAYMENT_RECORDED`), `API-080` (`ADMIN_PERMISSIONS_REPLACED` + stale `409` `FAILURE`), and all other admin actions write to the single `accounts.AuditLog` table inside the same transaction without circular imports.
- **Modular Monolith (`AD-01`, `AD-06`):** All three recommendations preserve the 9-app structure, single PostgreSQL 16 database, and zero-signal rule.

---

## 9. Risks and Unresolved Assumptions

1. **Lost `201` on `API-065` (Option A):** If a network drop hides a successful `201` payment response and the user manually clicks Pay again, the backend returns `409 PAYMENT_ALREADY_RECORDED`. The frontend must handle `409` by refreshing order payment state.
2. **`If-Match` Requirement on `API-080` (Option B):** Must confirm whether `If-Match` is strictly mandatory on `API-080` (missing header → `400 VALIDATION_ERROR`) and which exact `409` error code from the 48-code register applies (e.g., `ACCOUNT_STATE_CONFLICT` vs. adding a dedicated code).

---

## 10. Exact Documents & Sections to Update After Owner Approval

*(No approved documents were modified in this review. Updates below apply ONLY after Ibrahim approves.)*
1. **If Decision 1 = Option A:** `docs/api/api-contract-specification.md` (§5.8 `API-065` line 333), `docs/api/api-error-handling.md` (§4 `PAYMENT_ALREADY_RECORDED` line 94), `docs/project-management/phase-2-implementation-plan.md` (§G.1).
2. **If Decision 2 = Recommended:** `docs/architecture/backend-modules.md` (§2 `common/audit.py`, §6 dependency note), `docs/project-management/phase-2-implementation-plan.md` (§B.2, `WP-01`, `WP-07`, §G.1).
3. **If Decision 3 = Option B:** `docs/api/api-contract-specification.md` (§5.9 `API-079` & `API-080` lines 352–353), `docs/project-management/phase-2-implementation-plan.md` (`WP-04`, §G.1).

---

## 11. Consolidated Owner-Approval Table

| Decision | Recommended Option & Exact Behavior | Owner Approval |
| --- | --- | --- |
| **API-065 Payment Idempotency** | **Option A:** No `idempotency_key` on `API-065` / `payment` / `DM-63`. Lock `sales_order` `FOR UPDATE`, allow retrying after `FAILED` attempts (`201`), refuse duplicate completed payments with `409 PAYMENT_ALREADY_RECORDED`, and remove the two contradictory idempotency-key clauses from `api-contract-specification.md` & `api-error-handling.md`. | **Pending** |
| **Dependency Wiring** | **Function-local `ensure_cart` + `common.audit` facade:** `accounts.register_customer` invokes `apps.cart.services.ensure_cart(profile)` synchronously inside `transaction.atomic()` via function-local import; all 9 apps invoke `common.audit.record_audit(...)` delegating to `accounts.services.record_audit` (`SUCCESS` in caller's tx; `FAILURE` post-rollback), keeping `AuditLog` owned by `accounts` and avoiding signals. | **Pending** |
| **API-080 Concurrency** | **Option B (`ETag`/`If-Match` + `SELECT FOR UPDATE`):** `API-079`/`080` return a deterministic `ETag` of the target admin's permission set; `API-080` locks the target `account` row `FOR UPDATE`, validates `If-Match`, and refuses stale concurrent edits with `409` + `FAILURE` audit row (zero DB migrations). *(Fallback: Option A `SELECT FOR UPDATE` only if `UC-AA-18 E6` stale-client detection is relaxed.)* | **Pending** |
