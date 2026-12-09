# ToolHub System Architecture: API Architecture

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `api-architecture.md` |
| Package | System Architecture Design Package v1.3.1 |
| Version | 1.3.1 |
| Status | **Approved** by the project owner on 10 December 2026 |
| Date | 9 December 2026, corrected and approved 10 December 2026 |
| Scope | Preliminary architectural API design, plus the React application that consumes it |
| Note | This is not an implementation-ready API specification. No serializer, view or URL configuration is written in this phase. |

## 1. Purpose and status

This document defines the contract between the React frontend and the Django REST Framework backend: the conventions, the versioning rule, a preliminary endpoint map, the permission expectation for each endpoint, the request and response conventions, the error format, the pagination rules, and what the Axios client may and may not do.

It is a **preliminary architectural design**. Endpoint paths and payload field names may be refined during implementation, but the conventions in sections 2 to 6 should hold, because changing them later means changing every screen and every test.

## 2. REST conventions

| Convention | Rule |
| --- | --- |
| Base path | Every endpoint sits under `/api/v1/`. Nothing is served from the site root except the frontend and the health check. |
| Resource naming | Plural nouns, lower case, hyphenated when needed: `/products/`, `/sales-orders/` is not used, `/orders/` is. |
| Trailing slash | Every path ends with a slash. Django's `APPEND_SLASH` would redirect without it, and a redirect on a POST loses the body. |
| Methods | `GET` reads and never changes state. `POST` creates a resource or runs a named action. `PATCH` partially updates. `DELETE` removes a resource that has no history. `PUT` is not used: a full replace invites a client to send fields it does not own. |
| State transitions | A transition is a named action on the resource: `POST /orders/{order_number}/confirm/`. It is not `PATCH /orders/{order_number}/ {"status": "CONFIRMED"}`, because that would let a client choose any status value and would put the transition rules in the serializer. |
| Identifiers in URLs | Customer documents use their document number (`TH-ORD-2026-000042`), products use their SKU, other resources use their numeric id. Document numbers are unique and are what the customer already sees on screen. |
| Nested resources | One level only, and only when the child cannot exist without the parent: `/me/addresses/{id}/`, `/orders/{order_number}/payments/`. Deeper nesting is a sign the resource is being addressed by the wrong thing. |
| Actions that are not CRUD | Allowed as a verb segment when the operation is a real business act: `confirm`, `reject`, `cancel`, `deliver`, `respond`, `convert`, `adjustments`, `approve`, `process`, `merge`, `close`, `reactivate`, `password-reset`. The list of such segments is closed and this is the whole of it; a new one is an architecture decision, not a convenience. |
| Case | JSON field names are `snake_case`, matching Django and the database. The frontend adapts once, in its API modules, rather than in every component. |

## 3. Versioning

The version is in the URL path: `/api/v1/`.

**Why the path and not a header.** It is visible in a browser, in a log line, in a proxy rule and in a Postman collection. A header version (`Accept: application/vnd.toolhub.v2+json`) is tidier in theory and harder to debug in practice, especially for a student team that will spend most of its debugging time in the network tab.

**The rule.** A breaking change is a new path, `/api/v2/`, and the previous version keeps working until the only client that uses it, the React application, has moved. Adding a field, adding an optional query parameter, or adding a new endpoint is not a breaking change and stays inside v1. Removing a field, renaming one, changing a type, or changing a status code for an existing condition is breaking.

**Who the clients are.** Two: the customer storefront and the admin dashboard, both shipped from the same build. There is no public or third-party consumer, so a version bump is a deployment decision the team controls, not a compatibility promise to strangers. The discipline still matters, because the mobile-looking "just change it" habit is how APIs rot.

## 4. Authentication and authorization requirements

Authentication mechanics are described in `authentication-authorization.md`. This section states only what each endpoint requires.

| Actor | How the API knows | What it may reach |
| --- | --- | --- |
| Guest | No credentials | Public catalog reads and the language list, and the two unauthenticated account endpoints (`auth/password/reset/` and `auth/reactivate/`). No prices, no stock quantities: `availability` only. No server-side cart and no orders. A browser-side cart needs no endpoint. |
| Customer | A valid access token whose account has `role = CUSTOMER` | Own profile, own addresses, own cart, own orders, own quotations, own invoices, and the refunds recorded on those orders. |
| Admin | A valid access token whose account has `role = ADMIN` and `is_staff` | Everything a customer may reach, plus the administrative operations the Admin baseline and that administrator's `admin_permission` rows allow, on catalog, inventory, orders, quotations, billing, refunds, customers, settings and the audit trail. |
| Super Admin | Admin with `is_superuser = true` | Everything an Admin may reach, plus creating and suspending administrator accounts, writing their permissions, triggering a password reset for an administrator, and every capability the catalogue contains. |

**Two credential conventions, and they do not mix.**

| Endpoint group | Credential | What the client sends | CSRF token |
| --- | --- | --- | --- |
| Every authenticated endpoint | Access token | `Authorization: Bearer <token>` | Not needed. A header is not attached by another site's page. |
| `auth/refresh/` and `auth/logout/` | Refresh cookie | The cookie is sent by the browser; the client adds `X-Requested-With: XMLHttpRequest` | Required: the request must carry an allowed `Origin` (or `Referer`) and the custom header, and the cookie is `SameSite=Lax` |
| `auth/login/` and `auth/register/` | None yet | JSON body | Required: the same origin and custom-header checks, because otherwise another site can sign a victim into an account it controls |

A `401` from an endpoint carrying a Bearer token means the access token is missing, unusable or expired; the client refreshes once and replays the request. A `401` from `auth/refresh/` means the session is gone, and the client signs the user in again. The codes follow the approved error catalogue: `AUTHENTICATION_REQUIRED` when no credential was sent, `NOT_AUTHENTICATED` when one was sent and cannot be used, `TOKEN_EXPIRED` when it was valid and has expired, `REFRESH_INVALID` when the refresh token is unknown, revoked or replayed, and `SESSION_INVALID` when the session itself is gone. The client branches on the code, so it never has to guess which case it is in.

