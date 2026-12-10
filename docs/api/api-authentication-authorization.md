# ToolHub API Contract: Authentication and Authorization

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `docs/api/api-authentication-authorization.md` |
| Package | API Contract Design Package v1.1.1 |
| Version | 1.1.1 |
| Status | **Approved by the project owner on 9 December 2026, as part of the complete API Contract** |
| Date | 9 December 2026 |
| Depends on | `docs/architecture/authentication-authorization.md`, `docs/use-cases/permission-matrix.md`, `docs/database/database-schema.md` sections 3.1, 3.24, 3.25 and 3.26, `docs/architecture/api-architecture.md` sections 4 and 5 |
| Scope | Who may call each endpoint, what the API checks before a handler runs, which fields each actor sees, and which actions are audited |

## 1. Purpose

This document applies the approved authorization model to the 84 operations of the contract. It does not create an authorization model: every rule here is a reading of `authentication-authorization.md` and `permission-matrix.md`, and the two places where those documents disagree are named rather than resolved silently.

Three statements govern the whole document.

1. **The interface is not the boundary.** A hidden button, a guarded route or a role read from a token is a convenience. Every rule below is enforced on the server, on every request, from the database (`NFR-AA-07`).
2. **Authentication is checked before permission, and permission before the object is loaded.** A customer asking for another customer's order receives `404`, so the response does not confirm that the document exists.
3. **A guest request to a customer endpoint is `401`, not `404`.** The client signs a person in on `401` and shows a not-found page on `404`.

## 2. The two credentials

| Credential | Where it lives | Sent how | Lifetime | Revocable |
| --- | --- | --- | --- | --- |
| Access token | React memory only | `Authorization: Bearer <token>` | 15 minutes | Not individually. Expires, and `account.token_version` invalidates every access token of an account at once |
| Refresh token | `Secure`, `HttpOnly`, `SameSite=Lax` cookie, `Path=/api/v1/auth/` | Automatically, to the four auth endpoints only | 1 day idle, 7 days absolute | Yes, per session and per account |

Four rules follow and none of them is optional:

1. No token is written to `localStorage` or `sessionStorage`, and the refresh token never appears in a response body (`A-05`, `api-architecture.md` section 12.6 item 7).
2. The refresh token is stored only as a SHA-256 hash, and the raw value appears in no log line and no database column (`A-37`, `D-16`).
3. The access token carries `sub` (the account) and `sid` (the session) and **no role and no permission**. Permission is read from the account row on every request.
4. A `401` from an endpoint carrying a Bearer token means the access token is missing or expired; the client refreshes once and replays. A `401` from `auth/refresh/` means the session is gone.

**One lifetime for every out-of-band account token.** A password reset token, an email change verification token and a self-reactivation token all live 15 minutes from issuance (`AQ-16`). There is no per-purpose lifetime. Each is single use, stored as a hash, and bound to its purpose; an expired token is refused even if it was never used; and issuing a replacement for the same account and purpose invalidates the one already active. The token design is the approved `account_token` row, with no new table and no new column, and the access JWT's own 15-minute lifetime is a separate thing that this policy does not touch.

## 3. What every authenticated request validates

`authentication-authorization.md` section 17 defines four checks, and this contract applies all four before any handler runs.

| # | Check | Failure | Code |
| --- | --- | --- | --- |
| 1 | The JWT signature verifies and `exp` has not passed | `401` | `TOKEN_EXPIRED` when expired, `AUTHENTICATION_REQUIRED` when absent or malformed |
| 2 | `account.status = 'ACTIVE'` for the account in `sub` | `403` | `ACCOUNT_INACTIVE` |
| 3 | The `session` row named by `sid` exists | `401` | `SESSION_INVALID` |
| 4 | That session belongs to that account, is not revoked and has not passed its idle or absolute deadline | `401` | `SESSION_INVALID` |
| 5 | `account.password_changed_at` is set, unless the operation is one of the four documented exemptions | `403` | `PASSWORD_CHANGE_REQUIRED` |

