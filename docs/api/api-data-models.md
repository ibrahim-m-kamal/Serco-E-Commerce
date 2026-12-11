# ToolHub API Contract: Data Models

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `docs/api/api-data-models.md` |
| Package | API Contract Design Package v1.1.1 |
| Version | 1.1.1 |
| Status | **Approved by the project owner on 9 December 2026, as part of the complete API Contract** |
| Date | 9 December 2026 |
| Depends on | `docs/database/database-schema.md` sections 3 and 4, `docs/database/data-dictionary.md`, `docs/architecture/api-architecture.md` section 5, `docs/use-cases/accounts-authentication-use-case-specification.md` |
| Scope | The JSON models the API sends and receives. No serializer, model or view code |

## 1. Purpose, and what this document is not

This document defines every JSON model that `api-contract-specification.md` refers to, so that a payload is defined once and cited by an identifier instead of being restated per endpoint. Each model names the database column or columns it comes from, so a reader can follow a field back to `database-schema.md` without guessing.

It is **not** a schema of its own. Where this document and the approved database schema disagree, the schema wins and the disagreement is a defect in this document. Where a field here has no column behind it, the model says so and the field is one of the open questions in `api-contract-specification.md` section 14, not an invented column.

Three rules apply to every model below and are not repeated in each table.

1. **The server owns every derived value.** A total, a VAT amount, a status, a document number, an available quantity and a snapshot are computed or assigned by the server and are read-only in every payload. A request model that accepts one of them does not exist.
2. **A field that is not the caller's to see is omitted, not null.** A guest product response has no `price` key at all (`RB-11`, NFR-AA-15). A customer's order has no `admin_note` key. Omission is asserted by test, because a null is a value a component can render.
3. **Nullability is the database's.** A field marked NULL `YES` may be `null`; a field marked NULL `NO` is always present in the response model that carries it. Absence and null are therefore different facts and are documented separately.

## 2. The type system

| Type | JSON shape | Rule | Source |
| --- | --- | --- | --- |
| `string` | `"text"` | UTF-8, length bounded by the column | `database-schema.md` section 2 |
| `integer` | `42` | A JSON number with no fractional part. Quantities, counts and identifiers | Same |
| `money` | `"1450.00"` | A JSON **string**, two decimal places, produced from `NUMERIC(12,2)`. Never a JSON number | `api-architecture.md` section 5, `RB-25` |
| `vat_rate` | `"0.1400"` | A JSON **string**, four decimal places, produced from `NUMERIC(5,4)`, in the range 0 to 1 | `api-architecture.md` section 5, `RB-19` |
| `boolean` | `true` | Never `"true"` | — |
| `timestamp` | `"2026-12-09T11:20:31Z"` | ISO 8601, always UTC, always with `Z`. The client converts for display | `api-architecture.md` section 5 |
| `date` | `"2026-12-31"` | `YYYY-MM-DD`, no time, no zone. Used for a quotation validity date | Same |
| `enum` | `"PENDING_REVIEW"` | One of the closed values in section 3. The client translates the code, never the server | Section 3 |
| `array<T>` | `[ ]` | Always present on a list-valued field, empty rather than null | — |
| `object` | `{ }` | A nested model, cited by its `DM-nn` identifier | — |
| `url` | `"https://…"` or `"/media/…"` | Absolute or root-relative, produced by the server, never assembled by the client | `api-architecture.md` section 12.5 item 5 |

**Money is a string because a JSON number is binary floating point in most clients**, and a total that is off by one piastre on a printed invoice is not acceptable (`RB-25`). A client formats the string for display and never does arithmetic on it that it then trusts (`RB-13`).

**Quantities are integers** and are never negative in a response. A requested quantity is positive; a stock delta may be negative and is documented as such.

## 3. Enumerations

Every enumeration below is a closed set enforced by a check constraint in the approved schema. The API publishes the same values, in the same spelling, and adds none.

| Enum | Values | Carried by | Constraint |
| --- | --- | --- | --- |
| `Role` | `CUSTOMER`, `ADMIN` | `account.role` | `ck_account_role` |
| `AccountStatus` | `ACTIVE`, `SUSPENDED`, `DEACTIVATED` | `account.status` | `ck_account_status`, A-11 |
| `CustomerType` | `INDIVIDUAL`, `BUSINESS` | `customer_profile.customer_type` | `ck_customer_profile_type` |
| `ApprovalStatus` | `NOT_REQUIRED`, `PENDING_REVIEW`, `APPROVED`, `REJECTED` | `customer_profile.approval_status` | `ck_customer_profile_approval_status` |
| `OrderStatus` | `PENDING_REVIEW`, `CONFIRMED`, `DELIVERED`, `CANCELLED`, `REJECTED` | `sales_order.status` | `ck_sales_order_status` |
| `OrderPaymentStatus` | `UNPAID`, `PAID`, `PARTIALLY_REFUNDED`, `REFUNDED` | `sales_order.payment_status` | `ck_sales_order_payment_status`, `RB-27` |
| `QuotationStatus` | `SUBMITTED`, `UNDER_REVIEW`, `QUOTED`, `CONVERTED`, `REJECTED`, `EXPIRED`, `CANCELLED` | `quotation.status` | `ck_quotation_status` |
| `InvoiceStatus` | `ISSUED`, `VOID` | `invoice.status` | `ck_invoice_status` |
| `PaymentMethod` | `CASH_ON_DELIVERY`, `BANK_TRANSFER`, `SIMULATED_CARD` | `payment.method` | `ck_payment_method`, `RB-17` |
| `PaymentStatus` | `PENDING`, `COMPLETED`, `FAILED`, `PARTIALLY_REFUNDED`, `REFUNDED` | `payment.status` | `ck_payment_status` |
| `RefundStatus` | `PENDING`, `COMPLETED`, `FAILED`, `REJECTED` | `refund.status` | `ck_refund_status` |
| `MovementType` | `ORDER_RESERVATION`, `ORDER_RESERVATION_RELEASE`, `ORDER_CONFIRMATION`, `ORDER_CANCELLATION`, `ADMIN_ADJUSTMENT` | `stock_movement.movement_type` | `ck_stock_movement_type` |
| `PermissionEffect` | `ALLOW`, `DENY` | `admin_permission.effect` | `ck_admin_permission_effect` |
| `AuditOutcome` | `SUCCESS`, `FAILURE` | `audit_log.outcome` | `ck_audit_log_outcome` |
| `AuditTargetType` | `ACCOUNT`, `CUSTOMER_PROFILE`, `ADMIN_PERMISSION`, `SESSION`, `ACCOUNT_TOKEN`, `PRODUCT`, `CATEGORY`, `INVENTORY`, `SALES_ORDER`, `INVOICE`, `QUOTATION`, `PAYMENT`, `REFUND`, `STORE_SETTING` | `audit_log.target_type` | `ck_audit_log_target_type` |
| `RevocationReason` | `LOGOUT`, `LOGOUT_ALL`, `SESSION_REVOKED`, `REUSE_DETECTED`, `PASSWORD_CHANGED`, `PASSWORD_RESET`, `EMAIL_CHANGED`, `ACCOUNT_SUSPENDED`, `ACCOUNT_DEACTIVATED`, `ADMIN_REVOKED`, `IDLE_TIMEOUT`, `ABSOLUTE_TIMEOUT`, `EXPIRED` (plus `ROTATED` on a refresh token only) | `session.revoked_reason`, `refresh_token.revoked_reason` | `ck_session_revoked_reason`, `ck_refresh_token_revoked_reason` |
| `Availability` | `IN_STOCK`, `OUT_OF_STOCK` | Computed, no column | A-13, `RB-11` |
| `PermissionCode` | The eighteen codes of `permission-matrix.md` section 8.2 (`api-authentication-authorization.md` section 7.1) | Code, not a column | A-03, `AQ-13`, `AQ-15`, `ck_admin_permission_code_format` |

**Two enumerations are deliberately not exposed.** `account_token.purpose` is internal, because a token is consumed by the endpoint that owns it and never listed. `refresh_token.revoked_reason` appears only inside the audit trail, never in a session list.

## 4. Shared and envelope models

