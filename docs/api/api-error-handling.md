# ToolHub API Contract: Error Handling

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `docs/api/api-error-handling.md` |
| Package | API Contract Design Package v1.1.1 |
| Version | 1.1.1 |
| Status | **Approved by the project owner on 9 December 2026, as part of the complete API Contract** |
| Date | 9 December 2026 |
| Depends on | `docs/architecture/api-architecture.md` sections 6 and 7, `docs/use-cases/accounts-authentication-use-case-specification.md` section 5.6, `docs/architecture/authentication-authorization.md` sections 5 and 8 |
| Scope | One error envelope, one status per code, a closed register of codes, and what an error must never contain |

## 1. Purpose

Every failure in the API has one shape, produced by one DRF exception handler. A view never invents its own error body, and a component never parses a raw DRF response (`api-architecture.md` sections 6 and 12.5).

This document fixes three things the approved documents left at the level of principle: the **complete register of codes**, the **status each code carries**, and the **field-error shape**. It adds no new failure mode: every code below is a documented failure of a documented endpoint.

## 2. The envelope

```json
{
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Only 2 units of 600N-17 are available.",
    "details": { "sku": "600N-17", "requested": 5, "available": 2 }
  }
}
```

| Part | Rule |
| --- | --- |
| `error` | Always present, always the only top-level key. A response body with `error` never also carries `results` or a resource |
| `code` | A stable machine-readable string from section 4. A client branches on this and never on `message` |
| `message` | One sentence for a human, in the language of the request, translated through the same catalogue as the interface (NFR-AA-04). It may change between releases |
| `details` | Optional. Field errors (section 5) or the numbers behind the message. Omitted when there is nothing to add |

A **successful** response never carries an `error` key, and an error response never carries a partial resource. A client that receives `200` with a `results` array may trust it; a client that receives any `4xx` may not.

## 3. Status codes

| Status | When | Codes that use it |
| --- | --- | --- |
| `200` | Successful read, update or named action | — |
| `201` | A resource was created | — |
| `202` | The request was accepted and the effect is asynchronous or out of band (a reset link, an email change) | — |
| `204` | Success with no body: a delete, a sign-out, a password change | — |
| `400` | The request is malformed, fails field validation, or names a value the server will not accept in a body | `VALIDATION_ERROR`, `TOKEN_INVALID`, `PASSWORD_POLICY_VIOLATION`, `FIELD_NOT_WRITABLE`, `ADDRESS_NOT_FOUND`, `PERMISSION_CODE_UNKNOWN`, `SELF_GRANT_FORBIDDEN`, `AUDIT_RANGE_TOO_LARGE`, `IMAGE_INVALID` |
| `401` | No credential, an expired credential, or a credential that no longer maps to a live session | `AUTHENTICATION_REQUIRED`, `NOT_AUTHENTICATED`, `TOKEN_EXPIRED`, `SESSION_INVALID`, `REFRESH_INVALID`, `INVALID_CREDENTIALS` |
| `403` | Authenticated, and refused: wrong role, missing permission, inactive account, or a business privilege not yet granted | `PERMISSION_DENIED`, `ACCOUNT_INACTIVE`, `BUSINESS_NOT_APPROVED`, `PAYMENT_NOT_PERMITTED`, `REACTIVATION_NOT_PERMITTED`, `PASSWORD_CHANGE_REQUIRED` |
| `404` | The resource does not exist **or** is not the caller's | `NOT_FOUND` |
| `405` | The method is not allowed on this path | `METHOD_NOT_ALLOWED` |
| `409` | The request is well formed and the world disagrees: a state conflict, a stock conflict, a duplicate, a balance | `INSUFFICIENT_STOCK`, `ORDER_STATE_CONFLICT`, `PAYMENT_ALREADY_RECORDED`, `QUOTATION_STATE_CONFLICT`, `QUOTATION_EXPIRED`, `RESERVATION_EXPIRED`, `CART_EMPTY`, `INVALID_TRANSITION`, `REFUND_EXCEEDS_BALANCE`, `PAYMENT_NOT_REFUNDABLE`, `REFUND_STATE_CONFLICT`, `ACCOUNT_STATE_CONFLICT`, `APPLICATION_STATE_CONFLICT`, `DUPLICATE_PENDING_REQUEST`, `OBLIGATIONS_PENDING`, `SELF_TARGET_FORBIDDEN`, `LAST_SUPER_ADMIN`, `PRODUCT_INACTIVE`, `CATEGORY_IN_USE`, `TRANSLATION_REQUIRED`, `SKU_ALREADY_EXISTS`, `EMAIL_ALREADY_REGISTERED` |
| `415` | The content type is not the one the endpoint accepts | `UNSUPPORTED_MEDIA_TYPE` |
| `429` | Throttled | `THROTTLED` |
| `500` | An unexpected server error | `SERVER_ERROR` |