Check 5 is the first-sign-in gate. `A-16` requires that a newly provisioned administrator change the temporary password before anything else, and the approved `AQ-05` revision stores the fact in `account.password_changed_at` (`database-schema.md` section 3.1). The column is NULL until the account holder sets a password of their own, so a newly created administrator is refused everywhere except `API-009` (the reset confirmation that completes a change), `API-012` (the identity probe that tells the client to route to the change screen), `API-013` (the change itself) and `API-004` (sign out). The refusal is `403 PASSWORD_CHANGE_REQUIRED`, in the same envelope as every other `403`. Registration sets the column in the transaction that creates the account, so a customer never meets the gate.

Checks 3 and 4 are why revoking a session stops an access token immediately, even inside its fifteen minutes (`RB-28`). `token_version` stays as the account-wide lever for a credential change or a forced sign-out.

**The cost is deliberate.** One primary-key read per request buys immediate revocation, and `permission-matrix.md` section 7 says so in as many words. Nothing in this contract caches an authorization decision.

## 4. The five authorization contexts

| Context | Stored state | What it may reach |
| --- | --- | --- |
| **Guest** | Nothing. No row, no session, no anonymous cart (`D-52`) | The public catalog reads and the language list, with no price and no stock quantity |
| **Customer** | `role = CUSTOMER`, `status = ACTIVE`, a `customer_profile` | Own profile, addresses, cart, orders, quotations, invoices, refunds and sessions |
| **Approved business customer** | The customer context plus `customer_type = BUSINESS` and `approval_status = APPROVED` | The customer context plus RFQ submission and conversion (`D-53`) |
| **Admin** | `role = ADMIN`, `is_staff = true`, `is_superuser = false`, `status = ACTIVE` | The administrative baseline, minus any `DENY` row, plus any `ALLOW` row |
| **Super Admin** | The admin context with `is_superuser = true` | Everything an admin may reach, plus the four governance capabilities that no custom permission can grant |

**Business approval is not a role.** Every business column carries `role = CUSTOMER`; approval changes a profile field and nothing else. A pending or rejected business customer keeps every ordinary customer right and gains none of the business ones. A suspended account loses everything, and the loss is immediate.

**Two axes, never one.** A customer can be `APPROVED` on the business axis and `SUSPENDED` on the account axis at the same time. The first grants a channel; the second denies every request. Collapsing them is how a system ends up refusing sign-in to a customer whose company registration was rejected, which `D-06` forbids.

## 5. Endpoint by actor

`Y` allowed, `N` denied, `O` allowed on the actor's own records only, `n/a` no meaning for that actor. The **Permission** column names the check the endpoint applies; a permission in the administrator baseline is marked `baseline`, one that is deniable `DENY`, one that is not in the catalogue `fixed`.