### DM-01 `Money` (scalar alias)

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| — | `money` | No | `NUMERIC(12,2)` | A string with exactly two decimals. `"0.00"` is valid; `""` and `null` are not |

### DM-02 `VatRate` (scalar alias)

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| — | `vat_rate` | No | `NUMERIC(5,4)` | A string with exactly four decimals, `0` to `1`. `"0.1400"` reads as 14 percent |

### DM-03 `CursorPage`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `next` | `string` | YES | — | An opaque path with its cursor, or `null` on the last page |
| `previous` | `string` | YES | — | `null` on the first page. A cursor page is forward-only in the storefront, so this is normally `null` |
| `results` | `array<object>` | No | — | The page. Empty array rather than `null` when nothing matches |

No `count` on a storefront page: a filtered count is the most expensive query on the page, and `api-architecture.md` section 8 forbids paying for it.

### DM-04 `NumberedPage`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `count` | `integer` | No | — | Total matching rows. Administrative lists only |
| `next` | `string` | YES | — | Next page number as a path, or `null` |
| `previous` | `string` | YES | — | Previous page number as a path, or `null` |
| `results` | `array<object>` | No | — | The page |

### DM-05 `ErrorEnvelope`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `error` | `object` | No | — | The single wrapper. Defined by DM-06 |

### DM-06 `Error`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `code` | `string` | No | — | A stable code from the register in `api-error-handling.md` section 4 |
| `message` | `string` | No | — | One sentence for a human, in the request's language. May change between releases |
| `details` | `object` | YES | — | Field errors keyed by field name, or the numbers behind the message. Omitted when there is nothing to add |

### DM-07 `FieldError`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `field` | `string` | No | — | The request field name, `snake_case`. `non_field_errors` for a rule that spans fields |
| `code` | `string` | No | — | A validation code such as `required`, `invalid`, `too_long`, `not_a_choice` |
| `message` | `string` | No | — | One sentence, translated |

A `400` returns `details.field_errors` as an array of DM-07, never a bare string and never a DRF default shape. A component renders the message; it never parses it.

## 5. Authentication and session models

### DM-08 `RegisterRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `email` | `string` | No | `account.email` | Unique, case-folded before comparison |
| `password` | `string` | No | `account.password` | Write-only. Validated by the policy in `authentication-authorization.md` section 8.1. Never echoed |
| `first_name` | `string` | No | `account.first_name` | |
| `last_name` | `string` | No | `account.last_name` | |
| `phone` | `string` | YES | `account.phone` | Unique when present |
| `customer_type` | `CustomerType` | No | `customer_profile.customer_type` | `INDIVIDUAL` or `BUSINESS`. Never `ADMIN` (`RB-08`) |
| `company_name` | `string` | Conditional | `customer_profile.company_name` | Required when `customer_type = BUSINESS`, forbidden otherwise (`ck_customer_profile_company_fields`) |
| `tax_registration_number` | `string` | Conditional | `customer_profile.tax_registration_number` | Same rule |
| `commercial_register_number` | `string` | Conditional | `customer_profile.commercial_register_number` | Same rule |
| `contact_person_name` | `string` | Conditional | `customer_profile.contact_person_name` | Same rule |
| `contact_person_phone` | `string` | Conditional | `customer_profile.contact_person_phone` | At least one of this and the next is required for a business account (`ck_customer_profile_contact_reachable`) |
| `contact_person_email` | `string` | Conditional | `customer_profile.contact_person_email` | Same rule |
| `preferred_language_code` | `string` | YES | `customer_profile.preferred_language_code` | A `language.code` that exists and is active. Defaults to the store default |

No `role`, `is_staff`, `is_superuser`, `status` or `approval_status` field exists in this model, and a request carrying one is refused as an unknown field rather than ignored.

### DM-09 `LoginRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `email` | `string` | No | — | |
| `password` | `string` | No | — | |

### DM-10 `TokenPair`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `access` | `string` | No | — | The access JWT, valid 15 minutes. The refresh token is **never** in this body; it is a cookie (`A-05`, `authentication-authorization.md` section 3.1) |
| `access_expires_at` | `timestamp` | No | — | When `access` stops being accepted, so the client can refresh before a failure rather than after one |
| `idle_expires_at` | `timestamp` | No | `session.idle_expires_at` | Moves one day forward on each rotation |
| `absolute_expires_at` | `timestamp` | No | `session.absolute_expires_at` | Fixed at session start. Rotation never extends it |

### DM-11 `AccountSummary`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `account.id` | The account identifier, used in administrator paths |
| `email` | `string` | No | `account.email` | |
| `first_name` | `string` | No | `account.first_name` | |
| `last_name` | `string` | No | `account.last_name` | |
| `phone` | `string` | YES | `account.phone` | |
| `role` | `Role` | No | `account.role` | Read-only, always |
| `is_superuser` | `boolean` | No | `account.is_superuser` | Read-only. Drives which navigation the client shows, never a server decision |
| `status` | `AccountStatus` | No | `account.status` | Read-only |
| `customer_type` | `CustomerType` | YES | `customer_profile.customer_type` | `null` for an administrator, who has no profile |
| `approval_status` | `ApprovalStatus` | YES | `customer_profile.approval_status` | `null` for an administrator |
| `preferred_language_code` | `string` | YES | `customer_profile.preferred_language_code` | |
| `must_change_password` | `boolean` | No | `account.password_changed_at` | Derived: `true` while `account.password_changed_at` is NULL, so the account still carries a temporary password and must change it before any other action (`A-16`, `AQ-05`, approved). Read-only; never client-writable. Returned by API-001, API-002, API-012 and API-015 |
| `date_joined` | `timestamp` | No | `account.date_joined` | |
| `last_login` | `timestamp` | YES | `account.last_login` | |

### DM-12 `Session`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `session.id` | Used by `DELETE auth/sessions/{id}/` |
| `device_label` | `string` | YES | `session.device_label` | A short description derived at sign-in, never the raw user agent |
| `started_at` | `timestamp` | No | `session.started_at` | |
| `last_used_at` | `timestamp` | No | `session.last_used_at` | |
| `ip_address` | `string` | YES | `session.ip_address` | Rendered from `INET` as text |
| `idle_expires_at` | `timestamp` | No | `session.idle_expires_at` | |
| `absolute_expires_at` | `timestamp` | No | `session.absolute_expires_at` | |
| `is_current` | `boolean` | No | — | Computed from the `sid` claim of the calling token. Lets the interface say "this device" |
| `revoked_at` | `timestamp` | YES | `session.revoked_at` | Present only on the history view; a live list omits revoked rows entirely |

The raw `user_agent` is **not** returned (NFR-AA-12: minimised metadata). The `refresh_token` hash is never returned by anything.

### DM-13 `ReactivationRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `email` | `string` | No | `account.email` | |
| `password` | `string` | No | — | Verified without opening a session |
| `confirm` | `boolean` | No | — | `false` asks for the preview and changes nothing; `true` performs the transition (`AQ-04`) |
| `token` | `string` | Conditional | `account_token.token_hash`, purpose `REACTIVATION` | Required when `confirm = true` and ignored otherwise. The single-use token the preview call emails to the registered address, valid 15 minutes, validated for purpose, expiry and use before any status change; the `REACTIVATION` purpose it carries needs the `AQ-17` database revision before it can be stored (`AQ-14`, `AQ-16`) |

### DM-14 `ReactivationPreview`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `closed_at` | `timestamp` | YES | `audit_log.created_at` of the closing action | The closure date UC-AA-25 step 4 shows before confirmation |
| `closure_reason` | `string` | YES | `audit_log.reason` of the closing action | |
| `can_reactivate` | `boolean` | No | — | `false` for a suspended account or one closed by an administrator, which the endpoint refuses |

### DM-15 `PasswordResetRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `email` | `string` | No | — | The response is `202` whether or not the address matches an account |

### DM-16 `PasswordResetConfirmRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `token` | `string` | No | `account_token.token_hash` (compared by hash) | Write-only, single use, valid 15 minutes like every out-of-band token (`AQ-16`) |
| `new_password` | `string` | No | — | Policy-checked. Never echoed, never logged |