Three rules apply to every endpoint and are not repeated in the endpoint map:

1. **Authentication is checked before permission, and permission before the object is loaded.** A customer who asks for another customer's order gets 404, not 403, so the response does not confirm that the order exists.
2. **Customer-owned querysets start from the authenticated customer.** A view filters by `request.user.customer_profile`, so an identifier in the URL can never widen the result set.
3. **A guest request to a customer endpoint is 401, not 404.** The distinction matters to the frontend, which signs the user in on 401 and shows a not-found page on 404.

## 5. Request and response conventions

**Request body.** JSON, `Content-Type: application/json`, except image upload, which is `multipart/form-data`. Unknown fields are rejected rather than ignored, so a typo in a field name fails loudly instead of silently doing nothing.

**Response body.** A single resource is returned as a JSON object. A list is returned inside a paginated envelope:

```json
{
  "count": 42,
  "next": "/api/v1/products/?cursor=cD0yMDI2LTEyLTA5",
  "previous": null,
  "results": [ ]
}
```

**Money.** Every monetary amount is a JSON **string** with two decimal places, for example `"1450.00"`, produced from a `Decimal` field. A VAT rate is a string with four decimals, for example `"0.1400"`. JSON numbers are binary floating point in most clients, and a total that is off by one piastre in a printed invoice is not acceptable. The frontend formats these strings for display and never does arithmetic that it then trusts.

**Quantities.** Integers. **Timestamps.** ISO 8601 in UTC, for example `2026-12-09T11:20:31Z`. **Dates.** `YYYY-MM-DD`, for example a quotation validity date.

**Language.** The client sends `Accept-Language: ar` or `en`. An optional `?lang=` query parameter overrides it, which is what the language switch uses when the user changes language without reloading. The response sets `Content-Language` to the language actually used, after the fallback chain in `localization`. Translated text appears under plain field names (`name`, `description`), not as a map of languages, so a component never has to know about translation rows.

**Field selection by role.** The same endpoint returns different fields depending on who asks. `GET /api/v1/products/` returns price, currency and available quantity to an authenticated customer. A guest receives none of those three and receives `availability` instead, `IN_STOCK` or `OUT_OF_STOCK`, which is a derived label rather than a quantity. Omission, not null, so a component cannot render a zero price by accident, and a guest can still tell whether a product can be bought (`API-031`, `RB-11`).

**What the server never accepts from the client.** Prices, totals, VAT amounts, shipping fees, stock quantities, status values, role or privilege fields, document numbers, and customer identifiers on a create. If a payload contains one of these, the serializer rejects it as an unknown field.

## 6. Error handling

Every error uses one shape, produced by a single DRF exception handler so that no view invents its own:

```json
{
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Only 2 units of 600N-17 are available.",
    "details": { "sku": "600N-17", "requested": 5, "available": 2 }
  }
}
```

`code` is a stable machine-readable string the frontend can branch on. `message` is a short sentence for a human and may change. `details` is optional and holds field errors or the numbers behind the message.

| Status | When | Codes used |
| --- | --- | --- |
| 200 | Successful read, update or action | none |
| 201 | A resource was created | none |
| 204 | Success with no body: delete, sign out, password change | none |
| 400 | The request is malformed, fails field validation, or carries an unusable token | `VALIDATION_ERROR`, `TOKEN_INVALID`, `AUDIT_RANGE_TOO_LARGE` |
| 401 | No credential, an unusable one, or an expired one | `AUTHENTICATION_REQUIRED`, `NOT_AUTHENTICATED`, `TOKEN_EXPIRED`, `SESSION_INVALID`, `INVALID_CREDENTIALS` |
| 403 | Authenticated but not allowed, including a wrong role, an inactive account, a business account awaiting approval, or an unpassed password gate | `PERMISSION_DENIED`, `ACCOUNT_INACTIVE`, `BUSINESS_NOT_APPROVED`, `REACTIVATION_NOT_PERMITTED`, `PASSWORD_CHANGE_REQUIRED`, `PAYMENT_NOT_PERMITTED` |
| 404 | The resource does not exist or is not this customer's | `NOT_FOUND` |
| 405 | Method not allowed on this path | `METHOD_NOT_ALLOWED` |
| 409 | The request conflicts with the current state of the data | `INSUFFICIENT_STOCK`, `ORDER_STATE_CONFLICT`, `PAYMENT_ALREADY_RECORDED`, `RESERVATION_EXPIRED`, `QUOTATION_EXPIRED`, `QUOTATION_STATE_CONFLICT`, `CART_EMPTY`, `INVALID_TRANSITION`, `ACCOUNT_STATE_CONFLICT`, `OBLIGATIONS_PENDING`, `SELF_TARGET_FORBIDDEN`, `LAST_SUPER_ADMIN`, `REFUND_EXCEEDS_BALANCE`, `PAYMENT_NOT_REFUNDABLE`, `REFUND_STATE_CONFLICT` |
| 415 | Wrong content type | `UNSUPPORTED_MEDIA_TYPE` |
| 429 | Throttled | `THROTTLED` |
| 500 | Unexpected server error | `SERVER_ERROR` |

**Why 409 and not 400 for stock and state conflicts.** The request is well formed; it is the world that disagrees. The distinction lets the frontend show "this product is no longer available" instead of a field error under the quantity box, and it keeps the business conflict visible in the logs.

This table is a summary. The approved catalogue in `docs/api/api-error-handling.md` holds all 48 codes with their status, their meaning and the operations that raise them, and it is the register of record: a code that is not in that table is not part of the API.

**What an error never contains.** A stack trace, a SQL fragment, a table or column name, a Python exception message, or another customer's data. `DEBUG` is off in production, and the exception handler logs the detail on the server while returning the generic shape above.

## 7. Validation

Validation happens at three levels, and each level has a different job.