| ID | Method and path | Guest | Customer | Approved business | Admin | Super Admin | Permission check |
| --- | --- | --- | --- | --- | --- | --- | --- |
| API-001 | `POST auth/register/` | Y | n/a | n/a | n/a | n/a | AllowAny + CSRF checks |
| API-002 | `POST auth/login/` | Y | Y | Y | Y | Y | AllowAny + CSRF checks |
| API-003 | `POST auth/refresh/` | n/a | Y | Y | Y | Y | AllowAny + refresh cookie + CSRF checks |
| API-004 | `POST auth/logout/` | n/a | Y | Y | Y | Y | AllowAny + refresh cookie + CSRF checks |
| API-005 | `POST auth/logout-all/` | n/a | Y | Y | Y | Y | IsAuthenticated |
| API-006 | `GET auth/sessions/` | n/a | O | O | O | O | IsAuthenticated + own sessions |
| API-007 | `DELETE auth/sessions/{id}/` | n/a | O | O | O | O | IsAuthenticated + object owner |
| API-008 | `POST auth/password/reset/` | Y | Y | Y | Y | Y | AllowAny + throttle |
| API-009 | `POST auth/password/reset/confirm/` | Y | Y | Y | Y | Y | AllowAny |
| API-010 | `POST auth/email/change/` | n/a | Y | Y | Y | Y | IsAuthenticated |
| API-011 | `POST auth/email/change/confirm/` | Y | Y | Y | Y | Y | AllowAny |
| API-012 | `GET auth/me/` | n/a | Y | Y | Y | Y | IsAuthenticated |
| API-013 | `POST auth/password/change/` | n/a | Y | Y | Y | Y | IsAuthenticated + sensitive re-check |
| API-014 | `POST auth/admin/{id}/password-reset/` | n/a | N | N | N | Y | IsSuperAdmin + sensitive re-check |
| API-015 | `POST auth/reactivate/` | Y | n/a | n/a | N | N | AllowAny + throttle |
| API-016 | `GET me/` | n/a | O | O | N | N | IsCustomer |
| API-017 | `PATCH me/` | n/a | O | O | N | N | IsCustomer |
| API-018 | `POST me/close/` | n/a | O | O | N | N | IsCustomer + sensitive re-check |
| API-019 | `GET me/addresses/` | n/a | O | O | N | N | IsCustomer |
| API-020 | `POST me/addresses/` | n/a | O | O | N | N | IsCustomer |
| API-021 | `GET me/addresses/{id}/` | n/a | O | O | N | N | IsCustomer + object owner |
| API-022 | `PATCH me/addresses/{id}/` | n/a | O | O | N | N | IsCustomer + object owner |
| API-023 | `DELETE me/addresses/{id}/` | n/a | O | O | N | N | IsCustomer + object owner |
| API-024 | `POST me/business-application/` | n/a | Y | N | N | N | IsCustomer |
| API-025 | `GET me/business-application/` | n/a | Y | Y | N | N | IsCustomer |
| API-026 | `GET languages/` | Y | Y | Y | Y | Y | AllowAny |
| API-027 | `GET categories/` | Y | Y | Y | Y | Y | AllowAny |
| API-028 | `GET categories/{id}/` | Y | Y | Y | Y | Y | AllowAny |
| API-029 | `POST categories/` | N | N | N | Y | Y | IsAdmin + catalog.manage |
| API-030 | `PATCH categories/{id}/` | N | N | N | Y | Y | IsAdmin + catalog.manage |
| API-031 | `GET products/` | Y | Y | Y | Y | Y | AllowAny; field selection by role |
| API-032 | `GET products/{sku}/` | Y | Y | Y | Y | Y | AllowAny; field selection by role |
| API-033 | `POST products/` | N | N | N | Y | Y | IsAdmin + catalog.manage |
| API-034 | `PATCH products/{sku}/` | N | N | N | Y | Y | IsAdmin + catalog.manage |
| API-035 | `POST products/{sku}/images/` | N | N | N | Y | Y | IsAdmin + catalog.manage |
| API-036 | `PATCH products/{sku}/images/{id}/` | N | N | N | Y | Y | IsAdmin + catalog.manage |
| API-037 | `DELETE products/{sku}/images/{id}/` | N | N | N | Y | Y | IsAdmin + catalog.manage |
| API-038 | `GET inventory/` | N | N | N | Y | Y | IsAdmin + inventory.read |
| API-039 | `GET inventory/{sku}/` | N | N | N | Y | Y | IsAdmin + inventory.read |
| API-040 | `POST inventory/{sku}/adjustments/` | N | N | N | Y | Y | IsAdmin + inventory.adjust |
| API-041 | `GET inventory/movements/` | N | N | N | Y | Y | IsAdmin + inventory.read |
| API-042 | `GET cart/` | n/a | O | O | N | N | IsCustomer |
| API-043 | `POST cart/items/` | n/a | O | O | N | N | IsCustomer |
| API-044 | `PATCH cart/items/{id}/` | n/a | O | O | N | N | IsCustomer + object owner |
| API-045 | `DELETE cart/items/{id}/` | n/a | O | O | N | N | IsCustomer + object owner |
| API-046 | `POST cart/merge/` | n/a | O | O | N | N | IsCustomer |
| API-047 | `POST orders/` | N | O | O | N | N | IsCustomer |
| API-048 | `GET orders/` | N | O | O | Y | Y | IsCustomer own / IsAdmin all |
| API-049 | `GET orders/{order_number}/` | N | O | O | Y | Y | IsCustomer own / IsAdmin |
| API-050 | `POST orders/{order_number}/confirm/` | N | N | N | Y | Y | IsAdmin + orders.manage |
| API-051 | `POST orders/{order_number}/reject/` | N | N | N | Y | Y | IsAdmin + orders.manage |
| API-052 | `POST orders/{order_number}/cancel/` | N | O | O | Y | Y | IsCustomer own / IsAdmin + orders.manage |
| API-053 | `POST orders/{order_number}/deliver/` | N | N | N | Y | Y | IsAdmin + orders.manage |
| API-054 | `POST quotations/` | N | N | Y | N | N | IsApprovedBusinessCustomer |
| API-055 | `GET quotations/` | N | O | O | Y | Y | IsCustomer own / IsAdmin all |
| API-056 | `GET quotations/{quotation_number}/` | N | O | O | Y | Y | IsCustomer own / IsAdmin |
| API-057 | `POST quotations/{quotation_number}/respond/` | N | N | N | Y | Y | IsAdmin + quotations.manage |
| API-058 | `POST quotations/{quotation_number}/convert/` | N | N | Y | N | N | IsCustomer own + approved business |
| API-059 | `POST quotations/{quotation_number}/cancel/` | N | O | O | N | N | IsCustomer own |
| API-060 | `POST quotations/{quotation_number}/reject/` | N | N | N | Y | Y | IsAdmin + quotations.manage |
| API-061 | `GET invoices/` | N | O | O | Y | Y | IsCustomer own / IsAdmin all |
| API-062 | `GET invoices/{invoice_number}/` | N | O | O | Y | Y | IsCustomer own / IsAdmin |
| API-063 | `GET invoices/{invoice_number}/pdf/` | N | O | O | Y | Y | IsCustomer own / IsAdmin |
| API-064 | `GET orders/{order_number}/payments/` | N | O | O | Y | Y | IsCustomer own / IsAdmin |
| API-065 | `POST orders/{order_number}/payments/` | N | O | O | Y | Y | IsCustomer own / IsAdmin |
| API-066 | `GET payments/{payment_id}/refunds/` | N | O | O | Y | Y | IsCustomer own / IsAdmin |
| API-067 | `POST payments/{payment_id}/refunds/` | N | N | N | Y | Y | IsAdmin + refunds.process |
| API-068 | `POST refunds/{refund_number}/process/` | N | N | N | Y | Y | IsAdmin + refunds.process |
| API-069 | `GET admin/dashboard/summary/` | N | N | N | Y | Y | IsAdmin + dashboard.read |
| API-070 | `GET customers/` | N | N | N | Y | Y | IsAdmin + customers.read |
| API-071 | `GET customers/{id}/` | N | N | N | Y | Y | IsAdmin + customers.read |
| API-072 | `PATCH customers/{id}/` | N | N | N | Y | Y | IsAdmin + customers.deactivate; reactivation Super Admin only |
| API-073 | `GET admin/business-applications/` | N | N | N | Y | Y | IsAdmin + customers.business.review |
| API-074 | `POST admin/business-applications/{id}/approve/` | N | N | N | Y | Y | IsAdmin + customers.business.review |
| API-075 | `POST admin/business-applications/{id}/reject/` | N | N | N | Y | Y | IsAdmin + customers.business.review |
| API-076 | `GET admin/accounts/` | N | N | N | N | Y | IsSuperAdmin |
| API-077 | `POST admin/accounts/` | N | N | N | N | Y | IsSuperAdmin |
| API-078 | `PATCH admin/accounts/{id}/` | N | N | N | N | Y | IsSuperAdmin |
| API-079 | `GET admin/accounts/{id}/permissions/` | N | N | N | N | Y | IsSuperAdmin |
| API-080 | `PUT admin/accounts/{id}/permissions/` | N | N | N | N | Y | IsSuperAdmin |
| API-081 | `GET admin/audit-log/` | N | N | N | Y† | Y | IsAdmin + audit.read |
| API-082 | `GET admin/settings/` | N | N | N | Y | Y | IsAdmin + settings.manage |
| API-083 | `PATCH admin/settings/` | N | N | N | Y | Y | IsAdmin + settings.manage |
| API-084 | `GET health/` | Y | Y | Y | Y | Y | AllowAny |