### DM-17 `PasswordChangeRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `current_password` | `string` | No | — | Required, because a change is destructive |
| `new_password` | `string` | No | — | Policy-checked and different from the current one |

### DM-18 `EmailChangeRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `new_email` | `string` | No | `account_token.payload` until confirmed | Not applied until the token is confirmed |
| `current_password` | `string` | No | — | |

### DM-19 `TokenConfirmRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `token` | `string` | No | `account_token.token_hash` | The only field. The new address is read from the token row, never from the body |

## 6. Profile and address models

### DM-20 `Profile`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `customer_profile.id` | The customer identifier |
| `account` | `AccountSummary` | No | — | The account half of the same person |
| `customer_type` | `CustomerType` | No | `customer_profile.customer_type` | |
| `company_name` | `string` | YES | `customer_profile.company_name` | Absent for an individual profile |
| `tax_registration_number` | `string` | YES | `customer_profile.tax_registration_number` | |
| `commercial_register_number` | `string` | YES | `customer_profile.commercial_register_number` | |
| `contact_person_name` | `string` | YES | `customer_profile.contact_person_name` | |
| `contact_person_phone` | `string` | YES | `customer_profile.contact_person_phone` | |
| `contact_person_email` | `string` | YES | `customer_profile.contact_person_email` | |
| `approval_status` | `ApprovalStatus` | No | `customer_profile.approval_status` | |
| `reviewed_at` | `timestamp` | YES | `customer_profile.reviewed_at` | |
| `rejection_reason` | `string` | YES | `customer_profile.rejection_reason` | Returned to the customer; the reviewer's identity is **not** (UC-AA-03, `api-architecture.md` section 9.2) |
| `default_address` | `Address` | YES | — | The row with `is_default = true`, or `null` |

`reviewed_by_id` is deliberately absent from the customer-facing model. It is present in DM-68, the administrator view.

### DM-21 `ProfileUpdateRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `first_name` | `string` | Optional | `account.first_name` | |
| `last_name` | `string` | Optional | `account.last_name` | |
| `phone` | `string` | Optional | `account.phone` | Unique when present |
| `contact_person_name` | `string` | Optional | `customer_profile.contact_person_name` | Business profiles only |
| `contact_person_phone` | `string` | Optional | `customer_profile.contact_person_phone` | Business profiles only |
| `contact_person_email` | `string` | Optional | `customer_profile.contact_person_email` | Business profiles only |
| `preferred_language_code` | `string` | Optional | `customer_profile.preferred_language_code` | |

The legal fields (`company_name`, `tax_registration_number`, `commercial_register_number`), `customer_type`, `approval_status`, `role`, `is_staff` and `is_superuser` are **not accepted here**. A request that carries one is refused with `FIELD_NOT_WRITABLE`, not silently dropped (`D-33`, UC-AA-14).

### DM-22 `Address`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `address.id` | |
| `label` | `string` | YES | `address.label` | A short name the customer chooses, such as "home" |
| `recipient_name` | `string` | No | `address.recipient_name` | |
| `phone` | `string` | No | `address.phone` | |
| `line1` | `string` | No | `address.line1` | |
| `line2` | `string` | YES | `address.line2` | |
| `city` | `string` | No | `address.city` | |
| `governorate` | `string` | No | `address.governorate` | |
| `postal_code` | `string` | YES | `address.postal_code` | |
| `country` | `string` | No | `address.country` | |
| `is_default` | `boolean` | No | `address.is_default` | At most one per customer (`uq_address_default_per_customer`) |

### DM-23 `AddressWriteRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `label` | `string` | Optional | `address.label` | |
| `recipient_name` | `string` | Required on create | `address.recipient_name` | |
| `phone` | `string` | Required on create | `address.phone` | |
| `line1` | `string` | Required on create | `address.line1` | |
| `line2` | `string` | Optional | `address.line2` | |
| `city` | `string` | Required on create | `address.city` | |
| `governorate` | `string` | Required on create | `address.governorate` | |
| `postal_code` | `string` | Optional | `address.postal_code` | |
| `country` | `string` | Optional | `address.country` | Defaults to `Egypt` |
| `is_default` | `boolean` | Optional | `address.is_default` | Setting it true clears the previous default in the same transaction. The first address is made default automatically |

`customer_id` is not accepted: it comes from the authenticated session (`api-architecture.md` section 4 rule 2).

### DM-24 `BusinessApplicationRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `company_name` | `string` | No | `customer_profile.company_name` | |
| `tax_registration_number` | `string` | No | `customer_profile.tax_registration_number` | |
| `commercial_register_number` | `string` | No | `customer_profile.commercial_register_number` | |
| `contact_person_name` | `string` | No | `customer_profile.contact_person_name` | |
| `contact_person_phone` | `string` | Conditional | `customer_profile.contact_person_phone` | At least one contact channel is required |
| `contact_person_email` | `string` | Conditional | `customer_profile.contact_person_email` | Same rule |

### DM-25 `BusinessApplication`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `customer_type` | `CustomerType` | No | `customer_profile.customer_type` | |
| `approval_status` | `ApprovalStatus` | No | `customer_profile.approval_status` | |
| `submitted_at` | `timestamp` | No | `customer_profile.updated_at` | The last submission or resubmission |
| `reviewed_at` | `timestamp` | YES | `customer_profile.reviewed_at` | |
| `rejection_reason` | `string` | YES | `customer_profile.rejection_reason` | |
| `company` | `object` | YES | The five company columns | Present when the profile is a business profile |

The reviewer identity is absent, for the same reason as DM-20.
## 7. Catalog and localization models

### DM-26 `Language`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `code` | `string` | No | `language.code` | ISO 639-1, for example `ar` or `en` |
| `name` | `string` | No | `language.name` | The language's own name |
| `is_default` | `boolean` | No | `language.is_default` | Exactly one row is true (`uq_language_default`). It mirrors `store_setting.default_language_code`, which is the only source for the translation fallback |
| `is_active` | `boolean` | No | `language.is_active` | Only an active language may be requested |

### DM-27 `Category`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `category.id` | |
| `name` | `string` | No | `category_translation.name` | Resolved for the requested language, with the fallback chain of `database-schema.md` section 8 |
| `description` | `string` | YES | `category_translation.description` | Same resolution |
| `is_active` | `boolean` | No | `category.is_active` | |

`name` is a plain field, not a map of languages: the server resolves the language so that no component ever holds two versions of the same text (`RB-22`, `api-architecture.md` section 5).

### DM-28 `TranslationInput`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `language_code` | `string` | No | `*_translation.language_code` | Must exist in `language` |
| `name` | `string` | No | `*_translation.name` | |
| `description` | `string` | YES | `*_translation.description` | |

### DM-29 `CategoryWriteRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `translations` | `array<TranslationInput>` | No | `category_translation` | At least the default language must be present |
| `is_active` | `boolean` | Optional | `category.is_active` | Defaults to true |

### DM-30 `ProductSummary`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `product.id` | Internal identifier, used by the guest cart merge |
| `sku` | `string` | No | `product.sku` | The catalog identifier in every URL (`RB-12`, `RB-23`) |
| `name` | `string` | No | `product_translation.name` | Resolved for the requested language |
| `short_description` | `string` | YES | `product_translation.description` | Truncated for a list; the detail model carries it in full |
| `category` | `object` | No | `product.category_id` | `{id, name}` |
| `primary_image` | `ProductImage` | YES | `product_image` | The row with `is_primary = true`, or `null` |
| `availability` | `Availability` | No | Computed from `inventory` | `IN_STOCK` when on hand minus reserved is above zero (A-13) |
| `price` | `money` | **Omitted for a guest** | `product.price` | `RB-11`: a guest response has no `price` key |
| `currency` | `string` | **Omitted for a guest** | `product.currency` | Same rule |
| `available_quantity` | `integer` | **Omitted for a guest** | `inventory.quantity_on_hand - quantity_reserved` | `RB-10` for a signed-in customer |
| `is_active` | `boolean` | **Admin only** | `product.is_active` | A guest or customer never receives an inactive product, so the field would be a constant |

### DM-31 `ProductDetail`

