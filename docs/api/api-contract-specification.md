# ToolHub API Contract Specification

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `docs/api/api-contract-specification.md` |
| Package | API Contract Design Package v1.1.1 |
| Version | 1.1.1 |
| Status | **Approved by the project owner on 9 December 2026.** The approval covers the complete package: 84 operations, 9 modules, 81 models, 18 permission codes, 48 error codes, and the 25 use cases and 28 baseline rules it traces. It is an approval of the design and the contract, not of an implementation |
| Date | 9 December 2026 |
| Depends on | `docs/architecture/api-architecture.md`, `docs/architecture/authentication-authorization.md`, `docs/architecture/backend-modules.md`, `docs/architecture/key-workflows.md`, `docs/database/database-schema.md`, `docs/use-cases/accounts-authentication-use-case-specification.md`, `docs/use-cases/permission-matrix.md`, `docs/use-cases/decision-and-conflict-register.md` |
| Companion documents | `api-data-models.md`, `api-authentication-authorization.md`, `api-error-handling.md`, `api-traceability-matrix.md` |
| Scope | The endpoint-level contract between the React application and the Django REST Framework backend: paths, actors, permissions, request and response models, state transitions, idempotency, throttling, errors and traceability |
| Out of scope | Models, serializers, views, viewsets, URL routing, migrations, React or Axios code, deployment. No application source file is written or changed in this phase |

## 1. Purpose and status

This document turns the approved architectural endpoint map into a contract that a frontend and a backend can both build against. It answers, for every operation: what the path is, who may call it, what the request carries, what comes back, which state change it performs, what it does twice if called twice, and which approved rule, use case, decision and table it comes from.

**It is a contract, not an implementation.** No serializer, view, URL configuration or model is written here, and section 12 of `api-architecture.md` remains the description of the React application rather than code for it.

**Version 1.1.1 adds nothing to the text.** The package was approved on 9 December 2026 and one row was corrected afterwards, on the project owner's instruction of 10 December 2026: API-014 now agrees with `AQ-07` and with the rest of its own cell, recorded as finding RF-32 in `decision-and-conflict-register.md`. The version moves because that correction landed inside an approved package without a version change, and because the header had stayed at v1.0 while the use case package already cited this package as v1.1. Every document of the package now states 1.1.1.

**Package status is Approved.** The project owner approved the complete package on 9 December 2026, after every one of the seventeen API design questions was decided: sixteen from the first draft and its review passes, and `AQ-17` from the final review. The approval covers the 84 operations, the 9 modules, the 81 models, the 18 permission codes, the 48 error codes, and the 25 use cases and 28 baseline rules the traceability matrix covers. It also approves the two database revisions the package depended on, `AQ-05` in section 14.3 and `AQ-17` in section 14.5, both applied in `database-schema.md`. It is an approval of the design: no Django model, migration, serializer, view or React code exists, and none is claimed here.

| Part of the package | Status | Why |
| --- | --- | --- |
| Authentication and session endpoints | Specified and approved | The reactivation shape, its identity check (`AQ-04`, `AQ-14`) and its token lifetime (`AQ-16`) are decided; the password-change gate (`AQ-05`) and the reactivation token purpose (`AQ-17`) are approved database revisions, applied in `database-schema.md` sections 3.1 and 3.27 |
| Profile, address and business application endpoints | Specified, one deferral (`AQ-06`) | The legal-information change flow is deferred by decision, so legal fields are read-only |
| Catalog and inventory endpoints | Specified | Fully determined by the approved documents |
| Cart endpoints | Specified | The line-delete response is decided (`AQ-08`) |
| Order and quotation endpoints | Specified | RFQ eligibility is decided (`AQ-03`) |
| Billing endpoints | Specified | Payment timing is decided (`AQ-01`); the revenue definition is decided (`AQ-12`) |
| Administration endpoints | Specified | The customer reference, the audit read and the permission catalogue are all decided; `refunds.request` was removed by `AQ-15` |
| Cross-cutting conventions, errors, traceability | Specified | Determined by the approved documents, with each addition recorded in section 13 |

## 2. Sources, and what governs when they differ

The approved package is the authority. This document adds no business behaviour; it fixes the API-level details that the approved documents deliberately left to this phase, and it records every such fixing in section 13 so that none of them is silent.

| Rank | Source | What it governs | Where it wins |
| --- | --- | --- | --- |
| 1 | `docs/project-management/toolhub-requirements-v2.md` section 8, rules 1 to 28 (`RB-01` to `RB-28`) | Business rules and invariants | A conflict with a rule is a defect in this document, never a rule change |
| 2 | `docs/database/database-schema.md` | Tables, columns, types, constraints, transactions | A payload field with no column, or a type that contradicts the column, is a defect here |
| 3 | `docs/use-cases/accounts-authentication-use-case-specification.md` (`UC-AA-01` to `UC-AA-25`) | Actor goals, preconditions, flows, failure postconditions | A missing flow or a missing refusal is a defect here |
| 4 | `docs/use-cases/permission-matrix.md` | Who may do what, on four axes | An endpoint that grants more than the matrix is a defect here |
| 5 | `docs/use-cases/decision-and-conflict-register.md` (`D-nn`, `A-nn`, `C-nn`) | The owner's answers and the derived decisions | An `A-nn` answer outranks any earlier prose that contradicts it |
| 6 | `docs/architecture/authentication-authorization.md` | Credential mechanics, per-request validation, sensitive operations | An endpoint that skips a per-request check is a defect here |
| 7 | `docs/architecture/api-architecture.md` | Conventions, versioning, error envelope, pagination, throttling | Paths and payload names may be refined here; the conventions may not |
| 8 | `docs/architecture/key-workflows.md`, `backend-modules.md`, `ERD-architecture-mapping.md` | Transactions, service functions, module ownership | An endpoint with no owning service function is a defect here |
| 9 | This document and its four companions | The API-level details deferred to this phase | Only where ranks 1 to 8 are silent |

**Where rank 7 and rank 3 disagree on a path, this document follows rank 7 and records the divergence** (section 12). `api-architecture.md` is the API-level document, it is the later of the two on endpoint naming, and every use case that names a path defers the fixing to this phase in its own `API operations` row.

## 3. Conventions this contract fixes

The conventions of `api-architecture.md` sections 2 to 8 are adopted as written. This section restates the ones an endpoint specification depends on, and fixes the few that the approved documents left open.

### 3.1 Paths and methods

| Convention | Rule |
| --- | --- |
| Base path | Every endpoint is under `/api/v1/`. Nothing is served from the site root except the frontend and the health check |
| Trailing slash | Every path ends with `/`. A missing slash is not a redirect on a `POST` |
| Resource naming | Plural lower-case nouns: `products`, `orders`, `quotations`, `invoices`, `refunds`, `customers`, `admin/accounts` |
| Methods | `GET` reads, `POST` creates or performs a named action, `PATCH` partially updates, `DELETE` removes a resource with no history. `PUT` appears exactly once, on `admin/accounts/{id}/permissions/`, because that resource is replaced as a whole (`api-architecture.md` section 9.9) |
| State transitions | A named action segment, never a status field in a `PATCH` body. The closed list in this contract is `confirm`, `reject`, `cancel`, `deliver`, `respond`, `convert`, `adjustments`, `approve`, `process`, `merge`, `close`, `reactivate`, `password-reset` |
| Identifiers | Customer documents by document number (`TH-ORD-YYYY-NNNNNN`, `TH-INV-YYYY-NNNNNN`, `TH-RFQ-YYYY-NNNNNN`, A21); products by SKU; every other resource by numeric id |
| Nesting | One level, and only when the child cannot exist without the parent: `me/addresses/{id}/`, `orders/{order_number}/payments/`, `payments/{payment_id}/refunds/`, `products/{sku}/images/{id}/` |
| Case | JSON field names are `snake_case`, matching the database. The frontend adapts once, in its API modules |

**A new action segment is an architecture decision, not a convenience.** The list above is closed for v1.0.

### 3.2 Requests

| Convention | Rule |
| --- | --- |
| Content type | `application/json`, except `POST products/{sku}/images/`, which is `multipart/form-data` |
| Unknown fields | Rejected with `400 VALIDATION_ERROR`, never ignored. A typo fails loudly instead of silently doing nothing |
| Forbidden fields | Price, total, VAT amount, shipping fee, stock quantity, status, role, `is_staff`, `is_superuser`, document number and customer identifier are refused on any create or update. `is_superuser` is the single exception, accepted only on `POST admin/accounts/` (`RB-09`) |
| Empty body | A `POST` action with no body is valid where the model says so; a body carrying an unexpected field is not |
| Idempotency key | A body field `idempotency_key`, used by `POST payments/{payment_id}/refunds/` only. Not a header, because `api-architecture.md` section 9.8 lists it in the body |
| Partial update | `PATCH` accepts any subset of the writable fields; an absent field is unchanged, an explicit `null` clears a nullable field |

### 3.3 Responses

| Convention | Rule |
| --- | --- |
| Single resource | A JSON object, the model named in the endpoint specification |
| List | Inside DM-03 (cursor) or DM-04 (numbered) |
| Money | A string with two decimals. Never a JSON number (`RB-25`) |
| VAT rate | A string with four decimals |
| Quantities | Integers, never strings |
| Timestamps | ISO 8601 in UTC with `Z` |
| Dates | `YYYY-MM-DD` |
| Language | Resolved on the server from `Accept-Language` or `?lang=`. Translated text appears under plain names (`name`, `description`), never as a map of languages. `Content-Language` states what was used |
| Field selection | The same endpoint returns different fields by role, and an unavailable field is **absent**, not `null`. The matrix is `api-authentication-authorization.md` section 6 |
| Empty result | `200` with an empty `results` array, never `404` and never `204` |
| Created | `201` with the created resource, except where the specification says `200` or `204` |

### 3.4 Pagination, filtering, ordering and search

| Concern | Storefront and customer documents | Administrative screens |
| --- | --- | --- |
| Pagination | Cursor (DM-03), ordered by `id` for the catalog and `(placed_at, id)` for orders | Page number (DM-04) |
| Page size | 20 default, 100 maximum, `?page_size=` | Same |
| Count | Not returned on the catalog | Returned |

**Filtering** is whitelisted per endpoint and listed in each endpoint's specification. There is no generic field filter. An unknown query parameter is ignored only when it is a known Django parameter; an unknown value for a known parameter is `400 VALIDATION_ERROR`.

**Ordering** is a whitelisted `?ordering=` on the endpoints whose specification lists it, limited to indexed columns. An unknown value is `400`.

**Search** is `?search=` on the catalog only, minimum three characters, matched against the translation row for the requested language through the trigram indexes of `database-schema.md` section 5.3. A shorter term is `400`, not a sequential scan.

### 3.5 Headers

| Header | Direction | Rule |
| --- | --- | --- |
| `Authorization: Bearer <token>` | Request | Every authenticated endpoint. The token carries no role and no permission |
| `X-Requested-With: XMLHttpRequest` | Request | Required on `auth/login/`, `auth/register/`, `auth/refresh/` and `auth/logout/`, with an allowed `Origin` or `Referer`. The CSRF defence for the cookie endpoints (`authentication-authorization.md` section 5.2) |
| `Accept-Language` | Request | `ar` or `en`, with `?lang=` as the override |
| `Content-Language` | Response | The language actually used after the fallback chain |
| `Retry-After` | Response | On every `429`, in seconds |
| `Set-Cookie` | Response | The refresh cookie on `auth/login/`, `auth/register/` and `auth/refresh/`; a cleared cookie on `auth/logout/` |
| `Location` | Response | On a `201` that creates a resource with its own path, the path of the new resource |

### 3.6 Versioning

The version is in the path (`/api/v1/`). Adding a field, an optional query parameter or an endpoint stays inside v1. Removing a field, renaming one, changing a type or changing the status code of an existing condition is breaking and needs `/api/v2/` (`api-architecture.md` section 3). The two clients are the storefront and the dashboard, both shipped from one build, so a version bump is a deployment decision the team controls.

**Deprecation.** A field or endpoint to be removed in v2 is marked in this document with a `Deprecated:` note and keeps working in v1 until the React build that stopped using it has shipped. No deprecation is recorded at v1.0.

## 4. The endpoint register

The register below is the index of the contract. **84 operations across nine modules.** Each row names the actor, the permission and the purpose; section 5 specifies each one.