**Reading the `O` rows.** `O` is not a check on the URL. The queryset starts from `request.user.customer_profile`, so an identifier belonging to another customer cannot widen the result set; it produces `404` (`api-architecture.md` section 4 rule 2).

**Two rows are narrower than their neighbours.** `API-054` and `API-058` are `B` (approved business only) on the recommendation of `AQ-03`, and `API-081` is reachable by an administrator holding `audit.read`, which the catalogue does not grant by default (`A-18`, `AQ-09`).

## 6. Field-level visibility

`permission-matrix.md` section 10 assigns this matrix to the API contract phase. The rule: **an internal field is absent from the response, not null**, and `AQ-11` decides it: the seven fields the owner named are omitted from every customer-facing model, and the omission is enforced in the response models rather than in the interface. Two safe fields carry what a customer actually needs to know: `failure_code` on a failed payment and `customer_message` on a failed or rejected payment or refund.

| Field | Customer | Admin | Super Admin | Note |
| --- | --- | --- | --- | --- |
| `sales_order.admin_note` | absent | present | present | Internal review note |
| `sales_order.confirmed_by`, `cancelled_by` | absent | present | present | A customer never learns which administrator acted |
| `sales_order.stock_committed_at` | absent | present | present | An internal stock fact |
| `sales_order.cancellation_reason` | present | present | present | The customer needs to know why |
| `quotation.admin_note`, `responded_by` | absent | present | present | |
| `refund.internal_note`, `failure_reason` | absent | present | present | `api-architecture.md` section 9.8 already omits the internal note |
| `refund.requested_by`, `processed_by`, `idempotency_key` | absent | present | present | |
| `refund.reason`, `amount`, `status`, dates, `customer_message` | present | present | present | The customer sees what was refunded, why, and the safe explanation of a rejection (`AQ-11`) |
| `payment.failure_code`, `payment.customer_message` | present | present | present | A closed code and one safe sentence. The internal failure reason is never exposed (`AQ-11`) |
| `customer_profile.reviewed_by_id` | absent | present | present | `api-architecture.md` section 9.2: the customer does not receive the reviewer's identity |
| `customer_profile.rejection_reason` | present | present | present | The customer needs to know what to correct |
| `account.password`, token hashes, `session.user_agent` | never | never | never | Not a field of any response model |
| `audit_log.previous_values`, `new_values` | never | never | present | Credential keys are rejected by `ck_audit_log_no_secrets` |