| Level | What it validates | Example |
| --- | --- | --- |
| Serializer | Shape, type, required fields, allowed values, simple cross-field rules inside the payload | `customer_type` is `BUSINESS`, so `company_name` is required |
| Service | Rules that need other rows, other tables or the current state | The product is active; the address belongs to this customer; the order is still `PENDING_REVIEW` |
| Database | What a constraint can prove | SKU uniqueness, `quantity_reserved <= quantity_on_hand`, the status value list, one invoice per order |

The frontend may repeat the first level for a better experience. It never substitutes for the other two.

## 8. Pagination, filtering and search

| Concern | Storefront and customer documents | Administrative screens |
| --- | --- | --- |
| Pagination | Cursor pagination on the indexed sort column (`id` for the catalog, `(placed_at, id)` for orders) | Page-number pagination |
| Page size | 20 by default, 100 maximum | 20 by default, 100 maximum |
| Why the difference | Cursor pagination keeps page 200 as fast as page 1, which matters on a public catalog | Administrators page through a few hundred rows at most, and a page number is easier to reason about |

**Filtering.** Only whitelisted query parameters, documented per endpoint. There is no generic field filtering, because a generic filter is an invitation to scan a table. Examples: `?category=<id>`, `?is_active=true`, `?status=PENDING_REVIEW`, `?placed_after=2026-12-01`, `?low_stock=true`.

**Ordering.** A whitelisted `?ordering=` parameter on list endpoints that need it, limited to columns that carry an index. An unknown value is a 400.

**Search.** `?search=` on the catalog only, minimum three characters, matched against the name and description of the translation row for the requested language, using the trigram indexes defined in `database-schema.md` section 5.3. A shorter term is rejected with 400 rather than silently scanning.

**Counts.** The storefront does not receive an exact `count` on catalog requests, because a filtered count is the most expensive query on the page. Cursor pagination returns `next` only. Administrative lists do return a count.

## 9. Preliminary endpoint map

Legend: **Auth** says whether a session is required. **Actor** names who may call it. Paths are relative to `/api/v1/`.

### 9.1 Authentication and tokens

The mechanism is approved hybrid JWT, described in `authentication-authorization.md`. These are the endpoints it needs.

| Method | Path | Purpose | Actor | Auth | Request and response responsibility |
| --- | --- | --- | --- | --- | --- |
| POST | `auth/register/` | Create a customer account | Guest | No | Body: email, password, first and last name, phone, customer_type, company fields for `BUSINESS`, preferred language. Creates account, profile and cart in one transaction, then signs the customer in. 201 with the access token in the body and the refresh cookie set. Origin and header checks apply. |
| POST | `auth/login/` | Sign in | Guest | No | Body: email, password. 200 with the access token and the account summary; the refresh token is set as a `Secure` `HttpOnly` cookie with `Path=/api/v1/auth/` and never appears in the body. 401 on bad credentials, without saying which field was wrong. Origin and header checks apply. |
| POST | `auth/refresh/` | Rotate the refresh token and issue a new access token | Any with a refresh cookie | Cookie | No body. 200 with a new access token and a new refresh cookie, and `idle_expires_at` moves one day forward. 401 with `REFRESH_INVALID` if the token is unknown, expired, revoked or replayed, or if the session's idle or absolute deadline has passed, or if the account is not `ACTIVE`. A replay revokes that session only. Origin and header checks apply, and the endpoint is `POST` only. |
| POST | `auth/logout/` | Sign out of this device | Any with a refresh cookie | Cookie | No body. 204. The session and its tokens are revoked with `LOGOUT`, and the cookie is cleared. Other devices stay signed in. Origin and header checks apply. |
| POST | `auth/logout-all/` | Sign out of every device | Any signed-in | Bearer | No body. 204. Every live session of the account is revoked with `LOGOUT_ALL`, and `token_version` is raised so every access token stops working. |
| GET | `auth/sessions/` | The devices signed in to this account | Any signed-in | Bearer | 200 list: id, device label, start time, last use, address, and whether it is the current session. The current session is marked so the interface can say "this device". |
| DELETE | `auth/sessions/{id}/` | End one device | Owner of the session | Bearer | 204. Revokes that session with `SESSION_REVOKED`. 404 for a session belonging to another account. |
| POST | `auth/password/reset/` | Request a reset link | Anyone | No | Body: email. 202 always, whether or not the address matches an account, so the endpoint cannot be used to enumerate customers. Writes one `account_token` with the `PASSWORD_RESET` purpose, valid for 15 minutes (`AQ-16`), and emails it. Rate limited per address and per IP. |
| POST | `auth/password/reset/confirm/` | Set a new password from a reset link | Anyone with a token | No | Body: token, new password. 204. The token is consumed conditionally inside the transaction, the password is set, every session is revoked with `PASSWORD_RESET` and `token_version` is raised. 400 with `TOKEN_INVALID` for an unknown, consumed, expired or wrong-purpose token. |
| POST | `auth/email/change/` | Request a change of the login address | Any signed-in | Bearer | Body: new email, current password. 202. Writes one `account_token` with the `EMAIL_CHANGE` purpose, the new address in `payload`, valid for 15 minutes (`AQ-16`), and emails the link to the new address. The address is not changed yet. |
| POST | `auth/email/change/confirm/` | Confirm the new login address | Anyone with a token | No | Body: token only. 204. The address is taken from the token row, never from the body, then every session is revoked with `EMAIL_CHANGED` and `token_version` is raised. 400 with `TOKEN_INVALID` for an unknown, consumed, expired or wrong-purpose token. |
| GET | `auth/me/` | Current identity, role, state and language | Any signed-in | Bearer | 200 with id, email, name, `role`, `status`, `is_superuser`, `must_change_password`, customer_type and preferred language, read from the row on every call rather than from the token (`API-012`). The frontend calls it after a refresh on page load, because the access token lives in memory and does not survive a reload, and it routes an administrator whose `must_change_password` is true to the change screen. This endpoint is one of the four the password gate exempts. |
| POST | `auth/password/change/` | Change own password | Any signed-in | Bearer | Body: current password, new password. 204. Every session of the account is revoked and the token version is raised, so every existing access token stops working. The device that made the change signs in again. |
| POST | `auth/reactivate/` | Restore a closed account, in two calls | Former customer | No | Body: email, password, and `confirm`. With `confirm: false` the password is verified, a `SUSPENDED` account or one an administrator closed answers `403 REACTIVATION_NOT_PERMITTED`, a `REACTIVATION` purpose `account_token` is written and emailed, and no state changes: 200 with the account preview. With `confirm: true` the body also carries the token; the token is consumed, the account becomes `ACTIVE`, `token_version` is raised, the change is audited as `ACCOUNT_REACTIVATED_BY_CUSTOMER`, and no session is issued, so the customer signs in afterwards. A wrong password is a generic 401 `INVALID_CREDENTIALS`; a missing, expired, consumed or wrong-purpose token is 400 `TOKEN_INVALID`. Rate limited per address and per IP. |
| POST | `auth/admin/{id}/password-reset/` | Trigger a reset for an administrator | Super Admin | Bearer | No body. 202. Writes an `account_token` with `requested_by_id` set to the caller and emails the link to the address on the account. The administrator never sees or chooses the password, and the action is audited as `PASSWORD_RESET_BY_ADMIN`. |