| ID | Method | Path | Module | Actor | Purpose |
| --- | --- | --- | --- | --- | --- |
| API-001 | POST | `auth/register/` | Authentication | Guest | Create a customer account and sign in |
| API-002 | POST | `auth/login/` | Authentication | Guest | Sign in and open a session |
| API-003 | POST | `auth/refresh/` | Authentication | Refresh cookie | Rotate the refresh token, issue an access token |
| API-004 | POST | `auth/logout/` | Authentication | Refresh cookie | End this device's session |
| API-005 | POST | `auth/logout-all/` | Authentication | Any signed-in | End every session of the account |
| API-006 | GET | `auth/sessions/` | Authentication | Any signed-in | List the live sessions of the account |
| API-007 | DELETE | `auth/sessions/{id}/` | Authentication | Session owner | Revoke one session |
| API-008 | POST | `auth/password/reset/` | Authentication | Anyone | Request a password reset link |
| API-009 | POST | `auth/password/reset/confirm/` | Authentication | Token holder | Set a new password from a reset link |
| API-010 | POST | `auth/email/change/` | Authentication | Any signed-in | Request a change of the login address |
| API-011 | POST | `auth/email/change/confirm/` | Authentication | Token holder | Confirm the new login address |
| API-012 | GET | `auth/me/` | Authentication | Any signed-in | Read the current identity, role and language |
| API-013 | POST | `auth/password/change/` | Authentication | Any signed-in | Change own password |
| API-014 | POST | `auth/admin/{id}/password-reset/` | Authentication | Super Admin | Trigger a password reset for an administrator |
| API-015 | POST | `auth/reactivate/` | Authentication | Former customer | Restore a voluntarily closed account, issuing no session |
| API-016 | GET | `me/` | Profile | Customer | Read own profile and business state |
| API-017 | PATCH | `me/` | Profile | Customer | Update own contact and personal fields |
| API-018 | POST | `me/close/` | Profile | Customer | Close own account by deactivation |
| API-019 | GET | `me/addresses/` | Profile | Customer | List own addresses |
| API-020 | POST | `me/addresses/` | Profile | Customer | Add an address |
| API-021 | GET | `me/addresses/{id}/` | Profile | Customer | Read one own address |
| API-022 | PATCH | `me/addresses/{id}/` | Profile | Customer | Edit one own address |
| API-023 | DELETE | `me/addresses/{id}/` | Profile | Customer | Delete one own address |
| API-024 | POST | `me/business-application/` | Profile | Customer | Submit or resubmit a business application or upgrade |
| API-025 | GET | `me/business-application/` | Profile | Customer | Read own approval state |
| API-026 | GET | `languages/` | Catalog | Anyone | List supported languages |
| API-027 | GET | `categories/` | Catalog | Anyone | List active categories with translated text |
| API-028 | GET | `categories/{id}/` | Catalog | Anyone | Read one category |
| API-029 | POST | `categories/` | Catalog | Admin | Create a category with its translations |
| API-030 | PATCH | `categories/{id}/` | Catalog | Admin | Update or deactivate a category |
| API-031 | GET | `products/` | Catalog | Anyone | List the catalog with filters, search and a cursor page |
| API-032 | GET | `products/{sku}/` | Catalog | Anyone | Read one product with images and translations |
| API-033 | POST | `products/` | Catalog | Admin | Create a product and open its stock position |
| API-034 | PATCH | `products/{sku}/` | Catalog | Admin | Update catalog fields, translations and the active flag |
| API-035 | POST | `products/{sku}/images/` | Catalog | Admin | Upload a product image |
| API-036 | PATCH | `products/{sku}/images/{id}/` | Catalog | Admin | Set the primary image or change its order |
| API-037 | DELETE | `products/{sku}/images/{id}/` | Catalog | Admin | Remove a product image |
| API-038 | GET | `inventory/` | Inventory | Admin | List stock positions with available quantity |
| API-039 | GET | `inventory/{sku}/` | Inventory | Admin | Read one stock position and its recent movements |
| API-040 | POST | `inventory/{sku}/adjustments/` | Inventory | Admin | Write a manual stock adjustment |
| API-041 | GET | `inventory/movements/` | Inventory | Admin | Read the stock ledger |
| API-042 | GET | `cart/` | Cart | Customer | Read the current cart at current prices |
| API-043 | POST | `cart/items/` | Cart | Customer | Add a product or raise its quantity |
| API-044 | PATCH | `cart/items/{id}/` | Cart | Customer | Set the quantity of one cart line |
| API-045 | DELETE | `cart/items/{id}/` | Cart | Customer | Remove one cart line |
| API-046 | POST | `cart/merge/` | Cart | Customer | Merge the browser guest cart into the stored cart |
| API-047 | POST | `orders/` | Orders | Customer | Place an order from the cart, reserving stock |
| API-048 | GET | `orders/` | Orders | Customer or Admin | List orders: own for a customer, all for an admin |
| API-049 | GET | `orders/{order_number}/` | Orders | Owner or Admin | Read one order with lines and totals |
| API-050 | POST | `orders/{order_number}/confirm/` | Orders | Admin | Confirm a pending order: commit stock, issue the invoice |
| API-051 | POST | `orders/{order_number}/reject/` | Orders | Admin | Reject a pending order and release the reservation |
| API-052 | POST | `orders/{order_number}/cancel/` | Orders | Owner or Admin | Cancel an order, releasing or restoring stock |
| API-053 | POST | `orders/{order_number}/deliver/` | Orders | Admin | Mark a confirmed order delivered |
| API-054 | POST | `quotations/` | Quotations | Approved business customer | Submit an RFQ |
| API-055 | GET | `quotations/` | Quotations | Customer or Admin | List RFQs: own for a customer, all for an admin |
| API-056 | GET | `quotations/{quotation_number}/` | Quotations | Owner or Admin | Read one RFQ with lines and quoted prices |
| API-057 | POST | `quotations/{quotation_number}/respond/` | Quotations | Admin | Quote an RFQ with per-line prices and validity |
| API-058 | POST | `quotations/{quotation_number}/convert/` | Quotations | Owner | Convert a quoted RFQ into an order |
| API-059 | POST | `quotations/{quotation_number}/cancel/` | Quotations | Owner | Withdraw an RFQ |
| API-060 | POST | `quotations/{quotation_number}/reject/` | Quotations | Admin | Decline an RFQ |
| API-061 | GET | `invoices/` | Billing | Customer or Admin | List invoices: own for a customer, all for an admin |
| API-062 | GET | `invoices/{invoice_number}/` | Billing | Owner or Admin | Read one invoice exactly as issued |
| API-063 | GET | `invoices/{invoice_number}/pdf/` | Billing | Owner or Admin | Download or print the invoice as PDF |
| API-064 | GET | `orders/{order_number}/payments/` | Billing | Owner or Admin | List the payment attempts of an order |
| API-065 | POST | `orders/{order_number}/payments/` | Billing | Owner or Admin | Record a simulated payment attempt |
| API-066 | GET | `payments/{payment_id}/refunds/` | Billing | Owner or Admin | List refunds recorded against one payment |
| API-067 | POST | `payments/{payment_id}/refunds/` | Billing | Admin | Request a full or partial refund |
| API-068 | POST | `refunds/{refund_number}/process/` | Billing | Admin | Complete, fail or reject a refund |
| API-069 | GET | `admin/dashboard/summary/` | Administration | Admin | Read the dashboard counts |
| API-070 | GET | `customers/` | Administration | Admin | List and search customers |
| API-071 | GET | `customers/{id}/` | Administration | Admin | Read one customer with company data and history |
| API-072 | PATCH | `customers/{id}/` | Administration | Admin or Super Admin | Change a customer's account state |
| API-073 | GET | `admin/business-applications/` | Administration | Admin | Read the business review queue |
| API-074 | POST | `admin/business-applications/{id}/approve/` | Administration | Admin | Approve a business application |
| API-075 | POST | `admin/business-applications/{id}/reject/` | Administration | Admin | Reject a business application |
| API-076 | GET | `admin/accounts/` | Administration | Super Admin | List administrator accounts |
| API-077 | POST | `admin/accounts/` | Administration | Super Admin | Create an administrator account |
| API-078 | PATCH | `admin/accounts/{id}/` | Administration | Super Admin | Suspend or reinstate an administrator |
| API-079 | GET | `admin/accounts/{id}/permissions/` | Administration | Super Admin | Read an administrator's baseline, grants and denials |
| API-080 | PUT | `admin/accounts/{id}/permissions/` | Administration | Super Admin | Replace an administrator's custom permissions |
| API-081 | GET | `admin/audit-log/` | Administration | Admin with audit.read | Read the audit trail |
| API-082 | GET | `admin/settings/` | Administration | Admin | Read the store settings |
| API-083 | PATCH | `admin/settings/` | Administration | Admin | Update the store settings |
| API-084 | GET | `health/` | Administration | Anyone | Liveness check for the deployment |

**On the count.** `api-architecture.md` section 9 used to close with "62 endpoints across nine modules", which did not match its own table: the section then held 73 rows carrying 80 method-and-path operations, because five rows list two methods on one path and one row lists three. This document counts operations, and it added the four that the approved use cases require and that map did not contain: `POST auth/reactivate/` (UC-AA-25), `POST me/close/` (UC-AA-16), `POST cart/merge/` (UC-AA-24, `key-workflows.md` section 3.3) and `PATCH admin/accounts/{id}/` (UC-AA-19). 80 + 4 = 84. Version 1.3.1 of the architecture package added those four to the map itself, so that section now holds 77 rows carrying the same 84 operations, and the two documents agree.

## 5. Endpoint specifications

Each module below specifies every operation in its register rows. A cell refers to a data model (`DM-nn`, defined in `api-data-models.md`) rather than restating fields. "Sensitive" means the operation is on the closed list in `authentication-authorization.md` section 16 and re-validates the session and the account state at the moment of the request.

### 5.1 Authentication and sessions (15 operations)