A customer response therefore differs from an administrator response for the **same** document. The endpoint is the same; the serializer selects by actor, and a test asserts the absence of each `absent` field rather than its emptiness.

## 7. Administrator permissions

### 7.1 The catalogue and the endpoints it gates

The catalogue is the closed set of `permission-matrix.md` section 8.2, extended by the owner's `AQ-13` decision with five codes, because `AQ-15` removed the sixth: eighteen in total. No code reaches a Super Admin capability, and the six additions are all in the Admin baseline and all deniable, so an administrator can now be restricted from changing a price or processing a refund, which section 8.1 of the matrix requires.

| Code | In the Admin baseline | Endpoints it gates |
| --- | --- | --- |
| `customers.read` | Yes, deniable | API-070, API-071 |
| `customers.deactivate` | Yes, deniable | API-072 |
| `customers.business.review` | Yes, deniable | API-073, API-074, API-075 |
| `customers.legal.review` | Yes, deniable | **No endpoint.** The flow has no storage yet (`AQ-06`) |
| `orders.manage` | Yes, deniable | API-050, API-051, API-052 (administrator path), API-053 |
| `inventory.adjust` | Yes, deniable | API-040 |
| `settings.manage` | Yes, deniable | API-082, API-083 |
| `dashboard.read` | Yes, deniable | API-069 |
| `catalog.manage` | Yes, deniable | API-029, API-030, API-033 to API-037 |
| `quotations.manage` | Yes, deniable | API-057, API-060 |
| `inventory.read` | Yes, deniable | API-038, API-039, API-041 |
| `invoices.read` | Yes, deniable | API-061, API-062, API-063 (administrator path) |
| `refunds.process` | Yes, deniable | API-067, API-068 |
| `audit.read` | No, grantable by a Super Admin | API-081 |
| `admins.create` | Never | API-076, API-077 (reached only with `is_superuser`) |
| `admins.permissions` | Never | API-079, API-080 (reached only with `is_superuser`) |
| `admins.suspend` | Never | API-078 (reached only with `is_superuser`) |
| `admins.reset` | Never | API-014 (reached only with `is_superuser`) |

### 7.2 Operations outside the catalogue, and what `AQ-13` changed

`AQ-13` closed the gap this section used to describe. Catalog writes, inventory and invoice reads, RFQ responses and refund processing now have codes, so an administrator can be denied each of them with a `DENY` row, which is what `permission-matrix.md` section 8.1 asks of a custom permission.