**The password-change gate.** Every authenticated operation answers `403 PASSWORD_CHANGE_REQUIRED` while the account's `must_change_password` is true, except the four the contract exempts: `API-004` (sign out of this device), `API-009` (set a new password from a reset link), `API-012` (`auth/me/`) and `API-013` (change own password). The gate is one DRF permission class, `PasswordChangeRequired`, listed in `DEFAULT_PERMISSION_CLASSES` after `IsAuthenticated`, so no view can forget it and a new endpoint is covered the day it is written. The four exemptions are declared on those four views and nowhere else. It is a permission class rather than middleware because it needs the authenticated user and the resolved view, and rather than an authentication class because it is an authorization rule, not a way of establishing identity (AD-39).

### 9.2 Profile and addresses

| Method | Path | Purpose | Actor | Auth | Request and response responsibility |
| --- | --- | --- | --- | --- | --- |
| GET, PATCH | `me/` | Read or update own profile | Customer | Yes | PATCH accepts names, phone, company fields and preferred language. It accepts no role, staff or superuser field. |
| GET, POST | `me/addresses/` | List or add addresses | Customer | Yes | 200 list, 201 created. The first address becomes the default. |
| GET, PATCH, DELETE | `me/addresses/{id}/` | Read, edit or delete one address | Customer owner | Yes | 404 for another customer's address. Deleting a default promotes another address or leaves none. |
| POST | `me/business-application/` | Submit or resubmit a business application | Customer | Yes | Body: company name, tax registration number, commercial register number, contact person name and at least one of phone or email. Sets `customer_type = BUSINESS` and `approval_status = PENDING_REVIEW`, or returns a `REJECTED` application to `PENDING_REVIEW` and clears the reviewer fields. 409 if the profile is already `APPROVED`. |
| GET | `me/business-application/` | Read own approval state | Customer | Yes | 200 with `approval_status`, `reviewed_at` and, when rejected, `rejection_reason`. It does not return the reviewer's identity. |
| POST | `me/close/` | Close own account | Customer | Yes | Body: current password. 204. Refused with `409 OBLIGATIONS_PENDING` while a `PENDING_REVIEW` order or an unpaid invoice exists, naming the document; the endpoint never cancels an order on its own. On success `status = DEACTIVATED`, every session is revoked with `ACCOUNT_DEACTIVATED`, `token_version` is raised and the closure is audited. A customer closed this way returns only through `auth/reactivate/`. |

### 9.3 Catalog

| Method | Path | Purpose | Actor | Auth | Request and response responsibility |
| --- | --- | --- | --- | --- | --- |
| GET | `languages/` | Supported languages | Anyone | No | code, name, is_default. Small and cacheable. |
| GET | `categories/` | Category list | Anyone | No | id, translated name and description, active flag. |
| GET | `categories/{id}/` | Category detail | Anyone | No | One category with its translated text. |
| GET | `products/` | Catalog list with filter, search and cursor page | Anyone | No | Guest: no price, no stock. Customer: price, currency, available quantity. Filters: category, search, is_active. |
| GET | `products/{sku}/` | Product detail | Anyone | No | Same field rules by role, plus images, translations and the category. |
| POST | `products/` | Create a product | Admin | Yes | Body: SKU, category, price, currency, active flag, nested translations. Opens the stock position in the same transaction. |
| PATCH | `products/{sku}/` | Update catalog fields and translations | Admin | Yes | Price changes affect future documents only. Past lines keep their snapshot. |
| POST | `products/{sku}/images/` | Upload an image | Admin | Yes | Multipart. Validates the real image type and the size limit, then stores it under a generated name. |
| PATCH | `products/{sku}/images/{id}/` | Set primary or change order | Admin | Yes | One primary image per product. |
| DELETE | `products/{sku}/images/{id}/` | Remove an image | Admin | Yes | Removes the file and the row. |
| POST | `categories/` | Create a category | Admin | Yes | Nested translations in the same request. |
| PATCH | `categories/{id}/` | Update or deactivate a category | Admin | Yes | A category with active products cannot be deactivated. |

### 9.4 Inventory

| Method | Path | Purpose | Actor | Auth | Request and response responsibility |
| --- | --- | --- | --- | --- | --- |
| GET | `inventory/` | Stock list with available quantity | Admin | Yes | Filters: low_stock, category, search. Available quantity is computed, never stored. |
| GET | `inventory/{sku}/` | One stock position | Admin | Yes | On hand, reserved, available, and the last movements. |
| POST | `inventory/{sku}/adjustments/` | Manual stock correction | Admin | Yes | Body: quantity delta and a reason. Writes an `ADMIN_ADJUSTMENT` movement and refuses a result below zero. |
| GET | `inventory/movements/` | Stock ledger | Admin | Yes | Filters: product, order, movement type, date range. Read only: the ledger is never edited. |