DM-30 plus:

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `description` | `string` | YES | `product_translation.description` | Full text |
| `images` | `array<ProductImage>` | No | `product_image` | Ordered by `display_order`, primary first |
| `translations` | `array<TranslationInput>` | **Admin only** | `*_translation` | What an administrator edits |
| `created_at` | `timestamp` | No | `product.created_at` | Admin only |
| `updated_at` | `timestamp` | No | `product.updated_at` | Admin only |

### DM-32 `ProductImage`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `product_image.id` | |
| `url` | `url` | No | `product_image.image` | Served by the web server, never executed (`authentication-authorization.md` section 8.5) |
| `alt_text` | `string` | YES | `product_image.alt_text` | |
| `is_primary` | `boolean` | No | `product_image.is_primary` | At most one per product (`uq_product_image_primary`) |
| `display_order` | `integer` | No | `product_image.display_order` | |

### DM-33 `ProductCreateRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `sku` | `string` | No | `product.sku` | Unique, up to 64 characters, may contain `/` and `-` (`RB-23`) |
| `category_id` | `integer` | No | `product.category_id` | Must exist |
| `price` | `money` | No | `product.price` | Excluding VAT (`RB-19`) |
| `currency` | `string` | Optional | `product.currency` | Three upper-case letters, defaults to the store currency |
| `is_active` | `boolean` | Optional | `product.is_active` | Defaults to true. Activation requires a default-language translation |
| `translations` | `array<TranslationInput>` | No | `product_translation` | At least the default language |

No `quantity_on_hand` field exists: the stock position opens at zero and stock arrives through an adjustment (`API-040`), because a catalog create that also set stock would be two business acts in one request.

### DM-34 `ProductUpdateRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `category_id` | `integer` | Optional | `product.category_id` | |
| `price` | `money` | Optional | `product.price` | Affects future documents only; issued orders and invoices keep their snapshot (`RB-16`, `RB-24`) |
| `currency` | `string` | Optional | `product.currency` | |
| `is_active` | `boolean` | Optional | `product.is_active` | Deactivation is allowed with history; deletion is not |
| `translations` | `array<TranslationInput>` | Optional | `product_translation` | Upserted per language |

`sku` is immutable: it is the identifier in the URL and it appears on every historical line snapshot.

### DM-35 `ImageUploadRequest` (multipart)

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `image` | binary | No | `product_image.image` | `.jpg`, `.jpeg`, `.png` or `.webp`, 5 MB maximum, re-encoded on save |
| `alt_text` | `string` | Optional | `product_image.alt_text` | |
| `is_primary` | `boolean` | Optional | `product_image.is_primary` | Setting it true clears the previous primary in the same transaction |
| `display_order` | `integer` | Optional | `product_image.display_order` | Defaults to the end of the list |

### DM-36 `ImageUpdateRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `alt_text` | `string` | Optional | `product_image.alt_text` | |
| `is_primary` | `boolean` | Optional | `product_image.is_primary` | |
| `display_order` | `integer` | Optional | `product_image.display_order` | |

## 8. Inventory models

### DM-37 `StockPosition`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `sku` | `string` | No | `product.sku` | |
| `product_name` | `string` | No | `product_translation.name` | Resolved language |
| `quantity_on_hand` | `integer` | No | `inventory.quantity_on_hand` | |
| `quantity_reserved` | `integer` | No | `inventory.quantity_reserved` | |
| `available_quantity` | `integer` | No | Computed | On hand minus reserved. **Never stored** (`D-56`, `A-13`) |
| `is_low_stock` | `boolean` | No | Computed | The threshold is a query parameter, not a stored setting |
| `updated_at` | `timestamp` | No | `inventory.updated_at` | |

### DM-38 `StockMovement`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `stock_movement.id` | |
| `sku` | `string` | No | `product.sku` | |
| `movement_type` | `MovementType` | No | `stock_movement.movement_type` | |
| `quantity_delta` | `integer` | No | `stock_movement.quantity_delta` | May be negative |
| `reserved_delta` | `integer` | No | `stock_movement.reserved_delta` | May be negative |
| `quantity_on_hand_after` | `integer` | No | `stock_movement.quantity_on_hand_after` | |
| `quantity_reserved_after` | `integer` | No | `stock_movement.quantity_reserved_after` | |
| `order_number` | `string` | YES | `sales_order.order_number` via `sales_order_id` | `null` for an `ADMIN_ADJUSTMENT` |
| `performed_by` | `object` | YES | `account` via `performed_by_id` | `{id, name}` |
| `reason` | `string` | YES | `stock_movement.reason` | Required for an adjustment |
| `created_at` | `timestamp` | No | `stock_movement.created_at` | |

The ledger is read-only through the API. No endpoint writes, edits or deletes a movement: every movement is written by the service that owns the business act (`api-architecture.md` section 9.4).

### DM-39 `AdjustmentRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `quantity_delta` | `integer` | No | `stock_movement.quantity_delta` | Non-zero. A positive value adds stock, a negative value removes it |
| `reason` | `string` | No | `stock_movement.reason` | Required (`ck_stock_movement_reason`) |

The result of an adjustment that would make on hand negative is a `409 INSUFFICIENT_STOCK`, never a clamp: `RB-15` forbids a negative position.

## 9. Cart models

### DM-40 `Cart`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `cart.id` | One cart per customer (`uq_cart_customer`, `D-59`) |
| `lines` | `array<CartLine>` | No | `cart_item` | |
| `line_count` | `integer` | No | Computed | The number of lines, for the header badge |
| `item_count` | `integer` | No | Computed | The sum of quantities |
| `subtotal` | `money` | No | Computed | Display only. Recomputed at checkout and never trusted from the client (`RB-13`) |
| `currency` | `string` | No | `product.currency` | One currency per cart |

### DM-41 `CartLine`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `cart_item.id` | |
| `sku` | `string` | No | `product.sku` | |
| `name` | `string` | No | `product_translation.name` | Resolved language |
| `unit_price` | `money` | No | `product.price` | The **current** price, not a snapshot: a cart is not a document |
| `quantity` | `integer` | No | `cart_item.quantity` | Positive (`ck_cart_item_quantity`) |
| `line_subtotal` | `money` | No | Computed | `unit_price × quantity`, excluding VAT |
| `available_quantity` | `integer` | No | Computed | Lets the interface warn before checkout |
| `is_available` | `boolean` | No | Computed | `false` when the product is inactive or availability is zero |

### DM-42 `CartItemRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `sku` | `string` | No | `product.sku` | The product is addressed by SKU, like every catalog URL |
| `quantity` | `integer` | No | `cart_item.quantity` | Positive. Adding an existing SKU raises its quantity |

### DM-43 `CartItemUpdateRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `quantity` | `integer` | No | `cart_item.quantity` | Sets the quantity. Zero is refused; removing a line is a `DELETE` |

### DM-44 `CartMergeRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `items` | `array<object>` | No | — | Each item is `{product_id, quantity}`. Identifiers and quantities only: no price and no stock claim (`D-50`) |

`product_id` rather than `sku` because the browser cart stores the identifier the catalog list returned (`key-workflows.md` section 3.3). An unknown identifier is dropped and reported, not refused.

### DM-45 `CartMergeResult`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `cart` | `Cart` | No | — | The merged cart at current prices |
| `dropped` | `array<object>` | No | — | `{product_id, sku, reason}` per line that could not be merged. `sku` is `null` when the product does not exist. `reason` is `PRODUCT_NOT_FOUND`, `PRODUCT_INACTIVE`, or `OUT_OF_STOCK` (owner-approved Option A) |
| `capped` | `array<object>` | No | — | `{sku, requested_quantity, merged_quantity}` per line reduced to the available quantity |

Empty arrays, not `null`, when every line merged. The response reports what happened rather than failing the merge (`UC-AA-24` A4, E1, E3).

## 10. Order models

### DM-46 `OrderSummary`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `order_number` | `string` | No | `sales_order.order_number` | `TH-ORD-YYYY-NNNNNN` (A21). The identifier in every order URL |
| `status` | `OrderStatus` | No | `sales_order.status` | |
| `payment_status` | `OrderPaymentStatus` | No | `sales_order.payment_status` | A separate lifecycle from `status` (`RB-27`) |
| `currency` | `string` | No | `sales_order.currency` | |
| `total` | `money` | No | `sales_order.total` | |
| `item_count` | `integer` | No | Computed | The sum of line quantities |
| `placed_at` | `timestamp` | No | `sales_order.placed_at` | |
| `invoice_number` | `string` | YES | `invoice.invoice_number` | Present once the order is confirmed |