What remains outside the catalogue is fixed by role and deliberately so: the customer-record reads and writes that the matrix already covers (`customers.read`, `customers.deactivate`, `customers.business.review`), the order actions under `orders.manage`, and the Super Admin capabilities, which no custom permission may reach. A read permission never implies a write: `inventory.read` does not permit `inventory.adjust`, and `invoices.read` does not permit a void.

**`refunds.request` is not in the catalogue.** The owner's `AQ-15` decision removed it: the schema and `backend-modules.md` section 8 describe a customer-initiated request (`API-066`) and administrator processing (`API-067`, `API-068`), and nothing describes an administrator opening a request on a customer's behalf, so a code with no workflow behind it would be a permission that authorizes nothing. `refunds.process` remains for the processing workflow. A future Admin-initiated request needs its own workflow approval before a code for it can exist, and none is invented here.

### 7.3 The effective permission of one administrator

1. If a `DENY` row exists for the account and the code, the permission is denied.
2. Otherwise, if an `ALLOW` row exists, it is allowed.
3. Otherwise, the baseline decides.

A denial beats a grant, so an explicit restriction cannot be silently overridden by a later broadening (`permission-matrix.md` section 8.4). Permissions are read per request, so a change applies at the next request and never waits for a token to expire.

## 8. Audit action register

`authentication-authorization.md` section 8.7 says the action codes are defined in one module and grow with each phase, and `ck_audit_log_action_format` checks only their shape. This section is the register for the actions this contract can trigger, so that a reader of `audit_log` can interpret a row without reading the code.

| Action | Target type | Endpoints | Outcome recorded |
| --- | --- | --- | --- |
| `ACCOUNT_REGISTERED` | `ACCOUNT` | API-001 | `SUCCESS` |
| `SIGN_IN` | `SESSION` | API-002 | `SUCCESS` |
| `SIGN_IN_FAILED` | `ACCOUNT` | API-002 | `FAILURE` |
| `SIGN_OUT` | `SESSION` | API-004 | `SUCCESS` |
| `SIGN_OUT_ALL` | `ACCOUNT` | API-005 | `SUCCESS` |
| `SESSION_REVOKED_BY_OWNER` | `SESSION` | API-007 | `SUCCESS` |
| `PASSWORD_RESET_REQUESTED` | `ACCOUNT_TOKEN` | API-008 | `SUCCESS` |
| `PASSWORD_RESET_COMPLETED` | `ACCOUNT` | API-009 | `SUCCESS` |
| `EMAIL_CHANGE_REQUESTED` | `ACCOUNT_TOKEN` | API-010 | `SUCCESS` |
| `EMAIL_CHANGED` | `ACCOUNT` | API-011 | `SUCCESS` |
| `PASSWORD_CHANGED` | `ACCOUNT` | API-013 | `SUCCESS` |
| `PASSWORD_RESET_BY_ADMIN` | `ACCOUNT` | API-014 | `SUCCESS` |
| `ACCOUNT_REACTIVATED_BY_CUSTOMER` | `ACCOUNT` | API-015 | `SUCCESS`, and `FAILURE` for a refused attempt |
| `PROFILE_UPDATED` | `CUSTOMER_PROFILE` | API-017 | `SUCCESS` |
| `ACCOUNT_DEACTIVATED` | `ACCOUNT` | API-018, API-072 | `SUCCESS` |
| `ADDRESS_CREATED`, `ADDRESS_UPDATED`, `ADDRESS_DELETED` | `CUSTOMER_PROFILE` | API-020, API-022, API-023 | `SUCCESS` |
| `BUSINESS_APPLICATION_SUBMITTED` | `CUSTOMER_PROFILE` | API-024 | `SUCCESS` |
| `CATEGORY_CREATED`, `CATEGORY_UPDATED` | `CATEGORY` | API-029, API-030 | `SUCCESS` |
| `PRODUCT_CREATED`, `PRODUCT_UPDATED` | `PRODUCT` | API-033, API-034 | `SUCCESS` |
| `PRODUCT_IMAGE_ADDED`, `PRODUCT_IMAGE_UPDATED`, `PRODUCT_IMAGE_DELETED` | `PRODUCT` | API-035 to API-037 | `SUCCESS` |
| `STOCK_ADJUSTED` | `INVENTORY` | API-040 | `SUCCESS` |
| `ORDER_PLACED` | `SALES_ORDER` | API-047 | `SUCCESS` |
| `ORDER_CONFIRMED`, `ORDER_REJECTED`, `ORDER_CANCELLED`, `ORDER_DELIVERED` | `SALES_ORDER` | API-050 to API-053 | `SUCCESS` |
| `QUOTATION_SUBMITTED` | `QUOTATION` | API-054 | `SUCCESS` |
| `QUOTATION_RESPONDED`, `QUOTATION_REJECTED`, `QUOTATION_CANCELLED`, `QUOTATION_CONVERTED` | `QUOTATION` | API-057 to API-060 | `SUCCESS` |
| `PAYMENT_RECORDED` | `PAYMENT` | API-065 | `SUCCESS` |
| `REFUND_REQUESTED`, `REFUND_PROCESSED` | `REFUND` | API-067, API-068 | `SUCCESS` |
| `CUSTOMER_STATUS_CHANGED` | `ACCOUNT` | API-072 | `SUCCESS` |
| `BUSINESS_APPLICATION_APPROVED`, `BUSINESS_APPLICATION_REJECTED` | `CUSTOMER_PROFILE` | API-074, API-075 | `SUCCESS` |
| `ADMIN_ACCOUNT_CREATED` | `ACCOUNT` | API-077 | `SUCCESS` |
| `ADMIN_STATUS_CHANGED` | `ACCOUNT` | API-078 | `SUCCESS` |
| `ADMIN_PERMISSIONS_READ` | `ADMIN_PERMISSION` | API-079 | `SUCCESS` |
| `ADMIN_PERMISSIONS_REPLACED` | `ADMIN_PERMISSION` | API-080 | `SUCCESS` |
| `AUDIT_LOG_READ` | `ACCOUNT` | API-081 | `SUCCESS`, one row per read (`A-18`) |
| `SETTINGS_CHANGED` | `STORE_SETTING` | API-083 | `SUCCESS` |