### 9.5 Cart

| Method | Path | Purpose | Actor | Auth | Request and response responsibility |
| --- | --- | --- | --- | --- | --- |
| GET | `cart/` | Current cart | Customer | Yes | Lines with SKU, name, current unit price, quantity and a computed line total for display only. |
| POST | `cart/items/` | Add a product, or raise its quantity | Customer | Yes | Body: sku, quantity. Refuses an inactive product and a non-positive quantity. 201 with the updated cart. |
| PATCH | `cart/items/{id}/` | Set a quantity | Customer | Yes | Body: quantity. 404 for a line in another customer's cart. |
| DELETE | `cart/items/{id}/` | Remove a line | Customer | Yes | 204 with the updated cart summary in the header count, or 200 with the cart. One of the two, fixed during implementation. |
| POST | `cart/merge/` | Merge the browser guest cart into the stored cart | Customer | Yes | Body: a list of SKU and quantity pairs only; a price or a stock figure in the body is rejected as an unknown field. One transaction: locks the cart and its lines, re-reads every product, drops an inactive or unavailable line and reports it by SKU, sums a duplicate, caps every quantity at the available quantity, and prices every line at the current catalog price. 200 with the merged cart. Called once at sign in and after registration. |

### 9.6 Orders

| Method | Path | Purpose | Actor | Auth | Request and response responsibility |
| --- | --- | --- | --- | --- | --- |
| POST | `orders/` | Place an order from the cart | Customer | Yes | Body: address id or delivery fields, optional customer note. Reserves stock, snapshots lines and prices, clears the cart. 201 with the order and its totals. 409 `INSUFFICIENT_STOCK` or `CART_EMPTY`. |
| GET | `orders/` | Order list | Customer (own), Admin (all) | Yes | Customer sees own orders, cursor paged. Admin sees every order and may filter by status. |
| GET | `orders/{order_number}/` | Order detail with lines and status | Owner or Admin | Yes | Includes the snapshotted amounts, the delivery address copy, the invoice number once issued, and the payment status. |
| POST | `orders/{order_number}/confirm/` | Confirm a pending order | Admin | Yes | Deducts stock once, consumes the reservation, issues the invoice, sets `CONFIRMED`. 200 with the order and the invoice summary. 409 `ORDER_STATE_CONFLICT` or `RESERVATION_EXPIRED`. |
| POST | `orders/{order_number}/reject/` | Reject a pending order | Admin | Yes | Body: reason. Releases the reservation, sets `REJECTED`. |
| POST | `orders/{order_number}/cancel/` | Cancel an order | Owner while `PENDING_REVIEW`, Admin in any cancellable state | Yes | Body: reason. Releases or restores stock, refunds a completed payment, voids the invoice, in one transaction. |
| POST | `orders/{order_number}/deliver/` | Mark an order delivered | Admin | Yes | Only from `CONFIRMED`. Sets `DELIVERED`. A delivered order can no longer be cancelled. |

### 9.7 Quotations

| Method | Path | Purpose | Actor | Auth | Request and response responsibility |
| --- | --- | --- | --- | --- | --- |
| POST | `quotations/` | Submit an RFQ | Customer | Yes | Body: lines of sku and requested quantity, optional note. 201 with `SUBMITTED`. Touches no stock. |
| GET | `quotations/` | RFQ list | Customer (own), Admin (all) | Yes | Admin may filter by status. |
| GET | `quotations/{quotation_number}/` | RFQ detail with lines | Owner or Admin | Yes | Requested quantity and, once quoted, the quoted price and line total. |
| POST | `quotations/{quotation_number}/respond/` | Quote an RFQ | Admin | Yes | Body: per-line quoted unit price, validity date, admin note. Computes totals from the configured VAT rate. Sets `QUOTED`. |
| POST | `quotations/{quotation_number}/convert/` | Turn a quote into an order | Owner | Yes | Creates the order at the quoted prices, reserves stock, sets `CONVERTED`. 201 with the order. 409 `QUOTATION_EXPIRED` or `ORDER_STATE_CONFLICT`. |
| POST | `quotations/{quotation_number}/cancel/` | Withdraw an RFQ | Owner | Yes | Allowed from `SUBMITTED`, `UNDER_REVIEW` or `QUOTED`. Sets `CANCELLED`. |
| POST | `quotations/{quotation_number}/reject/` | Decline an RFQ | Admin | Yes | Body: reason. Sets `REJECTED`. |

### 9.8 Invoices and payments

| Method | Path | Purpose | Actor | Auth | Request and response responsibility |
| --- | --- | --- | --- | --- | --- |
| GET | `invoices/` | Invoice list | Customer (own), Admin (all) | Yes | Document number, date, total, status. |
| GET | `invoices/{invoice_number}/` | Invoice detail with lines | Owner or Admin | Yes | The snapshotted amounts, the billed party details and the seller details, exactly as issued. |
| GET | `invoices/{invoice_number}/pdf/` | Download or print the invoice | Owner or Admin | Yes | `application/pdf`, rendered from the stored rows after the transaction that issued it. A voided invoice renders with the void marking. |
| GET | `orders/{order_number}/payments/` | Payment attempts for an order | Owner or Admin | Yes | Method, amount, status, timestamps. |
| POST | `orders/{order_number}/payments/` | Record a simulated payment | Customer (`SIMULATED_CARD`), Admin (`CASH_ON_DELIVERY`, `BANK_TRANSFER`) | Yes | Body: method, amount defaulting to the order total. Allowed only against a `CONFIRMED` or `DELIVERED` order, which is the order that already has an invoice: `PENDING_REVIEW` and `CANCELLED` answer `409 ORDER_STATE_CONFLICT`, and a second successful payment on the same order answers `409 PAYMENT_ALREADY_RECORDED` (`AQ-01`, `API-065`). Records the attempt, simulates the outcome and rolls up `payment_status`. 201 with the payment. No card data is accepted, and any card-like field is rejected. |
| GET | `payments/{payment_id}/refunds/` | Refunds recorded against one payment | Owner or Admin | Yes | Refund number, amount, status, reason, requester and processor, newest first. The customer sees the reason and the amount; the internal note is omitted from a customer response. |
| POST | `payments/{payment_id}/refunds/` | Request a refund | Admin | Yes | Body: amount, reason, internal note, idempotency key. Full or partial, several per payment, never above the remaining balance. 201 with a `PENDING` refund; 409 with `REFUND_EXCEEDS_BALANCE` naming the remaining figure; 409 with `PAYMENT_NOT_REFUNDABLE` if the payment is not completed; a repeat with the same key returns the original refund with 200. |
| POST | `refunds/{refund_number}/process/` | Complete, fail or reject a refund | Admin | Yes | Body: outcome (`COMPLETE`, `FAIL`, `REJECT`) and a failure reason where required. Only `COMPLETE` increments `payment.refunded_amount` and moves the payment and order statuses. 200 with the refund and the recomputed payment status. |