| ID | Method and path | Request | Success | Behaviour | Errors |
| --- | --- | --- | --- | --- | --- |
| API-001 | `POST auth/register/` | DM-08 | `201` DM-10 + DM-11, refresh cookie set | One transaction creates `account`, `customer_profile` and `cart`; `role` forced to `CUSTOMER`; `account.password_changed_at = now()` is written in the same transaction because the customer chose their own password (`AQ-05`), so registration never trips the first-sign-in gate; a `BUSINESS` body writes the five company columns and `approval_status = PENDING_REVIEW`; signs the customer in (session plus first refresh token). Origin and `X-Requested-With` required. Audit `ACCOUNT_REGISTERED`. Throttle 3 per hour per IP | `VALIDATION_ERROR`, `EMAIL_ALREADY_REGISTERED`, `PASSWORD_POLICY_VIOLATION`, `THROTTLED`, `UNSUPPORTED_MEDIA_TYPE` |
| API-002 | `POST auth/login/` | DM-09 | `200` DM-10 + DM-11, refresh cookie set | Password verified **before** status is examined, so a wrong password never discloses the account state. A correct password on an inactive account is `403 ACCOUNT_INACTIVE`; a wrong password is `401 INVALID_CREDENTIALS` with the same body for an existing and a missing account. Opens a `session` and its first `refresh_token`, updates `last_login`. The response carries `must_change_password` from DM-11, true while `account.password_changed_at` is NULL. Audit `SIGN_IN` or `SIGN_IN_FAILED`. Throttle 5 per minute per IP and per email, then a growing lockout | `VALIDATION_ERROR`, `INVALID_CREDENTIALS`, `ACCOUNT_INACTIVE`, `THROTTLED`, `UNSUPPORTED_MEDIA_TYPE` |
| API-003 | `POST auth/refresh/` | none; the refresh cookie | `200` DM-10, rotated cookie | `POST` only. Reads the cookie, hashes it, locks the row, checks the session and both deadlines. A valid token is marked `ROTATED` and replaced; a token that is already retired is reuse, which revokes **that session** with `REUSE_DETECTED` and returns `401 REFRESH_INVALID`. Idle deadline moves one day forward; absolute deadline does not move. Origin and header checks apply. Throttle 30 per minute per account | `REFRESH_INVALID`, `ACCOUNT_INACTIVE`, `THROTTLED` |
| API-004 | `POST auth/logout/` | none; the refresh cookie | `204` | Revokes the presented session with `LOGOUT` and clears the cookie. Other devices are untouched (`D-45`). Origin and header checks apply | `REFRESH_INVALID`, `THROTTLED` |
| API-005 | `POST auth/logout-all/` | none | `204` | Revokes every live session of the account with `LOGOUT_ALL` and raises `token_version`, so already-issued access tokens stop being accepted. Sensitive | `AUTHENTICATION_REQUIRED`, `TOKEN_EXPIRED`, `SESSION_INVALID` |
| API-006 | `GET auth/sessions/` | none | `200` array of DM-12 | Live sessions only, newest first, the calling one marked `is_current`. A revoked session is not listed. The raw user agent is not returned | `AUTHENTICATION_REQUIRED`, `SESSION_INVALID` |
| API-007 | `DELETE auth/sessions/{id}/` | path `id` = `session.id` | `204` | Own sessions only: the queryset starts from the authenticated account, so another account's id is `404`, not `403`. Revokes with `SESSION_REVOKED`. Sensitive. Audit `SESSION_REVOKED_BY_OWNER` | `AUTHENTICATION_REQUIRED`, `SESSION_INVALID`, `NOT_FOUND` |
| API-008 | `POST auth/password/reset/` | DM-15 | `202` always | The response is identical whether or not the address matches an account, so the endpoint is not an account directory. Writes one `account_token` with `PASSWORD_RESET`, valid 15 minutes, invalidating any earlier live reset token for the same account and purpose, and emails it. Throttled per address and per IP. Audit `PASSWORD_RESET_REQUESTED` | `VALIDATION_ERROR`, `THROTTLED` |
| API-009 | `POST auth/password/reset/confirm/` | DM-16 | `204` | Consumes the token conditionally inside the transaction, sets the password and `account.password_changed_at = now()`, revokes every session with `PASSWORD_RESET` and raises `token_version`. A policy failure is `400` and does **not** consume the token, so a customer can retry. Audit `PASSWORD_RESET_COMPLETED` | `VALIDATION_ERROR`, `TOKEN_INVALID`, `PASSWORD_POLICY_VIOLATION`, `THROTTLED` |
| API-010 | `POST auth/email/change/` | DM-18 | `202` | Writes one `account_token` with `EMAIL_CHANGE`, the new address in `payload`, valid 15 minutes and invalidating any earlier live email-change token for the account, and emails the link **to the new address**, because ownership of the new address is what is being proved (`D-31`). The address does not change yet. Current password required | `VALIDATION_ERROR`, `INVALID_CREDENTIALS`, `EMAIL_ALREADY_REGISTERED`, `THROTTLED` |
| API-011 | `POST auth/email/change/confirm/` | DM-19 | `204` | The new address is read from the token row, never from the body. Consumes the token, moves the address, revokes every session with `EMAIL_CHANGED` and raises `token_version` (`A-12`). Audit `EMAIL_CHANGED` | `TOKEN_INVALID`, `EMAIL_ALREADY_REGISTERED`, `THROTTLED` |
| API-012 | `GET auth/me/` | none | `200` DM-11 | The identity probe the client calls after a refresh on page load, because the access token lives in memory only. Reads `role`, `status`, `is_superuser` and `must_change_password` from the row on every call, so a client that owes a temporary-password change learns it here. Exempt from the `403 PASSWORD_CHANGE_REQUIRED` gate | `AUTHENTICATION_REQUIRED`, `TOKEN_EXPIRED`, `SESSION_INVALID`, `ACCOUNT_INACTIVE` |
| API-013 | `POST auth/password/change/` | DM-17 | `204` | Requires the current password, sets `account.password_changed_at = now()` so the first-sign-in gate is satisfied, then revokes every session with `PASSWORD_CHANGED` and raises `token_version` (`D-30`), so the device that made the change signs in again. Sensitive. Throttle 5 per hour per account. Audit `PASSWORD_CHANGED` | `VALIDATION_ERROR`, `INVALID_CREDENTIALS`, `PASSWORD_POLICY_VIOLATION`, `THROTTLED` |
| API-014 | `POST auth/admin/{id}/password-reset/` | path `id` = `account.id` of an administrator | `202` | Super Admin only. Writes an `account_token` with `PASSWORD_RESET`, `requested_by_id` set to the caller, and sends the link to the address on the account. The administrator chooses the password through the emailed link; the Super Admin never sets it and never sees it. A suspended target is `409 ACCOUNT_STATE_CONFLICT`, because restoring access to a suspended administrator is a reinstatement decision (`UC-AA-20` E4). Sensitive. Audit `PASSWORD_RESET_BY_ADMIN`. The mechanism is decided (`AQ-07`): a short-lived single-use token, emailed only to the address on the account. The Super Admin never sees the token or the new password, and the administrator chooses the password through the reset flow, which consumes the token and refuses a second use. Initiation is audited here and completion at `API-009` with `PASSWORD_RESET_COMPLETED`. The separately approved administrator Forgot Password flow is unchanged | `AUTHENTICATION_REQUIRED`, `PERMISSION_DENIED`, `NOT_FOUND`, `ACCOUNT_STATE_CONFLICT` |
| API-015 | `POST auth/reactivate/` | DM-13 | `200` DM-14 when `confirm = false`; `200` DM-11 when `confirm = true` | Unauthenticated and it opens **no session** (`UC-AA-25`). Verifies the password first, then reads `status`: `DEACTIVATED` by the customer's own action proceeds, `SUSPENDED` or an administrator's closure is `403 REACTIVATION_NOT_PERMITTED`, and a wrong password is a generic `401` with no status disclosure. On confirmation, in one transaction, `status = ACTIVE`, `token_version` raised, and one audit row `ACCOUNT_REACTIVATED_BY_CUSTOMER` with the previous and new status. An administrator calling it is `403` with an audit row of `outcome = FAILURE`. The shape is decided (`AQ-04`) and the identity check is decided (`AQ-14`): one endpoint, two calls. The `REACTIVATION` purpose is part of the approved `ck_account_token_purpose` (`AQ-17`, section 14.5), so `confirm = true` completes the flow. The first carries the email, the password and `confirm = false`; it validates the credential, sends a short-lived single-use token to the address on the account, and returns the preview without changing any state. The second carries the same fields plus the token and `confirm = true`; it validates the token's purpose, expiry and single use, and only then performs the transition. A missing, expired, consumed or wrong-purpose token is `400 TOKEN_INVALID`, and no status changes on any failure. The token is an `account_token` row with the purpose `REACTIVATION`, valid 15 minutes, so no new table is introduced. An administratively suspended account is never reactivated here | `VALIDATION_ERROR`, `INVALID_CREDENTIALS`, `TOKEN_INVALID`, `REACTIVATION_NOT_PERMITTED`, `THROTTLED` |

### 5.2 Profile, addresses and business state (10 operations)

| ID | Method and path | Request | Success | Behaviour | Errors |
| --- | --- | --- | --- | --- | --- |
| API-016 | `GET me/` | none | `200` DM-20 | Own profile only. Includes the approval state and the default address, and excludes `reviewed_by_id` | `AUTHENTICATION_REQUIRED`, `SESSION_INVALID` |
| API-017 | `PATCH me/` | DM-21 | `200` DM-20 | Contact and personal fields only. A legal company field, `customer_type`, `approval_status`, `role`, `is_staff` or `is_superuser` in the body is `400 FIELD_NOT_WRITABLE`, never a silent drop (`D-33`, `UC-AA-14`). The legal-change workflow is deferred by the owner's decision (`AQ-06`), so a legal field stays read-only in v1.0: a future change request must add the storage and the review flow before any endpoint can write one. A contact change on a business profile must leave at least one contact channel (`ck_customer_profile_contact_reachable`). Audit `PROFILE_UPDATED` | `VALIDATION_ERROR`, `FIELD_NOT_WRITABLE`, `SESSION_INVALID` |
| API-018 | `POST me/close/` | `{current_password}` | `204` | Requires the current password. Refuses with `409 OBLIGATIONS_PENDING` while a `PENDING_REVIEW` order or an unpaid invoice exists, naming what must be resolved; it never cancels an order on its own (`A-15`). On success sets `status = DEACTIVATED`, revokes every session with `ACCOUNT_DEACTIVATED` and raises `token_version`. Audit `ACCOUNT_DEACTIVATED`. Sensitive | `VALIDATION_ERROR`, `INVALID_CREDENTIALS`, `OBLIGATIONS_PENDING`, `SESSION_INVALID` |
| API-019 | `GET me/addresses/` | none | `200` DM-04 of DM-22 | Own addresses, default first | `AUTHENTICATION_REQUIRED`, `SESSION_INVALID` |
| API-020 | `POST me/addresses/` | DM-23 | `201` DM-22 | `customer_id` comes from the session, never the body. The first address becomes default automatically; setting `is_default` clears the previous default in the same transaction (`uq_address_default_per_customer`). Audit `ADDRESS_CREATED` | `VALIDATION_ERROR`, `SESSION_INVALID` |
| API-021 | `GET me/addresses/{id}/` | path `id` = `address.id` | `200` DM-22 | Own only; another customer's id is `404` | `AUTHENTICATION_REQUIRED`, `NOT_FOUND`, `SESSION_INVALID` |
| API-022 | `PATCH me/addresses/{id}/` | DM-23 | `200` DM-22 | Own only. Editing an address never changes an issued order, which holds its own snapshot (`D-28`) | `VALIDATION_ERROR`, `NOT_FOUND`, `SESSION_INVALID` |
| API-023 | `DELETE me/addresses/{id}/` | none | `204` | Own only. Deleting the default promotes another address, or leaves none. An issued order keeps its snapshot | `NOT_FOUND`, `SESSION_INVALID` |
| API-024 | `POST me/business-application/` | DM-24 | `201` DM-25 | One endpoint serves three approved flows: a business registration (`UC-AA-02`), a resubmission after a rejection (`A-09`), and an individual customer's upgrade (`UC-AA-15`). An `INDIVIDUAL` profile becomes `BUSINESS` with `PENDING_REVIEW`; a `REJECTED` business application returns to `PENDING_REVIEW` and the reviewer fields are cleared; an already `APPROVED` profile is `409 APPLICATION_STATE_CONFLICT`. Audit `BUSINESS_APPLICATION_SUBMITTED` | `VALIDATION_ERROR`, `DUPLICATE_PENDING_REQUEST`, `APPLICATION_STATE_CONFLICT`, `SESSION_INVALID` |
| API-025 | `GET me/business-application/` | none | `200` DM-25 | Own approval state, including `rejection_reason` and `reviewed_at`, and never the reviewer's identity | `AUTHENTICATION_REQUIRED`, `SESSION_INVALID` |

### 5.3 Catalog (12 operations)