**Rules that hold for every row.** One row per action, written in the same transaction as the change it records; a refused action is written after its transaction rolls back with `outcome = 'FAILURE'` and no `new_values` (`ck_audit_log_failure_changed_nothing`). `previous_values` and `new_values` carry only the fields that changed. No credential ever reaches a row (`ck_audit_log_no_secrets`). The table is append-only: the application's database role holds `INSERT` and `SELECT` and nothing else.

**The two codes the approved documents name are used exactly as named:** `PASSWORD_RESET_BY_ADMIN` (`api-architecture.md` section 9.1) and `ACCOUNT_REACTIVATED_BY_CUSTOMER` (`UC-AA-25` step 6). The rest are assigned here, because no approved document names them and an audit trail that cannot be filtered by action is not a trail.

## 9. Sensitive operations

`authentication-authorization.md` section 16 defines a closed list of six. This contract applies it as follows.

| Sensitive class | Endpoints | What the request additionally does |
| --- | --- | --- |
| Credential changes | API-009, API-013, API-010, API-011 | Re-validates the session and the account row; a change of password, reset or email requires the current password or the token |
| Permission and authorization changes | API-079, API-080, and API-072 when it changes a customer's state | Re-validates the caller's `is_superuser` from the row, not from the token |
| Account status changes | API-018, API-072, API-078, API-015 | Re-validates status and authorization at the moment of the request |
| Super Admin-assisted resets | API-014 | Re-validates `is_superuser` and the target's state |
| Audit log access, including reads | API-081 | Every read writes `AUDIT_LOG_READ`. API-079 is a permission read, not a trail read: it is gated by `admins.permissions` and audited as `ADMIN_PERMISSIONS_READ` |
| Session management | API-005, API-007 | Re-validates that the session named still belongs to the caller |

**Re-authentication.** The approved documents require the current password for the three credential changes and for account closure, and require nothing more for the others. This contract does not invent a second factor: it applies what is approved, and it records that "high-risk credential and privilege changes additionally ask the actor to re-authenticate" (`authentication-authorization.md` section 16) is satisfied by the current-password check on API-013, API-018 and API-010. A broader re-authentication step would be a new security requirement, not an API detail.

## 10. Object-level access, and 404 versus 403