### 9.9 Administration

| Method | Path | Purpose | Actor | Auth | Request and response responsibility |
| --- | --- | --- | --- | --- | --- |
| GET | `admin/dashboard/summary/` | Counts for the dashboard | Admin | Yes | Pending orders, pending RFQs, low-stock products, unpaid confirmed orders, revenue totals for the current month. Computed by query, never stored. |
| GET | `customers/` | Customer list and search | Admin | Yes | Account and profile summary, customer type, active flag, order count. |
| GET | `customers/{id}/` | Customer detail | Admin | Yes | Profile, company fields, addresses count, recent orders and RFQs. |
| PATCH | `customers/{id}/` | Change a customer's account state | Admin for suspension and deactivation, Super Admin for reactivation | Yes | Body: `status`, one of `ACTIVE`, `SUSPENDED` or `DEACTIVATED`, with a reason. Suspension and deactivation need `customers.deactivate`. Reactivation is Super Admin only and only from `SUSPENDED`; a customer who closed their own account returns through `auth/reactivate/` and nowhere else (`API-072`, `permission-matrix.md` section 5.2, A-17). Every live session of the account is revoked and `token_version` is raised, and the change is audited with the previous and new state. There is no delete. |
| GET | `admin/business-applications/` | The business review queue | Admin | Yes | Pending applications, oldest submission first, with the company fields and the customer. Filterable by approval state. |
| POST | `admin/business-applications/{id}/approve/` | Approve a business application | Admin | Yes | 200. Sets `APPROVED` with `reviewed_by_id` and `reviewed_at`. Audited with the previous and new state. |
| POST | `admin/business-applications/{id}/reject/` | Reject a business application | Admin | Yes | Body: reason, required. Sets `REJECTED` with the reviewer, the time and the reason. A rejected registration keeps the business profile; a rejected upgrade returns the profile to `INDIVIDUAL` and clears the company fields. |
| GET, PUT | `admin/accounts/{id}/permissions/` | Read or replace an administrator's permissions | Super Admin | Yes | GET returns the baseline, the `ALLOW` rows and the `DENY` rows with the effective set resolved. PUT replaces the rows for the named capabilities; every change is audited, and a code outside the catalogue or a grant naming its own holder is refused with 400. |
| GET | `admin/audit-log/` | Read the audit trail | Admin holding `audit.read` | Yes | Cursor paged. Filters: actor, action, target type, target id, outcome, date range. A range wider than 90 days answers `400 AUDIT_RANGE_TOO_LARGE`. Read-only: there is no endpoint that writes, updates or deletes a row, and every read is itself audited as `AUDIT_LOG_READ`. |
| GET, POST | `admin/accounts/` | List or create administrator accounts | Super Admin | Yes | Creating an account writes `role = ADMIN` and `is_staff = true`. This is the only endpoint in the system that may do so. |
| PATCH | `admin/accounts/{id}/` | Suspend or reinstate an administrator | Super Admin | Yes | Body: `status`, `SUSPENDED` or `ACTIVE`. Suspending the caller's own account answers `409 SELF_TARGET_FORBIDDEN`, and suspending the last active Super Admin answers `409 LAST_SUPER_ADMIN`. Suspension revokes every session of the target with `ADMIN_REVOKED` and raises its `token_version`; reinstatement restores the account and its permission rows, never its sessions. Audited as `ADMIN_STATUS_CHANGED` (`API-078`). |
| GET, PATCH | `admin/settings/` | Read or update store settings | Admin | Yes | VAT rate, shipping fee, currency, default language, reservation window, seller details. Changes affect new documents only. |
| GET | `health/` | Liveness check | Anyone | No | 200 with a minimal body. Used by the deployment, not by the frontend. |

**Count.** 84 operations across nine modules, in 77 rows of which 71 carry one method, five carry two and one carries three. This is the whole approved contract, including the four operations the contract added to the original map: `auth/reactivate/`, `me/close/`, `cart/merge/` and `PATCH admin/accounts/{id}/`. `docs/api/api-contract-specification.md` section 4 is the register of record. Every operation maps to a module in `backend-modules.md` section 8 and to tables in `ERD-architecture-mapping.md`. Nothing in the map invents a feature that the requirements baseline does not contain.

## 10. Idempotency and duplicate requests