| ID | Method and path | Request | Success | Behaviour | Errors |
| --- | --- | --- | --- | --- | --- |
| API-026 | `GET languages/` | none | `200` array of DM-26 | Active languages, default first. Cacheable | `METHOD_NOT_ALLOWED` |
| API-027 | `GET categories/` | `?is_active=` | `200` DM-04 of DM-27 | A guest sees active categories only; `?is_active=false` is an administrator filter and is `403` for anyone else | `VALIDATION_ERROR` |
| API-028 | `GET categories/{id}/` | path `id` = `category.id` | `200` DM-27 | An inactive category is `404` for a guest | `NOT_FOUND` |
| API-029 | `POST categories/` | DM-29 | `201` DM-27 | Translations written in the same transaction. Audit `CATEGORY_CREATED` | `VALIDATION_ERROR`, `PERMISSION_DENIED` |
| API-030 | `PATCH categories/{id}/` | DM-29 | `200` DM-27 | Deactivating a category that still holds active products is `409 CATEGORY_IN_USE`; the products are not moved automatically. Audit `CATEGORY_UPDATED` | `VALIDATION_ERROR`, `NOT_FOUND`, `CATEGORY_IN_USE`, `PERMISSION_DENIED` |
| API-031 | `GET products/` | `?category=`, `?search=`, `?is_active=`, `?ordering=`, `?page_size=`, `?lang=` | `200` DM-03 of DM-30 | Field selection by role: a guest receives no `price`, no `currency` and no `available_quantity`, and sees `availability` only (`RB-11`, NFR-AA-15). An inactive product is invisible to a guest and to a customer. `?search=` needs three characters | `VALIDATION_ERROR`, `THROTTLED` |
| API-032 | `GET products/{sku}/` | path `sku` = `product.sku` | `200` DM-31 | Same field rules by role, plus images, the resolved description and the category. A guest requesting an inactive SKU gets `404` | `NOT_FOUND` |
| API-033 | `POST products/` | DM-33 | `201` DM-31 | One transaction writes the product, its translations and the stock position at zero, because a product without an inventory row cannot be sold (`products.create_product`). Activation without a default-language translation is `409 TRANSLATION_REQUIRED`. Audit `PRODUCT_CREATED` | `VALIDATION_ERROR`, `SKU_ALREADY_EXISTS`, `TRANSLATION_REQUIRED`, `PERMISSION_DENIED` |
| API-034 | `PATCH products/{sku}/` | DM-34 | `200` DM-31 | `sku` is immutable. A price change affects future documents only; issued orders and invoices keep their snapshot (`RB-16`, `RB-24`). Deactivation is allowed with history, deletion is not (`RB-16`). Audit `PRODUCT_UPDATED` | `VALIDATION_ERROR`, `NOT_FOUND`, `TRANSLATION_REQUIRED`, `PERMISSION_DENIED` |
| API-035 | `POST products/{sku}/images/` | DM-35 (multipart) | `201` DM-32 | Extension and MIME type checked against the allowlist, 5 MB maximum, metadata re-encoded, stored under a generated name outside the static tree (`authentication-authorization.md` section 8.5). Setting `is_primary` clears the previous primary in the same transaction. Audit `PRODUCT_IMAGE_ADDED` | `VALIDATION_ERROR`, `UNSUPPORTED_MEDIA_TYPE`, `IMAGE_INVALID`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-036 | `PATCH products/{sku}/images/{id}/` | DM-36 | `200` DM-32 | Primary and order only. At most one primary per product (`uq_product_image_primary`). Audit `PRODUCT_IMAGE_UPDATED` | `VALIDATION_ERROR`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-037 | `DELETE products/{sku}/images/{id}/` | none | `204` | Removes the row and the file. Audit `PRODUCT_IMAGE_DELETED` | `NOT_FOUND`, `PERMISSION_DENIED` |

### 5.4 Inventory (4 operations)

| ID | Method and path | Request | Success | Behaviour | Errors |
| --- | --- | --- | --- | --- | --- |
| API-038 | `GET inventory/` | `?low_stock=`, `?category=`, `?search=`, `?page=`, `?page_size=` | `200` DM-04 of DM-37 | `available_quantity` is computed on read, never stored (`D-56`, `A-13`). `?low_stock=` takes the threshold as its value | `VALIDATION_ERROR`, `PERMISSION_DENIED` |
| API-039 | `GET inventory/{sku}/` | path `sku` | `200` DM-37 plus the last twenty DM-38 | On hand, reserved, available, and the recent ledger | `NOT_FOUND`, `PERMISSION_DENIED` |
| API-040 | `POST inventory/{sku}/adjustments/` | DM-39 | `201` DM-38 | Writes one `ADMIN_ADJUSTMENT` movement with `quantity_delta` and `reason`, inside one transaction with a row lock. A result below zero is `409 INSUFFICIENT_STOCK`, never a clamp (`RB-15`). The ledger row is the record; it is never edited. Audit `STOCK_ADJUSTED` | `VALIDATION_ERROR`, `NOT_FOUND`, `INSUFFICIENT_STOCK`, `PERMISSION_DENIED` |
| API-041 | `GET inventory/movements/` | `?product=`, `?order=`, `?movement_type=`, `?created_after=`, `?created_before=`, `?page=` | `200` DM-04 of DM-38 | Read only. There is no endpoint that writes, updates or deletes a movement | `VALIDATION_ERROR`, `PERMISSION_DENIED` |

### 5.5 Cart (5 operations)

| ID | Method and path | Request | Success | Behaviour | Errors |
| --- | --- | --- | --- | --- | --- |
| API-042 | `GET cart/` | none | `200` DM-40 | The cart belongs to the customer, not the session, so a second device sees the same cart (`D-59`). Prices are current, and a line whose product became inactive is marked `is_available: false` rather than silently removed | `AUTHENTICATION_REQUIRED`, `SESSION_INVALID` |
| API-043 | `POST cart/items/` | DM-42 | `201` DM-40 | Refuses an inactive product (`409 PRODUCT_INACTIVE`) and a non-positive quantity (`400`). Adding an existing SKU raises its quantity in one transaction. The cart is locked for the write. No price is accepted | `VALIDATION_ERROR`, `PRODUCT_INACTIVE`, `NOT_FOUND`, `SESSION_INVALID` |
| API-044 | `PATCH cart/items/{id}/` | DM-43 | `200` DM-40 | Sets the quantity on a line of the caller's own cart; another customer's line is `404`. Zero is refused: removing a line is a `DELETE` | `VALIDATION_ERROR`, `NOT_FOUND`, `PRODUCT_INACTIVE`, `SESSION_INVALID` |
| API-045 | `DELETE cart/items/{id}/` | none | `200` DM-40 | Returns the cart after the removal, because the header badge and the totals both change and one round trip is enough. `api-architecture.md` section 9.5 left this open between `204` and `200`; `AQ-08` is decided: `200` with the full cart, the same shape every other cart mutation returns, with the line list, the totals and the badge all recomputed by the backend | `NOT_FOUND`, `SESSION_INVALID` |
| API-046 | `POST cart/merge/` | DM-44 | `200` DM-45 | One transaction: locks the cart and its lines, re-reads every submitted product, drops an unknown (`PRODUCT_NOT_FOUND`, `sku: null`), inactive (`PRODUCT_INACTIVE`), or out-of-stock (`OUT_OF_STOCK`) line and reports `{product_id, sku, reason}`, sums a duplicate, caps every quantity at the available quantity, and prices every line at the current catalog price. Identifiers and quantities only; a price or a stock figure in the body is an unknown field (`D-50`, `UC-AA-24`) | `VALIDATION_ERROR`, `SESSION_INVALID` |

### 5.6 Orders (7 operations)

| ID | Method and path | Request | Success | Behaviour | Errors |
| --- | --- | --- | --- | --- | --- |
| API-047 | `POST orders/` | DM-49 | `201` DM-47 | Checkout, in one transaction: locks the cart, re-reads every product and its availability, snapshots SKU and both names, price, `vat_rate` from `store_setting`, the shipping fee and the shipping address, writes `sales_order` and `sales_order_item`, writes one `ORDER_RESERVATION` movement per line, raises `quantity_reserved`, sets `reservation_expires_at` from the configured window, and clears the cart. **`quantity_on_hand` is not touched** (`RB-04`). The order starts `PENDING_REVIEW` (`RB-03`). An empty cart is `409 CART_EMPTY`; a short line is `409 INSUFFICIENT_STOCK` with the SKU and the available quantity. Audit `ORDER_PLACED` | `VALIDATION_ERROR`, `CART_EMPTY`, `INSUFFICIENT_STOCK`, `ADDRESS_NOT_FOUND`, `SESSION_INVALID` |
| API-048 | `GET orders/` | `?status=`, `?payment_status=`, `?placed_after=`, `?placed_before=`, `?ordering=`, `?page_size=` | `200` DM-03 (customer) or DM-04 (admin) of DM-46 | A customer's queryset starts from their own profile, so no identifier can widen it (`RB-14`). An administrator sees every order and may filter by status. The status filters are administrator-only | `VALIDATION_ERROR`, `SESSION_INVALID` |
| API-049 | `GET orders/{order_number}/` | path `order_number` | `200` DM-47 | Owner or administrator; another customer's number is `404`, not `403` (`api-architecture.md` section 4 rule 1). Includes the snapshotted amounts, the address copy, the invoice number once issued and the payment rollup | `NOT_FOUND`, `SESSION_INVALID` |
| API-050 | `POST orders/{order_number}/confirm/` | none | `200` DM-52 with the invoice | Locks the order, refuses any status but `PENDING_REVIEW` and refuses a set `stock_committed_at`; commits stock (lowers `quantity_on_hand` and `quantity_reserved`, one `ORDER_CONFIRMATION` movement per line), sets `CONFIRMED` with `confirmed_at`, `confirmed_by_id` and `stock_committed_at`, and issues the invoice inside the same transaction (`billing.issue_invoice`). The partial unique index on the confirmation movement rejects a second deduction at the database. A lapsed reservation is `409 RESERVATION_EXPIRED`. Audit `ORDER_CONFIRMED` | `ORDER_STATE_CONFLICT`, `RESERVATION_EXPIRED`, `INSUFFICIENT_STOCK`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-051 | `POST orders/{order_number}/reject/` | DM-50 | `200` DM-52 | Only from `PENDING_REVIEW`. Releases the reservation (`ORDER_RESERVATION_RELEASE`), sets `REJECTED` with `rejected_at`. No invoice exists to void, because none was issued. Audit `ORDER_REJECTED` | `VALIDATION_ERROR`, `ORDER_STATE_CONFLICT`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-052 | `POST orders/{order_number}/cancel/` | DM-51 | `200` DM-52 | The owner may cancel while `PENDING_REVIEW`; an administrator may cancel from `PENDING_REVIEW` or `CONFIRMED`. Releases a reservation or restores stock (`ORDER_CANCELLATION`), refunds the remaining balance of each completed payment (`billing.refund_remaining`), voids the invoice, and sets `CANCELLED` with `cancelled_at`, `cancelled_by_id` and `cancellation_reason`, all in one transaction. A `DELIVERED` order is refused: a return is out of v1.0 scope (`INVALID_TRANSITION`). Audit `ORDER_CANCELLED` | `VALIDATION_ERROR`, `ORDER_STATE_CONFLICT`, `INVALID_TRANSITION`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-053 | `POST orders/{order_number}/deliver/` | none | `200` DM-52 | Only from `CONFIRMED`; sets `DELIVERED` and `delivered_at`. A delivered order can no longer be cancelled. Audit `ORDER_DELIVERED` | `ORDER_STATE_CONFLICT`, `INVALID_TRANSITION`, `NOT_FOUND`, `PERMISSION_DENIED` |

### 5.7 Quotations (7 operations)

| ID | Method and path | Request | Success | Behaviour | Errors |
| --- | --- | --- | --- | --- | --- |
| API-054 | `POST quotations/` | DM-56 | `201` DM-54 | Snapshots SKU and both names per line, sets `SUBMITTED` with `submitted_at`, and **touches no stock** (`RB-05`). Eligibility is decided (`AQ-03`) and enforced on the backend on two conditions at once: `customer_profile.customer_type = BUSINESS` **and** `customer_profile.approval_status = APPROVED`. An individual customer, and a business customer whose approval is pending or rejected, are both `403 BUSINESS_NOT_APPROVED`, and the refusal names which of the two conditions failed. Audit `QUOTATION_SUBMITTED` | `VALIDATION_ERROR`, `BUSINESS_NOT_APPROVED`, `NOT_FOUND`, `SESSION_INVALID` |
| API-055 | `GET quotations/` | `?status=`, `?ordering=`, `?page_size=` | `200` DM-03 (customer) or DM-04 (admin) of DM-53 | Own RFQs for a customer, all for an administrator | `VALIDATION_ERROR`, `SESSION_INVALID` |
| API-056 | `GET quotations/{quotation_number}/` | path `quotation_number` | `200` DM-54 | Owner or administrator. Requested quantities always; quoted price and line total once `QUOTED`. `admin_note` and `responded_by` are administrator-only | `NOT_FOUND`, `SESSION_INVALID` |
| API-057 | `POST quotations/{quotation_number}/respond/` | DM-57 | `200` DM-54 | Locks the quotation, refuses anything but `SUBMITTED` or `UNDER_REVIEW`, writes the quoted unit price per line, the line totals, the VAT rate from `store_setting` and the validity date, sets `QUOTED` with `responded_by_id` and `responded_at`. Every requested line must be priced, or the response is `400`. A second concurrent response sees `QUOTED` and is `409 QUOTATION_STATE_CONFLICT`. Audit `QUOTATION_RESPONDED` | `VALIDATION_ERROR`, `QUOTATION_STATE_CONFLICT`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-058 | `POST quotations/{quotation_number}/convert/` | none | `201` DM-52 with the order | Owner only, from `QUOTED` and only before `valid_until` (`409 QUOTATION_EXPIRED` after it). Calls `orders.place_order_from_quotation`, which reserves stock and snapshots the **quoted** prices, sets `CONVERTED` with `converted_at`, and relies on the unique index on `sales_order.quotation_id` to reject a second conversion (`D-57`). The resulting order is `PENDING_REVIEW` and is still confirmed by an administrator (`RB-03`) | `QUOTATION_EXPIRED`, `QUOTATION_STATE_CONFLICT`, `ORDER_STATE_CONFLICT`, `INSUFFICIENT_STOCK`, `NOT_FOUND` |
| API-059 | `POST quotations/{quotation_number}/cancel/` | `{reason}` | `200` DM-54 | Owner only, from `SUBMITTED`, `UNDER_REVIEW` or `QUOTED`; sets `CANCELLED`. Audit `QUOTATION_CANCELLED` | `VALIDATION_ERROR`, `QUOTATION_STATE_CONFLICT`, `NOT_FOUND` |
| API-060 | `POST quotations/{quotation_number}/reject/` | DM-58 | `200` DM-54 | Administrator, from `SUBMITTED` or `UNDER_REVIEW`; sets `REJECTED` with the reason recorded in the audit row. Audit `QUOTATION_REJECTED` | `VALIDATION_ERROR`, `QUOTATION_STATE_CONFLICT`, `NOT_FOUND`, `PERMISSION_DENIED` |