### DM-47 `OrderDetail`

DM-46 plus:

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `subtotal` | `money` | No | `sales_order.subtotal` | Excluding VAT |
| `vat_rate` | `vat_rate` | No | `sales_order.vat_rate` | The rate snapshotted at placement (`RB-20`) |
| `vat_amount` | `money` | No | `sales_order.vat_amount` | |
| `shipping_fee` | `money` | No | `sales_order.shipping_fee` | Fixed or zero, never address-based (`RB-06`) |
| `lines` | `array<OrderLine>` | No | `sales_order_item` | |
| `shipping_address` | `object` | No | The seven `ship_*` columns | `{recipient_name, phone, line1, line2, city, governorate, postal_code, country}`. A snapshot, not a reference (`D-28`) |
| `customer_note` | `string` | YES | `sales_order.customer_note` | |
| `reservation_expires_at` | `timestamp` | YES | `sales_order.reservation_expires_at` | Lets the interface show the review deadline |
| `confirmed_at` | `timestamp` | YES | `sales_order.confirmed_at` | |
| `delivered_at` | `timestamp` | YES | `sales_order.delivered_at` | |
| `cancelled_at` | `timestamp` | YES | `sales_order.cancelled_at` | |
| `cancellation_reason` | `string` | YES | `sales_order.cancellation_reason` | Visible to the customer, including "reservation expired" |
| `rejected_at` | `timestamp` | YES | `sales_order.rejected_at` | |
| `admin_note` | `string` | **Admin only** | `sales_order.admin_note` | Omitted entirely for a customer (AQ-11) |
| `confirmed_by` | `object` | **Admin only** | `account` via `confirmed_by_id` | `{id, name}`. A customer never learns which administrator acted |
| `cancelled_by` | `object` | **Admin only** | `account` via `cancelled_by_id` | Same rule |
| `stock_committed_at` | `timestamp` | **Admin only** | `sales_order.stock_committed_at` | An internal stock fact |

### DM-48 `OrderLine`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `sku` | `string` | No | `sales_order_item.sku_snapshot` | The SKU **as sold**, not the current product SKU (`RB-16`, `RB-24`) |
| `name` | `string` | No | `sales_order_item.name_en_snapshot` / `name_ar_snapshot` | The snapshot for the requested language, so a renamed product does not rewrite history |
| `unit_price` | `money` | No | `sales_order_item.unit_price` | |
| `quantity` | `integer` | No | `sales_order_item.quantity` | |
| `line_subtotal` | `money` | No | `sales_order_item.line_subtotal` | |
| `line_vat_amount` | `money` | No | `sales_order_item.line_vat_amount` | |
| `line_total` | `money` | No | `sales_order_item.line_total` | |

### DM-49 `OrderCreateRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `address_id` | `integer` | Conditional | `address.id` | One of this and the delivery fields is required. The address must belong to the caller |
| `delivery` | `object` | Conditional | The seven `ship_*` columns | `{recipient_name, phone, line1, line2, city, governorate, postal_code, country}` for a one-off delivery address. `api-architecture.md` section 9.6 allows either form |
| `customer_note` | `string` | Optional | `sales_order.customer_note` | |

Sending both forms is refused with `400 VALIDATION_ERROR`. No price, total, shipping fee, VAT amount or status field is accepted, and the cart is the only source of lines.

### DM-50 `OrderRejectRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `reason` | `string` | No | `sales_order.cancellation_reason` for a cancellation; the rejection reason is carried in the audit record | Required, so a refusal is explainable later |

### DM-51 `OrderCancelRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `reason` | `string` | No | `sales_order.cancellation_reason` | Required by `ck_sales_order_cancelled_complete` |

### DM-52 `OrderTransitionResult`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `order` | `OrderDetail` | No | — | The order after the transition |
| `invoice` | `InvoiceSummary` | YES | `invoice` | Present after `confirm`, absent otherwise |
| `refunds` | `array<Refund>` | No | `refund` | Refunds created by the transition. Present after a `cancel` that refunded a completed payment, empty otherwise |

One response shape for the four transitions, so a client handles a state change once.

## 11. Quotation models

### DM-53 `QuotationSummary`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `quotation_number` | `string` | No | `quotation.quotation_number` | `TH-RFQ-YYYY-NNNNNN` (A21) |
| `status` | `QuotationStatus` | No | `quotation.status` | |
| `currency` | `string` | No | `quotation.currency` | |
| `submitted_at` | `timestamp` | No | `quotation.submitted_at` | |
| `valid_until` | `date` | YES | `quotation.valid_until` | Present once quoted |
| `quoted_total` | `money` | YES | `quotation.quoted_total` | Present once quoted |
| `item_count` | `integer` | No | Computed | |

### DM-54 `QuotationDetail`

DM-53 plus:

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `customer_note` | `string` | YES | `quotation.customer_note` | |
| `lines` | `array<QuotationLine>` | No | `quotation_item` | |
| `vat_rate` | `vat_rate` | YES | `quotation.vat_rate` | Present once quoted |
| `quoted_subtotal` | `money` | YES | `quotation.quoted_subtotal` | |
| `quoted_vat_amount` | `money` | YES | `quotation.quoted_vat_amount` | |
| `responded_at` | `timestamp` | YES | `quotation.responded_at` | |
| `converted_at` | `timestamp` | YES | `quotation.converted_at` | |
| `order_number` | `string` | YES | `sales_order.order_number` via `sales_order.quotation_id` | Present once converted (`D-57`) |
| `admin_note` | `string` | **Admin only** | `quotation.admin_note` | Omitted for a customer |
| `responded_by` | `object` | **Admin only** | `account` via `responded_by_id` | |

### DM-55 `QuotationLine`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `sku` | `string` | No | `quotation_item.sku_snapshot` | |
| `name` | `string` | No | `quotation_item.name_*_snapshot` | Requested language |
| `requested_quantity` | `integer` | No | `quotation_item.requested_quantity` | |
| `quoted_unit_price` | `money` | YES | `quotation_item.quoted_unit_price` | Present once quoted |
| `quoted_line_total` | `money` | YES | `quotation_item.quoted_line_total` | Present once quoted |

### DM-56 `QuotationCreateRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `lines` | `array<object>` | No | `quotation_item` | Each line is `{sku, requested_quantity}`, quantity positive, at least one line |
| `customer_note` | `string` | Optional | `quotation.customer_note` | |

No price is accepted: the customer states what they want, the administrator states the price.

### DM-57 `QuotationRespondRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `lines` | `array<object>` | No | `quotation_item` | Each line is `{sku, quoted_unit_price}`, and every requested line must be priced |
| `valid_until` | `date` | No | `quotation.valid_until` | Must be today or later |
| `admin_note` | `string` | Optional | `quotation.admin_note` | |

VAT is **not** accepted: the rate comes from `store_setting` at response time (`RB-19`), and the totals are computed by the server.

### DM-58 `QuotationRejectRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `reason` | `string` | No | The audit record for the rejection | Required |

## 12. Billing models

### DM-59 `InvoiceSummary`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `invoice_number` | `string` | No | `invoice.invoice_number` | `TH-INV-YYYY-NNNNNN` (A21) |
| `order_number` | `string` | No | `sales_order.order_number` | One invoice per order (`uq_invoice_order`) |
| `status` | `InvoiceStatus` | No | `invoice.status` | `VOID` after a cancellation |
| `currency` | `string` | No | `invoice.currency` | |
| `total` | `money` | No | `invoice.total` | |
| `issued_at` | `timestamp` | No | `invoice.issued_at` | |

### DM-60 `InvoiceDetail`