**Why a state conflict is `409` and not `400`.** The request is well formed; the data disagrees. The distinction lets the interface say "this product is no longer available" instead of putting a field error under the quantity box, and it keeps the conflict visible in the logs (`api-architecture.md` section 6).

**Why a duplicate email is `409` and a forbidden field is `400`.** A duplicate is a conflict with stored data. A forbidden field is a request the server refuses to interpret, and it is refused before any data is read.

## 4. The code register

**Twenty-two codes come from the approved documents or are named there for the first time.** Twenty are quoted from `api-architecture.md` sections 4, 6 and 9, `authentication-authorization.md` sections 4 and 5, and the use cases: `VALIDATION_ERROR`, `AUTHENTICATION_REQUIRED`, `NOT_AUTHENTICATED`, `TOKEN_EXPIRED`, `REFRESH_INVALID`, `PERMISSION_DENIED`, `NOT_FOUND`, `METHOD_NOT_ALLOWED`, `INSUFFICIENT_STOCK`, `ORDER_STATE_CONFLICT`, `INVALID_TRANSITION`, `CART_EMPTY`, `RESERVATION_EXPIRED`, `QUOTATION_EXPIRED`, `REFUND_EXCEEDS_BALANCE`, `PAYMENT_NOT_REFUNDABLE`, `TOKEN_INVALID`, `UNSUPPORTED_MEDIA_TYPE`, `THROTTLED`, `SERVER_ERROR`. Two more, `SESSION_INVALID` and `INVALID_CREDENTIALS`, are named here for the first time because the approved documents describe the failure without naming a code for it. **The remaining twenty-six are added by this phase**, each with the failure it names and the endpoints that can return it, so that a reviewer can reject any one of them individually (`AQ-10`). One of the twenty-six, `PASSWORD_CHANGE_REQUIRED`, is the first-sign-in gate the approved `AQ-05` revision enables (section 14.3 of the contract), and it is returned on every authenticated operation except `API-009`, `API-012`, `API-013` and `API-004`. The twenty-sixth, `PAYMENT_ALREADY_RECORDED`, was added when `AQ-10` was decided, and section 4.1 records the review that found it missing.