| Operation | Risk | Guard |
| --- | --- | --- |
| Place an order | A double click, or a retried request, creates two orders | The checkout transaction locks the cart and clears it on success. A second request finds an empty cart and fails with `CART_EMPTY`. The button is also disabled while the request is in flight, which is a convenience, not the guard. |
| Confirm an order | Two administrators confirm at once, or one retries | The service locks the order, refuses any status but `PENDING_REVIEW`, refuses a set `stock_committed_at`, and the partial unique index on the confirmation movement rejects a second deduction at the database. |
| Cancel, reject, deliver | A repeated request repeats the side effect | Each transition is guarded by the current status and by the ledger's partial unique indexes. A second attempt is a 409, not a second stock change. |
| Record a payment | A retry records two payments | Allowed by design: a payment attempt is a row, and an order may have several. The order's `payment_status` becomes `PAID` only when a completed payment covers the total. |
| Convert a quotation | Two conversions create two orders | The unique index on `sales_order.quotation_id` rejects the second at the database. |
| Refresh a token | Two clients refresh with the same token, or a request is retried | The rotation transaction marks the presented row `ROTATED`, and the second attempt is treated as a reuse, which ends the session. The client keeps one refresh in flight and queues the rest. |
| Request a refund | A retry, or a double click in the dashboard, creates two refunds | The client sends an idempotency key, `uq_refund_idempotency` rejects a duplicate key for the same payment, and the remaining balance is read under a row lock on the payment. |

## 11. Throttling and abuse limits

Recommended, and cheap because DRF ships the classes:

| Scope | Limit | Why |
| --- | --- | --- |
| Anonymous requests | 60 per minute per IP | Protects the catalog from a script and from a runaway client loop |
| Authenticated customer | 240 per minute per user | Normal browsing is far below this |
| Sign in | 5 per minute per IP and per email, then a growing lockout | The cheapest defence against password guessing |
| Registration | 3 per hour per IP | Bulk account creation |
| Refresh | 30 per minute per account | A refresh loop is a bug, and a replayed token is an attack |
| Payment creation | 10 per minute per user | A simulated payment has no cost, but a loop should still be visible |
| Refund creation | 20 per hour per administrator | A refund is a money operation, and a runaway loop is expensive |
| Password reset request | 3 per hour per address, 10 per hour per IP | Each request writes a token and sends a message; a loop is both an abuse and a cost |
| Self-reactivation | 5 per hour per address, 10 per hour per IP | The endpoint verifies a password without a session, so it is guessed at like sign in |

Limits are configuration, not code, and they are tuned from logs rather than guessed twice.

**Where the counters live.** DRF's throttling classes count in the cache the project configures. That cache is Django's database cache, so every counter is a row in a table inside the same PostgreSQL database, shared by every application process, and no cache server, broker or second service is added. This keeps the approved decision that the deployment runs one Django process group and one database (AD-23) while still counting across processes. The cache table is Django infrastructure created by `manage.py createcachetable`, not a business table: it is not part of the approved 27-table schema, no module reads it, and nothing in a document or a workflow depends on its contents (AD-40).

## 12. Frontend architecture

The React application is the only consumer of this API. It is one build with two route trees.

**Why one build.** The storefront and the dashboard share the API client, the error handling, the localization layer and the design system. Two builds would duplicate all four and double the deployment. The admin bundle is lazy-loaded, so a storefront visitor never downloads the dashboard code.

### 12.1 Structure

```text
frontend/
├── public/
├── src/
│   ├── main.jsx
│   ├── app/
│   │   ├── App.jsx                 # providers and router
│   │   ├── routes.jsx              # storefront routes, admin routes (lazy)
│   │   └── providers.jsx           # auth, locale, cart summary
│   ├── api/
│   │   ├── client.js               # the single Axios instance
│   │   ├── auth.js  products.js  cart.js  orders.js
│   │   ├── quotations.js  invoices.js  payments.js  admin.js
│   ├── features/
│   │   ├── catalog/  product/  cart/  checkout/  orders/
│   │   ├── quotations/  invoices/
│   │   ├── auth/                   # sign in, register, reset, reactivate
│   │   ├── account/                # profile, addresses, security, business
│   │   └── admin/
│   │       ├── dashboard/  products/  inventory/  orders/
│   │       ├── quotations/  invoices/  customers/  settings/
│   │       └── accounts/  applications/  audit/  refunds/
│   ├── components/
│   │   ├── layout/  ui/  forms/  feedback/
│   ├── context/                    # AuthContext, LocaleContext, CartContext
│   ├── hooks/                      # useRequest, usePagination, useDebounce
│   ├── i18n/                       # en.json, ar.json, index.js
│   ├── utils/                      # money, dates, errors
│   └── styles/                     # app.css, bootstrap RTL overrides
└── vite.config.js                  # development proxy to the Django server
```

**The rule that keeps it small.** A feature folder owns its pages, its components and its calls. Shared components hold no business knowledge. If two features need the same logic, it moves to `hooks/` or `utils/`, never into a component that both import.

### 12.2 Routing

| Area | Routes |
| --- | --- |
| Storefront | `/`, `/products`, `/products/:sku`, `/categories/:id`, `/cart`, `/checkout`, `/orders`, `/orders/:orderNumber`, `/quotations`, `/quotations/:quotationNumber`, `/invoices`, `/invoices/:invoiceNumber`, `/account`, `/account/addresses`, `/account/security`, `/account/business`, `/account/close`, `/signin`, `/register`, `/forgot-password`, `/reset-password/:token`, `/reactivate` |
| Dashboard | `/admin`, `/admin/products`, `/admin/products/:sku`, `/admin/inventory`, `/admin/orders`, `/admin/orders/:orderNumber`, `/admin/quotations`, `/admin/quotations/:quotationNumber`, `/admin/invoices`, `/admin/customers`, `/admin/customers/:id`, `/admin/refunds`, `/admin/applications`, `/admin/accounts`, `/admin/accounts/:id`, `/admin/audit-log`, `/admin/settings` |

**Every approved operation has a screen.** The routes above are the whole surface the API needs: `/forgot-password` and `/reset-password/:token` exercise the reset pair, `/account/security` holds the password change, the email change, the session list and the sign-out-everywhere action, `/account/close` holds the closure, `/reactivate` holds the two calls of the reactivation, `/account/business` holds the application and its status, and on the dashboard `/admin/accounts` and `/admin/accounts/:id` hold administrator creation, status and permissions, `/admin/applications` holds the business review queue, `/admin/audit-log` holds the trail, `/admin/refunds` holds the refund queue and `/admin/customers/:id` holds the customer state change. A screen that calls no endpoint, or an endpoint no screen reaches, is a defect in review.