DM-59 plus:

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `subtotal` | `money` | No | `invoice.subtotal` | |
| `vat_rate` | `vat_rate` | No | `invoice.vat_rate` | Snapshotted at issue (`RB-20`) |
| `vat_amount` | `money` | No | `invoice.vat_amount` | |
| `shipping_fee` | `money` | No | `invoice.shipping_fee` | |
| `billed_to` | `object` | No | The four `billed_to_*` columns | `{name, tax_registration_number, commercial_register_number, address}` |
| `seller` | `object` | No | The four `seller_*` columns | `{name, address, phone, email}` |
| `lines` | `array<InvoiceLine>` | No | `invoice_item` | |

An issued invoice is immutable (`RB-16`, `D-60`): no field in this model is writable, and there is no endpoint that updates one.

### DM-61 `InvoiceLine`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `sku` | `string` | No | `invoice_item.sku_snapshot` | |
| `name` | `string` | No | `invoice_item.name_*_snapshot` | Requested language |
| `unit_price` | `money` | No | `invoice_item.unit_price` | |
| `quantity` | `integer` | No | `invoice_item.quantity` | |
| `line_subtotal` | `money` | No | `invoice_item.line_subtotal` | |
| `line_vat_amount` | `money` | No | `invoice_item.line_vat_amount` | |
| `line_total` | `money` | No | `invoice_item.line_total` | |

### DM-62 `Payment`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `payment.id` | Used by the refund endpoints |
| `order_number` | `string` | No | `sales_order.order_number` | |
| `method` | `PaymentMethod` | No | `payment.method` | |
| `status` | `PaymentStatus` | No | `payment.status` | An attempt, not the order's rollup (`RB-27`) |
| `amount` | `money` | No | `payment.amount` | |
| `currency` | `string` | No | `payment.currency` | |
| `refunded_amount` | `money` | No | `payment.refunded_amount` | What is already refunded against this attempt |
| `refundable_amount` | `money` | No | Computed | `amount - refunded_amount`, present only when `status = COMPLETED` (`RB-26`) |
| `reference` | `string` | YES | `payment.reference` | A bank transfer reference. **Never** a card number (`RB-18`) |
| `paid_at` | `timestamp` | YES | `payment.paid_at` | Set only when the attempt completed, and the timestamp the revenue figure uses |
| `failure_code` | `string` | YES | Derived from the recorded failure | A closed machine-readable value drawn from the register in `api-error-handling.md` section 4. Present only on a `FAILED` attempt. Replaces the internal reason, which is never exposed (`AQ-11`) |
| `customer_message` | `string` | YES | Server-rendered | One sentence the customer can act on, written for them, never an internal exception message (`AQ-11`) |
| `refunded_at` | `timestamp` | YES | `payment.refunded_at` | |
| `created_at` | `timestamp` | No | `payment.created_at` | |

### DM-63 `PaymentCreateRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `method` | `PaymentMethod` | No | `payment.method` | A customer may use `SIMULATED_CARD` only; an administrator may use `CASH_ON_DELIVERY` or `BANK_TRANSFER` (`api-architecture.md` section 9.8) |
| `amount` | `money` | Optional | `payment.amount` | Defaults to the order total. May not exceed it |

Any card-shaped field (`card_number`, `cvv`, `expiry`, `card_token`) is refused as an unknown field, and the refusal is what enforces `RB-18` at the boundary.

### DM-64 `Refund`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `refund_number` | `string` | No | `refund.refund_number` | |
| `payment_id` | `integer` | No | `refund.payment_id` | |
| `amount` | `money` | No | `refund.amount` | |
| `currency` | `string` | No | `refund.currency` | |
| `status` | `RefundStatus` | No | `refund.status` | |
| `reason` | `string` | YES | `refund.reason` | Visible to the customer |
| `requested_at` | `timestamp` | No | `refund.requested_at` | |
| `processed_at` | `timestamp` | YES | `refund.processed_at` | |
| `completed_at` | `timestamp` | YES | `refund.completed_at` | |
| `customer_message` | `string` | YES | Server-rendered | The safe explanation of a `FAILED` or `REJECTED` refund, written for the customer (`AQ-11`) |
| `internal_note` | `string` | **Admin only** | `refund.internal_note` | Omitted for a customer (`api-architecture.md` section 9.8) |
| `failure_reason` | `string` | **Admin only** | `refund.failure_reason` | |
| `requested_by` | `object` | **Admin only** | `account` via `requested_by_id` | |
| `processed_by` | `object` | **Admin only** | `account` via `processed_by_id` | |
| `idempotency_key` | `string` | **Admin only** | `refund.idempotency_key` | Echoed back so a retry can be recognised |

### DM-65 `RefundCreateRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `amount` | `money` | No | `refund.amount` | Positive, not above `refundable_amount` (`RB-26`) |
| `reason` | `string` | No | `refund.reason` | |
| `internal_note` | `string` | Optional | `refund.internal_note` | |
| `idempotency_key` | `string` | No | `refund.idempotency_key` | Up to 64 characters. A repeat with the same key on the same payment returns the original refund with `200` |

The key is a **body field**, not a header, because `api-architecture.md` section 9.8 lists it in the body and because a body field is validated by the same serializer as the rest.

### DM-66 `RefundProcessRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `outcome` | `enum` | No | `refund.status` | `COMPLETE`, `FAIL` or `REJECT`. The three terminal transitions of a `PENDING` refund |
| `failure_reason` | `string` | Conditional | `refund.failure_reason` | Required when `outcome` is `FAIL` or `REJECT` (`ck_refund_failure_reason`) |

Only `COMPLETE` moves money: it raises `payment.refunded_amount` and recomputes the payment and order statuses (`RB-26`, `RB-27`).

## 13. Administration models

### DM-67 `CustomerAdminSummary`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `customer_profile.id` | **The** customer reference (`AQ-02`). No `account_id` is exposed: the account identity is not part of a customer representation, and every administrator path addresses the profile |
| `email` | `string` | No | `account.email` | |
| `first_name` | `string` | No | `account.first_name` | |
| `last_name` | `string` | No | `account.last_name` | |
| `phone` | `string` | YES | `account.phone` | |
| `status` | `AccountStatus` | No | `account.status` | |
| `customer_type` | `CustomerType` | No | `customer_profile.customer_type` | |
| `approval_status` | `ApprovalStatus` | No | `customer_profile.approval_status` | |
| `order_count` | `integer` | No | Computed | |
| `date_joined` | `timestamp` | No | `account.date_joined` | |

### DM-68 `CustomerAdminDetail`

DM-67 plus:

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `company` | `object` | YES | The five company columns | |
| `addresses_count` | `integer` | No | Computed | The addresses themselves are **not** returned: an administrator does not browse a customer's address book (`permission-matrix.md` section 5.2 names profile and company data only) |
| `recent_orders` | `array<OrderSummary>` | No | `sales_order` | Newest ten |
| `recent_quotations` | `array<QuotationSummary>` | No | `quotation` | Newest ten |
| `reviewed_by` | `object` | YES | `account` via `reviewed_by_id` | `{id, name}`. Present in the administrator view only |
| `reviewed_at` | `timestamp` | YES | `customer_profile.reviewed_at` | |
| `rejection_reason` | `string` | YES | `customer_profile.rejection_reason` | |

### DM-69 `CustomerStatusRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `status` | `AccountStatus` | No | `account.status` | `ACTIVE`, `SUSPENDED` or `DEACTIVATED` |
| `reason` | `string` | No | `audit_log.reason` | Required, because the reason is the only record of why access was removed |

Reactivation is restricted: an administrator may reactivate a customer only when the state was `SUSPENDED` and the caller is a Super Admin (`permission-matrix.md` section 5.2, A-17). A customer closed by their own action is reactivated only through `API-015`, never here.

### DM-70 `BusinessApplicationQueueItem`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `customer_profile.id` | The application is a profile state, not its own table (AQ-02) |
| `customer` | `object` | No | `account` | `{id, email, first_name, last_name}` |
| `company` | `object` | No | The five company columns | |
| `customer_type` | `CustomerType` | No | `customer_profile.customer_type` | Tells a registration apart from an upgrade |
| `approval_status` | `ApprovalStatus` | No | `customer_profile.approval_status` | |
| `submitted_at` | `timestamp` | No | `customer_profile.updated_at` | The queue is ordered by this, oldest first |

### DM-71 `ApplicationDecisionRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `reason` | `string` | Required on reject | `customer_profile.rejection_reason` | Required for a rejection (`ck_customer_profile_rejection_reason`), optional on an approval |