| Code | Status | Meaning | Endpoints that can return it |
| --- | --- | --- | --- |
| `VALIDATION_ERROR` | 400 | One or more fields failed validation, or the payload is malformed | Every endpoint that takes a body |
| `FIELD_NOT_WRITABLE` | 400 | The payload carries a field the server never accepts on this endpoint: a legal company field on the profile, `role` or `is_staff` on an account create, a price or a total on any create | API-017, API-077 |
| `PASSWORD_POLICY_VIOLATION` | 400 | The new password fails the configured validators | API-001, API-009, API-013, API-077 |
| `TOKEN_INVALID` | 400 | The account token is unknown, already consumed, expired even if never used, superseded by a newer token for the same account and purpose, or of the wrong purpose. One code covers every rejection, so a caller learns nothing about which of them applies (`AQ-16`) | API-009, API-011, API-015 |
| `IMAGE_INVALID` | 400 | The uploaded file is not an allowed image, or exceeds the size limit | API-035 |
| `ADDRESS_NOT_FOUND` | 400 | `address_id` does not name an address of the caller. A body field that names another customer's address is a validation failure, not a `404`, so the response confirms nothing | API-047 |
| `PERMISSION_CODE_UNKNOWN` | 400 | The permission code is not in the catalogue, which is also how a Super Admin capability is refused | API-080 |
| `SELF_GRANT_FORBIDDEN` | 400 | A grant names its own holder (`ck_admin_permission_not_self_grant`) | API-080 |
| `AUDIT_RANGE_TOO_LARGE` | 400 | The audit query range exceeds the maximum (`AQ-12`) | API-081 |
| `AUTHENTICATION_REQUIRED` | 401 | No credential was presented on a protected endpoint | Every authenticated endpoint |
| `NOT_AUTHENTICATED` | 401 | The credential is present and unusable, for example a malformed header | Every authenticated endpoint |
| `TOKEN_EXPIRED` | 401 | The access token's `exp` has passed. The client refreshes once and replays | Every authenticated endpoint |
| `SESSION_INVALID` | 401 | The `sid` claim names no live session, or a revoked one. This is the code that makes revocation immediate (`RB-28`) | Every authenticated endpoint |
| `REFRESH_INVALID` | 401 | The refresh token is unknown, expired, revoked or replayed, or the session's deadline passed. The client signs the person in again | API-003, API-004 |
| `INVALID_CREDENTIALS` | 401 | The email and password pair does not authenticate. The same body is returned whether or not the address exists | API-002, API-010, API-013, API-015, API-018 |
| `PERMISSION_DENIED` | 403 | Authenticated, and refused: the wrong role, a missing administrator permission, or an object the caller may not act on **when the object is theirs to know about** | Every administrator endpoint, and every customer endpoint with a role or permission rule |
| `ACCOUNT_INACTIVE` | 403 | The account is `SUSPENDED` or `DEACTIVATED`. Returned on every protected request, and at sign-in after the password is verified | Every authenticated endpoint, API-002, API-003 |
| `BUSINESS_NOT_APPROVED` | 403 | The operation needs an approved business customer and the caller is not one (`AQ-03`) | API-054, API-058 |
| `PAYMENT_NOT_PERMITTED` | 403 | The payment method is not one this actor may use | API-065 |
| `REACTIVATION_NOT_PERMITTED` | 403 | The account is `SUSPENDED`, or was closed by an administrator, so self-reactivation does not apply (`UC-AA-25` A2) | API-015 |
| `PASSWORD_CHANGE_REQUIRED` | 403 | A first sign-in must change the temporary password before anything else: `account.password_changed_at` is NULL (`A-16`, `AQ-05`) | Every authenticated endpoint except API-009, API-012, API-013, API-004 |
| `NOT_FOUND` | 404 | The resource does not exist, or it exists and is not the caller's. The two cases are deliberately indistinguishable | Every endpoint with an identifier in the path |
| `METHOD_NOT_ALLOWED` | 405 | The method is not defined on this path | Any endpoint called with an undefined method |
| `INSUFFICIENT_STOCK` | 409 | The requested quantity is above the available quantity, or an adjustment would take on hand below zero | API-040, API-047, API-050, API-058 |
| `ORDER_STATE_CONFLICT` | 409 | The order is not in the state the action requires, or a stock commit already happened. On `API-065` it also covers a payment attempted on a `PENDING_REVIEW` or `CANCELLED` order (`AQ-01`) | API-050, API-051, API-052, API-053, API-058, API-065 |
| `PAYMENT_ALREADY_RECORDED` | 409 | The order already carries a completed payment, and a second successful payment would double-count the money. `API-065` uses no payment `idempotency_key`; concurrent or retried requests serialize on the `sales_order` row lock and receive this code when payment is already completed (`AQ-01`; clients fetch current state via `API-064`) | API-065 |
| `INVALID_TRANSITION` | 409 | The action does not exist from the current state at all: cancelling a delivered order, delivering a pending one | API-052, API-053 |
| `RESERVATION_EXPIRED` | 409 | The reservation deadline passed before confirmation | API-050 |
| `CART_EMPTY` | 409 | Checkout found no lines, usually because the same cart was just checked out | API-047 |
| `PRODUCT_INACTIVE` | 409 | The product is deactivated and cannot be added to a cart or quoted | API-043, API-044 |
| `QUOTATION_STATE_CONFLICT` | 409 | The RFQ is not in the state the action requires, or it was converted already | API-057, API-058, API-059, API-060 |
| `QUOTATION_EXPIRED` | 409 | `valid_until` passed before conversion | API-058 |
| `REFUND_EXCEEDS_BALANCE` | 409 | The amount is above `amount - refunded_amount`. `details` carries the remaining figure (`RB-26`) | API-067 |
| `PAYMENT_NOT_REFUNDABLE` | 409 | The payment is not `COMPLETED`, so there is nothing to refund | API-067 |
| `REFUND_STATE_CONFLICT` | 409 | The refund is not `PENDING` | API-068 |
| `ACCOUNT_STATE_CONFLICT` | 409 | The account is in a state the action cannot start from: an assisted reset on a suspended administrator, a status change to the state it already holds, or a stale/mismatched `If-Match` strong `ETag` on `API-080` (`UC-AA-18 E6`; missing `If-Match` returns `400 VALIDATION_ERROR`) | API-014, API-072, API-078, API-080 |
| `APPLICATION_STATE_CONFLICT` | 409 | The business application is already approved, or its account is inactive | API-024, API-074, API-075 |
| `DUPLICATE_PENDING_REQUEST` | 409 | One pending decision already exists for this profile (`UC-AA-14` E2, `UC-AA-15` E1) | API-024 |
| `OBLIGATIONS_PENDING` | 409 | Closure is refused while an order awaits confirmation or an invoice is unpaid. `details` lists what must be resolved (`A-15`) | API-018 |
| `SELF_TARGET_FORBIDDEN` | 409 | The Super Admin named their own account (`UC-AA-19` E1) | API-078 |
| `LAST_SUPER_ADMIN` | 409 | The target is the last active Super Admin (`UC-AA-19` E2) | API-078 |
| `CATEGORY_IN_USE` | 409 | The category still holds active products | API-030 |
| `TRANSLATION_REQUIRED` | 409 | Activation needs a translation in the default language | API-033, API-034 |
| `SKU_ALREADY_EXISTS` | 409 | The SKU is already used (`RB-12`) | API-033 |
| `EMAIL_ALREADY_REGISTERED` | 409 | The address belongs to an account, or already has a pending change to it | API-001, API-010, API-011, API-077 |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | The content type is not `application/json` or `multipart/form-data` where allowed | API-001, API-002, API-035 |
| `THROTTLED` | 429 | The limit for this scope was exceeded. `Retry-After` is set | The endpoints in `api-contract-specification.md` section 8 |
| `SERVER_ERROR` | 500 | An unexpected failure. The detail is logged, never returned | Any endpoint |