**Route protection is a convenience.** A `RequireRole` wrapper reads the session context and redirects a signed-out visitor to sign in, or a customer away from `/admin`. It exists so the user does not see a broken screen. It is not security: every one of those screens calls an endpoint that enforces the same rule, and the API is what refuses.

### 12.3 State management

| Kind of state | Where it lives | Why |
| --- | --- | --- |
| Session and role | `AuthContext`, filled once from `auth/me/` | Needed by the header, the route guards and every page. `must_change_password` comes from the same call and sends a new administrator to the change screen |
| Language and direction | `LocaleContext`, persisted in local storage and, for a signed-in customer, in the profile | Drives `dir`, the stylesheet and the `Accept-Language` header |
| Cart summary count | `CartContext`, refreshed after a cart change | Shown in the header on every page |
| Page data | Local state inside the page, fetched by a hook | One page's data is not another page's concern |
| Form state | Local state in the form component | A form is not global |

**No state library in v1.0.** Redux or a similar store would add a second place where the same value lives, and this application has exactly three global values. If the team later finds itself passing props through four levels, or duplicating fetch logic across ten screens, a server-state library (React Query) is the right next step, because the problem it solves is caching and refetching, not global state. That decision is recorded as O7 in `architecture-overview.md`, accepted as AD-21, and the library is not needed now.

### 12.4 Localization and direction

1. **Interface strings** live in `i18n/en.json` and `i18n/ar.json`. A missing key falls back to English and logs a warning in development, so an untranslated string is visible before review.
2. **Catalog text** comes from the API in the requested language, with the fallback applied on the server. The frontend never holds two versions of a product name.
3. **Direction.** `LocaleContext` sets `document.documentElement.lang` and `dir`. Arabic sets `dir="rtl"` and loads the right-to-left Bootstrap stylesheet; English sets `dir="ltr"`. Layout uses logical properties (`margin-inline-start`, not `margin-left`) so one stylesheet serves both.
4. **Formatting.** Amounts use `Intl.NumberFormat` with the Egyptian pound and the active locale, on the string decimals the API returns. Dates use `Intl.DateTimeFormat` in Africa/Cairo, converted from the UTC timestamps the API returns.
5. **Enumeration values.** Statuses and methods arrive as codes (`PENDING_REVIEW`) and are translated in the frontend dictionary, which is the same decision recorded in the database localization section.
6. **The choice persists.** A guest's choice lives in local storage. A signed-in customer's choice is also written to `customer_profile.preferred_language_code`, so it follows them to another device.

### 12.5 Axios expectations

**One instance, one place for HTTP.**

| Concern | Rule |
| --- | --- |
| Base URL | `/api/v1`. A relative URL, so the same build works in development behind the proxy and in production behind the reverse proxy. No environment-specific host in the code. |
| Credentials | `withCredentials: true`, so the refresh cookie travels on `auth/refresh/` and `auth/logout/`. The access token never travels as a cookie. |
| Access token | A request interceptor attaches `Authorization: Bearer <token>` from an in-memory store. Nothing is written to `localStorage` or `sessionStorage`, and no token is ever placed in a cookie by script. |
| Cookie endpoints | The interceptor adds `X-Requested-With: XMLHttpRequest` to `auth/refresh/`, `auth/logout/`, `auth/login/` and `auth/register/`. That header, together with the origin check on the server, is the CSRF defence for the endpoints that carry a cookie. |
| Refresh queue | On a 401 with `TOKEN_EXPIRED`, one refresh runs and the requests that arrive meanwhile wait in a queue, then replay. A second concurrent refresh is impossible by construction, which is what keeps rotation and reuse detection from firing on ordinary traffic. |
| Language | A request interceptor sets `Accept-Language` from `LocaleContext`. |
| Timeout | 15 seconds by default, 30 seconds for checkout and conversion, which lock rows. |
| Cancellation | A page that fires a search or changes filter cancels the previous request with an `AbortController`, so a slow early response cannot overwrite a fast later one. |
| Response handling | The interceptor unwraps the body and returns data. On 401 with `TOKEN_EXPIRED` it refreshes once and replays. On 401 from the refresh itself, with `REFRESH_INVALID`, it clears the auth context and sends the user to sign in. The start-up probe is `auth/refresh/` followed by `auth/me/`, and it is allowed to answer "nobody". On 403 it shows a permission message. On 409 it surfaces the business conflict with its `code`. On a network error or a timeout it shows one generic retry message. |
| Errors | Every failure reaches the component as one object: `{ status, code, message, details }`. Components never parse a raw DRF error body. |
| Loading | A small `useRequest` hook exposes `loading`, `error` and `data`, per call. There is no global spinner, because a global spinner hides which request is slow. |
| Retries | No automatic retry on `POST`, because a retry can duplicate a state change. A `GET` may be retried once by the user action that owns it. The one exception is the single replay that follows a successful refresh. |
| Uploads | Product images use `multipart/form-data` with a progress callback, and the same error normalization. |
| No business logic | The client never recomputes a total, never decides whether an order may be confirmed, and never filters a document it received. It displays what the server returned. |

### 12.6 What the frontend must never do

1. Send a price, a total, a status, a role or a customer identifier on a create or update request.
2. Treat a hidden button or a guarded route as a permission.
3. Cache a document's amounts and re-post them. The server recomputes.
4. Show a stock quantity to a guest, even if one arrives from an older response. A guest sees `availability` and nothing else about stock.
5. Build a URL by string concatenation outside `api/`.
6. Swallow an error and render an empty list, which hides a failure as "no data".
7. Store the access token in `localStorage`, `sessionStorage` or a readable cookie, or keep a refresh token in JavaScript at all.

**Package status: Approved by the project owner on 10 December 2026.**