| Situation | Status | Code | Why |
| --- | --- | --- | --- |
| No credential on a protected endpoint | `401` | `AUTHENTICATION_REQUIRED` | The client can offer sign-in |
| A valid credential, but the wrong role | `403` | `PERMISSION_DENIED` | The person is known and refused |
| A valid credential, a missing administrator permission | `403` | `PERMISSION_DENIED` | The code names the permission in `details` |
| Another customer's document, by identifier | `404` | `NOT_FOUND` | A `403` would confirm that the document exists |
| A document that does not exist | `404` | `NOT_FOUND` | Identical to the row above, on purpose |
| A deactivated or suspended account, any protected endpoint | `403` | `ACCOUNT_INACTIVE` | The state is the reason, and the message names the route that applies |

**The customer queryset rule.** Every customer-owned endpoint starts its queryset from `request.user.customer_profile` and filters by the document number or id inside that queryset. A view never loads an object and then compares owners, because that pattern is where the comparison gets forgotten.

## 11. Guests

| Aspect | Rule |
| --- | --- |
| Identity | None. No account, no session, no anonymous cart row (`D-52`) |
| Price and stock | Never returned. The field is absent from the public serializer, not empty (`RB-11`, NFR-AA-15) |
| Availability | `IN_STOCK` or `OUT_OF_STOCK` only, computed from on hand minus reserved (`A-13`) |
| Cart | Browser `localStorage`, product identifiers and quantities only, merged at sign-in through API-046 (`D-48`, `D-49`) |
| Orders, RFQs, invoices | Forbidden. An account is required first (`D-47`) |
| Audit | A guest action is not an administrative action, so nothing is written to `audit_log` |
| Becoming a customer | Register or sign in, then merge the guest cart (API-001, API-002, API-046) |

## 12. What this document does not authorize

- A route guard is not a permission. `/admin/*` being lazy-loaded and role-guarded changes what a customer sees, not what they can call (`api-architecture.md` section 12.2).
- A field absent from a form is not a field absent from the API. Every writable field is refused server-side when the actor may not write it.
- A token is not a permission. `role` and `is_superuser` in the token are display hints at most; the row decides.
- A custom permission is not a business rule. It changes what an administrator may attempt, never what the data allows: two administrators still cannot confirm the same order twice, because the guard is the row lock and the ledger index (`permission-matrix.md` section 8.3 item 3).

## 13. Questions and validation

The questions that bore on this document are decided, and the two that were still open at the final review are approved. `AQ-03`, `AQ-07`, `AQ-09`, `AQ-13`, `AQ-14`, `AQ-15` and `AQ-16` are the decisions in section 14.1 of `api-contract-specification.md`. `AQ-05` and `AQ-17` were approved by the project owner on 9 December 2026 together with the complete package: the first-sign-in password change is enforced through `account.password_changed_at`, the derived `must_change_password` and the `403 PASSWORD_CHANGE_REQUIRED` gate of section 3 above, and the `REACTIVATION` purpose the self-reactivation flow needs is part of the approved `ck_account_token_purpose` (`database-schema.md` sections 3.1 and 3.27). Every question is stated in full in section 14 of that document.

| # | Check | Result |
| --- | --- | --- |
| 1 | Every endpoint names an actor and a permission check | Passed, 84 of 84 in section 5 |
| 2 | Every actor row agrees with `permission-matrix.md` sections 4 to 7 | Passed. The two conflicts it found are decided: RFQ eligibility follows the matrix and the approval status (`AQ-03`), and the audit read keeps `A-18` (`AQ-09`) |
| 3 | No endpoint grants a guest a price or a stock quantity | Passed. API-031 and API-032 omit the fields; no other guest endpoint returns a product |
| 4 | No endpoint accepts a role or privilege field outside API-077 | Passed. `FIELD_NOT_WRITABLE` is specified on API-017 and API-077 |
| 5 | Every sensitive operation re-validates from the database | Passed, section 9 |
| 6 | Every audited action has a registered code | Passed, section 8 |
| 7 | No authorization decision is cached | Passed. Section 3 checks the session row on every request |
| 8 | Every customer-owned endpoint starts from the caller's profile | Passed, section 10 |

**Document status: Approved (project owner, 9 December 2026). Package status: Approved.**