### 5.8 Invoices, payments and refunds (8 operations)

| ID | Method and path | Request | Success | Behaviour | Errors |
| --- | --- | --- | --- | --- | --- |
| API-061 | `GET invoices/` | `?status=`, `?issued_after=`, `?issued_before=`, `?ordering=`, `?page_size=` | `200` DM-03 (customer) or DM-04 (admin) of DM-59 | Own invoices for a customer, all for an administrator. A `VOID` invoice stays listed, marked | `VALIDATION_ERROR`, `SESSION_INVALID` |
| API-062 | `GET invoices/{invoice_number}/` | path `invoice_number` | `200` DM-60 | Owner or administrator. Every amount and both party blocks are the stored snapshot, exactly as issued (`RB-16`, `RB-24`). Nothing here is writable | `NOT_FOUND`, `SESSION_INVALID` |
| API-063 | `GET invoices/{invoice_number}/pdf/` | none | `200` `application/pdf` | Rendered on demand from the stored rows after the transaction that issued the invoice, not stored as a file (`architecture-overview.md` O6). A voided invoice renders with its void marking. `Content-Disposition` is set so a browser downloads rather than executes | `NOT_FOUND`, `SESSION_INVALID` |
| API-064 | `GET orders/{order_number}/payments/` | none | `200` array of DM-62 | Owner or administrator, newest first. `refundable_amount` appears only on a completed payment | `NOT_FOUND`, `SESSION_INVALID` |
| API-065 | `POST orders/{order_number}/payments/` | DM-63 | `201` DM-62 | Locks the `sales_order` row (`SELECT ... FOR UPDATE`), validates the order is `CONFIRMED` or `DELIVERED` (`PENDING_REVIEW` and `CANCELLED` are `409 ORDER_STATE_CONFLICT`; `RB-03`, `AQ-01`), records one attempt, simulates the outcome, and rolls `sales_order.payment_status` up from completed attempts. A customer may use `SIMULATED_CARD`; an administrator may use `CASH_ON_DELIVERY` or `BANK_TRANSFER`. No card data is accepted (`RB-18`). **No payment `idempotency_key` is used** (refund idempotency on `API-067` is separate and unchanged). Concurrent requests serialize on the `sales_order` lock: if a completed payment already covers the order, no new attempt is created and the endpoint returns `409 PAYMENT_ALREADY_RECORDED` (including when a client manually retries after a lost `201` response; clients must inspect current state via `API-064` and never auto-retry `POST`). If a prior attempt `FAILED`, a new attempt is allowed (`201`). One invoice per order (`RB-16`, `D-60`), independent lifecycles (`RB-27`). Throttle 10/min/user. Audit `PAYMENT_RECORDED` | `VALIDATION_ERROR`, `PAYMENT_NOT_PERMITTED`, `ORDER_STATE_CONFLICT`, `PAYMENT_ALREADY_RECORDED`, `NOT_FOUND`, `THROTTLED` |
| API-066 | `GET payments/{payment_id}/refunds/` | path `payment_id` | `200` array of DM-64 | Owner or administrator, newest first. The customer sees the number, amount, status, reason and dates; `internal_note`, `failure_reason`, the requester and the processor are administrator-only (`api-architecture.md` section 9.8) | `NOT_FOUND`, `SESSION_INVALID` |
| API-067 | `POST payments/{payment_id}/refunds/` | DM-65 | `201` DM-64, or `200` with the original on a repeated key | Locks the payment row, refuses a payment that is not `COMPLETED` (`409 PAYMENT_NOT_REFUNDABLE`), computes the remaining balance as `amount - refunded_amount` and refuses an amount above it (`409 REFUND_EXCEEDS_BALANCE`, naming the remaining figure, `RB-26`). Writes a `PENDING` refund and does **not** move money yet. The idempotency key is unique per payment (`uq_refund_idempotency`); a repeat returns the original refund with `200`. Throttle 20 per hour per administrator. Audit `REFUND_REQUESTED` | `VALIDATION_ERROR`, `REFUND_EXCEEDS_BALANCE`, `PAYMENT_NOT_REFUNDABLE`, `NOT_FOUND`, `PERMISSION_DENIED`, `THROTTLED` |
| API-068 | `POST refunds/{refund_number}/process/` | DM-66 | `200` DM-64 | Only from `PENDING`. `COMPLETE` raises `payment.refunded_amount`, sets `completed_at` and `processed_by_id`, and recomputes the payment status (`PARTIALLY_REFUNDED` or `REFUNDED`) and the order rollup; `FAIL` and `REJECT` require a `failure_reason` and move no money. The three payment and refund lifecycles stay separate (`RB-27`). Audit `REFUND_PROCESSED` | `VALIDATION_ERROR`, `REFUND_STATE_CONFLICT`, `NOT_FOUND`, `PERMISSION_DENIED` |

### 5.9 Administration (16 operations)

| ID | Method and path | Request | Success | Behaviour | Errors |
| --- | --- | --- | --- | --- | --- |
| API-069 | `GET admin/dashboard/summary/` | none | `200` DM-80 | Every figure computed by query, never stored. Revenue is decided (`AQ-12`): current-month **net revenue** is completed payments minus completed refunds, measured on payment completion and refund completion timestamps, so a pending or failed refund reduces nothing, and order or invoice totals are never substituted for completed payment records. Month boundaries use the deployment's documented timezone, `Africa/Cairo` | `PERMISSION_DENIED` |
| API-070 | `GET customers/` | `?search=`, `?status=`, `?customer_type=`, `?approval_status=`, `?page=`, `?page_size=`, `?ordering=` | `200` DM-04 of DM-67 | Search matches name, email and phone. The identifier is `AQ-02` | `VALIDATION_ERROR`, `PERMISSION_DENIED` |
| API-071 | `GET customers/{id}/` | path `id` | `200` DM-68 | Profile, company data, address count, the ten newest orders and RFQs, and the reviewer fields. The address book itself is not returned | `NOT_FOUND`, `PERMISSION_DENIED` |
| API-072 | `PATCH customers/{id}/` | DM-69 | `200` DM-68 | Changes `account.status` only; there is no delete (`D-36`). Every live session is revoked with `ACCOUNT_SUSPENDED` or `ACCOUNT_DEACTIVATED`, `token_version` is raised, and the change is audited with the previous and new state. Suspension and deactivation need `customers.deactivate`; reactivation is Super Admin only and only from `SUSPENDED` (`permission-matrix.md` section 5.2, A-17). A customer who closed their own account is reactivated only through API-015. Sensitive. Audit `CUSTOMER_STATUS_CHANGED` | `VALIDATION_ERROR`, `PERMISSION_DENIED`, `ACCOUNT_STATE_CONFLICT`, `NOT_FOUND` |
| API-073 | `GET admin/business-applications/` | `?approval_status=`, `?page=`, `?page_size=` | `200` DM-04 of DM-70 | The review queue, oldest submission first (`ix_customer_profile_approval`) | `VALIDATION_ERROR`, `PERMISSION_DENIED` |
| API-074 | `POST admin/business-applications/{id}/approve/` | DM-71 | `200` DM-70 | Sets `APPROVED` with `reviewed_by_id` and `reviewed_at`. Refuses an application whose account is inactive (`409 APPLICATION_STATE_CONFLICT`), because a closed account must not become an approved business (`UC-AA-16` E3). Audit `BUSINESS_APPLICATION_APPROVED` with the previous and new values | `APPLICATION_STATE_CONFLICT`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-075 | `POST admin/business-applications/{id}/reject/` | DM-71 | `200` DM-70 | Sets `REJECTED` with the reviewer, the time and the reason. A rejected **registration** keeps the business profile; a rejected **upgrade** returns the profile to `INDIVIDUAL` and clears the company fields (`A-10`, `UC-AA-15` A3). Audit `BUSINESS_APPLICATION_REJECTED` | `VALIDATION_ERROR`, `APPLICATION_STATE_CONFLICT`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-076 | `GET admin/accounts/` | `?status=`, `?is_superuser=`, `?page=` | `200` DM-04 of DM-72 | Super Admin only. The only listing that shows administrator accounts (`RB-09`) | `PERMISSION_DENIED` |
| API-077 | `POST admin/accounts/` | DM-73 | `201` DM-72 | The only endpoint in the system that writes `role = ADMIN` and `is_staff = true` (`RB-09`, `authentication-authorization.md` section 11). No `customer_profile` is created. A duplicate email is `409 EMAIL_ALREADY_REGISTERED`; `role` or `is_staff` in the body is `400 FIELD_NOT_WRITABLE`. Audit `ADMIN_ACCOUNT_CREATED` with the level granted. `account.password_changed_at` is left NULL, so the new administrator must change the temporary password at first sign-in (`A-16`, `AQ-05`) | `VALIDATION_ERROR`, `EMAIL_ALREADY_REGISTERED`, `PASSWORD_POLICY_VIOLATION`, `FIELD_NOT_WRITABLE`, `PERMISSION_DENIED` |
| API-078 | `PATCH admin/accounts/{id}/` | DM-74 | `200` DM-72 | Super Admin only. Suspends or reinstates an administrator. Suspending the caller's own account or the last active Super Admin is `409 SELF_TARGET_FORBIDDEN` or `409 LAST_SUPER_ADMIN` (`UC-AA-19` E1, E2). Revokes every session of the target with `ADMIN_REVOKED` and raises its `token_version`; reinstatement restores the account and its permissions, **not** its sessions (`D-40`). Audit `ADMIN_STATUS_CHANGED`. This endpoint is added by this phase; `UC-AA-19` requires it and the map does not contain it | `VALIDATION_ERROR`, `PERMISSION_DENIED`, `ACCOUNT_STATE_CONFLICT`, `SELF_TARGET_FORBIDDEN`, `LAST_SUPER_ADMIN`, `NOT_FOUND` |
| API-079 | `GET admin/accounts/{id}/permissions/` | none | `200` DM-75 + strong `ETag` header | Returns the baseline, the `ALLOW` rows, the `DENY` rows and the resolved effective set for the target administrator, together with a deterministic strong `ETag` (quoted SHA-256 hash of the canonical sorted `(code, effect)` permission set; an empty set also produces a deterministic strong `ETag`, no `W/` prefix). Sensitive: a read here is audited as `ADMIN_PERMISSIONS_READ` | `NOT_FOUND`, `PERMISSION_DENIED` |
| API-080 | `PUT admin/accounts/{id}/permissions/` | DM-76 + required `If-Match` header | `200` DM-75 + new strong `ETag` header | Replaces the whole custom set in one transaction (`UC-AA-18 E6`). Requires the `If-Match` header carrying the strong `ETag` from `API-079` (missing `If-Match` → `400 VALIDATION_ERROR`). Locks the target `account` row (`SELECT ... FOR UPDATE`), recomputes the live permission-set strong `ETag` under the lock, and compares it with `If-Match`: on mismatch, modifies nothing, returns `409 ACCOUNT_STATE_CONFLICT`, and writes a post-rollback `FAILURE` audit row. Every code path that writes an admin's permissions must acquire the same target `account` row lock. `DENY` beats `ALLOW`, which beats baseline (`permission-matrix.md` §8.4); unknown/Super Admin code → `400 PERMISSION_CODE_UNKNOWN`; self-grant → `400 SELF_GRANT_FORBIDDEN`. Sensitive. Audit `ADMIN_PERMISSIONS_REPLACED` | `VALIDATION_ERROR`, `PERMISSION_CODE_UNKNOWN`, `SELF_GRANT_FORBIDDEN`, `ACCOUNT_STATE_CONFLICT`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-081 | `GET admin/audit-log/` | `?actor=`, `?action=`, `?target_type=`, `?target_id=`, `?outcome=`, `?created_after=`, `?created_before=`, `?page=` | `200` DM-03 of DM-77 | Read only: no endpoint writes, updates or deletes a row. Requires `audit.read`, which is in no baseline and may be granted by a Super Admin (`A-18`); `A-18` is preserved (`AQ-09`): the read is grantable, delegation never reaches a Super Admin capability, and every read is itself audited. `UC-AA-21`'s wording is reconciled against `A-18`, not the other way round (finding F-11). Every read is itself audited (`AUDIT_LOG_READ`). A range above the maximum is `400 AUDIT_RANGE_TOO_LARGE`; the maximum is 90 days, and it is a query-range limit only, not a retention rule: no audit row is ever deleted on the strength of it (`AQ-12`) | `VALIDATION_ERROR`, `AUDIT_RANGE_TOO_LARGE`, `PERMISSION_DENIED` |
| API-082 | `GET admin/settings/` | none | `200` DM-78 | The single settings row (`ck_store_setting_singleton`) | `PERMISSION_DENIED` |
| API-083 | `PATCH admin/settings/` | DM-79 | `200` DM-78 | Validates the rate, the fee, the currency, the language and the reservation window. A change affects new documents only: issued orders and invoices keep their snapshot (`RB-20`). Audit `SETTINGS_CHANGED` with the old and new value. A change to `default_language_code` also moves `language.is_default` to that row in the same transaction, so the catalog flag cannot disagree with the setting | `VALIDATION_ERROR`, `PERMISSION_DENIED` |
| API-084 | `GET health/` | none | `200` DM-81 | Used by the deployment, not by the frontend. No authentication, and the body carries no version, no database detail and no configuration | — |