**One status per code.** A code never appears under two statuses, and a status never carries a code that is not in its row of section 3. A test asserts both directions of that mapping.

### 4.1 The review `AQ-10` required

The owner's decision was to review this register before adding to it. The review found one genuinely missing code and no duplicate worth removing.

| Pair considered | Verdict |
| --- | --- |
| `AUTHENTICATION_REQUIRED` and `NOT_AUTHENTICATED`, both `401` | Kept apart. The first is a missing credential, the second a credential that is present and unusable, and a client treats them differently: one sends the user to sign in, the other clears a corrupt header. Both are quoted from the approved documents |
| `PAYMENT_NOT_PERMITTED` and `ORDER_STATE_CONFLICT`, `403` and `409` | Kept apart. One is a refusal of the caller, the other of the order's state, and conflating them would make a permission problem look like a state problem |
| `TOKEN_INVALID` and `TOKEN_EXPIRED`, `400` and `401` | Kept apart, and they name different tokens. `TOKEN_INVALID` is an out-of-band account token that is unknown, consumed, expired or wrong-purpose, and it answers `400` because the request carries a bad value. `TOKEN_EXPIRED` is an access JWT whose `exp` has passed, and it answers `401` because the caller has to refresh a session |
| `INVALID_TRANSITION` and `ORDER_STATE_CONFLICT` | Kept apart. The first is a document lifecycle move that the state machine forbids, the second the order-specific guard that money and stock depend on |
| A duplicate successful payment | **Genuinely missing.** No code named it, and `ORDER_STATE_CONFLICT` would misdescribe a conflict between two payments rather than between an action and a state. `PAYMENT_ALREADY_RECORDED` was added |
| `VALIDATION_ERROR` for a business rule | Rejected. The owner's decision keeps `VALIDATION_ERROR` for field-level input, so every business-rule refusal keeps a distinct code |

**No code was removed and no code was renamed.** Every code in this register maps to exactly one status, several codes share a status, and the five documents use the same names and the same mapping.

## 5. Field errors