### DM-72 `AdminAccount`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `account.id` | |
| `email` | `string` | No | `account.email` | |
| `first_name` | `string` | No | `account.first_name` | |
| `last_name` | `string` | No | `account.last_name` | |
| `phone` | `string` | YES | `account.phone` | |
| `is_superuser` | `boolean` | No | `account.is_superuser` | The only field that distinguishes a Super Admin |
| `status` | `AccountStatus` | No | `account.status` | |
| `date_joined` | `timestamp` | No | `account.date_joined` | |
| `last_login` | `timestamp` | YES | `account.last_login` | |
| `permission_summary` | `object` | No | `admin_permission` | `{allow: [codes], deny: [codes]}`. The effective set is a separate endpoint (`API-079`) |

### DM-73 `AdminAccountCreateRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `email` | `string` | No | `account.email` | |
| `first_name` | `string` | No | `account.first_name` | |
| `last_name` | `string` | No | `account.last_name` | |
| `phone` | `string` | Optional | `account.phone` | |
| `password` | `string` | No | `account.password` | Write-only, policy-checked. A temporary password delivered out of band (A-16) |
| `is_superuser` | `boolean` | No | `account.is_superuser` | The only privilege field accepted anywhere in the API, and only on this endpoint (`RB-09`) |

`role` and `is_staff` are **not** fields: the service writes `ADMIN` and `true` (`UC-AA-17` step 4). A request that carries either is refused with `FIELD_NOT_WRITABLE`.

### DM-74 `AdminStatusRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `status` | `AccountStatus` | No | `account.status` | `ACTIVE` (reinstate) or `SUSPENDED` |
| `reason` | `string` | No | `audit_log.reason` | Required |

`DEACTIVATED` is not a valid value here: an administrator is suspended and reinstated, never closed (`UC-AA-19`).

### DM-75 `PermissionsResponse`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `baseline` | `array<string>` | No | Code | The Admin baseline from the catalogue, in catalogue order |
| `allow` | `array<string>` | No | `admin_permission` where `effect = ALLOW` | |
| `deny` | `array<string>` | No | `admin_permission` where `effect = DENY` | |
| `effective` | `array<string>` | No | Computed | Baseline minus `DENY` plus `ALLOW` (`permission-matrix.md` section 8.4). `DENY` wins |

The response is resolved for the target administrator, not for the caller, so a Super Admin can see what an administrator can actually do.

### DM-76 `PermissionsReplaceRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `permissions` | `array<object>` | No | `admin_permission` | Each entry is `{code, effect, reason}`. `effect` is `ALLOW` or `DENY` |

`PUT` replaces the whole custom set for the target, which is what makes a removal expressible (`api-architecture.md` section 9.9). A code outside the catalogue is `400 PERMISSION_CODE_UNKNOWN`; a code naming a Super Admin capability is `400 PERMISSION_CODE_UNKNOWN` too, because it is not in the catalogue at all.

### DM-77 `AuditRecord`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `id` | `integer` | No | `audit_log.id` | |
| `actor` | `object` | YES | `account` via `actor_account_id` | `{id, email, name}`. `null` when the actor row was removed; `actor_role` still says what it was |
| `actor_role` | `string` | YES | `audit_log.actor_role` | The role **at the time of the action**, not today's |
| `action` | `string` | No | `audit_log.action` | An upper-case code from the register in `api-authentication-authorization.md` section 8 |
| `target_type` | `AuditTargetType` | No | `audit_log.target_type` | |
| `target_id` | `integer` | YES | `audit_log.target_id` | |
| `target_label` | `string` | YES | `audit_log.target_label` | A readable label that survives a rename |
| `outcome` | `AuditOutcome` | No | `audit_log.outcome` | |
| `reason` | `string` | YES | `audit_log.reason` | |
| `previous_values` | `object` | YES | `audit_log.previous_values` | Only the fields that changed |
| `new_values` | `object` | YES | `audit_log.new_values` | Only the fields that changed, and never a credential (`ck_audit_log_no_secrets`) |
| `ip_address` | `string` | YES | `audit_log.ip_address` | |
| `created_at` | `timestamp` | No | `audit_log.created_at` | |

### DM-78 `StoreSettings`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `vat_rate` | `vat_rate` | No | `store_setting.vat_rate` | The one rate, never a literal (`RB-19`) |
| `shipping_fee` | `money` | No | `store_setting.shipping_fee` | Fixed or zero (`RB-06`) |
| `currency` | `string` | No | `store_setting.currency` | |
| `default_language_code` | `string` | No | `store_setting.default_language_code` | |
| `reservation_window_hours` | `integer` | No | `store_setting.reservation_window_hours` | 1 to 720 |
| `seller` | `object` | No | The four `seller_*` columns | `{legal_name, address, phone, email}`, copied onto every invoice |

### DM-79 `StoreSettingsUpdateRequest`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `vat_rate` | `vat_rate` | Optional | `store_setting.vat_rate` | Affects new documents only (`RB-20`) |
| `shipping_fee` | `money` | Optional | `store_setting.shipping_fee` | |
| `currency` | `string` | Optional | `store_setting.currency` | |
| `default_language_code` | `string` | Optional | `store_setting.default_language_code` | |
| `reservation_window_hours` | `integer` | Optional | `store_setting.reservation_window_hours` | |
| `seller` | `object` | Optional | The four `seller_*` columns | |

### DM-80 `DashboardSummary`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `pending_orders` | `integer` | No | Count of `sales_order` where `status = PENDING_REVIEW` | |
| `pending_quotations` | `integer` | No | Count of `quotation` where `status IN (SUBMITTED, UNDER_REVIEW)` | |
| `low_stock_products` | `integer` | No | Count of `inventory` where `available_quantity <= 5` (`quantity_on_hand - quantity_reserved <= 5`) | Uses the application default low-stock threshold of `5` (consistent with `API-038` `low_stock` filter); no `low_stock_threshold` database column is required in v1.1 |
| `unpaid_confirmed_orders` | `integer` | No | Count of `sales_order` where `status IN (CONFIRMED, DELIVERED)` and `payment_status = UNPAID` | |
| `revenue_current_month` | `object` | No | `{currency, gross_paid, refunded, net}` | Every figure computed by query, never stored. `gross_paid` sums `payment.amount` where `status = COMPLETED` and `paid_at` falls in the current month; `refunded` sums `refund.amount` where `status = COMPLETED` and `completed_at` falls in the same month; `net` is the difference. A pending or failed refund reduces nothing, and no order or invoice total is substituted for a completed payment (`AQ-12`). Month boundaries use `Africa/Cairo` |

### DM-81 `Health`

| Field | Type | Null | Source | Notes |
| --- | --- | --- | --- | --- |
| `status` | `string` | No | — | `"ok"`. Nothing else: a health check that reports versions or database details is an information leak |

## 14. Model index