## 6. State machines

The API never accepts a status value. Every transition is one of the named actions below, and the guard is the current status plus, where it exists, a database constraint.

### 6.1 Order

| From | Action | To | Side effect | Refused when |
| --- | --- | --- | --- | --- |
| — | `POST orders/` | `PENDING_REVIEW` | Reservation written; cart cleared; no stock deducted (`RB-04`) | Cart empty; a line short of stock; no delivery address |
| `PENDING_REVIEW` | `confirm` | `CONFIRMED` | Stock committed; invoice issued | Any other status; `stock_committed_at` already set; reservation lapsed |
| `PENDING_REVIEW` | `reject` | `REJECTED` | Reservation released | Any other status |
| `PENDING_REVIEW` | `cancel` (owner or admin) | `CANCELLED` | Reservation released | Any other status |
| `CONFIRMED` | `cancel` (admin) | `CANCELLED` | Stock restored; completed payments refunded; invoice voided | Any other status |
| `CONFIRMED` | `deliver` | `DELIVERED` | `delivered_at` set | Any other status |
| `DELIVERED` | — | — | — | Every action: a return is out of v1.0 scope (`INVALID_TRANSITION`) |

`CANCELLED` and `REJECTED` are terminal. A repeated transition is `409`, never a second stock change, because the ledger's partial unique indexes reject a duplicate movement (`api-architecture.md` section 10).

### 6.2 Quotation

| From | Action | To | Side effect | Refused when |
| --- | --- | --- | --- | --- |
| — | `POST quotations/` | `SUBMITTED` | Lines snapshotted; no stock touched (`RB-05`) | Caller not an approved business customer (`AQ-03`) |
| `SUBMITTED`, `UNDER_REVIEW` | `respond` | `QUOTED` | Quoted prices, totals and validity written | Any other status; a requested line left unpriced |
| `SUBMITTED`, `UNDER_REVIEW` | `reject` | `REJECTED` | Reason audited | Any other status |
| `SUBMITTED`, `UNDER_REVIEW`, `QUOTED` | `cancel` (owner) | `CANCELLED` | — | Any other status |
| `QUOTED` | `convert` (owner) | `CONVERTED` | Order created at the quoted prices; stock reserved | `valid_until` passed (`QUOTATION_EXPIRED`); already converted (`uq_sales_order_quotation`) |
| `QUOTED` | scheduled job | `EXPIRED` | — | No endpoint; `quotations.expire_lapsed` |

`EXPIRED` is set by a job, not by a client. A client that tries to convert an expired quotation is refused with `409 QUOTATION_EXPIRED`.

### 6.3 Payment and refund

| Object | From | Action | To | Side effect |
| --- | --- | --- | --- | --- |
| Payment | — | `POST orders/{n}/payments/` | `PENDING` then `COMPLETED` or `FAILED` | One attempt recorded; order rollup recomputed |
| Payment | `COMPLETED` | `POST payments/{id}/refunds/` then `process` `COMPLETE` | `PARTIALLY_REFUNDED` or `REFUNDED` | `refunded_amount` raised by the refund amount |
| Refund | — | `POST payments/{id}/refunds/` | `PENDING` | No money moves |
| Refund | `PENDING` | `process` `COMPLETE` | `COMPLETED` | Money moves; payment and order rollups recomputed |
| Refund | `PENDING` | `process` `FAIL` or `REJECT` | `FAILED` or `REJECTED` | No money moves; a reason is recorded |

Three lifecycles, three columns, and one never stands in for another (`RB-27`). The order rollup is derived from completed payments and completed refunds, never set by hand.

## 7. Idempotency and concurrency

| Operation | Risk | Guard in this contract | Response on a repeat |
| --- | --- | --- | --- |
| Place an order | A double click creates two orders | The checkout locks the cart and clears it; a second request finds it empty | `409 CART_EMPTY` |
| Confirm an order | Two administrators confirm at once | Row lock, status guard, `stock_committed_at` guard, partial unique index on the confirmation movement | `409 ORDER_STATE_CONFLICT` |
| Reject, cancel, deliver | A repeated request repeats the side effect | Row lock, status guard, ledger unique indexes | `409` |
| Record a payment | A retry records two attempts | **Allowed by design**: an attempt is a row. The rollup only reaches `PAID` when a completed attempt covers the total | `201` with a second attempt |
| Convert a quotation | Two conversions create two orders | `uq_sales_order_quotation` | `409 QUOTATION_STATE_CONFLICT` |
| Request a refund | A retry creates two refunds | The `idempotency_key` body field plus `uq_refund_idempotency` | `200` with the original refund |
| Process a refund | A retry completes twice | Row lock and the `PENDING` guard | `409 REFUND_STATE_CONFLICT` |
| Refresh a token | Two refreshes with the same token | Rotation marks the row `ROTATED`; the second is reuse | `401 REFRESH_INVALID`, session revoked |
| Merge a guest cart | A repeated merge duplicates lines | The merge adds the submitted list to the stored cart; an already cleared browser cart submits nothing | `200` with the unchanged cart |
| Adjust stock | A double click adjusts twice | **No guard**: an adjustment is an explicit act, and a duplicate is visible in the ledger and correctable by a second adjustment | `201` twice |

**No endpoint retries itself.** A `POST` is never retried automatically by the client, because a retry can duplicate a state change (`api-architecture.md` section 12.5).

## 8. Throttling

Limits are counted in shared storage, because the deployment may run more than one application process (`authentication-authorization.md` section 8.2). A refused request is `429 THROTTLED` with `Retry-After`.

| Scope | Limit | Source |
| --- | --- | --- |
| Anonymous requests | 60 per minute per IP | `api-architecture.md` section 11 |
| Authenticated customer | 240 per minute per account | Same |
| Sign in | 5 per minute per IP and per email, then a growing lockout | Both documents agree |
| Registration | 3 per hour per IP | Both documents agree |
| Refresh | 30 per minute per account | Both documents agree |
| Password change | 5 per hour per account | `authentication-authorization.md` section 8.2 |
| Payment creation | 10 per minute per user | `api-architecture.md` section 11 |
| Refund creation | 20 per hour per administrator | Both documents agree |
| Everything else | A generous per-account limit | `authentication-authorization.md` section 8.2 |

Where the two approved documents list a different set of limits, this contract takes the **union**: the more specific per-endpoint limit wins over the general one, and no endpoint is left with two limits. Section 13 records the merge.

## 9. Invariants no endpoint may bypass

| Invariant | Where it is enforced | Endpoints that touch it |
| --- | --- | --- |
| A guest sees no price and no stock quantity (`RB-11`) | Serializer field selection by role | API-031, API-032 |
| The server computes every total (`RB-13`) | Service layer, and the check constraints that make a document's parts add up | API-047, API-057, API-067, API-068 |
| Stock never goes negative (`RB-15`) | Row lock plus `ck_inventory_*` plus the movement direction constraint | API-040, API-047, API-050, API-052 |
| An order does not deduct stock until confirmation (`RB-03`, `RB-04`) | The reservation movement and the confirmation movement are different types | API-047, API-050 |
| An RFQ never touches stock (`RB-05`) | No code path from `quotation` to `inventory` | API-054 to API-060 |
| Historical documents never change (`RB-16`, `RB-24`) | Snapshot columns; no endpoint updates an issued order or invoice | API-049, API-052 (void only), API-062, API-063 |
| No card data is accepted or stored (`RB-18`) | No card column exists; a card-shaped field is an unknown field | API-065, API-067 |
| A customer reaches only their own documents (`RB-14`) | Querysets start from `request.user.customer_profile`; another customer's identifier is `404` | API-048, API-049, API-055, API-056, API-061 to API-066 |
| Only a Super Admin creates an administrator (`RB-09`) | `IsSuperAdmin` on one endpoint, and no serializer accepts `role` or `is_staff` anywhere else | API-077 |
| A custom permission cannot reach a Super Admin capability | The catalogue is closed and excludes those codes | API-079, API-080 |
| A refund never exceeds the remaining balance (`RB-26`) | Row lock on the payment plus the range constraints | API-067, API-068 |
| Order, payment and refund statuses stay separate (`RB-27`) | Three columns, three constraints, three lifecycles | API-050 to API-053, API-065, API-067, API-068 |
| A session is revocable and a refresh token is single use (`RB-28`) | `session` and `refresh_token` rows with reasons, plus the `sid` claim check | API-003, API-005, API-007, API-009, API-011, API-013 |
| A first sign-in must change the temporary password before anything else (`A-16`) | `account.password_changed_at` read on every authenticated request, with four documented exemptions | API-002, API-009, API-012, API-013, API-077 |

## 10. Field visibility

`permission-matrix.md` section 10 assigns field-level visibility to this phase. The matrix is in `api-authentication-authorization.md` section 6, and the rule is the same everywhere: **an internal field is absent from a customer response, not null**. Ten fields are affected. The seven the owner named in `AQ-11` are `admin_note`, `confirmed_by`, `reviewed_by`, `responded_by`, `failure_reason`, `idempotency_key` and `stock_committed_at`. Three more are treated the same way on the authority of other approved documents: `internal_note` (`api-architecture.md` section 9.8), `cancelled_by` (the same confidentiality rule that hides `confirmed_by`) and the raw `user_agent` (`NFR-AA-12`). `AQ-11` is decided: all ten are omitted from every customer-facing model, and the omission is enforced in the response models, not in the interface. A customer still needs to know why something failed, so two safe fields replace the internal ones where they help: `failure_code`, a closed machine-readable value, and `customer_message`, a server-rendered sentence intended for the customer. A stack trace, an internal exception message, an administrative note and a security-sensitive implementation detail appear in no response. The customer-facing cancellation, rejection and refund reasons stay visible because they are written for the customer.

## 11. Cross-document consistency review

The ten checks the phase brief requires, with what was inspected and the result. Every check was run against the files as they stand at commit `ffa227c`, not against a summary of them.