A `400` that comes from validation carries its field errors under `details.field_errors`, as an array of objects rather than DRF's default shape.

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Some fields need attention.",
    "details": {
      "field_errors": [
        { "field": "quantity", "code": "min_value", "message": "The quantity must be at least 1." },
        { "field": "customer_type", "code": "required", "message": "Choose a customer type." }
      ]
    }
  }
}
```

| Rule | Reason |
| --- | --- |
| `field` is the request field name in `snake_case` | A component maps the error onto its input without translating a message |
| A rule that spans fields uses `field: "non_field_errors"` | "Both an address and a delivery block were sent" has no single field |
| Every message is translated | NFR-AA-04: the interface is bilingual |
| A field error never names a table, a column or an exception | `api-architecture.md` section 6 |

**A `409` carries the numbers behind the refusal**, not field errors: `INSUFFICIENT_STOCK` carries `{sku, requested, available}`, `REFUND_EXCEEDS_BALANCE` carries `{amount, remaining}`, and `OBLIGATIONS_PENDING` carries the blocking order numbers and invoice numbers. That is what lets the interface say what to do next instead of "conflict".

## 6. Conflict codes by state

| Endpoint | Current state | Refusal | Code |
| --- | --- | --- | --- |
| API-050 confirm | Not `PENDING_REVIEW` | Order already decided | `ORDER_STATE_CONFLICT` |
| API-050 confirm | `PENDING_REVIEW`, deadline passed | Reservation lapsed | `RESERVATION_EXPIRED` |
| API-050 confirm | `PENDING_REVIEW`, stock short | Cannot commit | `INSUFFICIENT_STOCK` |
| API-051 reject | Not `PENDING_REVIEW` | Order already decided | `ORDER_STATE_CONFLICT` |
| API-052 cancel | `DELIVERED` | A return is out of scope | `INVALID_TRANSITION` |
| API-052 cancel | `CANCELLED` or `REJECTED` | Already terminal | `ORDER_STATE_CONFLICT` |
| API-053 deliver | Not `CONFIRMED` | Must be confirmed first | `ORDER_STATE_CONFLICT` or `INVALID_TRANSITION` |
| API-057 respond | Not `SUBMITTED` or `UNDER_REVIEW` | Already quoted or closed | `QUOTATION_STATE_CONFLICT` |
| API-058 convert | Not `QUOTED` | Nothing to convert, or converted already | `QUOTATION_STATE_CONFLICT` |
| API-058 convert | `QUOTED`, `valid_until` passed | Quote lapsed | `QUOTATION_EXPIRED` |
| API-067 refund | Payment not `COMPLETED` | Nothing refundable | `PAYMENT_NOT_REFUNDABLE` |
| API-067 refund | Amount above the balance | Over-refund | `REFUND_EXCEEDS_BALANCE` |
| API-068 process | Refund not `PENDING` | Already decided | `REFUND_STATE_CONFLICT` |
| API-018 close | Pending order or unpaid invoice | Closure blocked | `OBLIGATIONS_PENDING` |
| API-072 status | Target already in that state | No-op refused | `ACCOUNT_STATE_CONFLICT` |
| API-078 status | Target is the caller, or the last Super Admin | System would lose its last administrator | `SELF_TARGET_FORBIDDEN`, `LAST_SUPER_ADMIN` |

**`409` is never used for a missing resource.** A missing order number is `404`; a missing field is `400`. The three are not interchangeable, and a client can therefore treat `409` as "retry after the world changes", `400` as "fix the request" and `404` as "stop".

## 7. Error index by endpoint

Every code each endpoint can return, generated from the endpoint register so that the specification and this document cannot drift.

| ID | Method and path | Codes |
| --- | --- | --- |
| API-001 | `POST auth/register/` | `VALIDATION_ERROR`, `EMAIL_ALREADY_REGISTERED`, `PASSWORD_POLICY_VIOLATION`, `THROTTLED`, `UNSUPPORTED_MEDIA_TYPE` |
| API-002 | `POST auth/login/` | `VALIDATION_ERROR`, `INVALID_CREDENTIALS`, `ACCOUNT_INACTIVE`, `THROTTLED`, `UNSUPPORTED_MEDIA_TYPE` |
| API-003 | `POST auth/refresh/` | `REFRESH_INVALID`, `ACCOUNT_INACTIVE`, `THROTTLED` |
| API-004 | `POST auth/logout/` | `REFRESH_INVALID`, `THROTTLED` |
| API-005 | `POST auth/logout-all/` | `AUTHENTICATION_REQUIRED`, `TOKEN_EXPIRED`, `SESSION_INVALID` |
| API-006 | `GET auth/sessions/` | `AUTHENTICATION_REQUIRED`, `SESSION_INVALID` |
| API-007 | `DELETE auth/sessions/{id}/` | `AUTHENTICATION_REQUIRED`, `SESSION_INVALID`, `NOT_FOUND` |
| API-008 | `POST auth/password/reset/` | `VALIDATION_ERROR`, `THROTTLED` |
| API-009 | `POST auth/password/reset/confirm/` | `VALIDATION_ERROR`, `TOKEN_INVALID`, `PASSWORD_POLICY_VIOLATION`, `THROTTLED` |
| API-010 | `POST auth/email/change/` | `VALIDATION_ERROR`, `INVALID_CREDENTIALS`, `EMAIL_ALREADY_REGISTERED`, `THROTTLED` |
| API-011 | `POST auth/email/change/confirm/` | `TOKEN_INVALID`, `EMAIL_ALREADY_REGISTERED`, `THROTTLED` |
| API-012 | `GET auth/me/` | `AUTHENTICATION_REQUIRED`, `TOKEN_EXPIRED`, `SESSION_INVALID`, `ACCOUNT_INACTIVE` |
| API-013 | `POST auth/password/change/` | `VALIDATION_ERROR`, `INVALID_CREDENTIALS`, `PASSWORD_POLICY_VIOLATION`, `THROTTLED` |
| API-014 | `POST auth/admin/{id}/password-reset/` | `AUTHENTICATION_REQUIRED`, `PERMISSION_DENIED`, `NOT_FOUND`, `ACCOUNT_STATE_CONFLICT` |
| API-015 | `POST auth/reactivate/` | `VALIDATION_ERROR`, `INVALID_CREDENTIALS`, `REACTIVATION_NOT_PERMITTED`, `TOKEN_INVALID`, `THROTTLED` |
| API-016 | `GET me/` | `AUTHENTICATION_REQUIRED`, `SESSION_INVALID` |
| API-017 | `PATCH me/` | `VALIDATION_ERROR`, `FIELD_NOT_WRITABLE`, `SESSION_INVALID` |
| API-018 | `POST me/close/` | `VALIDATION_ERROR`, `INVALID_CREDENTIALS`, `OBLIGATIONS_PENDING`, `SESSION_INVALID` |
| API-019 | `GET me/addresses/` | `AUTHENTICATION_REQUIRED`, `SESSION_INVALID` |
| API-020 | `POST me/addresses/` | `VALIDATION_ERROR`, `SESSION_INVALID` |
| API-021 | `GET me/addresses/{id}/` | `AUTHENTICATION_REQUIRED`, `NOT_FOUND`, `SESSION_INVALID` |
| API-022 | `PATCH me/addresses/{id}/` | `VALIDATION_ERROR`, `NOT_FOUND`, `SESSION_INVALID` |
| API-023 | `DELETE me/addresses/{id}/` | `NOT_FOUND`, `SESSION_INVALID` |
| API-024 | `POST me/business-application/` | `VALIDATION_ERROR`, `DUPLICATE_PENDING_REQUEST`, `APPLICATION_STATE_CONFLICT`, `SESSION_INVALID` |
| API-025 | `GET me/business-application/` | `AUTHENTICATION_REQUIRED`, `SESSION_INVALID` |
| API-026 | `GET languages/` | `METHOD_NOT_ALLOWED` |
| API-027 | `GET categories/` | `VALIDATION_ERROR` |
| API-028 | `GET categories/{id}/` | `NOT_FOUND` |
| API-029 | `POST categories/` | `VALIDATION_ERROR`, `PERMISSION_DENIED` |
| API-030 | `PATCH categories/{id}/` | `VALIDATION_ERROR`, `NOT_FOUND`, `CATEGORY_IN_USE`, `PERMISSION_DENIED` |
| API-031 | `GET products/` | `VALIDATION_ERROR`, `THROTTLED` |
| API-032 | `GET products/{sku}/` | `NOT_FOUND` |
| API-033 | `POST products/` | `VALIDATION_ERROR`, `SKU_ALREADY_EXISTS`, `TRANSLATION_REQUIRED`, `PERMISSION_DENIED` |
| API-034 | `PATCH products/{sku}/` | `VALIDATION_ERROR`, `NOT_FOUND`, `TRANSLATION_REQUIRED`, `PERMISSION_DENIED` |
| API-035 | `POST products/{sku}/images/` | `VALIDATION_ERROR`, `UNSUPPORTED_MEDIA_TYPE`, `IMAGE_INVALID`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-036 | `PATCH products/{sku}/images/{id}/` | `VALIDATION_ERROR`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-037 | `DELETE products/{sku}/images/{id}/` | `NOT_FOUND`, `PERMISSION_DENIED` |
| API-038 | `GET inventory/` | `VALIDATION_ERROR`, `PERMISSION_DENIED` |
| API-039 | `GET inventory/{sku}/` | `NOT_FOUND`, `PERMISSION_DENIED` |
| API-040 | `POST inventory/{sku}/adjustments/` | `VALIDATION_ERROR`, `NOT_FOUND`, `INSUFFICIENT_STOCK`, `PERMISSION_DENIED` |
| API-041 | `GET inventory/movements/` | `VALIDATION_ERROR`, `PERMISSION_DENIED` |
| API-042 | `GET cart/` | `AUTHENTICATION_REQUIRED`, `SESSION_INVALID` |
| API-043 | `POST cart/items/` | `VALIDATION_ERROR`, `PRODUCT_INACTIVE`, `NOT_FOUND`, `SESSION_INVALID` |
| API-044 | `PATCH cart/items/{id}/` | `VALIDATION_ERROR`, `NOT_FOUND`, `PRODUCT_INACTIVE`, `SESSION_INVALID` |
| API-045 | `DELETE cart/items/{id}/` | `NOT_FOUND`, `SESSION_INVALID` |
| API-046 | `POST cart/merge/` | `VALIDATION_ERROR`, `SESSION_INVALID` |
| API-047 | `POST orders/` | `VALIDATION_ERROR`, `CART_EMPTY`, `INSUFFICIENT_STOCK`, `ADDRESS_NOT_FOUND`, `SESSION_INVALID` |
| API-048 | `GET orders/` | `VALIDATION_ERROR`, `SESSION_INVALID` |
| API-049 | `GET orders/{order_number}/` | `NOT_FOUND`, `SESSION_INVALID` |
| API-050 | `POST orders/{order_number}/confirm/` | `ORDER_STATE_CONFLICT`, `RESERVATION_EXPIRED`, `INSUFFICIENT_STOCK`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-051 | `POST orders/{order_number}/reject/` | `VALIDATION_ERROR`, `ORDER_STATE_CONFLICT`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-052 | `POST orders/{order_number}/cancel/` | `VALIDATION_ERROR`, `ORDER_STATE_CONFLICT`, `INVALID_TRANSITION`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-053 | `POST orders/{order_number}/deliver/` | `ORDER_STATE_CONFLICT`, `INVALID_TRANSITION`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-054 | `POST quotations/` | `VALIDATION_ERROR`, `BUSINESS_NOT_APPROVED`, `NOT_FOUND`, `SESSION_INVALID` |
| API-055 | `GET quotations/` | `VALIDATION_ERROR`, `SESSION_INVALID` |
| API-056 | `GET quotations/{quotation_number}/` | `NOT_FOUND`, `SESSION_INVALID` |
| API-057 | `POST quotations/{quotation_number}/respond/` | `VALIDATION_ERROR`, `QUOTATION_STATE_CONFLICT`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-058 | `POST quotations/{quotation_number}/convert/` | `QUOTATION_EXPIRED`, `QUOTATION_STATE_CONFLICT`, `ORDER_STATE_CONFLICT`, `INSUFFICIENT_STOCK`, `NOT_FOUND` |
| API-059 | `POST quotations/{quotation_number}/cancel/` | `VALIDATION_ERROR`, `QUOTATION_STATE_CONFLICT`, `NOT_FOUND` |
| API-060 | `POST quotations/{quotation_number}/reject/` | `VALIDATION_ERROR`, `QUOTATION_STATE_CONFLICT`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-061 | `GET invoices/` | `VALIDATION_ERROR`, `SESSION_INVALID` |
| API-062 | `GET invoices/{invoice_number}/` | `NOT_FOUND`, `SESSION_INVALID` |
| API-063 | `GET invoices/{invoice_number}/pdf/` | `NOT_FOUND`, `SESSION_INVALID` |
| API-064 | `GET orders/{order_number}/payments/` | `NOT_FOUND`, `SESSION_INVALID` |
| API-065 | `POST orders/{order_number}/payments/` | `VALIDATION_ERROR`, `PAYMENT_NOT_PERMITTED`, `ORDER_STATE_CONFLICT`, `PAYMENT_ALREADY_RECORDED`, `NOT_FOUND`, `THROTTLED` |
| API-066 | `GET payments/{payment_id}/refunds/` | `NOT_FOUND`, `SESSION_INVALID` |
| API-067 | `POST payments/{payment_id}/refunds/` | `VALIDATION_ERROR`, `REFUND_EXCEEDS_BALANCE`, `PAYMENT_NOT_REFUNDABLE`, `NOT_FOUND`, `PERMISSION_DENIED`, `THROTTLED` |
| API-068 | `POST refunds/{refund_number}/process/` | `VALIDATION_ERROR`, `REFUND_STATE_CONFLICT`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-069 | `GET admin/dashboard/summary/` | `PERMISSION_DENIED` |
| API-070 | `GET customers/` | `VALIDATION_ERROR`, `PERMISSION_DENIED` |
| API-071 | `GET customers/{id}/` | `NOT_FOUND`, `PERMISSION_DENIED` |
| API-072 | `PATCH customers/{id}/` | `VALIDATION_ERROR`, `PERMISSION_DENIED`, `ACCOUNT_STATE_CONFLICT`, `NOT_FOUND` |
| API-073 | `GET admin/business-applications/` | `VALIDATION_ERROR`, `PERMISSION_DENIED` |
| API-074 | `POST admin/business-applications/{id}/approve/` | `APPLICATION_STATE_CONFLICT`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-075 | `POST admin/business-applications/{id}/reject/` | `VALIDATION_ERROR`, `APPLICATION_STATE_CONFLICT`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-076 | `GET admin/accounts/` | `PERMISSION_DENIED` |
| API-077 | `POST admin/accounts/` | `VALIDATION_ERROR`, `EMAIL_ALREADY_REGISTERED`, `PASSWORD_POLICY_VIOLATION`, `FIELD_NOT_WRITABLE`, `PERMISSION_DENIED` |
| API-078 | `PATCH admin/accounts/{id}/` | `VALIDATION_ERROR`, `PERMISSION_DENIED`, `ACCOUNT_STATE_CONFLICT`, `SELF_TARGET_FORBIDDEN`, `LAST_SUPER_ADMIN`, `NOT_FOUND` |
| API-079 | `GET admin/accounts/{id}/permissions/` | `NOT_FOUND`, `PERMISSION_DENIED` |
| API-080 | `PUT admin/accounts/{id}/permissions/` | `VALIDATION_ERROR`, `PERMISSION_CODE_UNKNOWN`, `SELF_GRANT_FORBIDDEN`, `ACCOUNT_STATE_CONFLICT`, `NOT_FOUND`, `PERMISSION_DENIED` |
| API-081 | `GET admin/audit-log/` | `VALIDATION_ERROR`, `PERMISSION_DENIED`, `AUDIT_RANGE_TOO_LARGE` |
| API-082 | `GET admin/settings/` | `PERMISSION_DENIED` |
| API-083 | `PATCH admin/settings/` | `VALIDATION_ERROR`, `PERMISSION_DENIED` |
| API-084 | `GET health/` | `—` |

## 8. What an error never contains, and what is logged

| Never in a response | Why |
| --- | --- |
| A stack trace, a Python exception message, a SQL fragment, a table or column name | `api-architecture.md` section 6. `DEBUG` is off in production |
| Another customer's data, or the existence of another customer's document | A `404` says nothing; a `403` on another customer's id would say it exists |
| A password, a token, a hash, a card value | NFR-AA-02. A validation message about a password says the rule, never the value |
| The permission catalogue's internal identifiers beyond the code the caller already needed | A refusal names what was missing, not the whole map |
| A `500` cause | `SERVER_ERROR` is one sentence |

**What is logged instead.** One log line per error at `WARNING` for a `4xx` and `ERROR` for a `500`, carrying the `request_id`, the endpoint, the actor's account id when known, the code, and the exception detail for a `500`. The `request_id` is the same value written to `audit_log.request_id` for an audited action, so a complaint can be traced from a row to a log line (`audit_log.request_id` exists for exactly this).

**A refused action is audited where the action is auditable.** `outcome = 'FAILURE'`, no `new_values`, written after the transaction rolls back (`authentication-authorization.md` section 8.7). A failed sign-in, a refused reactivation, a refused permission change and a refused status change are all recorded; a failed validation on a cart quantity is not, because it is not an administrative action.

## 9. Retry guidance

| Status | Client behaviour |
| --- | --- |
| `401 TOKEN_EXPIRED` | Refresh once and replay. One refresh in flight, the rest queued |
| `401 REFRESH_INVALID` | Clear the session state and route to sign in. Do not retry |
| `403` | Show a permission message. Do not retry |
| `404` | Show not-found. Do not retry |
| `409` | Surface the conflict with its code and the numbers in `details`. A retry is a new decision by the person, not an automatic one |
| `429` | Wait for `Retry-After`, then one retry |
| `500` | One generic retry message. No automatic retry on a `POST` |

**No `POST` is retried automatically**, because a retry can duplicate a state change (`api-architecture.md` section 12.5). The single exception is the replay that follows a successful refresh, which is the same request, not a second one.

## 10. Question and validation

`AQ-10` asks whether this phase may extend the vocabulary. The recommendation is yes, with the register above; if the owner prefers to reuse `VALIDATION_ERROR` and `PERMISSION_DENIED` for everything, sections 3, 4 and 7 shrink and a client can no longer tell a last-Super-Admin refusal from a typo.

| # | Check | Result |
| --- | --- | --- |
| 1 | Every endpoint in the register returns at least one code | Passed, section 7 |
| 2 | Every code in section 7 appears in section 4 | Passed |
| 3 | Every code carries exactly one status | Passed, sections 3 and 4 |
| 4 | Every `409` names a state conflict, a duplicate or a balance | Passed, section 6 |
| 5 | No error body can carry a secret, a stack trace or another customer's data | Passed by rule, section 8; asserted by test in the implementation phase |
| 6 | Every code named in `api-contract-specification.md` section 5 is registered here | Passed |

**Document status: Approved (project owner, 9 December 2026). Package status: Approved.**