| Model | Name | Used by |
| --- | --- | --- |
| DM-01 | Money | Every model with an amount |
| DM-02 | VatRate | DM-47, DM-54, DM-60, DM-78 |
| DM-03 | CursorPage | API-031, API-048, API-055, API-061, API-081 |
| DM-04 | NumberedPage | API-019, API-038, API-041, API-070, API-073, API-076 |
| DM-05 | ErrorEnvelope | Every failure |
| DM-06 | Error | DM-05 |
| DM-07 | FieldError | DM-06 |
| DM-08 | RegisterRequest | API-001 |
| DM-09 | LoginRequest | API-002 |
| DM-10 | TokenPair | API-001, API-002, API-003 |
| DM-11 | AccountSummary | API-002, API-012, DM-20 |
| DM-12 | Session | API-006 |
| DM-13 | ReactivationRequest | API-015 |
| DM-14 | ReactivationPreview | API-015 |
| DM-15 | PasswordResetRequest | API-008 |
| DM-16 | PasswordResetConfirmRequest | API-009 |
| DM-17 | PasswordChangeRequest | API-013 |
| DM-18 | EmailChangeRequest | API-010 |
| DM-19 | TokenConfirmRequest | API-011 |
| DM-20 | Profile | API-016, API-017 |
| DM-21 | ProfileUpdateRequest | API-017 |
| DM-22 | Address | API-019 to API-023, DM-20 |
| DM-23 | AddressWriteRequest | API-020, API-022 |
| DM-24 | BusinessApplicationRequest | API-024 |
| DM-25 | BusinessApplication | API-024, API-025 |
| DM-26 | Language | API-026 |
| DM-27 | Category | API-027, API-028, DM-30 |
| DM-28 | TranslationInput | DM-29, DM-33, DM-34 |
| DM-29 | CategoryWriteRequest | API-029, API-030 |
| DM-30 | ProductSummary | API-031 |
| DM-31 | ProductDetail | API-032 |
| DM-32 | ProductImage | API-031, API-032, API-035 to API-037 |
| DM-33 | ProductCreateRequest | API-033 |
| DM-34 | ProductUpdateRequest | API-034 |
| DM-35 | ImageUploadRequest | API-035 |
| DM-36 | ImageUpdateRequest | API-036 |
| DM-37 | StockPosition | API-038, API-039 |
| DM-38 | StockMovement | API-039, API-041 |
| DM-39 | AdjustmentRequest | API-040 |
| DM-40 | Cart | API-042, API-043, API-045, DM-45 |
| DM-41 | CartLine | DM-40 |
| DM-42 | CartItemRequest | API-043 |
| DM-43 | CartItemUpdateRequest | API-044 |
| DM-44 | CartMergeRequest | API-046 |
| DM-45 | CartMergeResult | API-046 |
| DM-46 | OrderSummary | API-048, DM-68 |
| DM-47 | OrderDetail | API-047, API-049, DM-52 |
| DM-48 | OrderLine | DM-47 |
| DM-49 | OrderCreateRequest | API-047 |
| DM-50 | OrderRejectRequest | API-051 |
| DM-51 | OrderCancelRequest | API-052 |
| DM-52 | OrderTransitionResult | API-050 to API-053, API-058 |
| DM-53 | QuotationSummary | API-055, DM-68 |
| DM-54 | QuotationDetail | API-056, API-059 |
| DM-55 | QuotationLine | DM-54 |
| DM-56 | QuotationCreateRequest | API-054 |
| DM-57 | QuotationRespondRequest | API-057 |
| DM-58 | QuotationRejectRequest | API-060 |
| DM-59 | InvoiceSummary | API-061, DM-52 |
| DM-60 | InvoiceDetail | API-062 |
| DM-61 | InvoiceLine | DM-60 |
| DM-62 | Payment | API-064, API-065 |
| DM-63 | PaymentCreateRequest | API-065 |
| DM-64 | Refund | API-066, API-067, API-068, DM-52 |
| DM-65 | RefundCreateRequest | API-067 |
| DM-66 | RefundProcessRequest | API-068 |
| DM-67 | CustomerAdminSummary | API-070 |
| DM-68 | CustomerAdminDetail | API-071 |
| DM-69 | CustomerStatusRequest | API-072 |
| DM-70 | BusinessApplicationQueueItem | API-073 |
| DM-71 | ApplicationDecisionRequest | API-074, API-075 |
| DM-72 | AdminAccount | API-076, API-077 |
| DM-73 | AdminAccountCreateRequest | API-077 |
| DM-74 | AdminStatusRequest | API-078 |
| DM-75 | PermissionsResponse | API-079, API-080 |
| DM-76 | PermissionsReplaceRequest | API-080 |
| DM-77 | AuditRecord | API-081 |
| DM-78 | StoreSettings | API-082, API-083 |
| DM-79 | StoreSettingsUpdateRequest | API-083 |
| DM-80 | DashboardSummary | API-069 |
| DM-81 | Health | API-084 |

## 15. Model-to-table map

| Table | Models that read it | Models that write it |
| --- | --- | --- |
| `account` | DM-11, DM-12, DM-20, DM-38, DM-47, DM-54, DM-62, DM-64, DM-67, DM-68, DM-72, DM-77 | DM-08, DM-13, DM-17, DM-18, DM-21, DM-69, DM-73, DM-74 |
| `customer_profile` | DM-11, DM-20, DM-25, DM-67, DM-68, DM-70 | DM-08, DM-21, DM-24 |
| `address` | DM-22, DM-49 | DM-23 |
| `language` | DM-26 | — |
| `category` | DM-27 | DM-29 |
| `category_translation` | DM-27 | DM-29 |
| `product` | DM-30, DM-31, DM-37, DM-38, DM-41 | DM-33, DM-34 |
| `product_translation` | DM-30, DM-31, DM-37, DM-41 | DM-33, DM-34 |
| `product_image` | DM-30, DM-31 | DM-35, DM-36 |
| `inventory` | DM-30, DM-37, DM-41 | DM-39 |
| `stock_movement` | DM-38, DM-39 | DM-39 |
| `cart` | DM-40 | DM-42, DM-44 |
| `cart_item` | DM-41 | DM-42, DM-43, DM-44 |
| `sales_order` | DM-46, DM-47, DM-62, DM-68 | DM-49, DM-50, DM-51 |
| `sales_order_item` | DM-48 | DM-49 |
| `invoice` | DM-59, DM-60 | — (written inside order confirmation) |
| `invoice_item` | DM-61 | — (written inside order confirmation) |
| `payment` | DM-62, DM-64 | DM-63 |
| `refund` | DM-64 | DM-65, DM-66 |
| `quotation` | DM-53, DM-54, DM-68 | DM-56, DM-57, DM-58 |
| `quotation_item` | DM-55 | DM-56, DM-57 |
| `store_setting` | DM-78 | DM-79 |
| `refresh_token` | — (never returned) | DM-08, DM-09, DM-13, DM-17, DM-18 |
| `session` | DM-12 | DM-08, DM-09, DM-13, DM-17, DM-18 |
| `audit_log` | DM-77 | Every audited write, through `accounts.record_audit` |
| `admin_permission` | DM-72, DM-75 | DM-76 |
| `account_token` | — (never returned) | DM-15, DM-16, DM-18, DM-19 |

**No model exposes a hash.** `account.password`, `account_token.token_hash`, `refresh_token.token_hash` and `session.user_agent` appear in no response model, and a test asserts their absence from every serialized body (NFR-AA-02).

## 16. What this document deliberately leaves open

Three questions the first draft carried are now decided and are not repeated here: the customer identifier is `customer_profile.id` with no `account_id` exposed (`AQ-02`), revenue is completed payments minus completed refunds on completion timestamps in `Africa/Cairo` (`AQ-12`), and a payment is recorded only against a `CONFIRMED` or `DELIVERED` order (`AQ-01`). The `must_change_password` storage question is closed too: `AQ-05` is approved and the field is derived from `account.password_changed_at`. What remains open is one deferred flow, not a shape:

| Item | Why it is not specified here | Where it is decided |
| --- | --- | --- |
| The legal company information change request model | The flow is deferred by the owner's decision, so no model exists and no field of it can be written | `AQ-06`, section 14.4 of the contract |

## 17. The operations that exchange no JSON model

Six operations carry no request or response model, and this section names them so that the model index is not read as claiming every operation has one. Each returns a status and no body; nothing in the contract is left undefined by their absence.

| Operation | Method and path | Response | Why there is no model |
| --- | --- | --- | --- |
| API-004 | `POST auth/logout/` | `204` | The refresh cookie is the only input, and the result is the absence of a session |
| API-005 | `POST auth/logout-all/` | `204` | Same, for every session of the account |
| API-007 | `DELETE auth/sessions/{id}/` | `204` | The identifier is in the path and the result is a revocation |
| API-014 | `POST auth/admin/{id}/password-reset/` | `202` | The reset link goes to the account's own email address, never to the caller, so there is nothing to return (`AQ-07`) |
| API-018 | `POST me/close/` | `204` | Closure deactivates the account and revokes its sessions; a body would describe a record the caller can no longer read |
| API-063 | `GET invoices/{invoice_number}/pdf/` | `200` `application/pdf` | The response is a document rendered on demand, not JSON (`architecture-overview.md` O6) |

**Every other operation returns one of the models in this document**, and a `204` elsewhere in the contract is a deliberate refusal to return a representation rather than a missing model.