| # | Check | How it was verified | Result |
| --- | --- | --- | --- |
| 1 | Every endpoint follows the approved business workflows | Each endpoint was traced to a service function in `backend-modules.md` section 8 and to a workflow in `key-workflows.md`. The four transitions, checkout, confirmation, cancellation, refund and conversion were compared step by step with sections 3 and 4 of `key-workflows.md` and with `database-schema.md` sections 4.1 to 4.10 | **Passed.** Every endpoint maps to a named service function. Two operations were added because a use case requires them and the map lacked them at the time (API-018, API-078), and one because `key-workflows.md` section 3.3 specifies it (API-046). Version 1.3.1 of the architecture package added all four to the map, so the two documents now list the same 84 operations |
| 2 | Request and response fields are consistent with the database design | Every field in `api-data-models.md` was mapped to a column, and every column of the 27 tables was checked for a model that reads or writes it. The model-to-table map is section 15 of that document | **Passed.** No field is invented. `must_change_password` in DM-11 is derived from `account.password_changed_at`, the column the approved `AQ-05` revision adds (section 14.3) |
| 3 | Authentication and permissions are correct for every actor | The endpoint-by-actor matrix in `api-authentication-authorization.md` section 5 was compared row by row with `permission-matrix.md` sections 4 to 7 and with `api-architecture.md` section 4 | **Passed.** The two conflicts this check found are decided: RFQ eligibility follows the matrix and the approval status (`AQ-03`), and the audit read keeps the delegated `audit.read` of `A-18` (`AQ-09`) |
| 4 | No endpoint bypasses an approved security or business invariant | Section 9 above lists fourteen invariants and the endpoints that touch each one. Each was checked against the guard in the endpoint specification and against the constraint in the schema | **Passed.** No endpoint writes a derived value, a status, a document number or a privilege field except API-077, which the baseline authorises explicitly (`RB-09`) |
| 5 | HTTP status codes and error responses are consistent | Every error code in every endpoint row was checked against `api-error-handling.md` section 4, and each code carries one status only. `api-architecture.md` section 6 and the specification's own codes were reconciled | **Passed after the vocabulary was completed.** Twenty-five documented failures had no code in the approved list; they are registered in `api-error-handling.md` section 4. `AQ-10` then required a review of that register before anything was added: one genuinely missing code was added, no code was removed, and every code carries one status |
| 6 | All references to requirements, use cases, decisions and entities are valid | Every `UC-AA-nn`, `RB-nn`, `D-nn`, `A-nn`, `DM-nn`, table and endpoint identifier was resolved against its source file. The reverse matrices in `api-traceability-matrix.md` sections 4 to 6 list each one | **Passed.** No dangling identifier. Three references in the approved package do not resolve and are reported in section 12, not corrected |
| 7 | No previously resolved decision has been reopened | The 60 `D` records, the 20 `A` answers and the 11 `C` conflicts were read, and every place this document could contradict one was checked: business approval, session model, token version, refund rules, cart ownership, quotation conversion, guest rules | **Passed.** No resolved decision is reopened. Where an approved document still reads as if a question were open (O4, O10 to O14), the answer in the register governs and section 12 reports the stale text |
| 8 | No speculative business rule has been silently introduced | Every behaviour that is not a direct reading of an approved document is listed in section 13 with its rationale and its alternative. Nothing was added to section 5 without a row there | **Passed by construction.** Section 13 has 14 entries; a reader can reject any of them individually |
| 9 | The five documents agree with one another | Endpoint identifiers, paths, actors, models, error codes and audit codes were cross-checked mechanically across the five files: 84 endpoints appear in all five, every `DM-nn` cited exists, every error code cited is registered | **Passed.** The counts and the checks are in `api-traceability-matrix.md` section 8 |
| 10 | The API package does not contradict the existing architecture | Paths, conventions, error envelope, pagination, throttling, the two-credential rule, the per-request session check and the frontend expectations were compared with `api-architecture.md` and `authentication-authorization.md` | **Passed.** Four paths differ from a use case's proposal and follow the architecture document instead; each is listed in section 12 |

## 12. Findings in the approved package, and their corrections

The first draft of this package reported eleven defects in documents it could not edit. The owner has since authorized correcting them at their own locations, and every one is now corrected in the document that owns it. This section is the record of what was wrong, where it was wrong, and what the correction was.

| # | Finding | Where it was | Correction |
| --- | --- | --- | --- |
| F-1 | The endpoint map closed with "62 endpoints across nine modules" while its own table holds 73 rows and 80 method-and-path operations | `api-architecture.md` section 9, final line | The line now states 80 operations across nine modules, in 73 rows of which 67 carry one method, five carry two and one carries three, and names the contract's register as the record for the four additions that make 84 |
| F-2 | "Twenty four use cases" was stated in four places while the catalogue holds 25 | `accounts-authentication-use-case-specification.md` sections 4 and 9, `use-cases/README.md`, `traceability-matrix.md` section 7.4, `use-case-diagrams.md` | Every count now reads twenty five, and the catalogue, the diagram table and the traceability matrix agree |
| F-3 | `UC-AA-16` A2 said reinstatement is administrative and never self-service, contradicting `UC-AA-25` | `accounts-authentication-use-case-specification.md` `UC-AA-16` A2 | A2 now separates the two paths: a voluntarily closed account is reactivated by its owner through `UC-AA-25`, and an administratively suspended account is reinstated by a Super Admin |
| F-4 | The unresolved-decision table showed O10 to O14 as open, and O12 and O13 contradicted the answers A-16 and A-18 | `architecture-overview.md` section 12 | O12 now records "Answered as A-16" with the column marked proposed, and O13 records "Answered as A-18" with `audit.read` grantable and every read audited. O10, O11 and O14 remain genuinely open |
| F-5 | "The assisted reset in UC-AA-19" named the wrong use case | `authentication-authorization.md` section 16 item 4 | Now `UC-AA-20` |
| F-6 | The audit action codes were said to be listed in `decision-and-change-map.md`, which holds no such list | `authentication-authorization.md` section 8.7 | The pointer now names `docs/api/api-authentication-authorization.md` section 8, where the register lives |
| F-7 | `database-schema.md` section 11 row 3 read as though `account.password_changed_at` existed, while section 3.1 has no such column | `database-schema.md` section 11 row 3 | The row now states that the column is proposed and not part of the approved schema, and names the change request in section 14.3 of this document. No column was added to the schema. Superseded on 9 December 2026: `AQ-05` is approved and the column is in section 3.1 |
| F-8 | Section 13 listed rules 26 and 27 before 25 | `database-schema.md` section 13 | The rows are in order 25, 26, 27, 28 |
| F-9 | Four use-case paths differed from the map | `UC-AA-15`, `UC-AA-20`, `UC-AA-21`, `UC-AA-22` API-operations rows | Each now names the map's path: `me/business-application/`, `auth/password/reset/` with `auth/admin/{id}/password-reset/`, `admin/audit-log/`, and `products/{sku}/` |
| F-10 | `UC-AA-03` proposed `PATCH customers/{id}/business-approval/`, which the map replaces with named actions | `UC-AA-03` API-operations row | The row now names the approve and reject actions on the review-queue resource |
| F-11 | `UC-AA-21` BR5 and E1 said only a Super Admin reads the trail, contradicting A-18 | `accounts-authentication-use-case-specification.md` `UC-AA-21` BR5 | BR5 now records delegated `audit.read`, the Super Admin capability limit, the per-read authorization check and the audit of every read |

**All eleven are corrected, and none by weakening a rule.** `A-17`'s Super Admin restriction on reinstating a suspended account is intact, `A-18`'s delegation decision is unchanged, and no column, table or endpoint was added to make a sentence true. The corrections changed the documents that were wrong, not the contract that cites them.

## 13. Decisions taken in this phase

Every detail the approved documents left to the API contract, with what was decided, why, and what the alternative was. Nothing in section 5 depends on a decision that is not in this table.

| # | Decision | Rationale | Alternative, if the owner prefers it |
| --- | --- | --- | --- |
| 1 | The map's 80 operations are counted as operations, and four are added, for 84 | A row with two methods is two operations; four use cases require endpoints the map lacked | Count rows (73) and treat the four additions as a separate list. Version 1.3.1 of the architecture package added them to the map, which now lists all 84 |
| 2 | Where a use case proposes a path that differs from the map, the map's path is used | The map is the API-level document, and each of those use cases defers the fixing to this phase | Adopt the use case paths and treat the map as stale |
| 3 | A business review is `admin/business-applications/{id}/approve/` or `.../reject/`, not a `PATCH` on the customer | A decision on a queue item is a named action; the closed action list in `api-architecture.md` section 2 contains `respond`, `convert` and `reject` but not a status write | `PATCH customers/{id}/business-approval/` as `UC-AA-03` proposes |
| 4 | One endpoint, `POST me/business-application/`, serves a registration, a resubmission and an upgrade | All three are the same state change on the same profile, and `api-architecture.md` section 9.2 describes exactly that | Three separate paths, one per flow |
| 5 | `POST auth/reactivate/` is unauthenticated and issues no session | `UC-AA-25` step 2 and its security constraint; a deactivated account cannot authenticate, and issuing a session before the transition would be a second state change | A signed-in reactivation, which is impossible while the account is inactive |
| 6 | The reactivation preview is `confirm: false` on the same path | `UC-AA-25` step 4 shows the closure date and reason before the confirmation, and one path with a flag needs no ticket store | A separate preview path with a short-lived ticket (AQ-04) |
| 7 | The customer identifier in `customers/{id}/` is `customer_profile.id` | Every customer-owned document keys on the profile, and an application is a profile state, so one identifier serves both paths | `account.id`, which is what the status change actually writes (AQ-02) |
| 8 | An RFQ requires an approved business customer | `permission-matrix.md` section 6 and `D-53`; `RB-02` is satisfied by an approved business channel | Any customer, as the map's `Actor` column reads (AQ-03) |
| 9 | A cart line delete returns `200` with the cart | The header badge and the totals both change; one round trip answers both, and the pattern matches every other cart mutation | `204` with a count header (AQ-08) |
| 10 | Internal fields are omitted from customer responses | `api-architecture.md` section 9.8 already omits the refund's internal note; omission is the only shape a component cannot render as a zero or an empty string | Return them as `null` (AQ-11) |
| 11 | Twenty-five error codes are added to the approved list, twenty-four of them unconditional | Each names a documented failure with no code, and a client that branches on `code` cannot branch on a message | Reuse `VALIDATION_ERROR` and `PERMISSION_DENIED` for all of them (AQ-10) |
| 12 | The audit action codes this phase needs are registered as a closed list | `authentication-authorization.md` section 8.7 says the codes grow with each phase and are defined in one place | Leave the codes to implementation, which makes the audit trail unqueryable by action |
| 13 | Throttles are the union of the two approved tables, specific over general | Neither table contradicts the other; each names limits the other omits | Take only `api-architecture.md` section 11 |
| 14 | `POST orders/` accepts either `address_id` or an inline `delivery` object | `api-architecture.md` section 9.6 says "address id or delivery fields", and both produce the same `ship_*` snapshot, so `D-28` still holds | Accept `address_id` only, which narrows the approved text |

## 14. The API design questions, and what was decided

Seventeen questions have been raised. Sixteen came from the first draft and its review passes, and the owner has decided all sixteen; each decision is applied in the endpoint it touches and in every document that depends on it, and none of that group remains open. The seventeenth, `AQ-17`, came from the final review and is decided: the project owner approved it on 9 December 2026 together with the database revision `AQ-05` depends on, so both revisions are approved design and are applied in `database-schema.md`.

### 14.1 The sixteen decisions

| Question | Decision | Where it is applied |
| --- | --- | --- |
| `AQ-01` Payment recording | A payment may be recorded only against a `CONFIRMED` or `DELIVERED` order; `PENDING_REVIEW` and `CANCELLED` are `409 ORDER_STATE_CONFLICT`. An attempt and a successful payment are distinct, a duplicate successful payment is `409 PAYMENT_ALREADY_RECORDED`, one invoice per order, and the three status lifecycles stay independent | API-065, sections 6.4 and 7, `api-data-models.md` DM-62 and DM-63, `api-error-handling.md` |
| `AQ-02` Customer reference | `customer_profile.id` is the canonical business customer reference for orders, quotations, invoices and every customer-owned resource. `account.id` is the authentication identity only, and `account_id` is not exposed in a customer-facing response | API-016 to API-025, API-047 to API-053, API-061 to API-063, API-070 to API-075; `api-data-models.md` DM-20, DM-67; `api-authentication-authorization.md` section 10 |
| `AQ-03` RFQ eligibility | Only a business customer whose approval status is `APPROVED` may create an RFQ. Both conditions are enforced on the backend, and an individual or unapproved customer is `403 BUSINESS_NOT_APPROVED` | API-054, `api-authentication-authorization.md` section 5 |
| `AQ-04` Reactivation shape | One endpoint, `confirm = false` as a non-mutating preview and `confirm = true` as the transition. Voluntary closures only; an administratively suspended account is reactivated by a Super Admin through API-078 | API-015, API-078, `api-data-models.md` DM-13 and DM-14. The identity-verification mechanism is `AQ-14` |
| `AQ-05` Forced password change | Decided, and approved by the project owner on 9 December 2026 together with the database revision it needs: a nullable `account.password_changed_at`, a derived `must_change_password`, and an active `403 PASSWORD_CHANGE_REQUIRED` gate on every authenticated operation except `API-009`, `API-012`, `API-013` and `API-004` | `database-schema.md` section 3.1, `api-data-models.md` DM-11, API-002, API-009, API-012, API-013, API-077, `api-authentication-authorization.md` section 3, `api-error-handling.md`; the revision is section 14.3 |
| `AQ-06` Legal information change | Deferred. No table, no customer endpoint, no review endpoint. Legal fields stay read-only and a write attempt is `400 FIELD_NOT_WRITABLE`, recorded as a future change request | API-017, `api-authentication-authorization.md` section 7.1, section 14.4 |
| `AQ-07` Assisted reset | A short-lived single-use token emailed to the account's registered address. The Super Admin never sees the token or the new password; the administrator chooses the password through the reset flow; the token is consumed on use and cannot be replayed; initiation and completion are both audited | API-014 and API-009, `api-authentication-authorization.md` section 8 |
| `AQ-08` Cart line deletion | `200` with the complete updated cart, the same shape as every other cart mutation, with every value recomputed by the backend | API-045, `api-data-models.md` DM-40 |
| `AQ-09` Audit read | `A-18` stands: `audit.read` is absent from the Admin baseline, grantable by a Super Admin, and every read is itself audited. Delegation never reaches a Super Admin capability. `UC-AA-21` is reconciled to this, not the reverse | API-081, `api-authentication-authorization.md` sections 7.1 and 8, finding F-11 |
| `AQ-10` Error vocabulary | The existing register was reviewed before anything was added: one genuinely missing code was added, no code was removed, no target total exists, every code maps to exactly one status, and the five documents use identical names and meanings | `api-error-handling.md` sections 4 and 4.1 |
| `AQ-11` Customer-visible fields | The seven internal fields are omitted from customer-facing responses; `failure_code` and `customer_message` carry safe failure information; visibility is enforced in the response models, not the interface | Section 10, `api-data-models.md` DM-62 and DM-64, `api-authentication-authorization.md` section 6 |
| `AQ-12` Audit range and revenue | 90 days is a maximum query range per request and nothing else: it is not a retention or deletion policy. Current-month net revenue is completed payments minus completed refunds, on completion timestamps, with month boundaries in the store's documented timezone, `Africa/Cairo` | API-081, API-069, `api-data-models.md` DM-80, `api-error-handling.md` |
| `AQ-13` Permission catalogue | Five codes are added to the Admin baseline, all deniable, none reaching a Super Admin capability: `catalog.manage`, `quotations.manage`, `inventory.read`, `invoices.read`, `refunds.process` | `api-authentication-authorization.md` section 7 |
| `AQ-14` Reactivation identity check | The password plus a short-lived single-use token emailed to the registered address and bound to the purpose `REACTIVATION`. No status changes before the token is verified and the caller confirms; `confirm = false` still changes nothing; no new table. The `REACTIVATION` purpose value is part of the approved `ck_account_token_purpose` (`AQ-17`), so the token is storable and the flow is complete | API-015, `api-data-models.md` DM-13, `api-error-handling.md` `TOKEN_INVALID`, `api-authentication-authorization.md` sections 2 and 8, section 14.5 |
| `AQ-15` `refunds.request` | Removed from the catalogue and from every reference. `refunds.process` stays for the processing workflow, and no Admin-initiated request workflow is invented | `api-authentication-authorization.md` sections 7.1 and 7.2, this section |
| `AQ-16` Token lifetime | One lifetime for every out-of-band account token: 15 minutes from issuance. No per-purpose TTL, single use, hashed, purpose bound, an expired token refused even if unused, and a replacement invalidating the previous token for the same account and purpose | API-008, API-010, API-015, `api-data-models.md` DM-13 and DM-15, `api-authentication-authorization.md` section 2, `api-error-handling.md` `TOKEN_INVALID` |

**No decision reopened a resolved one.** `A-18` is preserved by `AQ-09`, the business-approval model is preserved by `AQ-03`, and the schema is untouched by all thirteen: where a decision needed storage the schema does not have, the need is recorded as a change request rather than assumed.

### 14.2 The question that was open, and its answer

Sixteen of the seventeen questions are decided. `AQ-14`, the identity check for a self-reactivation, and `AQ-15`, the removal of `refunds.request`, were decided in the review pass, and `AQ-16` closed the one gap `AQ-14` left: the lifetime of a reactivation token.

The seventeenth, `AQ-17`, was open when the final review raised it: the schema's `ck_account_token_purpose` permitted `PASSWORD_RESET` and `EMAIL_CHANGE` only, so the `REACTIVATION` token `AQ-14` requires could not be stored. The project owner approved the revision on 9 December 2026, and the constraint now permits all three values (`database-schema.md` section 3.27). Section 14.5 records the request and its approval. It was a database revision, not a change to any approved decision.

**The decision is one lifetime for every out-of-band account token: 15 minutes from issuance.** It applies to a password reset, an email change verification and a self-reactivation alike. There is no per-purpose TTL anywhere in the package. Every such token is single use, stored only as a hash, and bound to its purpose; an expired token is refused even if it was never used; and issuing a replacement for the same account and purpose invalidates the token already active. The design reuses the approved `account_token` row, so no table and no column is added; the third purpose value it needs is the approved `AQ-17` revision. The access JWT's own 15-minute lifetime is a different mechanism and is unaffected.

### 14.3 The database revision `AQ-05` depends on

`A-16` requires that a newly provisioned administrator change the temporary password at first sign-in. The schema had no way to store the fact, and `database-schema.md` section 11 row 3 named the column that would. The project owner approved the revision on 9 December 2026 and it is applied in `database-schema.md` section 3.1 as decision R19; that document is authoritative for the exact definition.

| Item | Proposed change |
| --- | --- |
| Object | `account` |
| Column | `password_changed_at`, `TIMESTAMPTZ`, NULL allowed |
| Semantics | `NULL` means the password has never been changed since the account was provisioned, so the account must change it before ordinary use. A successful password change populates the column |
| Why it is needed | `A-16`; `database-schema.md` section 11 row 3 names this column as what the answer needs, and section 3.1 has no such column |
| ERD impact | One nullable attribute on `account`. No new table, no new relation, no new index |
| Migration | Additive and nullable. Existing rows are backfilled with their own `account.date_joined`, so no existing account is locked out; an account created by `API-077` afterwards is left `NULL` and must change its password |
| Affected API behaviour | `must_change_password` in DM-11 becomes a derived value rather than a reserved field, and the `403 PASSWORD_CHANGE_REQUIRED` gate applies to every endpoint except `API-012`, `API-009`, `API-013` and `API-004` |
| Status | **Approved by the project owner on 9 December 2026.** Applied in `database-schema.md` section 3.1 as decision R19. Not implemented: no Django model, migration or DDL exists, and the gate is an obligation the implementation phase owes |

### 14.4 Deferred work, and the source correction that is owed

| Item | What is owed, and by whom |
| --- | --- |
| The legal company information change flow (`AQ-06`) | A future change request with two parts: a business-process approval for who reviews a legal change and what they see, and a database design for the request, its status and its reviewer. Nothing in this package creates a table, an endpoint or a permission for it, and `customers.legal.review` gates no endpoint until it exists |
| The `UC-AA-16` A2 correction (finding F-3) | **Applied, not outstanding.** `accounts-authentication-use-case-specification.md` `UC-AA-16` A2 now separates the two paths: a voluntarily closed account is reactivated by its owner through `UC-AA-25` after identity verification, and reinstatement of an administratively suspended account is an administrative action by a Super Admin (`A-17`). It was a correction to a source sentence, never an open business question |
| The `UC-AA-21` correction (finding F-11) | **Applied, not outstanding.** `accounts-authentication-use-case-specification.md` `UC-AA-21` BR5 and E1 now state that the trail is read by a Super Admin and by an administrator holding the delegated `audit.read`, with every read audited, matching `A-18` |

### 14.5 The database revision `AQ-17` depends on

`AQ-14` requires a self-reactivation token bound to the purpose `REACTIVATION`, and `AQ-16` fixes its lifetime at 15 minutes alongside every other out-of-band account token. The schema could not store that purpose: `database-schema.md` section 3.27 documented `account_token.purpose` as `PASSWORD_RESET` or `EMAIL_CHANGE`, the check constraint `ck_account_token_purpose` was `purpose IN ('PASSWORD_RESET','EMAIL_CHANGE')`, and `A40` and `R11` both described the table as serving those two purposes. The project owner approved the revision on 9 December 2026 and it is applied in `database-schema.md` section 3.27 as decision R20; that document is authoritative for the exact definition.

| Item | Proposed change |
| --- | --- |
| Object | The check constraint `ck_account_token_purpose` on `account_token` |
| Change | `purpose IN ('PASSWORD_RESET','EMAIL_CHANGE','REACTIVATION')`. No column, type, key or index changes |
| Semantics | A third purpose, `REACTIVATION`, identifies a token issued by `API-015` for a voluntarily closed account. Its single-use, hash-only and expiry rules are identical to the other two |
| Why it is needed | `AQ-14`, which requires the purpose, and `AQ-16`, which fixes its lifetime and common security policy. Without the change the token cannot be persisted |
| ERD impact | None. No attribute, table or relation is added; only the permitted values of an existing constraint change |
| Migration | Replace the constraint. No row is rewritten, and no existing token changes meaning, because no row can currently hold a third value |
| Affected API behaviour | `API-015` with `confirm = true` completes the flow, because the approved schema accepts the purpose. `API-008`, `API-010`, `API-011` and `API-009` are unaffected, since they use the two original purposes |
| Traceability | `AQ-14` (the requirement), `AQ-16` (the lifetime and security policy), `api-data-models.md` DM-13, `api-error-handling.md` `TOKEN_INVALID` |
| Status | **Approved by the project owner on 9 December 2026.** Applied in `database-schema.md` section 3.27 as decision R20. `REACTIVATION` is a value the approved schema accepts, so the self-reactivation flow is complete. Not implemented: no migration has been written |

`AQ-05` and `AQ-17` were separate requests, reviewed on their own and approved together on 9 December 2026. Each keeps its own decision record, R19 and R20 in `database-schema.md` section 10, and neither changes the other's behaviour. Both are design approvals: no migration has been written for either.

## 15. What approval means, and what it does not mean

Approval, given by the project owner on 9 December 2026, means: the 84 operations, their paths, actors, request and response models, state transitions, error codes and traceability are accepted as the contract the frontend and the backend build against, with the seventeen decisions in section 14 as part of it, and with the two database revisions in sections 14.3 and 14.5 approved and applied in `database-schema.md`.

It does not mean that the API is implemented. No model, serializer, view, URL configuration, migration or React component is written in this phase, and nothing here may be read as a claim that one exists.

Three consequences of the approval belong to the implementation phase, and the contract states them so that they cannot be lost:

- `A-16` is enforced in the contract from now on: `must_change_password` is a derived field of DM-11, and the `403 PASSWORD_CHANGE_REQUIRED` gate applies to every authenticated operation except `API-009`, `API-012`, `API-013` and `API-004`. The implementation owes the gate everywhere else and owes the four exemptions exactly as written.
- The `REACTIVATION` token is storable, so `API-015` with `confirm = true` is a complete flow rather than a specified one. It uses the approved `account_token` row, the 15-minute single-use policy of `AQ-16` and the identity check of `AQ-14`; it adds no table and no column.
- The source corrections this phase was authorized to make are applied: the nine inconsistencies and the two use-case conflicts are corrected in their own documents, and the API package cites the corrected text.

**Document status: Approved (project owner, 9 December 2026). Package status: Approved.**
