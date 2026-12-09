# ToolHub Database Schema

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | database-schema.md (authoritative schema specification) |
| Design version | 1.2 |
| Revision | 8, version 1.2, 10 December 2026: `admin_permission.granted_by_id` becomes required, its foreign key becomes ON DELETE RESTRICT, and the self-grant check simplifies to `granted_by_id <> account_id` (decision R21 in section 10). Revision 7, version 1.2, 10 December 2026: the correction to assumption A9 that revision 4 recorded but did not carry (finding F5 in the architecture package), and the purpose line of section 3.25 aligned with the audited event set of the approved API contract. Revision 6, version 1.2, 9 December 2026: the two approved database change requests, `account.password_changed_at` for the first-sign-in password change (`AQ-05`, decision R19 in section 10) and the `REACTIVATION` value in `ck_account_token_purpose` (`AQ-17`, decision R20 in section 10). Revision 5, version 1.2: the session entity, the audit trail, per-administrator permissions, account status and token version, the account verification token, and business approval on the customer profile. Revision 4, version 1.1: hybrid JWT authentication with refresh-token rotation and reuse detection, full and partial refunds as their own records, the four-value order payment status and five-value payment status, and the corrections to A9 and A26. Revision 3 covered quotation conversion, privilege escalation, cart ownership, e-invoicing out of scope, contact person and VAT at 14 percent; revision 2 covered stock reservation, seller details and the order lifecycle |
| Status | **Approved** by the project owner on 10 December 2026, including the three changes named in the revision line above: `account.password_changed_at` (`AQ-05`, R19), the third `account_token` purpose (`AQ-17`, R20) and the required `granted_by_id` (R21) |
| Target database | PostgreSQL 16 |
| ORM | Django ORM, custom User model in the first migration |
| Tables | 27 |
| Relationships | 45 foreign keys |

> This document is the detailed specification. `ERD.md` shows the same model as a diagram, and `data-dictionary.md` explains every column in plain language. Where a precision, length, default or constraint is stated here, this document wins.

## 1. Database overview

ToolHub stores one PostgreSQL database for the whole application. The tables are grouped by the logical module that owns them, matching the modular monolith described in the requirements baseline: accounts, localization, products, inventory, cart, orders, billing, quotations and settings.

Three shapes repeat through the model.

**Authentication state.** `session` holds one row per signed-in device: when the session started, when it was last used, its idle and absolute deadlines, the device it belongs to, and whether it is revoked and why. `refresh_token` holds one row per issued refresh token inside a session: a hash of the token, its place in the rotation chain, its expiry and its revocation. The access token is a short-lived JWT and is never stored, because it needs no server-side state.

**Account and profile.** `account` holds everything needed to sign in. `customer_profile` holds what makes a customer a customer, including the company data a business account carries. An administrator has an account and no profile. Splitting them keeps authentication data in one place and lets the business rules for business accounts live on their own table.

**Catalog text in translation rows.** `category`, `product` and `product_image` hold identity and structure. Every translatable string sits in `category_translation` or `product_translation`, one row per object per language. Nothing about the catalog is stored twice for Arabic and English.

**The audit trail and per-account grants.** `audit_log` records every administrative action with the values before and after it, and `admin_permission` holds the per-administrator grants and denials that sit on top of the role baseline. Both hang off `account` and neither changes a business document.

**Documents that copy what they need.** An order copies the shipping address, the shipping fee, the VAT rate and every product name and price it sells. An invoice copies its own financial breakdown and the billed party's details. The copies are deliberate: a document must still read correctly after the catalog, the settings or the customer's address book have changed.

### 1.1 Table map

| # | Table | Module | Purpose |
| --- | --- | --- | --- |
| 1 | `account` | accounts | Stores every authenticated identity: customers and administrators. This is the project's custom Django User model, created in the first migration. It holds authentication data only; customer-specific data lives in customer_profile. |
| 2 | `customer_profile` | accounts | Holds the customer-specific half of a customer account: whether the customer is an individual or a business, and the company data that only a business account carries. |
| 3 | `address` | accounts | Stores the saved delivery addresses a customer can choose from at checkout. Addresses are convenience data: an order keeps its own copy, so editing or deleting an address never changes a past order. |
| 4 | `language` | localization | Lists the languages the application serves and records which one the catalog presents as the default. The translation fallback itself is `store_setting.default_language_code`, not this table. Translation tables reference it so a translation cannot point at a language the application does not support. |
| 5 | `category` | products | Groups products into the catalog categories customers browse. The category itself holds only identity and lifecycle; its names live in category_translation. |
| 6 | `category_translation` | localization | One row per category per language, holding the translated category name and description. |
| 7 | `product` | products | The catalog item: the HAZET article number, its category, its standard price and its lifecycle state. Text content lives in product_translation; stock lives in inventory. |
| 8 | `product_translation` | localization | One row per product per language, holding the translated product name and description. |
| 9 | `product_image` | products | Images attached to a product, with one image marked as the primary picture used in listings and on the product page. |
| 10 | `inventory` | inventory | Current stock position of a product: exactly one row per product holding the quantity on hand and the quantity reserved by orders that are still waiting for confirmation. It is the row checkout and confirmation lock and update. |
| 11 | `stock_movement` | inventory | An append-only ledger of every change to a stock position: the reservation made when an order is placed, the release of that reservation, the deduction made when an order is confirmed, the restoration made when a confirmed order is cancelled, and manual corrections made by an administrator. |
| 12 | `cart` | cart | The persistent shopping cart of a registered customer. One cart per customer, holding the items the customer intends to buy. |
| 13 | `cart_item` | cart | One product line inside a cart, with the quantity the customer intends to buy. |
| 14 | `sales_order` | orders | A customer's order: the document created at checkout, which reserves stock, is reviewed and confirmed or rejected by an administrator, and carries the financial totals, the shipping address, the shipping fee and the reservation deadline that applied at the time of purchase. |
| 15 | `sales_order_item` | orders | One product line of an order, with the quantity, the unit price and the product text exactly as they were at the moment of sale. |
| 16 | `invoice` | billing | The financial document issued for a confirmed order. It keeps its own copy of the financial breakdown, the VAT rate and the billed party's details. |
| 17 | `invoice_item` | billing | One billed line of an invoice, with its own copy of the quantity, unit price and product text, plus a link to the order line it bills. |
| 18 | `payment` | billing | A simulated payment attempt against an order: method, amount and outcome. No card data is stored, because no real gateway is used. |
| 19 | `quotation` | quotations | A request for quotation (RFQ): the customer's bulk request, the administrator's response with quoted prices, and the validity period of that response. |
| 20 | `quotation_item` | quotations | One product line of an RFQ: the requested quantity, the product text at request time, and the unit price the administrator quoted for it. |
| 21 | `store_setting` | store_settings | The single row of application-wide commercial settings: the VAT rate, the fixed shipping fee, the currency and the default language. |
| 22 | `refresh_token` | accounts | One row per issued refresh token, holding its hash, its session, its expiry and its revocation state. It is what makes rotation, single use and reuse detection enforceable. The access token is never stored. |
| 23 | `refund` | billing | One refund operation against a completed payment, full or partial, with its own status, requester, reason and idempotency key. |
| 24 | `session` | accounts | One signed-in device: when it started, when it was last used, its idle and absolute deadlines, the device description, and its revocation state. It is what a customer sees in the session list and what a revocation ends. Refresh tokens belong to it. |
| 25 | `audit_log` | accounts | One administrative action, with the actor, the action, the target, the outcome, the reason and the values before and after. Append only. It is the record every administrative decision is checked against. |
| 26 | `admin_permission` | accounts | One per-administrator grant or denial, on top of the Admin role baseline. A `DENY` removes a baseline permission, an `ALLOW` adds one, and the catalogue of valid codes excludes every Super Admin capability. |
| 27 | `account_token` | accounts | One single-use, purpose-bound verification token, for an email change or a password reset. Only its hash is stored. |

## 2. Conventions

**Naming.** Tables are singular `snake_case` nouns (`sales_order`, `cart_item`). Foreign key columns are `<referenced_table>_id`, or `<role>_id` when a table references the same target twice (`confirmed_by_id`, `performed_by_id`). Booleans start with `is_`. Timestamps end in `_at` and are `TIMESTAMPTZ`; dates end in `_on` or, where the business word is clearer, `_until`. No abbreviations other than `sku`, `vat` and `id`. The user table is called `account` because `user` is a reserved word in PostgreSQL.

**Primary keys.** Every table has a single `BIGINT` surrogate primary key, generated by the database (Django `BigAutoField`). Business identifiers (`sku`, `email`, `order_number`, `invoice_number`, `quotation_number`) are unique columns, never primary keys, so an identifier can change format without rewriting references. `language` is the one exception: its natural key, the ISO 639-1 code, is a short, stable, meaningful key, and `store_setting` uses `SMALLINT` because it holds a single row.

**Timestamps.** All timestamps are `TIMESTAMPTZ` and are stored in UTC. Django runs with `USE_TZ = True` and renders them in `Africa/Cairo` for the user. `created_at` defaults to `now()`; `updated_at` is refreshed on every write.

**Money and rates.** Every monetary column is `NUMERIC(12,2)`: up to 9,999,999,999.99 in the smallest unit of the currency. Every rate is `NUMERIC(5,4)` and holds a fraction rather than a percentage, so a VAT rate of 14 percent is `0.1400`. No floating-point column exists anywhere in the model. The currency is carried as `CHAR(3)` holding an ISO 4217 code, defaulting to `EGP`.

**Enumerations.** Status and type columns are `VARCHAR` with a named `CHECK` constraint listing the allowed values. PostgreSQL `ENUM` types were rejected: adding a value to an enum type is a schema change with its own migration quirks, while a `CHECK` is a normal constraint. Django `TextChoices` will hold the same value lists in code, and a test will compare them against the constraint definitions so the two cannot drift.

**Deletion policy.** `RESTRICT` is the default for anything a business document depends on. `CASCADE` appears only inside an owned aggregate: a translation dies with its object, a cart item with its cart, an order line with its order, an invoice line with its invoice. `SET NULL` appears where the reference is informational, such as which administrator confirmed an order. Accounts and products are deactivated, never deleted, once they own history: `account.status` since v1.2, `product.is_active` and `category.is_active` as before.

**Nullability.** A column is nullable only when the absence of a value is itself meaningful: an order that has not been confirmed has no `confirmed_at`, a quotation that has not been quoted has no `quoted_total`, an individual customer has no company name. Empty strings are not used as a substitute for `NULL`.

**Uniqueness.** Unique rules are written as named unique indexes, including partial ones (`UNIQUE (customer_id) WHERE is_default`), so a rule like "at most one primary image per product" is enforced by the database rather than by hope.

**What is deliberately absent.** No `JSONB` column outside `audit_log`, because no other requirement needs a schemaless blob. The one exception is approved: `audit_log.previous_values` and `audit_log.new_values` hold a per-action value map whose shape differs by action, so a fixed column set cannot hold it and a serialised string could not be queried. No array columns. No triggers or stored procedures in this phase: every multi-row rule is listed in section 4 with the transaction that enforces it. No second audit mechanism: `stock_movement` is the record of every stock change and `audit_log` is the record of every administrative action, and neither substitutes for the other.

**Indexes.** Only indexes with a named query path behind them are created. Each table lists the reason next to its indexes, and section 5 maps every hot query to the index that serves it. Primary keys and unique constraints are indexed automatically; nothing else is added speculatively.

**Extensions.** One extension is required: `pg_trgm`, created by the first migration. It backs the two GIN indexes that make Arabic and English product search usable. No other extension is used, and no PostgreSQL `ENUM` type is defined.

## 3. Tables

### 3.1 `account`

**Module:** accounts

**Purpose:** Stores every authenticated identity: customers and administrators. This is the project's custom Django User model, created in the first migration. It holds authentication data only; customer-specific data lives in customer_profile.

**Why it exists:** The project requires a custom User model from the first migration, and requires customer data to be separated from authentication data.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. Never exposed as a business identifier. |
| `email` | `VARCHAR(254)` | No |  | NO | Yes |  | Login identifier and the only credential used to sign in. |
| `password` | `VARCHAR(128)` | No |  | NO | No |  | Django password hash (PBKDF2 by default). Never a plaintext password. |
| `first_name` | `VARCHAR(100)` | No |  | NO | No | `''` | Given name of the person behind the account. |
| `last_name` | `VARCHAR(100)` | No |  | NO | No | `''` | Session name of the person behind the account. |
| `phone` | `VARCHAR(20)` | No |  | YES | Yes |  | Contact phone number in international format. |
| `role` | `VARCHAR(10)` | No |  | NO | No | `'CUSTOMER'` | Authorisation role of the account: CUSTOMER or ADMIN. |
| `is_staff` | `BOOLEAN` | No |  | NO | No | `false` | Whether the account may use the administrative dashboard. |
| `is_superuser` | `BOOLEAN` | No |  | NO | No | `false` | Super Admin elevation flag on an ADMIN account; may create other Admin accounts. |
| `status` | `VARCHAR(12)` | No |  | NO | No | `'ACTIVE'` | Account lifecycle state: `ACTIVE`, `SUSPENDED` or `DEACTIVATED`. Only an `ACTIVE` account may sign in or reach a protected endpoint. It replaces the `is_active` boolean of v1.1, which could not tell a temporary suspension from a permanent deactivation. |
| `token_version` | `INTEGER` | No |  | NO | No | `0` | Raised whenever every access token already issued to this account must stop being accepted: a password change, a password reset, an email change, a forced sign-out, a suspension or a deactivation. The access token carries the version it was issued with, and a mismatch is a 401. |
| `date_joined` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | When the account was created. |
| `last_login` | `TIMESTAMPTZ` | No |  | YES | No |  | When the account last signed in successfully. |
| `password_changed_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When the account holder last set a password of their own. NULL means the account still carries the password it was provisioned with, so the first-sign-in change is still owed (`A-16`). Populated by `API-013` and by a completed `API-009` reset, and by registration, where the customer chooses the password; left NULL when `API-077` creates an administrator with a temporary password. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_account_role` | `role IN ('CUSTOMER','ADMIN')` | Only the two approved role values exist. |
| `ck_account_role_staff` | `(role = 'ADMIN') = is_staff` | An ADMIN is always staff and a CUSTOMER is never staff. |
| `ck_account_superuser_staff` | `NOT is_superuser OR is_staff` | Super Admin is an elevation on an Admin account, not a third role. |
| `ck_account_status` | `status IN ('ACTIVE','SUSPENDED','DEACTIVATED')` | Only the three approved account states exist. |
| `ck_account_token_version` | `token_version >= 0` | The version only ever moves forward, so a comparison against it cannot be satisfied by an older token. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_account_email` | UNIQUE (email) | Login lookup and duplicate prevention. |
| `uq_account_phone` | UNIQUE (phone) WHERE phone IS NOT NULL | One account per phone number, while allowing empty phone values. |
| `ix_account_role_status` | (role, status) | Admin customer lists and dashboard counts filter on role and account state. |

**Implementation notes**

- The table is named `account` because `user` is a reserved word in PostgreSQL.
- Django's built-in Groups and Permissions tables are still not part of this design. Authorisation is role-based, and the only per-account grants are the `admin_permission` rows added in v1.2, which the application's own permission classes read. Django's `auth` machinery is not used to evaluate them.
- `status` is the single source of truth for whether an account may authenticate. There is no `is_active` column on `account`; a query that asks "may this account act" reads `status = 'ACTIVE'`.
- `token_version` is what makes a password change, a password reset, an email change, a forced sign-out, a suspension or a deactivation reach access tokens that were already issued. The access token carries the version as a claim, and the permission layer compares it with the account row on every request. Without it, a token issued a moment before a password change would stay valid for its full fifteen minutes.
- `password_changed_at` is the only storage `A-16` needs. It is NULL until the account holder sets a password of their own, so an account created by `API-077` starts NULL and registration sets it in the transaction that creates the account. The sign-in service reads it on every authenticated request and refuses every operation except the four documented exemptions with `403 PASSWORD_CHANGE_REQUIRED` until it is set. No constraint enforces the gate: a check constraint can see a timestamp but not which password is in force, so the gate belongs to the service layer.
- The three status values mean different things operationally, even though all three deny access: `SUSPENDED` is a reversible administrative hold, `DEACTIVATED` is the closure a customer chooses for their own account; an administrative closure is `SUSPENDED`, not `DEACTIVATED`, and both are recorded with a reason in `audit_log`. The allowed transitions and who may perform them: `ACTIVE` to `SUSPENDED`, and `SUSPENDED` back to `ACTIVE`, only by a Super Admin; `ACTIVE` to `DEACTIVATED` by the customer for their own account, by a Super Admin for an Admin account, or by the system; and `DEACTIVATED` back to `ACTIVE` only by the account's own owner through the explicit self-service reactivation flow described in the accounts use case specification, after identity verification and confirmation, never by an Admin, and by a Super Admin only for an account a Super Admin had suspended. Every transition is recorded in `audit_log` as one row with `action`, `target_type = 'ACCOUNT'`, `target_id`, `previous_values` holding the previous status, `reason`, `actor_account_id` (NULL for a system transition) and the `actor_role` snapshot, so the status history is append-only and an earlier status is never overwritten. The transitions are enforced in the service layer, not by a constraint, because a constraint can see a row's state but not the path it took.

### 3.2 `customer_profile`

**Module:** accounts

**Purpose:** Holds the customer-specific half of a customer account: whether the customer is an individual or a business, and the company data that only a business account carries.

**Why it exists:** Rule 21 requires company data for business accounts and its absence for individual accounts, which does not belong on the authentication table.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `account_id` | `BIGINT` | No | `account.id` ON DELETE CASCADE | NO | Yes |  | The account this profile belongs to. One profile per customer account. |
| `customer_type` | `VARCHAR(10)` | No |  | NO | No | `'INDIVIDUAL'` | Whether the customer buys as an individual or on behalf of a company. |
| `company_name` | `VARCHAR(150)` | No |  | YES | No |  | Registered company name. Required for a business account. |
| `tax_registration_number` | `VARCHAR(30)` | No |  | YES | No |  | Egyptian tax registration number (البطاقة الضريبية). |
| `commercial_register_number` | `VARCHAR(30)` | No |  | YES | No |  | Commercial register number (السجل التجاري). |
| `contact_person_name` | `VARCHAR(150)` | No |  | YES | No |  | The person who buys on behalf of the company. |
| `contact_person_phone` | `VARCHAR(20)` | No |  | YES | No |  | Direct phone number of the company's contact person. |
| `contact_person_email` | `VARCHAR(254)` | No |  | YES | No |  | Email address of the company's contact person. |
| `approval_status` | `VARCHAR(20)` | No |  | NO | No | `'NOT_REQUIRED'` | Business approval state: `NOT_REQUIRED`, `PENDING_REVIEW`, `APPROVED` or `REJECTED`. `NOT_REQUIRED` is the only value an individual customer can hold. It gates business privileges and never changes `account.role`. |
| `reviewed_by_id` | `BIGINT` | No | `account.id` ON DELETE SET NULL | YES | No |  | Administrator who approved or rejected the application. Required once the status is `APPROVED` or `REJECTED`. |
| `reviewed_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When the decision was taken. Required once the status is `APPROVED` or `REJECTED`. |
| `rejection_reason` | `TEXT` | No |  | YES | No |  | Why the application was rejected. Required when the status is `REJECTED`, so the customer can correct and resubmit. |
| `preferred_language_code` | `VARCHAR(5)` | No | `language.code` ON DELETE RESTRICT | NO | No | `'ar'` | Interface and document language for this customer. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_customer_profile_type` | `customer_type IN ('INDIVIDUAL','BUSINESS')` | Only the two approved customer types exist. |
| `ck_customer_profile_company_fields` | `(customer_type = 'BUSINESS' AND company_name IS NOT NULL AND tax_registration_number IS NOT NULL AND commercial_register_number IS NOT NULL AND contact_person_name IS NOT NULL) OR (customer_type = 'INDIVIDUAL' AND company_name IS NULL AND tax_registration_number IS NULL AND commercial_register_number IS NULL AND contact_person_name IS NULL AND contact_person_phone IS NULL AND contact_person_email IS NULL)` | Rule 21 enforced declaratively: company data exists for business accounts and is absent for individuals. |
| `ck_customer_profile_contact_reachable` | `customer_type <> 'BUSINESS' OR contact_person_phone IS NOT NULL OR contact_person_email IS NOT NULL` | A business account's contact person can actually be reached: the name alone is not enough to confirm a bulk order. |
| `ck_customer_profile_approval_status` | `approval_status IN ('NOT_REQUIRED','PENDING_REVIEW','APPROVED','REJECTED')` | Only the four approved approval states exist. |
| `ck_customer_profile_approval_individual` | `approval_status = 'NOT_REQUIRED' OR customer_type = 'BUSINESS'` | An individual customer is never in a business review state, so approval cannot be attached to the wrong kind of profile. |
| `ck_customer_profile_approval_decided` | `(approval_status IN ('APPROVED','REJECTED') AND reviewed_by_id IS NOT NULL AND reviewed_at IS NOT NULL) OR approval_status IN ('NOT_REQUIRED','PENDING_REVIEW')` | A decided application always records who decided it and when, which is what makes the decision auditable from the row itself. |
| `ck_customer_profile_rejection_reason` | `approval_status <> 'REJECTED' OR rejection_reason IS NOT NULL` | A rejection always says why, because the customer has to know what to correct before resubmitting. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_customer_profile_account` | UNIQUE (account_id) | Enforces the one-to-one relationship with account. |
| `ix_customer_profile_type` | (customer_type) | Admin customer lists filter and count by customer type. |
| `ix_customer_profile_approval` | (approval_status, updated_at DESC) | The business review queue: pending applications, oldest submission first once ordered, and counts by approval state. |

**Referential actions**

- `account_id` → `account.id`, ON DELETE CASCADE, ON UPDATE RESTRICT.
- `preferred_language_code` → `language.code`, ON DELETE RESTRICT, ON UPDATE RESTRICT.
- `reviewed_by_id` → `account.id`, ON DELETE SET NULL, ON UPDATE RESTRICT. The decision stays readable if the reviewing administrator's account is ever removed; accounts are deactivated rather than deleted, so this is a safety net.

**Implementation notes**

- A business account is still a single login; the company is described by this profile, not by extra user rows.
- `approval_status` is a property of the profile, never of the account. A business customer holds `role = 'CUSTOMER'` in every approval state, and approval changes nothing about what the account may authenticate against.
- A rejected business customer keeps `customer_type = 'BUSINESS'` and `approval_status = 'REJECTED'`. It is never converted into an individual customer; it keeps every ordinary customer right and none of the business ones.
- A rejected application may be corrected and resubmitted: the service sets `approval_status` back to `PENDING_REVIEW` and clears `reviewed_by_id`, `reviewed_at` and `rejection_reason`. The earlier decision survives in `audit_log`, not in this row.
- A rejected **upgrade** is different. When an individual customer requests a business upgrade and the request is refused, the profile returns to `customer_type = 'INDIVIDUAL'` with `approval_status = 'NOT_REQUIRED'` and the company fields cleared, because `ck_customer_profile_company_fields` forbids company data on an individual profile. A rejected registration stays a business profile; a rejected upgrade reverts.
- The contact person's own phone number is not stored in v1.0; the account phone and the order shipping phone cover it.

### 3.3 `address`

**Module:** accounts

**Purpose:** Stores the saved delivery addresses a customer can choose from at checkout. Addresses are convenience data: an order keeps its own copy, so editing or deleting an address never changes a past order.

**Why it exists:** Customers need more than one delivery address, and orders must survive address edits.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `customer_id` | `BIGINT` | No | `customer_profile.id` ON DELETE CASCADE | NO | No |  | Owner of the address. |
| `label` | `VARCHAR(50)` | No |  | YES | No |  | Short customer-chosen name for the address. |
| `recipient_name` | `VARCHAR(150)` | No |  | NO | No |  | Name of the person receiving the shipment. |
| `phone` | `VARCHAR(20)` | No |  | NO | No |  | Phone number the courier calls. |
| `line1` | `VARCHAR(200)` | No |  | NO | No |  | Street address, building and street number. |
| `line2` | `VARCHAR(200)` | No |  | YES | No |  | Second address line: floor, apartment, landmark. |
| `city` | `VARCHAR(100)` | No |  | NO | No |  | City or district of the delivery address. |
| `governorate` | `VARCHAR(100)` | No |  | NO | No |  | Egyptian governorate of the delivery address. |
| `postal_code` | `VARCHAR(20)` | No |  | YES | No |  | Postal code, when the customer supplies one. |
| `country` | `VARCHAR(100)` | No |  | NO | No | `'Egypt'` | Country of the delivery address. |
| `is_default` | `BOOLEAN` | No |  | NO | No | `false` | Whether this is the address preselected at checkout. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints:** none on this table.

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `ix_address_customer` | (customer_id) | Loading a customer's address book. |
| `uq_address_default_per_customer` | UNIQUE (customer_id) WHERE is_default | At most one default address per customer. |

**Referential actions**

- `customer_id` → `customer_profile.id`, ON DELETE CASCADE, ON UPDATE RESTRICT.

**Implementation notes**

- An order does not reference this table. It copies the address fields it needs (ship_* columns).
- Deleting an address cascades only within the address book; orders are unaffected.

### 3.4 `language`

**Module:** localization

**Purpose:** Lists the languages the application serves and records which one the catalog presents as the default. The translation fallback is `store_setting.default_language_code`, which this flag mirrors; it is not read for the fallback. Translation tables reference it so a translation cannot point at a language the application does not support.

**Why it exists:** Rule 22 needs a defined language set and a defined fallback for missing translations.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `code` | `VARCHAR(5)` | Yes |  | NO | No |  | ISO 639-1 language code, used as the primary key. |
| `name` | `VARCHAR(50)` | No |  | NO | No |  | Language name as its speakers write it. |
| `is_default` | `BOOLEAN` | No |  | NO | No | `false` | Whether this language is the default the catalog presents. It mirrors `store_setting.default_language_code`, which is the only source for the translation fallback. |
| `is_active` | `BOOLEAN` | No |  | NO | No | `true` | Whether the language is offered in the interface. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints:** none on this table.

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_language_default` | UNIQUE (is_default) WHERE is_default | At most one row can carry the default flag, so the flag cannot name a second default beside the configured one. |

**Implementation notes**

- Seeded with ('ar','العربية',true) and ('en','English',false), and `store_setting.default_language_code` is seeded to `'ar'`, so the flag and the setting name the same language from the first migration. A later change to the setting (`API-083`) must move the flag to the same row in the same transaction, because the partial unique index allows only one.
- Adding a third language later needs no schema change.

### 3.5 `category`

**Module:** products

**Purpose:** Groups products into the catalog categories customers browse. The category itself holds only identity and lifecycle; its names live in category_translation.

**Why it exists:** Products must belong to categories, and category names are translatable.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `is_active` | `BOOLEAN` | No |  | NO | No | `true` | Whether the category is shown in the storefront. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints:** none on this table.

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `ix_category_active` | (is_active) | Storefront category menu filters on the active flag. |

**Implementation notes**

- Categories are a flat list in v1.0. A nullable parent_id can be added later without rewriting data.

### 3.6 `category_translation`

**Module:** localization

**Purpose:** One row per category per language, holding the translated category name and description.

**Why it exists:** Rule 22: translatable text lives in translation rows, not in duplicated columns on category.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `category_id` | `BIGINT` | No | `category.id` ON DELETE CASCADE | NO | No |  | The translated category. |
| `language_code` | `VARCHAR(5)` | No | `language.code` ON DELETE RESTRICT | NO | No |  | Language of this translation. |
| `name` | `VARCHAR(150)` | No |  | NO | No |  | Category name in this language. |
| `description` | `TEXT` | No |  | YES | No |  | Optional longer category description in this language. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints:** none on this table.

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_category_translation` | UNIQUE (category_id, language_code) | One translation row per category per language. |
| `ix_category_translation_language` | (language_code, name) | Listing categories in one language in menu order. |

**Referential actions**

- `category_id` → `category.id`, ON DELETE CASCADE, ON UPDATE RESTRICT.
- `language_code` → `language.code`, ON DELETE RESTRICT, ON UPDATE RESTRICT.

**Implementation notes**

- The API returns the requested language and falls back to the default language when a row is missing.

### 3.7 `product`

**Module:** products

**Purpose:** The catalog item: the HAZET article number, its category, its standard price and its lifecycle state. Text content lives in product_translation; stock lives in inventory.

**Why it exists:** Products must be identifiable by a unique SKU, priced, categorised and deactivatable.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key; the identifier used by every other table. |
| `sku` | `VARCHAR(64)` | No |  | NO | Yes |  | HAZET article number. A string because article numbers contain '/' and '-'. |
| `category_id` | `BIGINT` | No | `category.id` ON DELETE RESTRICT | NO | No |  | Category the product belongs to. |
| `price` | `NUMERIC(12,2)` | No |  | NO | No |  | Standard unit price, excluding VAT. |
| `currency` | `CHAR(3)` | No |  | NO | No | `'EGP'` | Currency of the price. |
| `is_active` | `BOOLEAN` | No |  | NO | No | `true` | Whether the product is visible and orderable in the storefront. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_product_price` | `price >= 0` | A price can never be negative. |
| `ck_product_currency` | `currency ~ '^[A-Z]{3}$'` | Currency is a three-letter upper-case ISO code. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_product_sku` | UNIQUE (sku) | Rule 12: SKU is unique. |
| `ix_product_category_active_id` | (category_id, is_active, id) | Storefront category listing: filters on category and active state and pages by id, so one index serves the filter and the keyset order. |
| `ix_product_active` | (id) WHERE is_active | Partial index for the public catalog, which only ever lists active products. |

**Referential actions**

- `category_id` → `category.id`, ON DELETE RESTRICT, ON UPDATE RESTRICT.

**Implementation notes**

- A single brand is in scope, so there is no brand table. Adding one later is an additive migration.
- Variants and sets are out of scope (requirements v2 change log, item 7).

### 3.8 `product_translation`

**Module:** localization

**Purpose:** One row per product per language, holding the translated product name and description.

**Why it exists:** Rule 22: bilingual product text lives in translation rows, one per language.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `product_id` | `BIGINT` | No | `product.id` ON DELETE CASCADE | NO | No |  | The translated product. |
| `language_code` | `VARCHAR(5)` | No | `language.code` ON DELETE RESTRICT | NO | No |  | Language of this translation. |
| `name` | `VARCHAR(200)` | No |  | NO | No |  | Product name in this language. |
| `description` | `TEXT` | No |  | YES | No |  | Product description in this language. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints:** none on this table.

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_product_translation` | UNIQUE (product_id, language_code) | One translation row per product per language. |
| `ix_product_translation_language` | (language_code, name) | Language-scoped ordering and exact-prefix lookups. |
| `ix_product_translation_name_trgm` | USING gin (name gin_trgm_ops) | Arabic and English product search: substring and fuzzy matching on the product name, in the requested language. |
| `ix_product_translation_description_trgm` | USING gin (description gin_trgm_ops) | The same search over the product description. |

**Referential actions**

- `product_id` → `product.id`, ON DELETE CASCADE, ON UPDATE RESTRICT.
- `language_code` → `language.code`, ON DELETE RESTRICT, ON UPDATE RESTRICT.

**Implementation notes**

- Fallback order: requested language, then the default language from `store_setting.default_language_code`.
- The two GIN indexes need the pg_trgm extension, created by the first migration. They serve ILIKE '%term%' and the similarity operators, which is the documented search strategy in section 5.
- Description is nullable, so the GIN index is smaller than it looks: rows with no description are not indexed.

### 3.9 `product_image`

**Module:** products

**Purpose:** Images attached to a product, with one image marked as the primary picture used in listings and on the product page.

**Why it exists:** Product images may be associated with products, and a product usually needs more than one.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `product_id` | `BIGINT` | No | `product.id` ON DELETE CASCADE | NO | No |  | The pictured product. |
| `image` | `VARCHAR(255)` | No |  | NO | No |  | Storage path or key of the image file. |
| `alt_text` | `VARCHAR(200)` | No |  | YES | No |  | Accessible alternative text for the image. |
| `is_primary` | `BOOLEAN` | No |  | NO | No | `false` | Whether this is the product's main image. |
| `display_order` | `SMALLINT` | No |  | NO | No | `0` | Order of the image inside the product gallery. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_product_image_display_order` | `display_order >= 0` | Gallery positions cannot be negative. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `ix_product_image_product` | (product_id, display_order) | Loading a product gallery in order. |
| `uq_product_image_primary` | UNIQUE (product_id) WHERE is_primary | At most one primary image per product. |

**Referential actions**

- `product_id` → `product.id`, ON DELETE CASCADE, ON UPDATE RESTRICT.

### 3.10 `inventory`

**Module:** inventory

**Purpose:** Current stock position of a product: exactly one row per product holding the quantity on hand and the quantity reserved by orders that are still waiting for confirmation. It is the row checkout and confirmation lock and update.

**Why it exists:** Stock must be tracked per product, must never go negative, must never be promised to two customers, and is written by the inventory module, not the catalog.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `product_id` | `BIGINT` | No | `product.id` ON DELETE CASCADE | NO | Yes |  | The product whose stock this row tracks. Exactly one row per product. |
| `quantity_on_hand` | `INTEGER` | No |  | NO | No | `0` | Units physically in stock, including units already reserved by an order. |
| `quantity_reserved` | `INTEGER` | No |  | NO | No | `0` | Units held for orders that are waiting for confirmation. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_inventory_quantity_non_negative` | `quantity_on_hand >= 0` | Rule 15: inventory must never become negative, enforced in the database as well as the application. |
| `ck_inventory_reserved_non_negative` | `quantity_reserved >= 0` | A reservation count cannot be negative. |
| `ck_inventory_reserved_within_stock` | `quantity_reserved <= quantity_on_hand` | A product can never hold more units reserved than it has on hand, so available stock can never be negative. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_inventory_product` | UNIQUE (product_id) | Enforces the one-to-one relationship with product. |
| `ix_inventory_available` | ((quantity_on_hand - quantity_reserved)) | Admin stock screens and the storefront sort and filter by available quantity, which is this expression. |

**Referential actions**

- `product_id` → `product.id`, ON DELETE CASCADE, ON UPDATE RESTRICT.

**Implementation notes**

- Available quantity is not a stored column: it is `quantity_on_hand - quantity_reserved`, so the two stored values can never disagree with a third one.
- The row is created together with its product (quantity 0) so every product always has a stock position.
- It is a separate table rather than a column on product because stock is owned by the inventory module, is locked and written during order confirmation, and grows into movements without touching the catalog table.

### 3.11 `stock_movement`

**Module:** inventory

**Purpose:** An append-only ledger of every change to a stock position: the reservation made when an order is placed, the release of that reservation, the deduction made when an order is confirmed, the restoration made when a confirmed order is cancelled, and manual corrections made by an administrator.

**Why it exists:** It makes 'a reservation is released once' and 'inventory is deducted exactly once per confirmed order' database guarantees through partial unique indexes, and it leaves an audit trail for every stock change.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `product_id` | `BIGINT` | No | `product.id` ON DELETE RESTRICT | NO | No |  | Product whose stock position changed. |
| `sales_order_id` | `BIGINT` | No | `sales_order.id` ON DELETE RESTRICT | YES | No |  | The order that caused the movement. NULL for manual adjustments. |
| `movement_type` | `VARCHAR(30)` | No |  | NO | No |  | What caused the movement. |
| `quantity_delta` | `INTEGER` | No |  | NO | No |  | Signed change applied to quantity on hand. Zero for a pure reservation or release. |
| `reserved_delta` | `INTEGER` | No |  | NO | No |  | Signed change applied to quantity reserved. Zero for a deduction, a restoration or a manual adjustment. |
| `quantity_on_hand_after` | `INTEGER` | No |  | NO | No |  | Quantity on hand immediately after this movement. |
| `quantity_reserved_after` | `INTEGER` | No |  | NO | No |  | Quantity reserved immediately after this movement. |
| `performed_by_id` | `BIGINT` | No | `account.id` ON DELETE SET NULL | YES | No |  | Administrator who performed a manual adjustment, or the customer or administrator who cancelled the order. NULL for system movements. |
| `reason` | `VARCHAR(200)` | No |  | YES | No |  | Why the stock changed. Required for manual adjustments, and used for a cancellation or an expiry. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_stock_movement_type` | `movement_type IN ('ORDER_RESERVATION','ORDER_RESERVATION_RELEASE','ORDER_CONFIRMATION','ORDER_CANCELLATION','ADMIN_ADJUSTMENT')` | Only the five approved movement kinds exist. |
| `ck_stock_movement_direction` | `(movement_type = 'ORDER_RESERVATION' AND quantity_delta = 0 AND reserved_delta > 0) OR (movement_type = 'ORDER_RESERVATION_RELEASE' AND quantity_delta = 0 AND reserved_delta < 0) OR (movement_type = 'ORDER_CONFIRMATION' AND quantity_delta < 0 AND reserved_delta <= 0) OR (movement_type = 'ORDER_CANCELLATION' AND quantity_delta > 0 AND reserved_delta = 0) OR (movement_type = 'ADMIN_ADJUSTMENT' AND reserved_delta = 0 AND quantity_delta <> 0)` | Each movement kind can only move the figure it is meant to move, in the direction it is meant to move it. A reservation never changes quantity on hand, and a deduction never raises it. |
| `ck_stock_movement_after` | `quantity_on_hand_after >= 0 AND quantity_reserved_after >= 0` | No movement may leave a negative stock position. |
| `ck_stock_movement_after_within` | `quantity_reserved_after <= quantity_on_hand_after` | The recorded position after a movement still obeys the reserved-within-stock rule. |
| `ck_stock_movement_order_link` | `(movement_type = 'ADMIN_ADJUSTMENT' AND sales_order_id IS NULL) OR (movement_type <> 'ADMIN_ADJUSTMENT' AND sales_order_id IS NOT NULL)` | Every order movement names its order; a manual adjustment never does. |
| `ck_stock_movement_reason` | `movement_type <> 'ADMIN_ADJUSTMENT' OR reason IS NOT NULL` | Every manual correction states a reason. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_stock_movement_order_reservation` | UNIQUE (sales_order_id, product_id) WHERE movement_type = 'ORDER_RESERVATION' | An order reserves a given product exactly once. |
| `uq_stock_movement_order_release` | UNIQUE (sales_order_id, product_id) WHERE movement_type = 'ORDER_RESERVATION_RELEASE' | A reservation is released exactly once, so a repeated release cannot inflate available stock. |
| `uq_stock_movement_order_confirmation` | UNIQUE (sales_order_id, product_id) WHERE movement_type = 'ORDER_CONFIRMATION' | An order deducts a given product's stock exactly once, enforced by the database. |
| `uq_stock_movement_order_cancellation` | UNIQUE (sales_order_id, product_id) WHERE movement_type = 'ORDER_CANCELLATION' | A confirmed order restores a given product's stock at most once. |
| `ix_stock_movement_product` | (product_id, created_at DESC) | Product stock history in the admin screen. |
| `ix_stock_movement_order` | (sales_order_id, created_at) | The stock history of one order, read by the order detail screen and by the confirmation and cancellation guards. The partial unique indexes only serve a query that names a movement kind. |

**Referential actions**

- `product_id` → `product.id`, ON DELETE RESTRICT, ON UPDATE RESTRICT.
- `sales_order_id` → `sales_order.id`, ON DELETE RESTRICT, ON UPDATE RESTRICT.
- `performed_by_id` → `account.id`, ON DELETE SET NULL, ON UPDATE RESTRICT.

**Implementation notes**

- Rows are append-only: the application never updates or deletes a movement.
- Each movement type has its own partial unique index on (sales_order_id, product_id), so every transition of an order can touch a given product at most once, whatever the application code does later.
- The four order movement types map one to one onto the order lifecycle: reserve at placement, release on cancellation, rejection or expiry, deduct at confirmation, restore on cancellation after confirmation.
- Reversing a confirmed order is an ORDER_CANCELLATION movement, not a deletion or an edit, because orders are immutable.

### 3.12 `cart`

**Module:** cart

**Purpose:** The persistent shopping cart of a registered customer. One cart per customer, holding the items the customer intends to buy.

**Why it exists:** Registered customers maintain a cart across visits; guests use a client-side cart and store nothing.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `customer_id` | `BIGINT` | No | `customer_profile.id` ON DELETE CASCADE | NO | Yes |  | Customer who owns the cart. One cart per customer. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints:** none on this table.

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_cart_customer` | UNIQUE (customer_id) | One cart per customer, so a cart can never be duplicated. |

**Referential actions**

- `customer_id` → `customer_profile.id`, ON DELETE CASCADE, ON UPDATE RESTRICT.

**Implementation notes**

- Guest carts are not stored: a guest cannot check out, so there is nothing to keep.
- The cart survives logout; a second sign-in on another device reads the same cart because it is keyed by customer, not by session.

### 3.13 `cart_item`

**Module:** cart

**Purpose:** One product line inside a cart, with the quantity the customer intends to buy.

**Why it exists:** The cart must support adding, updating and removing items without duplicate product lines.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `cart_id` | `BIGINT` | No | `cart.id` ON DELETE CASCADE | NO | No |  | Cart that holds the line. |
| `product_id` | `BIGINT` | No | `product.id` ON DELETE CASCADE | NO | No |  | Product added to the cart. |
| `quantity` | `INTEGER` | No |  | NO | No |  | Number of units the customer wants. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_cart_item_quantity` | `quantity > 0` | A cart line with zero or negative quantity is meaningless. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_cart_item_cart_product` | UNIQUE (cart_id, product_id) | Prevents duplicate lines for the same product in one cart. |
| `ix_cart_item_product` | (product_id) | Deactivating a product needs to find the carts that hold it. |

**Referential actions**

- `cart_id` → `cart.id`, ON DELETE CASCADE, ON UPDATE RESTRICT.
- `product_id` → `product.id`, ON DELETE CASCADE, ON UPDATE RESTRICT.

**Implementation notes**

- No price is stored on a cart line: the current product price is shown and re-validated at checkout.

### 3.14 `sales_order`

**Module:** orders

**Purpose:** A customer's order: the document created at checkout, which reserves stock, is reviewed and confirmed or rejected by an administrator, and carries the financial totals, the shipping address, the shipping fee and the reservation deadline that applied at the time of purchase.

**Why it exists:** Orders must preserve historical values, separate order status from payment status, and never deduct stock on creation.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `order_number` | `VARCHAR(20)` | No |  | NO | Yes |  | Human-facing order number shown to the customer and the admin. |
| `customer_id` | `BIGINT` | No | `customer_profile.id` ON DELETE RESTRICT | NO | No |  | Customer who placed the order. |
| `quotation_id` | `BIGINT` | No | `quotation.id` ON DELETE RESTRICT | YES | Yes |  | The RFQ this order was converted from, when it came from one. |
| `status` | `VARCHAR(20)` | No |  | NO | No | `'PENDING_REVIEW'` | Lifecycle state of the order itself. |
| `payment_status` | `VARCHAR(20)` | No |  | NO | No | `'UNPAID'` | Order-level payment rollup, tracked separately from order status. Widened in v1.1 to hold `PARTIALLY_REFUNDED`. |
| `currency` | `CHAR(3)` | No |  | NO | No | `'EGP'` | Currency of every amount on the order. |
| `subtotal` | `NUMERIC(12,2)` | No |  | NO | No |  | Sum of the order lines, excluding VAT. |
| `vat_rate` | `NUMERIC(5,4)` | No |  | NO | No |  | VAT rate as a fraction, snapshotted when the order was placed. |
| `vat_amount` | `NUMERIC(12,2)` | No |  | NO | No |  | VAT charged on this order, as a separate amount. |
| `shipping_fee` | `NUMERIC(12,2)` | No |  | NO | No |  | Fixed shipping fee applied at the time of purchase. |
| `total` | `NUMERIC(12,2)` | No |  | NO | No |  | Grand total payable: subtotal + VAT + shipping. |
| `ship_recipient_name` | `VARCHAR(150)` | No |  | NO | No |  | Recipient name copied from the chosen address at checkout. |
| `ship_phone` | `VARCHAR(20)` | No |  | NO | No |  | Delivery phone number copied at checkout. |
| `ship_line1` | `VARCHAR(200)` | No |  | NO | No |  | First address line copied at checkout. |
| `ship_line2` | `VARCHAR(200)` | No |  | YES | No |  | Second address line copied at checkout. |
| `ship_city` | `VARCHAR(100)` | No |  | NO | No |  | City copied at checkout. |
| `ship_governorate` | `VARCHAR(100)` | No |  | NO | No |  | Governorate copied at checkout. |
| `ship_postal_code` | `VARCHAR(20)` | No |  | YES | No |  | Postal code copied at checkout. |
| `ship_country` | `VARCHAR(100)` | No |  | NO | No | `'Egypt'` | Country copied at checkout. |
| `customer_note` | `TEXT` | No |  | YES | No |  | Optional note the customer adds at checkout. |
| `admin_note` | `TEXT` | No |  | YES | No |  | Optional internal note written by the reviewing administrator. |
| `placed_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | When the customer submitted the order. |
| `confirmed_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When an administrator confirmed the order. |
| `stock_committed_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When this order's stock deduction was committed. |
| `confirmed_by_id` | `BIGINT` | No | `account.id` ON DELETE SET NULL | YES | No |  | Administrator who confirmed the order. |
| `reservation_expires_at` | `TIMESTAMPTZ` | No |  | YES | No |  | Moment the stock reservation stops holding units for this order. |
| `delivered_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When the order was marked delivered. |
| `cancelled_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When the order was cancelled. |
| `cancelled_by_id` | `BIGINT` | No | `account.id` ON DELETE SET NULL | YES | No |  | Account that cancelled the order: the customer or an administrator. |
| `cancellation_reason` | `TEXT` | No |  | YES | No |  | Why the order was cancelled, including 'reservation expired' when the scheduled job cancels it. |
| `rejected_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When an administrator rejected the order. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_sales_order_status` | `status IN ('PENDING_REVIEW','CONFIRMED','DELIVERED','CANCELLED','REJECTED')` | Only the five approved order states exist. |
| `ck_sales_order_payment_status` | `payment_status IN ('UNPAID','PAID','PARTIALLY_REFUNDED','REFUNDED')` | The order-level payment rollup is a closed, independent set of values. It is derived from completed payments and completed refunds, never set by hand. |
| `ck_sales_order_currency` | `currency ~ '^[A-Z]{3}$'` | Currency is a three-letter upper-case ISO code. |
| `ck_sales_order_vat_rate` | `vat_rate >= 0 AND vat_rate <= 1` | A VAT rate is a fraction between 0 and 1. |
| `ck_sales_order_amounts` | `subtotal >= 0 AND vat_amount >= 0 AND shipping_fee >= 0 AND total >= 0` | No negative money on an order. |
| `ck_sales_order_total` | `total = subtotal + vat_amount + shipping_fee` | The stored total always equals its parts, so a document cannot be internally inconsistent. |
| `ck_sales_order_confirmed_complete` | `status <> 'CONFIRMED' OR (confirmed_at IS NOT NULL AND stock_committed_at IS NOT NULL AND confirmed_by_id IS NOT NULL)` | A confirmed order always records who confirmed it, when, and that its stock was deducted. |
| `ck_sales_order_commit_consistent` | `stock_committed_at IS NULL OR (confirmed_at IS NOT NULL AND confirmed_by_id IS NOT NULL)` | Stock is only ever committed by a confirmation, so a commit timestamp always comes with the confirming administrator and time. |
| `ck_sales_order_delivered_complete` | `status <> 'DELIVERED' OR (delivered_at IS NOT NULL AND stock_committed_at IS NOT NULL)` | Only a confirmed order can be delivered, and a delivered order records when. |
| `ck_sales_order_cancelled_complete` | `status <> 'CANCELLED' OR (cancelled_at IS NOT NULL AND cancellation_reason IS NOT NULL)` | A cancelled order records when and why, whether a person cancelled it or the reservation expired. |
| `ck_sales_order_rejected_complete` | `status <> 'REJECTED' OR rejected_at IS NOT NULL` | A rejected order records when the decision was taken. |
| `ck_sales_order_reservation_window` | `reservation_expires_at IS NULL OR reservation_expires_at > placed_at` | A reservation always expires after the order was placed. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_sales_order_number` | UNIQUE (order_number) | Order numbers are unique and customer-facing. |
| `ix_sales_order_customer` | (customer_id, placed_at DESC) | Customer order history, newest first. |
| `ix_sales_order_status_placed` | (status, placed_at DESC) | The admin review queue filters by status and reads newest first, which is the index order. |
| `ix_sales_order_payment_status` | (payment_status) | Billing screens list unpaid orders. |
| `ix_sales_order_reservation_expiry` | (reservation_expires_at) WHERE status = 'PENDING_REVIEW' | The scheduled expiry job only ever looks at unconfirmed orders with a deadline. |
| `uq_sales_order_quotation` | UNIQUE (quotation_id) | A quotation converts to at most one order. This is the named form of the UNIQUE rule on `quotation_id` marked in the column table above, and the object that sections 4.6 and 12 cite. |

**Referential actions**

- `customer_id` → `customer_profile.id`, ON DELETE RESTRICT, ON UPDATE RESTRICT.
- `quotation_id` → `quotation.id`, ON DELETE RESTRICT, ON UPDATE RESTRICT.
- `confirmed_by_id` → `account.id`, ON DELETE SET NULL, ON UPDATE RESTRICT.
- `cancelled_by_id` → `account.id`, ON DELETE SET NULL, ON UPDATE RESTRICT.

**Implementation notes**

- Orders are immutable once confirmed: financial columns and lines are never updated. A correction is a new document (credit note), which is out of v1.0 scope.
- Status moves in one direction: PENDING_REVIEW to CONFIRMED to DELIVERED, with CANCELLED reachable from PENDING_REVIEW and from CONFIRMED, and REJECTED only from PENDING_REVIEW. The allowed transitions are enforced in the service layer, not by a constraint.
- Cancelling a delivered order is a return, which v1.0 does not model: no return table exists, and the service layer refuses the transition. The schema already holds everything a return would need to reference (the order, its lines, the committed stock movement), so adding returns later is additive.
- The order copies the shipping address and the shipping fee instead of referencing address and store_setting, so later edits cannot rewrite history.

### 3.15 `sales_order_item`

**Module:** orders

**Purpose:** One product line of an order, with the quantity, the unit price and the product text exactly as they were at the moment of sale.

**Why it exists:** Rule 24 requires the sold price on the line; rule 16 requires the line to survive later product and price changes.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `sales_order_id` | `BIGINT` | No | `sales_order.id` ON DELETE CASCADE | NO | No |  | Order the line belongs to. |
| `product_id` | `BIGINT` | No | `product.id` ON DELETE RESTRICT | NO | No |  | Product sold. Kept as a reference so reporting can group by product. |
| `sku_snapshot` | `VARCHAR(64)` | No |  | NO | No |  | Article number as it was at the time of sale. |
| `name_en_snapshot` | `VARCHAR(200)` | No |  | NO | No |  | English product name as it was at the time of sale. |
| `name_ar_snapshot` | `VARCHAR(200)` | No |  | NO | No |  | Arabic product name as it was at the time of sale. |
| `unit_price` | `NUMERIC(12,2)` | No |  | NO | No |  | Price per unit actually sold, excluding VAT. |
| `quantity` | `INTEGER` | No |  | NO | No |  | Units ordered on this line. |
| `line_subtotal` | `NUMERIC(12,2)` | No |  | NO | No |  | Line amount excluding VAT. |
| `line_vat_amount` | `NUMERIC(12,2)` | No |  | NO | No |  | VAT charged on this line. |
| `line_total` | `NUMERIC(12,2)` | No |  | NO | No |  | Line amount including VAT. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_sales_order_item_quantity` | `quantity > 0` | No zero or negative order line. |
| `ck_sales_order_item_unit_price` | `unit_price >= 0` | A sold price cannot be negative. |
| `ck_sales_order_item_subtotal` | `line_subtotal = ROUND(unit_price * quantity, 2)` | The stored line subtotal matches price times quantity exactly. |
| `ck_sales_order_item_total` | `line_total = line_subtotal + line_vat_amount` | A line total always equals its parts. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_sales_order_item_order_product` | UNIQUE (sales_order_id, product_id) | One line per product per order; a customer cannot create two lines for the same article. |
| `ix_sales_order_item_product` | (product_id) | Product sales reporting and the protected-product check. |

**Referential actions**

- `sales_order_id` → `sales_order.id`, ON DELETE CASCADE, ON UPDATE RESTRICT.
- `product_id` → `product.id`, ON DELETE RESTRICT, ON UPDATE RESTRICT.

**Implementation notes**

- The product name is snapshotted in both languages so a historical document can be printed in either language without reading current catalog text.
- A missing Arabic translation is stored as the English name at insert time (documented fallback).

### 3.16 `invoice`

**Module:** billing

**Purpose:** The financial document issued for a confirmed order. It keeps its own copy of the financial breakdown, the VAT rate and the billed party's details.

**Why it exists:** Invoices must preserve their financial breakdown and must not change when the order, product or VAT configuration changes later.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `invoice_number` | `VARCHAR(20)` | No |  | NO | Yes |  | Human-facing invoice number. |
| `sales_order_id` | `BIGINT` | No | `sales_order.id` ON DELETE RESTRICT | NO | Yes |  | The order this invoice bills. One invoice per order. |
| `status` | `VARCHAR(10)` | No |  | NO | No | `'ISSUED'` | Document state of the invoice. |
| `currency` | `CHAR(3)` | No |  | NO | No | `'EGP'` | Currency of every amount on the invoice. |
| `subtotal` | `NUMERIC(12,2)` | No |  | NO | No |  | Sum of the invoice lines, excluding VAT. |
| `vat_rate` | `NUMERIC(5,4)` | No |  | NO | No |  | VAT rate as a fraction, snapshotted at issue time. |
| `vat_amount` | `NUMERIC(12,2)` | No |  | NO | No |  | VAT charged, shown as its own amount. |
| `shipping_fee` | `NUMERIC(12,2)` | No |  | NO | No |  | Shipping fee billed on this invoice. |
| `total` | `NUMERIC(12,2)` | No |  | NO | No |  | Grand total of the invoice. |
| `billed_to_name` | `VARCHAR(200)` | No |  | NO | No |  | Billed party name at issue time: company name for a business account, otherwise the person's name. |
| `billed_to_tax_registration_number` | `VARCHAR(30)` | No |  | YES | No |  | Billed party's tax registration number at issue time. |
| `billed_to_commercial_register_number` | `VARCHAR(30)` | No |  | YES | No |  | Billed party's commercial register number at issue time. |
| `billed_to_address` | `TEXT` | No |  | NO | No |  | Billed party's address as printed on the invoice. |
| `seller_name` | `VARCHAR(200)` | No |  | NO | No |  | Seller legal name as printed on the invoice, copied from store_setting at issue. |
| `seller_address` | `TEXT` | No |  | NO | No |  | Seller address as printed on the invoice, copied at issue. |
| `seller_phone` | `VARCHAR(20)` | No |  | NO | No |  | Seller phone as printed on the invoice, copied at issue. |
| `seller_email` | `VARCHAR(254)` | No |  | NO | No |  | Seller email as printed on the invoice, copied at issue. |
| `issued_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | When the invoice was issued. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_invoice_status` | `status IN ('ISSUED','VOID')` | An invoice is either in force or voided; it is never edited. |
| `ck_invoice_currency` | `currency ~ '^[A-Z]{3}$'` | Currency is a three-letter upper-case ISO code. |
| `ck_invoice_vat_rate` | `vat_rate >= 0 AND vat_rate <= 1` | A VAT rate is a fraction between 0 and 1. |
| `ck_invoice_amounts` | `subtotal >= 0 AND vat_amount >= 0 AND shipping_fee >= 0 AND total >= 0` | No negative money on an invoice. |
| `ck_invoice_total` | `total = subtotal + vat_amount + shipping_fee` | The printed breakdown always adds up. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_invoice_number` | UNIQUE (invoice_number) | Invoice numbers are unique and customer-facing. |
| `uq_invoice_order` | UNIQUE (sales_order_id) | At most one live invoice per order, which also stops double billing. |
| `ix_invoice_issued_at` | (issued_at) | Billing screens list invoices by issue date. |

**Referential actions**

- `sales_order_id` → `sales_order.id`, ON DELETE RESTRICT, ON UPDATE RESTRICT.

**Implementation notes**

- Issued in the same transaction that confirms the order, so a confirmed order always has an invoice.
- Voiding sets status = 'VOID'; the amounts stay untouched for audit. Credit notes are out of v1.0 scope.
- The seller's four details are snapshotted at issue, so changing the company address in store_setting later cannot rewrite an invoice that was already printed.
- Cancelling a confirmed order voids its invoice in the same transaction. The invoice is never deleted and its amounts are never edited.

### 3.17 `invoice_item`

**Module:** billing

**Purpose:** One billed line of an invoice, with its own copy of the quantity, unit price and product text, plus a link to the order line it bills.

**Why it exists:** Rule 24 requires the sold price on invoice lines; the invoice must be readable and stable on its own.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `invoice_id` | `BIGINT` | No | `invoice.id` ON DELETE CASCADE | NO | No |  | Invoice the line belongs to. |
| `sales_order_item_id` | `BIGINT` | No | `sales_order_item.id` ON DELETE RESTRICT | NO | Yes |  | Order line this invoice line bills. One invoice line per order line. |
| `product_id` | `BIGINT` | No | `product.id` ON DELETE RESTRICT | NO | No |  | Product billed, kept for reporting. |
| `sku_snapshot` | `VARCHAR(64)` | No |  | NO | No |  | Article number as printed on the invoice. |
| `name_en_snapshot` | `VARCHAR(200)` | No |  | NO | No |  | English product name as printed on the invoice. |
| `name_ar_snapshot` | `VARCHAR(200)` | No |  | NO | No |  | Arabic product name as printed on the invoice. |
| `unit_price` | `NUMERIC(12,2)` | No |  | NO | No |  | Price per unit billed, excluding VAT. |
| `quantity` | `INTEGER` | No |  | NO | No |  | Units billed on this line. |
| `line_subtotal` | `NUMERIC(12,2)` | No |  | NO | No |  | Line amount excluding VAT. |
| `line_vat_amount` | `NUMERIC(12,2)` | No |  | NO | No |  | VAT charged on this line. |
| `line_total` | `NUMERIC(12,2)` | No |  | NO | No |  | Line amount including VAT. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_invoice_item_quantity` | `quantity > 0` | No zero or negative billed line. |
| `ck_invoice_item_unit_price` | `unit_price >= 0` | A billed price cannot be negative. |
| `ck_invoice_item_subtotal` | `line_subtotal = ROUND(unit_price * quantity, 2)` | The stored line subtotal matches price times quantity exactly. |
| `ck_invoice_item_total` | `line_total = line_subtotal + line_vat_amount` | A line total always equals its parts. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_invoice_item_order_item` | UNIQUE (sales_order_item_id) | Each order line is billed exactly once. |
| `ix_invoice_item_invoice` | (invoice_id) | Loading an invoice with its lines. |
| `ix_invoice_item_product` | (product_id) | Revenue reporting per product. |

**Referential actions**

- `invoice_id` → `invoice.id`, ON DELETE CASCADE, ON UPDATE RESTRICT.
- `sales_order_item_id` → `sales_order_item.id`, ON DELETE RESTRICT, ON UPDATE RESTRICT.
- `product_id` → `product.id`, ON DELETE RESTRICT, ON UPDATE RESTRICT.

**Implementation notes**

- Values are copied from the order line at issue time; the invoice never reads current prices.

### 3.18 `payment`

**Module:** billing

**Purpose:** A simulated payment attempt against an order: method, amount and outcome. No card data is stored, because no real gateway is used.

**Why it exists:** Payment is modelled separately from order status, and the academic project must record simulated payments without storing sensitive credentials.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `sales_order_id` | `BIGINT` | No | `sales_order.id` ON DELETE RESTRICT | NO | No |  | Order being paid. |
| `method` | `VARCHAR(20)` | No |  | NO | No |  | Simulated payment method chosen by the customer. |
| `status` | `VARCHAR(20)` | No |  | NO | No | `'PENDING'` | Outcome of this payment attempt. `PARTIALLY_REFUNDED` and `REFUNDED` describe a completed payment that has been refunded in part or in full. |
| `amount` | `NUMERIC(12,2)` | No |  | NO | No |  | Amount this payment covers. |
| `refunded_amount` | `NUMERIC(12,2)` | No |  | NO | No | `0` | Sum of the completed refunds recorded against this payment. Incremented only when a refund completes, inside the same transaction. |
| `currency` | `CHAR(3)` | No |  | NO | No | `'EGP'` | Currency of the payment. |
| `reference` | `VARCHAR(64)` | No |  | YES | No |  | Simulated transaction reference generated by the application. |
| `paid_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When the payment completed. |
| `refunded_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When the first completed refund against this payment was recorded. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_payment_method` | `method IN ('CASH_ON_DELIVERY','BANK_TRANSFER','SIMULATED_CARD')` | Only the approved simulated methods exist. |
| `ck_payment_status` | `status IN ('PENDING','COMPLETED','FAILED','PARTIALLY_REFUNDED','REFUNDED')` | Payment state is a closed set of values. |
| `ck_payment_refunded_amount_range` | `refunded_amount >= 0 AND refunded_amount <= amount` | Cumulative completed refunds can never exceed the amount that was paid, and can never be negative. |
| `ck_payment_refund_consistency` | `CASE status WHEN 'PARTIALLY_REFUNDED' THEN refunded_amount > 0 AND refunded_amount < amount WHEN 'REFUNDED' THEN refunded_amount = amount ELSE refunded_amount = 0 END` | The payment status and the refunded total cannot disagree with each other. |
| `ck_payment_amount` | `amount > 0` | A payment of zero is not a payment. |
| `ck_payment_currency` | `currency ~ '^[A-Z]{3}$'` | Currency is a three-letter upper-case ISO code. |
| `ck_payment_paid_at` | `status <> 'COMPLETED' OR paid_at IS NOT NULL` | A completed payment always records when it completed. |
| `ck_payment_refunded_at` | `status NOT IN ('PARTIALLY_REFUNDED','REFUNDED') OR refunded_at IS NOT NULL` | A refunded or partly refunded payment always records when the first refund completed. |
| `ck_payment_refunded_after_paid` | `status NOT IN ('PARTIALLY_REFUNDED','REFUNDED') OR (paid_at IS NOT NULL AND refunded_at >= paid_at)` | A refund can only follow a completed payment. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `ix_payment_order` | (sales_order_id) | Loading the payments of an order. |
| `ix_payment_status` | (status) | Billing screens list pending or failed payments. |
| `ix_payment_refunded` | (refunded_amount) WHERE refunded_amount > 0 | Payments that carry a refund, for the refund screens and reconciliation. |

**Referential actions**

- `sales_order_id` → `sales_order.id`, ON DELETE RESTRICT, ON UPDATE RESTRICT.

**Implementation notes**

- Multiple attempts are allowed per order. The order's `payment_status` is recomputed from the completed payments and the completed refunds after any change, in the same transaction, by one service function.
- A refund never edits this row's `amount` or `paid_at`. It increments `refunded_amount` and moves `status` to `PARTIALLY_REFUNDED` or `REFUNDED`, and the check constraints refuse any other combination.
- Cancelling a confirmed order creates one refund per completed payment for its remaining balance, in the same transaction as the cancellation.
- A payment whose status is `FAILED` or `PENDING` can never be refunded: the refund service refuses it, and `ck_payment_refund_consistency` keeps its refunded total at zero.
- No card number, CVV, expiry or gateway token column exists anywhere in this design (rule 18).
- A payment is financial history and is never deleted with its order: `sales_order_id` is ON DELETE RESTRICT, the same rule `invoice` and `refund` follow, so an order that carries payments cannot be deleted. Cancellation and refund are status changes on these rows, never deletions of them.

### 3.19 `quotation`

**Module:** quotations

**Purpose:** A request for quotation (RFQ): the customer's bulk request, the administrator's response with quoted prices, and the validity period of that response.

**Why it exists:** Bulk buying is handled through RFQ, which is a separate workflow from ordering and never touches inventory.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `quotation_number` | `VARCHAR(20)` | No |  | NO | Yes |  | Human-facing RFQ number. |
| `customer_id` | `BIGINT` | No | `customer_profile.id` ON DELETE RESTRICT | NO | No |  | Customer who submitted the request. |
| `status` | `VARCHAR(20)` | No |  | NO | No | `'SUBMITTED'` | State of the RFQ in the review workflow. |
| `customer_note` | `TEXT` | No |  | YES | No |  | What the customer asks for: quantities context, delivery needs. |
| `admin_note` | `TEXT` | No |  | YES | No |  | Administrator's response note shown to the customer. |
| `currency` | `CHAR(3)` | No |  | NO | No | `'EGP'` | Currency of the quoted amounts. |
| `vat_rate` | `NUMERIC(5,4)` | No |  | YES | No |  | VAT rate as a fraction applied to the quotation, snapshotted when it was quoted. |
| `quoted_subtotal` | `NUMERIC(12,2)` | No |  | YES | No |  | Quoted sum of the lines, excluding VAT. |
| `quoted_vat_amount` | `NUMERIC(12,2)` | No |  | YES | No |  | Quoted VAT amount. |
| `quoted_total` | `NUMERIC(12,2)` | No |  | YES | No |  | Quoted grand total. |
| `valid_until` | `DATE` | No |  | YES | No |  | Last day the quoted prices are honoured. |
| `responded_by_id` | `BIGINT` | No | `account.id` ON DELETE SET NULL | YES | No |  | Administrator who quoted the request. |
| `responded_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When the administrator responded. |
| `submitted_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | When the customer submitted the request. |
| `converted_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When the quotation was converted into an order. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_quotation_status` | `status IN ('SUBMITTED','UNDER_REVIEW','QUOTED','CONVERTED','REJECTED','EXPIRED','CANCELLED')` | Only the approved RFQ states exist. CONVERTED replaces the earlier ACCEPTED value: acceptance and conversion are one action. |
| `ck_quotation_currency` | `currency ~ '^[A-Z]{3}$'` | Currency is a three-letter upper-case ISO code. |
| `ck_quotation_vat_rate` | `vat_rate IS NULL OR (vat_rate >= 0 AND vat_rate <= 1)` | A VAT rate is a fraction between 0 and 1. |
| `ck_quotation_amounts` | `(quoted_subtotal IS NULL OR quoted_subtotal >= 0) AND (quoted_vat_amount IS NULL OR quoted_vat_amount >= 0) AND (quoted_total IS NULL OR quoted_total >= 0)` | No negative quoted money. |
| `ck_quotation_total` | `quoted_total IS NULL OR quoted_total = quoted_subtotal + quoted_vat_amount` | A quoted total always equals its parts. |
| `ck_quotation_responded_complete` | `status NOT IN ('QUOTED','CONVERTED') OR (responded_by_id IS NOT NULL AND responded_at IS NOT NULL AND valid_until IS NOT NULL AND quoted_total IS NOT NULL)` | A quoted or converted RFQ always records who quoted it, when, the total and the validity date. |
| `ck_quotation_converted_complete` | `status <> 'CONVERTED' OR converted_at IS NOT NULL` | A converted quotation records when it became an order. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_quotation_number` | UNIQUE (quotation_number) | RFQ numbers are unique and customer-facing. |
| `ix_quotation_customer` | (customer_id, submitted_at DESC) | Customer RFQ history, newest first. |
| `ix_quotation_status` | (status, submitted_at DESC) | Admin RFQ queue filters by status and reads newest first, which is the index order. |
| `ix_quotation_valid_until` | (valid_until) WHERE status = 'QUOTED' | The expiry job only looks at quoted requests with a validity date. |

**Referential actions**

- `customer_id` → `customer_profile.id`, ON DELETE RESTRICT, ON UPDATE RESTRICT.
- `responded_by_id` → `account.id`, ON DELETE SET NULL, ON UPDATE RESTRICT.

**Implementation notes**

- No inventory column or link exists on an RFQ: submitting, quoting and accepting an RFQ never change stock (rule 5).
- A quotation is accepted by converting it: the conversion creates the order, so there is no accepted-but-not-ordered state and no way to convert the same quotation twice.
- The conversion is the only path from a quotation to an order, and it goes through the normal order path, including the stock reservation and the administrator's confirmation.

### 3.20 `quotation_item`

**Module:** quotations

**Purpose:** One product line of an RFQ: the requested quantity, the product text at request time, and the unit price the administrator quoted for it.

**Why it exists:** The requested and the quoted information must both survive, and a quoted price needs a place to live.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `quotation_id` | `BIGINT` | No | `quotation.id` ON DELETE CASCADE | NO | No |  | RFQ the line belongs to. |
| `product_id` | `BIGINT` | No | `product.id` ON DELETE RESTRICT | NO | No |  | Product the customer asked about. |
| `sku_snapshot` | `VARCHAR(64)` | No |  | NO | No |  | Article number at request time. |
| `name_en_snapshot` | `VARCHAR(200)` | No |  | NO | No |  | English product name at request time. |
| `name_ar_snapshot` | `VARCHAR(200)` | No |  | NO | No |  | Arabic product name at request time. |
| `requested_quantity` | `INTEGER` | No |  | NO | No |  | Units the customer asked to be quoted for. |
| `quoted_unit_price` | `NUMERIC(12,2)` | No |  | YES | No |  | Unit price quoted by the administrator, excluding VAT. |
| `quoted_line_total` | `NUMERIC(12,2)` | No |  | YES | No |  | Quoted amount for this line, excluding VAT. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_quotation_item_requested_quantity` | `requested_quantity > 0` | A request for zero units is meaningless. |
| `ck_quotation_item_quoted_price` | `quoted_unit_price IS NULL OR quoted_unit_price >= 0` | A quoted price cannot be negative. |
| `ck_quotation_item_line_total` | `quoted_line_total IS NULL OR (quoted_unit_price IS NOT NULL AND quoted_line_total = ROUND(quoted_unit_price * requested_quantity, 2))` | A quoted line total always matches its price and quantity. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_quotation_item_quotation_product` | UNIQUE (quotation_id, product_id) | One line per product per RFQ. |
| `ix_quotation_item_product` | (product_id) | Reporting on requested products. |

**Referential actions**

- `quotation_id` → `quotation.id`, ON DELETE CASCADE, ON UPDATE RESTRICT.
- `product_id` → `product.id`, ON DELETE RESTRICT, ON UPDATE RESTRICT.

**Implementation notes**

- The quoted price lives here and nowhere else; it never overwrites product.price and never changes an order.

### 3.21 `store_setting`

**Module:** settings

**Purpose:** The single row of application-wide commercial settings: the VAT rate, the fixed shipping fee, the currency and the default language.

**Why it exists:** Rule 19 forbids a hard-coded VAT rate, and shipping is a fixed fee that the administrator sets in one place.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `SMALLINT` | Yes |  | NO | No | `1` | Primary key, constrained to the value 1 so the table holds exactly one row. |
| `vat_rate` | `NUMERIC(5,4)` | No |  | NO | No | `0.1400` | VAT rate as a fraction of the price, applied to new orders, invoices and quotations. |
| `shipping_fee` | `NUMERIC(12,2)` | No |  | NO | No | `0.00` | Fixed shipping fee applied to new orders. |
| `currency` | `CHAR(3)` | No |  | NO | No | `'EGP'` | Currency used for all prices and documents. |
| `default_language_code` | `VARCHAR(5)` | No | `language.code` ON DELETE RESTRICT | NO | No | `'ar'` | Language used when a translation is missing and when no language is requested. It is the only source for the translation fallback. |
| `reservation_window_hours` | `SMALLINT` | No |  | NO | No | `48` | How long an order holds its stock reservation before the expiry job releases it. |
| `seller_legal_name` | `VARCHAR(200)` | No |  | NO | No |  | Seller legal name printed on invoices. |
| `seller_address` | `TEXT` | No |  | NO | No |  | Seller address printed on invoices. |
| `seller_phone` | `VARCHAR(20)` | No |  | NO | No |  | Seller phone printed on invoices. |
| `seller_email` | `VARCHAR(254)` | No |  | NO | No |  | Seller email printed on invoices. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_store_setting_singleton` | `id = 1` | Exactly one settings row can exist. |
| `ck_store_setting_vat_rate` | `vat_rate >= 0 AND vat_rate <= 1` | A VAT rate is a fraction between 0 and 1, so 14 percent is 0.1400. |
| `ck_store_setting_shipping_fee` | `shipping_fee >= 0` | Shipping is a fixed non-negative fee. |
| `ck_store_setting_currency` | `currency ~ '^[A-Z]{3}$'` | Currency is a three-letter upper-case ISO code. |
| `ck_store_setting_reservation_window` | `reservation_window_hours >= 1 AND reservation_window_hours <= 720` | A reservation window is between one hour and thirty days. |

**Indexes:** none beyond the primary key.

**Referential actions**

- `default_language_code` → `language.code`, ON DELETE RESTRICT, ON UPDATE RESTRICT.

**Implementation notes**

- The VAT rate is a configuration value, seeded at 0.1400 because the company confirmed 14 percent. It lives in this row and never in code or a template.
- The reservation window is configuration, not a constant in code: the scheduled expiry job and the checkout both read this row.
- The seller details are settings, not hard-coded text in an invoice template, and they are snapshotted onto each invoice at issue.
- Shipping is a single fee, never distance-based (rule 6).
- Dashboard statistics are calculated from business tables; no statistics table exists.

### 3.22 `refresh_token`

**Module:** accounts

**Purpose:** The server-side record of one issued refresh token: a hash of the token, the session it belongs to, its position in that session's rotation chain, its expiry and its revocation state.

**Why it exists:** Rotation, single-use refresh tokens and reuse detection cannot be enforced by a stateless token. Each issued token needs a row that can be marked used, linked to its successor, and revoked together with the session that owns it.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `session_id` | `BIGINT` | No | `session.id` ON DELETE CASCADE | NO | No |  | Session this token belongs to. One session is one device, and every token rotated inside it stays in the same session. |
| `token_hash` | `CHAR(64)` | No |  | NO | Yes |  | Lower-case hexadecimal SHA-256 of the raw refresh token. The raw value is never stored. |
| `issued_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | When this token was issued. |
| `expires_at` | `TIMESTAMPTZ` | No |  | NO | No |  | Absolute expiry of this token. |
| `revoked_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When the token was revoked. NULL on the one live token of a session. |
| `revoked_reason` | `VARCHAR(30)` | No |  | YES | No |  | Why it was revoked. Required whenever `revoked_at` is set. |
| `replaced_by_id` | `BIGINT` | No | `refresh_token.id` ON DELETE SET NULL | YES | Yes |  | The token issued in its place by rotation. Required when the reason is `ROTATED`, and unique, so a token is replaced at most once. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_refresh_token_hash` | `token_hash ~ '^[0-9a-f]{64}$'` | The stored value is a SHA-256 hash, not a token and not a truncated one. |
| `ck_refresh_token_expiry` | `expires_at > issued_at` | A token cannot expire before it was issued. |
| `ck_refresh_token_revoked_reason` | `revoked_reason IN ('ROTATED','LOGOUT','LOGOUT_ALL','SESSION_REVOKED','REUSE_DETECTED','PASSWORD_CHANGED','PASSWORD_RESET','EMAIL_CHANGED','ACCOUNT_SUSPENDED','ACCOUNT_DEACTIVATED','ADMIN_REVOKED','IDLE_TIMEOUT','ABSOLUTE_TIMEOUT','EXPIRED')` | Revocation has a closed set of reasons, so an audit query is possible. The set grew in v1.2 because a session can now end for reasons a single token could not. |
| `ck_refresh_token_revoked_complete` | `(revoked_at IS NULL AND revoked_reason IS NULL) OR (revoked_at IS NOT NULL AND revoked_reason IS NOT NULL)` | A revoked token says when and why; a live token says neither. |
| `ck_refresh_token_rotated_replaced` | `revoked_reason IS DISTINCT FROM 'ROTATED' OR replaced_by_id IS NOT NULL` | A rotated token always points at its successor, which is what makes the chain auditable. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_refresh_token_hash` | (token_hash) | The lookup on every refresh, and the guarantee that two rows cannot describe the same token. |
| `ix_refresh_token_session` | (session_id, expires_at) | Revoking every token of one session, and the cleanup of expired rows. |
| `uq_refresh_token_replaced` | (replaced_by_id) WHERE replaced_by_id IS NOT NULL | A token is the successor of at most one token, so the rotation chain is a chain and not a tree. |

**Referential actions**

- `session_id` → `session.id`, ON DELETE CASCADE. A session owns its tokens; deleting the session deletes its chain. Sessions are revoked rather than deleted while they matter, so this is a safety net.
- `replaced_by_id` → `refresh_token.id`, ON DELETE SET NULL. Deleting an old row loses the link but never the live token.

**Implementation notes**

- One row per issued token, including every rotation. A session with twenty rotations is twenty rows: nineteen revoked with `ROTATED`, one live.
- The session is the session. v1.1 carried a bare `family_id` UUID with no row of its own, so there was no way to record when a sign-in started, when it was last used, or which device it belonged to. v1.2 replaces it with `session_id`, and the session row holds that state.
- Reuse detection: a refresh request whose token row is already revoked, while its session is still live, is a reuse. The service revokes the session with `REUSE_DETECTED` in one transaction, which revokes every token row of it, and refuses the request. The legitimate holder of that device is signed out too, which is the correct outcome, because the token was replayed. The account's other sessions are untouched.
- Logout revokes the presented token with `LOGOUT` and the session with the same reason. A password change, a password reset, an email change, a suspension or a deactivation revokes every session of the account, each with its own reason, and raises `account.token_version`.
- `user_agent` and `ip_address` moved to `session` in v1.2: they describe a device, not a token, and storing them on every rotation row duplicated them twenty times per session.
- The access token is never stored. It is a signed JWT with a short life, and the database holds nothing about it.
- Cleanup deletes rows whose `expires_at` is older than the retention window. A deleted token cannot be presented, because the lookup by hash finds nothing and the request is refused.

### 3.23 `refund`

**Module:** billing

**Purpose:** One refund operation against a completed payment, full or partial, with its own status, its own requester, its own reason and its own audit trail.

**Why it exists:** A refund is a financial operation, not a flag. A payment can be refunded several times in part, each with a different reason and approver, and the order and the invoice must keep showing what actually happened.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `refund_number` | `VARCHAR(20)` | No |  | NO | Yes |  | Customer-facing reference, `TH-RFD-YYYY-NNNNNN`, generated inside the writing transaction. |
| `payment_id` | `BIGINT` | No | `payment.id` ON DELETE RESTRICT | NO | No |  | The payment being refunded. A payment with refunds cannot be deleted. |
| `amount` | `NUMERIC(12,2)` | No |  | NO | No |  | Amount of this refund. Strictly positive. |
| `currency` | `CHAR(3)` | No |  | NO | No | `'EGP'` | Currency of the refund. Must match the payment's currency. |
| `status` | `VARCHAR(20)` | No |  | NO | No | `'PENDING'` | State of this refund operation. |
| `reason` | `TEXT` | No |  | YES | No |  | Why the refund was requested. Shown to the customer. |
| `internal_note` | `TEXT` | No |  | YES | No |  | Administrator note, not shown to the customer. |
| `idempotency_key` | `VARCHAR(64)` | No |  | YES | No |  | Client-supplied key that makes a repeated request return the original refund instead of creating a second one. |
| `requested_by_id` | `BIGINT` | No | `account.id` ON DELETE SET NULL | YES | No |  | Account that asked for the refund. |
| `processed_by_id` | `BIGINT` | No | `account.id` ON DELETE SET NULL | YES | No |  | Administrator who processed it. |
| `requested_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | When the refund was requested. |
| `processed_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When an administrator began processing it. |
| `completed_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When the refund completed. Only a completed refund moves money. |
| `failure_reason` | `TEXT` | No |  | YES | No |  | Why a refund failed or was rejected. Required in those states. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_refund_amount` | `amount > 0` | A refund of zero is not a refund. |
| `ck_refund_currency` | `currency ~ '^[A-Z]{3}$'` | Currency is a three-letter upper-case ISO code. |
| `ck_refund_status` | `status IN ('PENDING','COMPLETED','FAILED','REJECTED')` | Refund state is a closed set of values. |
| `ck_refund_completed` | `status <> 'COMPLETED' OR (completed_at IS NOT NULL AND processed_by_id IS NOT NULL)` | A completed refund records when it completed and who processed it. |
| `ck_refund_failure_reason` | `status NOT IN ('FAILED','REJECTED') OR failure_reason IS NOT NULL` | A failed or rejected refund always says why. |
| `ck_refund_processed_after_requested` | `processed_at IS NULL OR processed_at >= requested_at` | Time runs forward. |
| `ck_refund_completed_after_processed` | `completed_at IS NULL OR (processed_at IS NOT NULL AND completed_at >= processed_at)` | A refund completes only after it was processed. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_refund_number` | (refund_number) | The customer-facing reference is unique. |
| `ix_refund_payment` | (payment_id, created_at) | The refunds of one payment, in order, on the billing screen. |
| `ix_refund_status` | (status, created_at DESC) | The refund queue: pending, failed and rejected refunds first. |
| `uq_refund_idempotency` | (payment_id, idempotency_key) WHERE idempotency_key IS NOT NULL | A repeated request with the same key cannot create a second refund for the same payment. |

**Referential actions**

- `payment_id` → `payment.id`, ON DELETE RESTRICT. A payment that carries refunds cannot be deleted, which protects the financial record.
- `requested_by_id` and `processed_by_id` → `account.id`, ON DELETE SET NULL.

**Implementation notes**

- A refund never touches `payment.amount`, `payment.paid_at`, `sales_order.total` or any `invoice` amount. It is a new row and an increment on `payment.refunded_amount`.
- The cumulative limit is enforced three times over: the service reads the remaining balance under a row lock on the payment, `ck_payment_refunded_amount_range` refuses a total above the paid amount, and `uq_refund_idempotency` refuses a duplicate request.
- Only `COMPLETED` refunds count. A `PENDING`, `FAILED` or `REJECTED` refund leaves `payment.refunded_amount` untouched, so a failed attempt can never make the order look refunded.
- A refund does not return stock. Restocking is an `ADMIN_ADJUSTMENT` stock movement recorded separately, with its own reason.
- Credit notes are out of scope for v1.1. If the company later needs one, the shape is a `credit_note` table referencing the invoice with its own number and lines, and the invoice stays untouched. That is a deferred design, not a missing one.

### 3.24 `session`

**Module:** accounts

**Purpose:** One signed-in device. It records when the sign-in started, when the device last used the session, the two deadlines that end it, the device description a customer sees in their session list, and how and why it was revoked.

**Why it exists:** v1.1 had no session row. A refresh token carried a bare `family_id`, so the system could revoke a session but could not answer "where am I signed in", could not apply an idle deadline separate from an absolute one, and could not end one device without ending them all. One session is one device, and the refresh tokens rotated inside it belong to it.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `account_id` | `BIGINT` | No | `account.id` ON DELETE CASCADE | NO | No |  | Account this session belongs to. |
| `started_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | When the sign-in that created this session happened. The absolute deadline is measured from here and never moves. |
| `last_used_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | When a refresh last succeeded in this session. Updated on every rotation. |
| `idle_expires_at` | `TIMESTAMPTZ` | No |  | NO | No |  | Deadline for inactivity: `last_used_at` plus one day at the time of the last refresh. It moves forward on each rotation. |
| `absolute_expires_at` | `TIMESTAMPTZ` | No |  | NO | No |  | Deadline for the session's whole life: `started_at` plus seven days. Rotation never moves it. |
| `device_label` | `VARCHAR(120)` | No |  | YES | No |  | Short human description derived from the user agent at sign-in, for example "Chrome on Windows". Shown in the session list; never trusted for anything. |
| `user_agent` | `VARCHAR(255)` | No |  | YES | No |  | Raw client user agent at sign-in. |
| `ip_address` | `INET` | No |  | YES | No |  | Client address at sign-in. Personal data, retained no longer than the session row. |
| `revoked_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When the session ended. NULL while the session is live. |
| `revoked_reason` | `VARCHAR(30)` | No |  | YES | No |  | Why it ended. Required whenever `revoked_at` is set. |
| `revoked_by_id` | `BIGINT` | No | `account.id` ON DELETE SET NULL | YES | No |  | Who ended it, when a person did: the customer from their session list, or an administrator. NULL when the system ended it on a deadline or on a reuse. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_session_deadlines_ordered` | `idle_expires_at <= absolute_expires_at` | The inactivity deadline can never sit beyond the session's own end, so a busy device cannot extend a session past seven days. |
| `ck_session_absolute_window` | `absolute_expires_at <= started_at + INTERVAL '7 days'` | The absolute life is seven days from sign-in, enforced in the row and not only in configuration. |
| `ck_session_idle_window` | `idle_expires_at <= last_used_at + INTERVAL '1 day'` | The idle window is one day from the last refresh, enforced in the row. |
| `ck_session_revoked_complete` | `(revoked_at IS NULL AND revoked_reason IS NULL) OR (revoked_at IS NOT NULL AND revoked_reason IS NOT NULL)` | A live session says neither, an ended session says both. |
| `ck_session_revoked_reason` | `revoked_reason IN ('LOGOUT','LOGOUT_ALL','SESSION_REVOKED','REUSE_DETECTED','PASSWORD_CHANGED','PASSWORD_RESET','EMAIL_CHANGED','ACCOUNT_SUSPENDED','ACCOUNT_DEACTIVATED','ADMIN_REVOKED','IDLE_TIMEOUT','ABSOLUTE_TIMEOUT','EXPIRED')` | A closed set of reasons, so "why was this device signed out" is answerable. |
| `ck_session_started_not_future` | `started_at <= created_at + INTERVAL '1 minute'` | The sign-in time is the row's own time, not a caller-supplied one. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `ix_session_account_live` | (account_id, started_at DESC) WHERE revoked_at IS NULL | The session list a customer sees, and "sign out everywhere", which both work from live sessions of one account. |
| `ix_session_deadline` | (absolute_expires_at, idle_expires_at) | The expiry sweep, which must find sessions whose idle or absolute deadline has passed without scanning the table. |

**Referential actions**

- `account_id` → `account.id`, ON DELETE CASCADE. Accounts are deactivated rather than deleted, so this is a safety net.
- `revoked_by_id` → `account.id`, ON DELETE SET NULL. The session still reads as ended when the administrator who ended it is later deactivated.

**Implementation notes**

- One row per sign-in. Signing in on a second device creates a second session; nothing about the first one changes.
- Both deadlines are stored as absolute instants rather than computed from configuration at read time. Changing `store_setting` cannot silently extend a session that is already in flight.
- Rotation updates `last_used_at` and `idle_expires_at` and leaves `absolute_expires_at` alone. That is what "seven days from sign-in, however active" means, and the two check constraints hold it even if a service bug tries otherwise.
- Reuse detection revokes this session only. The account's other devices keep working, because a replayed token says something about one device, not about the account.
- A password change, a password reset, an email change, a suspension or a deactivation revokes every live session of the account and raises `account.token_version`.
- The session list a customer sees reads `device_label`, `started_at`, `last_used_at` and `ip_address`. Revoking one from that list sets `revoked_by_id` to the customer's own account.
- The sweep deletes sessions whose `absolute_expires_at` is older than the retention window, together with their tokens by cascade. A deleted session cannot be used, because the token lookup finds nothing.

### 3.25 `audit_log`

**Module:** accounts

**Purpose:** One audited action, recorded with its actor, its target, its outcome and the values before and after it. The set of actions is the approved contract's: every administrative action, plus the security and document events it names (sign in, failed sign in, sign out, refresh reuse, self-reactivation, self-closure, account status changes, order placement, confirmation, rejection, cancellation and delivery, payment recording, refunds, stock adjustments, settings changes, permission changes, and every read of this table).

**Why it exists:** v1.1 recorded stock movements and nothing else. No table answered "who suspended this customer, when, and what did the record say before". Business approval, administrator permission changes, account status changes, resets and content edits all need that answer, and a log written by the application into a file does not survive a redeploy or a container.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `actor_account_id` | `BIGINT` | No | `account.id` ON DELETE SET NULL | YES | No |  | Account that performed the action. NULL for a system action and for a failed sign-in against an address that matches no account. |
| `actor_role` | `VARCHAR(20)` | No |  | YES | No |  | The actor's role as it was at the time. A snapshot, because the account may hold a different role later. |
| `action` | `VARCHAR(60)` | No |  | NO | No |  | The action code, for example `CUSTOMER_SUSPENDED` or `PASSWORD_RESET_BY_ADMIN`. Upper case with underscores. |
| `target_type` | `VARCHAR(30)` | No |  | NO | No |  | The kind of record acted on: `ACCOUNT`, `CUSTOMER_PROFILE`, `ADMIN_PERMISSION`, `SESSION`, `ACCOUNT_TOKEN`, `PRODUCT`, `CATEGORY`, `INVENTORY`, `SALES_ORDER`, `INVOICE`, `QUOTATION`, `PAYMENT`, `REFUND` or `STORE_SETTING`. |
| `target_id` | `BIGINT` | No |  | YES | No |  | Primary key of the target row. NULL for an action that has no single row, such as a settings change or a failed sign-in. |
| `target_label` | `VARCHAR(120)` | No |  | YES | No |  | Human-readable identification of the target at the time, for example the customer's email or the product's SKU. Copied so the row stays readable after the target changes. |
| `outcome` | `VARCHAR(10)` | No |  | NO | No |  | `SUCCESS` or `FAILURE`. A refused attempt is recorded, not discarded. |
| `reason` | `VARCHAR(500)` | No |  | YES | No |  | Why the action was taken, or why it was refused. Carried from the request when the caller supplied one. |
| `previous_values` | `JSONB` | No |  | YES | No |  | The changed fields and their values before the action, as an object. NULL when nothing existed before, as on a create. |
| `new_values` | `JSONB` | No |  | YES | No |  | The changed fields and their values after the action, as an object. NULL on a delete and on every failure. |
| `ip_address` | `INET` | No |  | YES | No |  | Client address of the request that performed the action. |
| `user_agent` | `VARCHAR(255)` | No |  | YES | No |  | Client user agent of that request. |
| `request_id` | `UUID` | No |  | YES | No |  | Correlation identifier, so one request that writes several rows can be read as one event. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | When the action happened. The row is append only and carries no `updated_at`. |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_audit_log_action_format` | `action ~ '^[A-Z][A-Z0-9_]{2,59}$'` | Action codes follow one shape, so they group and filter predictably. The catalogue itself is defined in code and listed in the architecture document; it is deliberately not a database enum, see the notes. |
| `ck_audit_log_target_type` | `target_type IN ('ACCOUNT','CUSTOMER_PROFILE','ADMIN_PERMISSION','SESSION','ACCOUNT_TOKEN','PRODUCT','CATEGORY','INVENTORY','SALES_ORDER','INVOICE','QUOTATION','PAYMENT','REFUND','STORE_SETTING')` | The set of record kinds is closed, because it is the set of records an administrative action can act on, and it grows only with a migration that adds one. |
| `ck_audit_log_outcome` | `outcome IN ('SUCCESS','FAILURE')` | Two outcomes, so a refused attempt and a completed action are distinguishable in one query. |
| `ck_audit_log_values_object` | `(previous_values IS NULL OR jsonb_typeof(previous_values) = 'object') AND (new_values IS NULL OR jsonb_typeof(new_values) = 'object')` | The value maps are objects of field to value, never a scalar, an array or a serialised string. |
| `ck_audit_log_failure_changed_nothing` | `outcome <> 'FAILURE' OR new_values IS NULL` | A failed action changed nothing, so it cannot claim values after it. |
| `ck_audit_log_no_secrets` | `NOT (coalesce(previous_values,'{}'::jsonb) ?| ARRAY['password','password_hash','token','token_hash','raw_token','secret','api_key']) AND NOT (coalesce(new_values,'{}'::jsonb) ?| ARRAY['password','password_hash','token','token_hash','raw_token','secret','api_key'])` | A credential can never be written into the trail, whatever the service layer does. This is the database's half of "recorded without secrets". |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `ix_audit_log_actor` | (actor_account_id, created_at DESC) | "What did this administrator do", which is the first question after any incident. |
| `ix_audit_log_target` | (target_type, target_id, created_at DESC) | The history of one record: one customer, one order, one permission. |
| `ix_audit_log_action` | (action, created_at DESC) | Counts and lists by action, such as every rejection in a month. |
| `ix_audit_log_failures` | (created_at DESC) WHERE outcome = 'FAILURE' | The refusal queue, which is read far more often than the whole table and is a small part of it. |

**Referential actions**

- `actor_account_id` → `account.id`, ON DELETE SET NULL. Accounts are deactivated rather than deleted, so a trail row keeps its actor in practice; this rule is the safety net that keeps the row when it cannot.

**Implementation notes**

- Append only. The application role holds `INSERT` and `SELECT` on this table and no `UPDATE` or `DELETE`. Retention and export run under the migration role.
- A successful action is written in the same transaction as the change it records, so a committed change always has its row and a rolled-back change leaves none.
- A refused action is written after its transaction rolls back, on its own connection, with `outcome = 'FAILURE'`. That is why `new_values` is constrained to NULL on a failure.
- The value maps hold the changed fields only, not the whole row. A status change stores `{"status": "ACTIVE"}` and `{"status": "SUSPENDED"}`, not fourteen columns.
- `action` is checked for shape but not against a closed list, unlike every other enum in this schema. The set of administrative actions grows with each phase, and a database enum would turn a missing catalogue entry into a failed administrative action at run time, which is worse than the small gain in query safety. The catalogue lives in one Python module, is listed in `docs/api/api-authentication-authorization.md` section 8, and a test asserts that every code the services emit exists in the catalogue. That section is the one written list; `docs/architecture/authentication-authorization.md` section 8.7 points to it.
- `previous_values` and `new_values` are the one approved exception to the no-`JSONB` convention recorded in section 2. The shape of the map differs by action, so a fixed column set cannot hold it, and a serialised string could not be queried or compared.
- No password, hash, token or secret ever enters the maps. The check constraint enforces the obvious keys; the service layer never passes a credential field at all, and the test suite asserts it.

### 3.26 `admin_permission`

**Module:** accounts

**Purpose:** One per-administrator grant or denial, layered on top of the Admin role baseline.

**Why it exists:** v1.1 gave an administrator one role and no way to vary it. Two administrators were identical, so the only way to give one of them the refund queue was to give it to everybody. A `DENY` also makes it possible to remove one capability from one administrator without inventing a fourth role.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `account_id` | `BIGINT` | No | `account.id` ON DELETE CASCADE | NO | No |  | The administrator this row applies to. Always an `ADMIN` account. |
| `permission_code` | `VARCHAR(60)` | No |  | NO | No |  | Code of the capability, from the catalogue defined in code, for example `refund.approve`. Lower case with dots and underscores. |
| `effect` | `VARCHAR(5)` | No |  | NO | No |  | `ALLOW` adds the capability beyond the role baseline. `DENY` removes a capability the baseline would otherwise give. |
| `granted_by_id` | `BIGINT` | No | `account.id` ON DELETE RESTRICT | NO | No |  | Super Admin who wrote the row. Required: every grant or denial names the account that wrote it, so no row can exist without an accountable actor. |
| `reason` | `VARCHAR(500)` | No |  | YES | No |  | Why the grant or denial exists. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_admin_permission_code_format` | `permission_code ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,2}$'` | Codes follow one shape: a resource, optionally followed by an action. |
| `ck_admin_permission_effect` | `effect IN ('ALLOW','DENY')` | Two effects, so one row cannot mean both. |
| `ck_admin_permission_not_self_grant` | `granted_by_id <> account_id` | An administrator cannot write their own grant, which is the one-row version of privilege escalation. The column is required, so the check has no NULL escape and no row can be written anonymously. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_admin_permission_account_code` | (account_id, permission_code) | One row per administrator per capability, so `ALLOW` and `DENY` cannot both exist for the same code and the resolution order never has to be decided at read time. |
| `ix_admin_permission_code` | (permission_code) | "Who holds this capability", which is the review question and the offboarding question. |

**Referential actions**

- `account_id` → `account.id`, ON DELETE CASCADE. A removed administrator's grants go with them.
- `granted_by_id` → `account.id`, ON DELETE RESTRICT. The row keeps its actor, and because an account is deactivated rather than deleted, the restriction never fires in practice.

**Implementation notes**

- The effective permission set of an administrator is: the Admin role baseline, plus every `ALLOW` row, minus every `DENY` row. A `DENY` always wins over a baseline grant, and an `ALLOW` only ever adds.
- Neither effect can bypass a control or an invariant. A `DENY` cannot be written for a capability that is not in the baseline and is not grantable, an `ALLOW` cannot reach a Super Admin capability, and no row can change what a constraint, a state machine or a server-side calculation requires. The permission layer decides which endpoints and service methods an administrator may call, and nothing else.
- The catalogue excludes every Super Admin capability, so there is no code in it that could be granted to an ordinary administrator. A row against an account with `is_superuser = true` is refused by the service, because that account already holds everything.
- Every write to this table writes an `audit_log` row with `action = 'ADMIN_PERMISSION_GRANTED'` or `ADMIN_PERMISSION_REVOKED` in the same transaction.
- Only a Super Admin writes here. An administrator reading their own rows is allowed; writing is not.

### 3.27 `account_token`

**Module:** accounts

**Purpose:** One single-use, purpose-bound verification token: a password reset link, an email change confirmation or a self-reactivation confirmation.

**Why it exists:** v1.1 had no way to prove that the person following a link controls the mailbox. Forgot password is now in scope for every actor, and changing an email address needs the same proof. Both need a token that expires, works once, and cannot be used for the other purpose.

| Column | PostgreSQL Data Type | PK | FK | NULL | UNIQUE | DEFAULT | Description |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Yes |  | NO | No |  | Internal surrogate key. |
| `account_id` | `BIGINT` | No | `account.id` ON DELETE CASCADE | NO | No |  | Account the token was issued for. |
| `purpose` | `VARCHAR(20)` | No |  | NO | No |  | `PASSWORD_RESET`, `EMAIL_CHANGE` or `REACTIVATION`. The endpoint that consumes the token refuses one whose purpose does not match it. |
| `token_hash` | `CHAR(64)` | No |  | NO | Yes |  | Lower-case hexadecimal SHA-256 of the raw token. The raw value exists only in the email. |
| `payload` | `VARCHAR(254)` | No |  | YES | No |  | For `EMAIL_CHANGE`, the address the account would move to. It is not a secret, and holding it here means the confirmation does not depend on a value the client sends back. |
| `expires_at` | `TIMESTAMPTZ` | No |  | NO | No |  | When the link stops working: 15 minutes after `created_at` for every purpose, `PASSWORD_RESET`, `EMAIL_CHANGE` and `REACTIVATION` alike (`AQ-16`). |
| `consumed_at` | `TIMESTAMPTZ` | No |  | YES | No |  | When the token was used. NULL while it is still usable. |
| `requested_by_id` | `BIGINT` | No | `account.id` ON DELETE SET NULL | YES | No |  | The Super Admin who triggered an assisted reset. NULL for a request the account holder made themselves. |
| `requested_ip` | `INET` | No |  | YES | No |  | Address the request came from, for the audit trail and for rate limiting. |
| `created_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Row creation timestamp (UTC). |
| `updated_at` | `TIMESTAMPTZ` | No |  | NO | No | `now()` | Last modification timestamp (UTC). |

**Check constraints**

| Constraint | Expression | Purpose |
| --- | --- | --- |
| `ck_account_token_hash` | `token_hash ~ '^[0-9a-f]{64}$'` | The stored value is a SHA-256 hash, not a token and not a truncated one. |
| `ck_account_token_purpose` | `purpose IN ('PASSWORD_RESET','EMAIL_CHANGE','REACTIVATION')` | Three purposes only, so a link cannot be reused across flows. |
| `ck_account_token_expiry` | `expires_at > created_at` | A token cannot expire before it was issued. |
| `ck_account_token_short_lived` | `expires_at <= created_at + INTERVAL '15 minutes'` | No token lives longer than the approved 15 minutes, whatever the caller asks for (`AQ-16`). |
| `ck_account_token_payload` | `purpose <> 'EMAIL_CHANGE' OR payload IS NOT NULL` | An email change token always carries the address it is confirming. |

**Indexes and unique constraints**

| Name | Definition | Why it exists |
| --- | --- | --- |
| `uq_account_token_hash` | (token_hash) | The lookup on confirmation, and the guarantee that two rows cannot describe the same token. |
| `ix_account_token_account_purpose` | (account_id, purpose, created_at DESC) | Invalidating the account's earlier live token of the same purpose when a new one is issued, and the "recently requested" view for support. |
| `ix_account_token_expiry` | (expires_at) | Cleanup of expired rows. |

**Referential actions**

- `account_id` → `account.id`, ON DELETE CASCADE. Accounts are deactivated rather than deleted, so this is a safety net.
- `requested_by_id` → `account.id`, ON DELETE SET NULL. The token row survives the departure of the administrator who issued it, and `audit_log` still names the action.

**Implementation notes**

- The raw token is 32 random bytes from the operating system's generator, base64url-encoded, and appears only in the email. The database holds its SHA-256 hash.
- Single use is enforced by a conditional update, not by a read-then-write: `UPDATE account_token SET consumed_at = now() WHERE id = ? AND consumed_at IS NULL`. A zero row count means another request won the race, and this one is refused. The same statement runs inside the transaction that performs the change, so a change and its token consumption commit together.
- Issuing a token for a purpose invalidates the account's other live tokens of that purpose in the same transaction, so only the newest link works and an old one in an inbox stops being a way in.
- Confirmation never trusts a value the client supplies. For an email change, the new address is read from `payload`, not from the request body.
- The token row is deleted after the retention window, not on use. A consumed row is the evidence that the link worked.
- Rate limiting is applied per account and per address at the endpoint, not by the table: a lockout column here would let an attacker lock a customer out of their own recovery.

## 4. Cross-table rules and how they are enforced

Some of these rules are guaranteed by the database on their own. Others span several rows or tables, or describe a transition rather than a state, and cannot be guaranteed by a declarative constraint, no matter how it is written. For those, the table below names the transaction or service-layer rule that enforces them. A check constraint can compare columns inside one row; it cannot see another row, another table, a previous state or a concurrent transaction, so a design that claims otherwise is wrong. The reservation rules are exactly this kind of rule: `quantity_reserved <= quantity_on_hand` is a constraint, but "this order reserved once and releases once" is a set of indexes, locks and transaction boundaries.

| Business rule | Enforced by |
| --- | --- |
| Inventory never negative | Check constraints `ck_inventory_quantity_non_negative`, `ck_inventory_reserved_non_negative` and `ck_inventory_reserved_within_stock`, plus `SELECT ... FOR UPDATE` on the inventory rows in the placement, confirmation, cancellation and expiry transactions. |
| Available quantity cannot drift from its parts | Design: available quantity is `quantity_on_hand - quantity_reserved` and is never stored, so there is no third figure to keep in step. |
| Reserved stock never exceeds stock on hand | Check constraint `ck_inventory_reserved_within_stock`. |
| A reservation is taken once and released once | Partial unique indexes on `(sales_order_id, product_id)` for the `ORDER_RESERVATION` and `ORDER_RESERVATION_RELEASE` movement kinds. |
| Stock is deducted exactly once per confirmed order | `sales_order.stock_committed_at` set once inside the confirmation transaction, the status check, and the partial unique index on the `ORDER_CONFIRMATION` kind. |
| A cancelled confirmed order restores stock exactly once | The partial unique index on the `ORDER_CANCELLATION` kind. |
| Expired reservations are released | The scheduled job in section 4.4. The status re-check inside the row lock and the release partial unique index make a repeated run harmless. |
| The reservation window comes from configuration | `store_setting.reservation_window_hours`, read at placement. The deadline is stored on the order, so a later settings change cannot move an existing deadline. |
| Order total equals its parts | Check constraint `ck_sales_order_total`. It holds because the service layer writes all four amounts in one insert. |
| Order line subtotal equals price times quantity | Check constraint `ck_sales_order_item_subtotal`. |
| Order header totals equal the sum of their lines | Service layer, inside the checkout transaction. No constraint can sum another table. |
| An order has at least one line | Service layer. A foreign key cannot require a child row, and a deferred constraint would only be checkable at commit. |
| A confirmed order always has an invoice | Service layer: the invoice is written in the same transaction as the confirmation. |
| A cancelled confirmed order has a voided invoice | Service layer: the void and the cancellation are written in one transaction. |
| Only a confirmed order can be delivered | Check constraint `ck_sales_order_delivered_complete`, which requires both `stock_committed_at` and `delivered_at`. |
| A cancelled order records when and why | Check constraint `ck_sales_order_cancelled_complete`. |
| A refund only follows a completed payment | Check constraints `ck_payment_refunded_at` and `ck_payment_refunded_after_paid`, plus the service layer that writes the refund. |
| Status transitions are legal | Service layer: `PENDING_REVIEW` to `CONFIRMED` to `DELIVERED`, `PENDING_REVIEW` to `CANCELLED` or `REJECTED`, `CONFIRMED` to `CANCELLED`. A check constraint can validate the state a row is in, not the path it took to get there. |
| A customer can only see their own documents | DRF queryset filtering by `request.user.customer_profile`. |
| Only an administrator confirms or cancels an order | DRF permission class on the admin endpoints, checked against `role` and `is_staff`. Customers may cancel only their own order while it is `PENDING_REVIEW`. |
| Only a Super Admin creates administrators | DRF permission class requiring `is_superuser`. |
| An administrator account always has a role of ADMIN | Check constraint `ck_account_role_staff`, which ties `role` to `is_staff` inside one row. |
| A customer account always has a profile | Service layer, in the same transaction as registration. A foreign key cannot force a child row to exist. |
| A product always has an inventory row | Service layer, in the same transaction as product creation. |
| Every active product has a default-language translation | Service layer on product creation and on import; the API falls back to the default language when a translation is missing. |
| Confirmed orders and issued invoices are never edited | Service layer plus a restricted admin: no update path exists for the money columns of those rows. A database trigger could enforce it and is deliberately left out of this phase. |
| A quotation cannot be quoted without a price, validity date and responder | Check constraint `ck_quotation_responded_complete`, together with the service layer that writes all four values at once. |
| VAT is charged at the configured rate on new documents | Service layer reads `store_setting.vat_rate` at document creation and writes it onto the document. |
| A quotation converts to at most one order | Unique index `uq_sales_order_quotation` on `sales_order.quotation_id`, plus the status check in the conversion transaction. |
| An expired quotation cannot be converted | Service layer: `valid_until` is compared with the current date inside the transaction that locks the quotation. |
| No API field can grant privilege | Serializer design: `role`, `is_staff` and `is_superuser` are never writable. Section 6. |
| Only a superuser creates administrators | DRF permission class on the single admin-creation endpoint. Section 6. |
| SQL injection has no route through the application | ORM-only queries with bind parameters; raw SQL forbidden unless parameterised. Section 6. |
| Completed refunds never exceed the paid amount | `ck_payment_refunded_amount_range`, plus the payment row lock the refund service takes before reading the remaining balance. |
| A refund cannot be recorded twice for one request | Unique index `uq_refund_idempotency` on `(payment_id, idempotency_key)` where the key is present. |
| Only a completed refund moves money | `payment.refunded_amount` is incremented in the same transaction that sets the refund to `COMPLETED`, and in no other path. |
| The order payment rollup matches its payments and refunds | Service layer: one function recomputes `sales_order.payment_status` from the completed payments and completed refunds after every change, in the same transaction. |
| A refresh token is single use | `refresh_token.revoked_at` is set in the same transaction that issues its successor, and `uq_refresh_token_replaced` makes a second successor impossible. |
| A reused refresh token ends its session | Service layer: the session is revoked with `REUSE_DETECTED` in one transaction, which revokes every token row of it, and the request is refused. Other sessions of the account keep working. |
| Access tokens are never stored | Design: no column exists for them, and the JWT is verified by signature rather than by lookup. |

### 4.1 Checkout transaction: reserve stock

Order placement runs in a single `transaction.atomic()` block and reserves stock without deducting it:

1. Lock the cart (`SELECT ... FOR UPDATE` on `cart`) and read its items.
2. Lock every inventory row for the cart's products with `SELECT ... FOR UPDATE`, ordered by `product_id` so two concurrent checkouts cannot deadlock.
3. For each line, compare the requested quantity with available quantity, which is `quantity_on_hand - quantity_reserved`. Reject the order, naming the product, if it is inactive or short.
4. Read `store_setting` once, for `vat_rate`, `shipping_fee`, `currency` and `reservation_window_hours`.
5. Copy the chosen address into the `ship_*` columns.
6. Insert `sales_order` with status `PENDING_REVIEW`, payment status `UNPAID`, the snapshotted rate and fee, the totals computed from the lines, and `reservation_expires_at = placed_at + reservation_window_hours`.
7. Insert one `sales_order_item` per cart line, copying SKU, both product names, the current `product.price` and the computed line amounts.
8. For each line, raise `inventory.quantity_reserved` by the ordered quantity and insert an `ORDER_RESERVATION` movement with `quantity_delta = 0`, `reserved_delta = +quantity` and the resulting figures.
9. Delete the cart items.
10. Commit.

`quantity_on_hand` is not touched at any point, so the approved rule that creating an order does not deduct stock holds literally. The lock in step 2 and the check in step 3 are what stop two customers reserving the same last unit: the second checkout reads a reserved figure that already includes the first.

### 4.2 Order confirmation transaction: deduct stock

Confirmation is the only place stock is deducted, and it must be atomic:

1. Begin `transaction.atomic()` and select the order `FOR UPDATE`, with `select_related` on its lines.
2. Refuse if `status` is not `PENDING_REVIEW`, or if `stock_committed_at` is already set. This is the first guard against a double confirmation.
3. Refuse if `reservation_expires_at` has already passed. The expiry job owns that order now, and confirming a lapsed reservation would deduct stock the reservation no longer protects.
4. Lock every inventory row for the order's products `FOR UPDATE`, ordered by `product_id` so two concurrent confirmations cannot deadlock.
5. For each line, check that `quantity_reserved >= quantity` and `quantity_on_hand >= quantity`. If either fails, roll back and return an error naming the product. Nothing is partially deducted.
6. For each line, insert an `ORDER_CONFIRMATION` movement with `quantity_delta = -quantity`, `reserved_delta = -quantity` and the resulting figures. The partial unique index on `(sales_order_id, product_id) WHERE movement_type = 'ORDER_CONFIRMATION'` makes a repeated deduction fail at the database even if steps 1 and 2 were bypassed.
7. Update each inventory row: subtract the quantity from both `quantity_on_hand` and `quantity_reserved`, guarded by a condition that neither can go negative.
8. Set `status = 'CONFIRMED'`, `confirmed_at`, `stock_committed_at` and `confirmed_by_id`.
9. Insert the `invoice` and its `invoice_item` rows, copying amounts, the billed party's details and the four seller details from `store_setting`.
10. Commit.

Steps 4 and 5 are what make the check meaningful. Without the row lock, two administrators could read the same figures, both pass the check and both write a deduction.

### 4.3 Cancellation transactions

Cancellation has two paths, and which one runs depends on the order's state.

**From `PENDING_REVIEW`** (the customer or an administrator):

1. `transaction.atomic()`, select the order `FOR UPDATE`.
2. Refuse if the status is not `PENDING_REVIEW`.
3. Lock the inventory rows for the order's products `FOR UPDATE`, ordered by `product_id`.
4. For each line, insert an `ORDER_RESERVATION_RELEASE` movement with `quantity_delta = 0`, `reserved_delta = -quantity`, and lower `inventory.quantity_reserved`. The partial unique index on the release kind means a second release fails at the database.
5. Set `status = 'CANCELLED'`, `cancelled_at`, `cancelled_by_id`, `cancellation_reason`.
6. Commit. `quantity_on_hand` never changed, because nothing was ever deducted.

**From `CONFIRMED`** (an administrator):

1. `transaction.atomic()`, select the order `FOR UPDATE`.
2. Refuse if the status is not `CONFIRMED`.
3. Lock the inventory rows `FOR UPDATE`.
4. For each line, insert an `ORDER_CANCELLATION` movement with `quantity_delta = +quantity`, `reserved_delta = 0`, and raise `inventory.quantity_on_hand`. The partial unique index on the cancellation kind makes the restoration happen at most once.
5. Set `status = 'CANCELLED'`, `cancelled_at`, `cancelled_by_id`, `cancellation_reason`.
6. If a completed payment exists, insert one `refund` row for its remaining balance, complete it, increment `payment.refunded_amount`, set the payment to `PARTIALLY_REFUNDED` or `REFUNDED`, and recompute the order's `payment_status`. A payment that was never completed is left alone.
7. Void the invoice: `invoice.status = 'VOID'`, amounts untouched.
8. Commit.

**From `DELIVERED`** the service layer refuses the transition. Cancelling a delivered order is a return, which v1.0 does not model: there is no return table, and a future one would reference this order and its lines. `stock_committed_at` stays set, so the deduction that a return would reverse is still on record.

No step here edits an issued amount. The order's totals stay as they were, which is why a cancellation after confirmation appears as a state change and a ledger entry rather than as an amended invoice.


### 4.4 Reservation expiry job

The expiry job is a management command, scheduled from cron or a worker and run at least every 15 minutes. It is a series of small transactions rather than one long one, so a single slow order cannot hold locks across the whole batch.

1. Select candidate order ids: `status = 'PENDING_REVIEW' AND reservation_expires_at < now()`, using `ix_sales_order_reservation_expiry`, with a bounded batch size.
2. For each id, open its own `transaction.atomic()` and select the order `FOR UPDATE`.
3. Re-check inside the lock that the status is still `PENDING_REVIEW` and the deadline has still passed. A confirmation that committed a moment earlier must not be undone.
4. Lock the inventory rows `FOR UPDATE`, ordered by `product_id`.
5. Insert an `ORDER_RESERVATION_RELEASE` movement per line and lower `inventory.quantity_reserved`.
6. Set `status = 'CANCELLED'`, `cancelled_at = now()`, `cancelled_by_id = NULL` and `cancellation_reason = 'reservation expired'`.
7. Commit, then move to the next id.

Running the job twice, or two workers racing, is harmless: the status check inside the lock skips work that is already done, and the release partial unique index rejects a second release even if the check were bypassed. A lapsed reservation therefore frees its stock exactly once.


### 4.5 Quotation response

Quoting an RFQ writes only to the quotation:

1. Begin `transaction.atomic()` and lock the `quotation` row.
2. Refuse if the RFQ is not `SUBMITTED` or `UNDER_REVIEW`.
3. Write `quoted_unit_price` and `quoted_line_total` on each `quotation_item`.
4. Write `vat_rate`, `quoted_subtotal`, `quoted_vat_amount`, `quoted_total`, `valid_until`, `admin_note`, `responded_by_id`, `responded_at`, and set `status = 'QUOTED'`.
5. Commit.

There is no inventory read and no inventory write anywhere in this path. An expiry job later moves `QUOTED` requests past `valid_until` to `EXPIRED`; it also touches nothing but the quotation.

### 4.6 Quotation to order conversion

Converting a quotation is the only path from an RFQ to an order, and it runs in one transaction:

1. Begin `transaction.atomic()` and select the `quotation` row `FOR UPDATE`, with its items.
2. Refuse unless the status is `QUOTED`. A `CONVERTED`, `EXPIRED`, `CANCELLED` or `REJECTED` quotation cannot be converted, which is the first guard against converting twice.
3. Refuse if `valid_until` is earlier than today. The quotation moves to `EXPIRED` in its own small transaction and the customer is told to request a new quotation. Extending a quotation is out of scope.
4. Lock every inventory row for the quoted products `FOR UPDATE`, ordered by `product_id`, and check available quantity, exactly as checkout does. A short line aborts the conversion with nothing written.
5. Insert `sales_order` with `quotation_id`, status `PENDING_REVIEW`, payment status `UNPAID`, `vat_rate` copied from the quotation, `shipping_fee` read from `store_setting`, and `reservation_expires_at = now() + reservation_window_hours`. `customer_note` is carried over.
6. Insert one `sales_order_item` per quotation line, copying the SKU and both name snapshots from the quotation line, `unit_price = quotation_item.quoted_unit_price`, the quantity from `requested_quantity`, and the computed line amounts. `quoted_line_total` is a check, not the source: the order recomputes it from the quoted unit price so the line constraints hold.
7. Raise `inventory.quantity_reserved` per line and insert the `ORDER_RESERVATION` movements, exactly as checkout does.
8. Set `quotation.status = 'CONVERTED'` and `converted_at`.
9. Commit.

Two guarantees come out of this. The order reserves stock and waits for an administrator, like any other order, so nothing bypasses the confirmation rule. And the unique index on `sales_order.quotation_id` means a second conversion of the same quotation fails at the database even if two requests arrive at the same moment.

The quotation keeps its own record: the quoted prices stay on `quotation_item`, the quotation is not edited after conversion apart from its status and timestamp, and the order's lines are a snapshot of the quoted deal.


### 4.7 Refund transaction: full, partial and final

A refund is requested by an administrator, or created automatically when a confirmed order is cancelled. It runs in one transaction:

1. Begin `transaction.atomic()` and select the `payment` row `FOR UPDATE`. The lock is what makes two concurrent refund requests safe.
2. Refuse unless `payment.status` is `COMPLETED` or `PARTIALLY_REFUNDED`. A pending or failed payment has nothing to refund.
3. Compute `remaining = payment.amount - payment.refunded_amount`. Refuse if the requested amount is greater than `remaining`, naming both figures.
4. If an idempotency key was supplied, look for an existing refund on this payment with that key. If one exists, return it and change nothing.
5. Insert the `refund` row with status `PENDING`, the amount, the reason, the requester and the key.
6. Simulate the outcome. On success, set `status = 'COMPLETED'`, `completed_at` and `processed_by_id`, and raise `payment.refunded_amount` by the amount. On failure, set `status = 'FAILED'` and `failure_reason`, and leave `refunded_amount` untouched.
7. Set `payment.status` from the new total: `REFUNDED` when `refunded_amount = amount`, otherwise `PARTIALLY_REFUNDED`. Set `refunded_at` on the first completed refund.
8. Recompute `sales_order.payment_status` from the completed payments and completed refunds.
9. Commit.

Three guarantees follow. A refund cannot exceed what was paid, because step 3 checks it and `ck_payment_refunded_amount_range` enforces it. Two concurrent partial refunds cannot both consume the same remaining balance, because they serialise on the payment row. A repeated request cannot create a second refund, because of the idempotency key.

The last refund of a payment is not a special case in the schema: it is the one whose amount brings `refunded_amount` to `amount`, which moves the status to `REFUNDED`.

### 4.8 Refresh transaction: rotation, reuse detection and session revocation

1. Read the refresh token from the `HttpOnly` cookie. Hash it and look up `refresh_token` by `token_hash`. An unknown hash is a 401 with no further detail.
2. Load the token's `session` row and the `account` row in the same query.
3. If `session.revoked_at` is set, the device is already signed out. Refuse with 401 and write nothing.
4. If the token row is revoked while its session is still live, this is a reuse. Revoke the session with `REUSE_DETECTED` in one transaction, which revokes every token row of it, and refuse with 401. Only this session ends; the account's other devices keep working.
5. If `refresh_token.expires_at`, `session.idle_expires_at` or `session.absolute_expires_at` has passed, revoke the session with `EXPIRED`, `IDLE_TIMEOUT` or `ABSOLUTE_TIMEOUT` respectively, and refuse with 401. Each is checked, because the three deadlines mean different things and the audit trail should say which one ended the device.
6. If `account.status <> 'ACTIVE'`, revoke the session with `ACCOUNT_SUSPENDED` or `ACCOUNT_DEACTIVATED` and refuse with 401.
7. Begin `transaction.atomic()`. Insert the successor token in the same session with a new expiry, set the presented row to `revoked_reason = 'ROTATED'` with `replaced_by_id` pointing at the successor, set `session.last_used_at = now()` and `session.idle_expires_at = now() + INTERVAL '1 day'`, and commit. `session.absolute_expires_at` is not touched, which is why a session that keeps rotating still ends seven days after it started.
8. Return a new access token carrying the account's current `token_version`, and set the new refresh token as an `HttpOnly` cookie.

Two rotations racing with the same token is the reuse case: the second transaction finds the row already revoked and ends that session. That is the intended behaviour, because two holders of one refresh token is exactly the situation reuse detection exists for. The frontend's single-flight rule, in `docs/architecture/authentication-authorization.md`, exists so that a normal browser never produces that race by firing two refreshes at once.

### 4.9 Sign-in transaction: create the session

1. Look up the account by lower-cased email. A missing account and a wrong password return the same 401, with the same message and the same timing.
2. Refuse with the same 401 when `status <> 'ACTIVE'`. The response does not say whether the account exists, is suspended or was deactivated.
3. Verify the password. On failure, write one `audit_log` row with `action = 'SIGN_IN_FAILED'` and `outcome = 'FAILURE'`, carrying `actor_account_id` when the address matched an account and `target_label` holding the address either way.
4. Begin `transaction.atomic()`. Insert `session` with `started_at = now()`, `idle_expires_at = now() + INTERVAL '1 day'`, `absolute_expires_at = now() + INTERVAL '7 days'`, `device_label`, `user_agent` and `ip_address` from the request. Insert the first `refresh_token` in that session. Set `account.last_login = now()`. Write the `SIGN_IN_SUCCEEDED` audit row. Commit.
5. Return the access token and set the refresh cookie.

Two devices signing in at the same moment produce two sessions and cannot interfere, because the session id is generated inside each transaction.

### 4.10 Password reset and email change transaction

1. **Request.** Generate 32 random bytes, keep the raw value for the email only, and insert one `account_token` row with its SHA-256 hash, the `purpose`, `expires_at = now() + INTERVAL '15 minutes'` for every purpose (`AQ-16`), `requested_by_id` and `requested_ip`. In the same transaction, set `consumed_at` on the account's other live tokens of the same purpose, so only the newest link works. Write the `PASSWORD_RESET_REQUESTED` or `EMAIL_CHANGE_REQUESTED` audit row. The response is the same whether or not the address matched an account.
2. **Confirm.** Present the raw token. Look it up by `token_hash`; refuse if `consumed_at` is set, if `expires_at` has passed, or if the row's `purpose` does not match the endpoint.
3. Begin `transaction.atomic()`. Run `UPDATE account_token SET consumed_at = now() WHERE id = ? AND consumed_at IS NULL`; a zero row count means another request won the race and this one is refused. Then apply the change: for `PASSWORD_RESET` set `account.password`; for `EMAIL_CHANGE` set `account.email` from `payload` and `uq_account_email` refuses an address that is already taken. In both cases raise `account.token_version = account.token_version + 1`, revoke every live session of the account with `PASSWORD_RESET` or `EMAIL_CHANGED`, and write the audit row. Commit.
4. **Assisted reset.** A Super Admin triggering a reset for an administrator follows the same steps with `requested_by_id` set to the Super Admin and the audit action `PASSWORD_RESET_BY_ADMIN`. The administrator never sees or chooses the password; the link goes to the mailbox on the account.
5. **Failure to deliver.** If the email cannot be sent, the token row is left in place and unconsumed, and the request reports success to the caller as it would anyway. A customer who receives nothing asks again, which issues a new token and invalidates the old one.

## 5. Performance and scale

This section exists because the project has to hold up for a real company, and because the data model on its own never answers the question "will it be fast". It answers three things: which queries the application will run most, which index serves each of them, and where the limits are.

**The honest headline.** A hundred thousand registered users is not a storage problem and not a table-count problem. At that size the catalog is a few hundred thousand rows, orders grow by a few hundred thousand lines a year, and the whole database is a few gigabytes. The things that break first are query shape, connection count and one hot row being written by everybody at once. Every index below is there for a named query, and the numbers in section 5.5 are stated as estimates with their assumptions, not as guarantees.

**Assumptions behind the numbers.** One PostgreSQL 16 primary instance, 8 vCPU, 32 GB RAM, local SSD, default settings apart from what is noted. Django 5 with DRF behind gunicorn, and PgBouncer in transaction pooling mode in front of the database. A 100,000-user base producing a realistic peak of 100 to 300 requests per second, which is what a B2B catalog site of this size actually sees; daily average traffic is roughly an order of magnitude below the peak.

### 5.1 Hot query paths and the index that serves each

| Query path | What the query does | Index that serves it | Status |
| --- | --- | --- | --- |
| Storefront category listing | `product` where `category_id = ?` and `is_active`, ordered by `id`, one keyset page at a time, joined to `product_translation` for the requested language. | `ix_product_category_active_id` on `(category_id, is_active, id)` | Extended in this revision: the third column lets the same index serve the filter and the keyset order, so no sort step is needed. |
| Storefront full catalog | Active products only, ordered by `id`, keyset paged. | `ix_product_active` on `(id) WHERE is_active` | Existing. A partial index, so it holds only sellable products. |
| Product detail page | One product by `id` or `sku`, its translation row for one language, its primary image, its stock row. | PK on `product`; `uq_product_sku`; `uq_product_translation` on `(product_id, language_code)`; `uq_product_image_primary`; `uq_inventory_product` | All existing. Four single-row lookups, which is what a detail page should cost. |
| Product search | `ILIKE '%term%'` or trigram similarity over `product_translation.name` and `description`, filtered to one language. | `ix_product_translation_name_trgm` and `ix_product_translation_description_trgm`, both GIN with `gin_trgm_ops` | Added in this revision. Without them a search is a sequential scan of every translation row. |
| Customer order list | `sales_order` where `customer_id = ?`, newest first, paged. | `ix_sales_order_customer` on `(customer_id, placed_at DESC)` | Existing. |
| Admin order queue | `sales_order` where `status = ?`, newest first, paged. | `ix_sales_order_status_placed` on `(status, placed_at DESC)` | Direction corrected in this revision so the index order matches the sort. |
| Reservation expiry scan | `sales_order` where `status = 'PENDING_REVIEW'` and `reservation_expires_at < now()`, in batches. | `ix_sales_order_reservation_expiry` on `(reservation_expires_at) WHERE status = 'PENDING_REVIEW'` | Existing. It indexes only the rows the job can ever want. |
| Stock lookup at checkout and confirmation | One `inventory` row per product, read and written under `SELECT ... FOR UPDATE`. | `uq_inventory_product` on `(product_id)` | Existing. A unique index, so the lock is a single-row lock. |
| Admin low-stock listing | `inventory` ordered by available quantity, which is `quantity_on_hand - quantity_reserved`. | `ix_inventory_available` on `((quantity_on_hand - quantity_reserved))` | Existing. An expression index, because available quantity is derived and never stored. |
| Stock history of one order | `stock_movement` where `sales_order_id = ?`, in time order. | `ix_stock_movement_order` on `(sales_order_id, created_at)` | Added in this revision. The four partial unique indexes only serve a query that also names a movement kind. |
| Quotation conversion | The order created from a quotation, and the check that a quotation has not been converted already. | `uq_sales_order_quotation` on `(quotation_id)`, plus the primary key on `quotation` | Added in this revision. The unique index serves both the duplicate check and the order's link back to its quotation. |
| Invoice lookup | Invoice by `invoice_number` for the customer, or by `sales_order_id` for the order screen. | `uq_invoice_number`; `uq_invoice_order` | Existing. Both are unique indexes. |
| Quotation queue | `quotation` where `status = ?`, newest first. | `ix_quotation_status` on `(status, submitted_at DESC)` | Direction corrected in this revision. |
| Cart load | The customer's cart, then its items joined to products. | `uq_cart_customer`; `uq_cart_item_cart_product` on `(cart_id, product_id)` | Existing. The composite unique index serves a `cart_id` lookup as its leading column. |
| Sign in and profile load | Account by email, then its profile. | `uq_account_email`; `uq_customer_profile_account` | Existing. |
| Payments of an order | `payment` where `sales_order_id = ?`. | `ix_payment_order` | Existing. |
| Refunds of a payment | `refund` where `payment_id = ?`, newest first. | `ix_refund_payment` on `(payment_id, created_at)` | Added in v1.1 with the refund table. |
| Refund queue | `refund` where `status = ?`, newest first. | `ix_refund_status` on `(status, created_at DESC)` | Added in v1.1. |
| Refresh a session | `refresh_token` by `token_hash`, then its `session` by primary key | `uq_refresh_token_hash`; PK on `session` | Two single-row lookups per refresh. The session lookup replaced the session lookup in v1.2. |
| Session list and sign out everywhere | `session` where `account_id = ?` and `revoked_at IS NULL`, newest first | `ix_session_account_live` | Added in v1.2. A partial index, so it holds only the devices that are actually signed in. |
| Session expiry sweep | `session` whose `idle_expires_at` or `absolute_expires_at` has passed | `ix_session_deadline` | Added in v1.2. The sweep runs on a timer and must not scan the table. |
| Permission check on an administrative request | `admin_permission` where `account_id = ?` | `uq_admin_permission_account_code` | Added in v1.2. The leading column is `account_id`, so the unique index serves the read as well. |
| Business review queue | `customer_profile` where `approval_status = 'PENDING_REVIEW'`, oldest first | `ix_customer_profile_approval` | Added in v1.2. Also serves counts by approval state. |
| Token lookup on reset or email change | `account_token` by `token_hash` | `uq_account_token_hash` | Added in v1.2. One single-row lookup per confirmation. |
| Audit trail of one record | `audit_log` where `target_type = ?` and `target_id = ?`, newest first | `ix_audit_log_target` | Added in v1.2. The history panel on a customer, order or permission. |
| Audit trail of one administrator | `audit_log` where `actor_account_id = ?`, newest first | `ix_audit_log_actor` | Added in v1.2. |
| Refused actions | `audit_log` where `outcome = 'FAILURE'`, newest first | `ix_audit_log_failures` | Added in v1.2. A partial index on a small part of a table that only grows. |

### 5.2 Indexes added or corrected in this revision

| Index | Table | Hot query it serves | Why it was added or changed |
| --- | --- | --- | --- |
| `ix_product_category_active_id` | `product` | Storefront category listing and its keyset pagination | Replaced a two-column index with a three-column one so the page order comes from the index instead of a sort. |
| `ix_sales_order_status_placed` | `sales_order` | Admin order queue | Sort direction changed to `DESC` to match the query, which removes a sort of the whole status partition. |
| `ix_quotation_status` | `quotation` | Admin RFQ queue | Same correction: `DESC` on `submitted_at`. |
| `ix_stock_movement_order` | `stock_movement` | Stock history of one order, and the guards in the confirmation and cancellation transactions | New. Nothing served a lookup by order alone. |
| `ix_product_translation_name_trgm` | `product_translation` | Arabic and English product search on the name | New GIN trigram index. Turns a sequential scan into an index scan for `ILIKE '%term%'` and similarity queries. |
| `ix_product_translation_description_trgm` | `product_translation` | Product search on the description | New GIN trigram index, same reason. |
| `ix_session_account_live` | `session` | The customer's session list and sign out everywhere | Added in v1.2 with the table. Partial on `revoked_at IS NULL`. |
| `ix_session_deadline` | `session` | The expiry sweep | Added in v1.2. Ordered so one scan answers both deadlines. |
| `ix_customer_profile_approval` | `customer_profile` | The business review queue | Added in v1.2 with the approval columns. |
| `ix_admin_permission_code` | `admin_permission` | Who holds a capability | Added in v1.2. The unique index on `(account_id, permission_code)` serves the per-account read; this one serves the per-capability read. |
| `ix_account_token_account_purpose` | `account_token` | Invalidating the account's earlier live token of the same purpose | Added in v1.2 with the table. |
| `ix_account_token_expiry` | `account_token` | Cleanup of expired tokens | Added in v1.2. |
| `ix_audit_log_actor` | `audit_log` | One administrator's actions | Added in v1.2 with the table. |
| `ix_audit_log_target` | `audit_log` | The history of one record | Added in v1.2. |
| `ix_audit_log_action` | `audit_log` | Counts and lists by action | Added in v1.2. |
| `ix_audit_log_failures` | `audit_log` | The refusal queue | Added in v1.2. Partial on `outcome = 'FAILURE'`. |
| `ix_account_role_status` | `account` | Admin customer lists and dashboard counts | Replaced `ix_account_role_active` in v1.2 when `is_active` became `status`. |

Nothing else was added. Columns that no listed query filters or sorts on carry no index, because every index costs write time and memory on the table it guards.

### 5.3 Arabic and English search

Search is the one place where this database does real text work, and Arabic makes it a design decision rather than a configuration detail.

**The constraint.** PostgreSQL ships no Arabic stemmer. `to_tsvector('arabic', ...)` is not available in a standard installation, so full-text search with an Arabic dictionary is not an option out of the box. Even with a stemmer, Arabic would still need handling of the definite article, the attached prefixes و, ب, ل, ك, and the plural patterns that change a word's letters rather than appending to it.

**The strategy: trigram matching with GIN indexes.** `pg_trgm` breaks text into three-character sequences and indexes them, which makes substring and fuzzy matching indexable. Two GIN indexes carry it:

- `ix_product_translation_name_trgm` on `product_translation.name`
- `ix_product_translation_description_trgm` on `product_translation.description`

A search endpoint queries the translation table for the requested language and matches with `ILIKE '%term%'` for prefix-and-substring behaviour, or with the `%` operator and `similarity()` when typo tolerance and ranking matter more than exactness. `word_similarity()` is the better fit for short queries, because plain similarity punishes a two-word query against a long product name.

**What this handles well.** Typos and spelling variants within a few characters, partial words, article numbers such as `600N-17` mixed into an Arabic query, and searching inside a compound product name without knowing where the word starts. It is index-backed, so it stays fast as the catalog grows, and it needs no extra service to run.

**What it does not handle.** There is no stemming and no morphological matching: `مفاتيح` will not match a product whose name says `مفتاح` unless the letters happen to overlap enough trigrams. There is no normalisation of the alef forms (`ا`, `أ`, `إ`, `آ`), of `ة` against `ه`, or of Arabic diacritics, so a customer who types a different but correct spelling of the same word may get nothing. Relevance is trigram overlap, not a real ranking model, so the best match is not guaranteed to be first. Queries of one or two characters cannot use the index usefully and should be rejected by the endpoint with a minimum length of three. And a GIN index on a large table costs write time and memory on every insert and update, which is why it sits on the translation table and not on anything hot.

**If search quality becomes a problem.** Three steps, in increasing cost:

1. Normalise on write. Add a generated, normalised copy of the searchable text (alef forms folded, `ة` folded to `ه`, diacritics stripped, Latin lower-cased) and index that with trigrams instead. This closes most of the spelling gap for the cost of one column and one migration, and the display text stays untouched.
2. Combine trigram matching with `ts_rank` over a simple `simple` configuration, so word boundaries and term frequency contribute to the ranking even without a stemmer.
3. Move search to a dedicated engine with an Arabic analyser, such as Meilisearch, Typesense or Elasticsearch. At that point the database keeps the catalog and the engine keeps an index of it, and the API changes, not the schema.

**What the endpoint must do either way.** Constrain `language_code`, so a search in Arabic reads only Arabic rows; filter to `is_active` products; cap the result count; and never run a search without a term.

### 5.4 Patterns the application layer must avoid

The database cannot fix these from inside the schema. Each one is a rule for whoever writes the views and serializers, and each has a way to check it.

| Pattern | What it costs | The rule |
| --- | --- | --- |
| N+1 queries | Rendering a page of 20 products and issuing one extra query per product for its translation or its image turns one request into 21 round trips. At 200 requests per second that is 4,000 queries per second of pure overhead, and it is the most common way a small catalog site falls over. | Every collection is fetched with `select_related` for forward foreign keys and `prefetch_related` for reverse ones, so a page costs a fixed number of queries. Tests assert the count with `assertNumQueries`, which is the only way this stays true as the code grows. |
| Unbounded list endpoints | An endpoint that returns every row works fine with 50 products and kills the process with 200,000. It also makes response time depend on the customer's data, which is impossible to budget. | DRF pagination is on for every list endpoint, with a default page size of 20 and a hard maximum of 100. No endpoint accepts an unlimited page size. |
| Offset pagination on deep pages | `OFFSET 4000 LIMIT 20` makes the database read 4,020 rows and throw 4,000 away. Cost grows with page depth, so page 1 is fast and page 200 is not, and the customer on page 200 is usually the one who complains. | Catalog and order lists use keyset pagination on the indexed sort column (`id > last_id`, or `(placed_at, id)` for orders). `OFFSET` is acceptable only for admin screens where nobody pages past a few hundred rows. |
| A count query on every request | `SELECT COUNT(*)` over a filtered join cannot use an index for arbitrary predicates. On a million rows it costs 100 to 300 ms, which is more than the page itself. | No count on storefront list requests. Where a total is genuinely needed, count over a capped subquery and display `1000+` beyond the cap, or read the planner's estimate. Exact totals belong on admin screens, where they can be cached for a minute. |
| One connection per request, no pool | Django opens a connection per request thread. PostgreSQL's `max_connections` defaults to 100, and a gunicorn worker with 4 threads and 8 workers already wants 32. A few hundred concurrent requests without a pool means connection errors, not slow responses. | PgBouncer in transaction pooling mode between the application and the database, with 10 to 20 server connections serving hundreds of clients. With transaction pooling, Django's `CONN_MAX_AGE` must be 0, because the pool owns connection lifetime, not the application. |
| Long transactions around the inventory lock | The confirmation transaction holds row locks on inventory. If it also sends email, renders a PDF or calls an external service, the lock lives for hundreds of milliseconds and every other confirmation for that product queues behind it. | The confirmation, cancellation and expiry transactions touch only the database: lock, check, write, commit. Everything else, including the PDF and the notification, runs after the commit. |
| Sorting or filtering in Python | Fetching a table and sorting it in the application moves the whole table over the wire on every request and cannot be paged by the database. | Every filter and sort is expressed in the ORM so it lands in SQL and can use an index. If a needed sort has no index, the index is added deliberately, as this section does. |
| `ILIKE '%term%'` without a trigram index | A leading wildcard cannot use a B-tree index at all, so search degrades to a sequential scan of the translation table plus a filter. | Search goes through the two GIN trigram indexes. Any new text search needs its own trigram index, and the query must constrain the language column so it only reads the rows it can use. |

### 5.5 Where this stops being enough

These are estimates for the hardware and traffic stated at the top of this section, not measured results. They are written down so that a future change is a decision with a trigger, rather than a surprise.

| Item | Comfortable up to | First symptom | What changes then |
| --- | --- | --- | --- |
| Catalog size | 1,000,000 products and 3,000,000 translation rows on one instance. Listing pages stay under a few milliseconds because each page is a single index range scan. | The first symptom is search: the GIN indexes grow to a few gigabytes, and a broad trigram query takes tens of milliseconds and more memory per query. | Beyond that, restrict search to active products and to the requested language before ranking, then move search to a dedicated engine. The catalog tables themselves need nothing. |
| Order volume | 20,000,000 orders and 100,000,000 order lines, which at 100,000 customers is many years of trading. Indexes stay in memory; the queue and history queries are index range scans. | The first symptoms are the admin queue and any reporting query that scans a date range, plus autovacuum working harder on the two largest tables. | Add partial indexes per year, archive closed orders, and only then consider partitioning `sales_order` by year. Partitioning is deliberately not in this design. |
| Request rate | One 8 vCPU instance with a warm cache serves roughly 1,000 to 3,000 simple indexed reads per second and a few hundred writes per second. | 100,000 users produce a peak of 100 to 300 requests per second, so the headroom is five to ten times the peak. The limit is reached when CPU saturates on query parsing and planning, not when data volume grows. | Read replicas for reporting and for the storefront's read-heavy endpoints, then a second application node. Neither is needed at the stated scale. |
| Concurrent connections | With PgBouncer in transaction mode, 10 to 20 server connections serve several hundred concurrent clients comfortably. | Without pooling, 100 to 200 concurrent requests saturate `max_connections` and requests fail with connection errors rather than slowing down. | Pool from the first deployment. This is the single cheapest thing on the list and the only one that fails hard rather than slowly. |
| Inventory row contention | One confirmation holds the inventory row lock for about 1 to 3 milliseconds, so a single product can absorb roughly 300 to 1,000 confirmations per second in theory and about 50 to 100 per second before lock waits show in `pg_stat_activity`. | The symptom is confirmation latency rising for one popular article while the rest of the system is idle. | Split stock per location, or accept queueing with a longer statement timeout and a clear error. A B2B tool distributor does not confirm a hundred units of one article per second, so this is a documented limit, not a planned change. |
| Reservation expiry job | The partial index means the job reads only unconfirmed orders. 10,000 expiring orders at about 1 ms each is roughly 10 seconds of work in batches of 500 to 1,000. | If a run takes longer than the interval between runs, batches overlap and the job competes with live traffic. | Run it every 5 to 15 minutes with a bounded batch size, and stop the batch when the time budget is spent. The design already makes a repeated or overlapping run harmless. |
| Page depth | Offset pagination is fine to about page 50 to 100, roughly 2,000 rows skipped, where the extra cost is still a few milliseconds. | Past that, p95 grows roughly linearly with the offset, and deep pages become the slowest requests on the site. | Keyset pagination, which the catalog and order lists use from the start. |
| Counting | Exact filtered counts are comfortable to about 100,000 rows, where they cost a few milliseconds. | On a million rows a filtered count costs 100 to 300 ms and dwarfs the page it belongs to. | Capped or estimated counts on the storefront, exact counts only on admin screens and only where they are cached. |

How to confirm any of this rather than trust it: run `EXPLAIN (ANALYZE, BUFFERS)` on the query, enable `pg_stat_statements` and read the top statements by total time, and load-test the listing and detail endpoints before the project goes live for the company.

### 5.6 What was deliberately not added

Four things a production system often carries are deliberately absent, because at this scale they cost more than they return and each one is a decision that is expensive to reverse:

- **No partitioning.** A single `sales_order` table with the indexes above is comfortable to tens of millions of rows. Partitioning would complicate every foreign key, every unique index and every migration for a problem the project does not have yet.
- **No sharding and no read replicas.** One primary instance carries the stated load with several times the headroom. A replica adds a consistency question to every read and a failover question to every deployment.
- **No cache layer.** No Redis, no materialised views, no denormalised counters. Every figure the dashboard shows is a query. If a specific query becomes hot, the first answer is a better index, and the second is a short-lived cache of that one endpoint, decided with a measurement in hand.
- **No extra tables for statistics.** Same reasoning as the dashboard note earlier: a stored aggregate can disagree with the data it summarises.

The one piece of machinery this section does add is the `pg_trgm` extension, because Arabic search without it is a sequential scan on every keystroke-backed request.

## 6. Application security and privilege escalation

Two of the most damaging things that can happen to this system are one customer reading another customer's orders, and one person giving themselves administrator rights. Neither is a database constraint problem, and treating it as one is the usual mistake. The columns `role`, `is_staff` and `is_superuser` are data. The database can refuse a value outside the allowed list, and the check constraints do exactly that. It cannot stop an application bug from writing an allowed but wrong value, and it cannot tell whether the request that wrote it was allowed to. The boundary is in the application layer, and it is written down here so it is reviewed as part of the design instead of being discovered in a penetration test.

| Rule | Why it matters | How it is enforced |
| --- | --- | --- |
| Privilege is a value, not a boundary | A row that says `role = 'ADMIN'` grants nothing by itself. What an administrator may do is decided on every request by the API, not by the row. | Every administrative endpoint carries a DRF permission class that reads `request.user.role` and `request.user.is_staff`. No view trusts a client-supplied value for anything. |
| No serializer accepts a privilege field | If `role`, `is_staff` or `is_superuser` can be posted, anyone becomes an administrator with one request. This is privilege escalation by mass assignment, and it is the most common way a Django project of this shape is compromised. | The three fields appear in no serializer's writable fields. Profile and registration serializers declare explicit field lists rather than `__all__`. Tests post each field to every account endpoint and assert the stored value did not change. |
| Public registration always writes CUSTOMER | Rule 8 of the requirements. A registration endpoint that accepts a role is the same hole as above with a friendlier name. | The registration service sets `role = 'CUSTOMER'` and `is_staff = False` explicitly. The column default and `ck_account_role_staff` are the second and third lines of defence. |
| Administrators are created only through a superuser-only endpoint | Rule 9 of the requirements. Administrator accounts are an administrative action, not a self-service one. | One endpoint, one permission class (`is_superuser`), and it is the only code path in the project that may write `role = 'ADMIN'`, `is_staff` or `is_superuser`. It is covered by a test that a normal administrator gets 403. |
| Every query goes through the ORM, and raw SQL is parameterised or absent | SQL injection is not a database feature, it is what happens when a query string is built by joining values together. The ORM sends values as bind parameters, so a value can never be read as SQL, whatever it contains. | No `cursor.execute` with an f-string, `%` formatting or `.format()`. Where raw SQL is genuinely unavoidable it passes `params=[...]`. Code review treats string-built SQL as a blocking defect, and a lint rule forbids it. |
| The application connects with an ordinary role | A database account that can drop tables or create roles is a second way in, and it turns one injection bug into a total compromise. | The application role has data rights on the schema only. Migrations run under a separate role, and no application code path holds `SUPERUSER` or `CREATEDB`. |
| Error responses do not leak the schema | A stack trace or a raw database error in an API response tells an attacker the table and column names, which is most of the work. | `DEBUG = False` in production, a DRF exception handler that returns a generic message, and logging on the server side only. |
| Row access is filtered, not hidden | Rule 14: a customer reaches only their own orders, quotations and invoices. Hiding a link in the interface is not access control. | Querysets start from `request.user.customer_profile`, so another customer's identifier in a URL produces a 404 rather than a filtered empty list. The tests request each customer document as a second customer and expect 404. |
| A refresh token is single use and its session is revocable | A stolen refresh token is usable once at most, and a replay ends that device's session rather than leaving the attacker signed in | `refresh_token.revoked_at`, `revoked_reason`, `uq_refresh_token_replaced`, and the session revocation in section 4.8 |
| A password change reaches tokens already issued | Without this, an access token minted a minute before a password change stays valid for its full fifteen minutes, which is the gap an attacker who has just been locked out wants | `account.token_version`, carried as an access-token claim and compared on every request; every credential change also revokes every session |
| A permission denial is a stored fact, not a code path | "Administrator B may not approve refunds" has to survive a redeploy and be visible in a review | `admin_permission` with `DENY` over the baseline, `uq_admin_permission_account_code`, and `ck_admin_permission_not_self_grant` |
| Every administrative action leaves a row | An action nobody can prove happened is an action a customer cannot appeal | `audit_log`, written in the same transaction as the change, with `ck_audit_log_no_secrets` keeping credentials out of it |
| Access tokens are short-lived and never stored | A leaked database row cannot be replayed as a session, because the database holds no access token | JWT signed with the server secret, 15-minute life, no storage column |
| Sensitive data is not stored, so it cannot leak | Rule 18: no card numbers, CVVs or gateway tokens anywhere in the schema. The safest field is the one that does not exist. | `payment` stores a method, an amount, a status and a simulated reference, and nothing else. |

What the schema does contribute, and what it does not:

- **Contributes.** `ck_account_role_staff` guarantees that `role = 'ADMIN'` and `is_staff` always agree, and `ck_account_superuser_staff` guarantees that a superuser is always staff. Foreign keys mean a document cannot point at a customer that does not exist, and there is no privilege column anywhere near a document.
- **Does not contribute.** A constraint can prove that an account's fields are consistent. It cannot prove that the account was created by someone entitled to create it, that the password was checked, or that the request came from the right person. Those are application responsibilities, and section 6 is where they are recorded.

The one thing that ties the two together is the migration: the custom user model and its constraints ship in the first migration, so the shape of privilege is fixed before any data exists and cannot be quietly widened later.

## 7. Money, VAT and rounding

Every amount in the database is `NUMERIC`, never a floating-point type, and Django reads and writes it as `Decimal`. The API serialises it as a string decimal, so a JSON round trip cannot introduce a binary fraction.

**Precision.** `NUMERIC(12,2)` holds up to 9,999,999,999.99, which is far beyond the range of a hand-tool catalog and still leaves room for a bulk quotation. Rates use `NUMERIC(5,4)` and hold a fraction, not a percentage: the confirmed 14 percent rate is `0.1400`, so an amount is `line_subtotal * vat_rate` and there is no division by 100 anywhere in the system.

**Rounding.** Each line is computed and rounded half-up to two decimals at the line level:

- `line_subtotal = ROUND(unit_price * quantity, 2)`
- `line_vat_amount = ROUND(line_subtotal * vat_rate, 2)`
- `line_total = line_subtotal + line_vat_amount`

The document is then the sum of its lines, never a second, independent calculation:

- `subtotal = SUM(line_subtotal)`
- `vat_amount = SUM(line_vat_amount)`
- `total = subtotal + vat_amount + shipping_fee`

**Worked example**, two lines at the confirmed 14 percent rate (`vat_rate = 0.1400`) and a 75.00 shipping fee:

| Line | Unit price | Qty | Subtotal | VAT | Line total |
| --- | --- | --- | --- | --- | --- |
| 600N-17 | 1450.00 | 3 | 4350.00 | 609.00 | 4959.00 |
| 900-1 | 320.50 | 2 | 641.00 | 89.74 | 730.74 |

Subtotal 4991.00, VAT 698.74, shipping 75.00, total 5764.74. Rounding per line and summing keeps the printed invoice internally consistent: the customer can add up the lines and reach the total.

**Why the totals are stored and also constrained.** Storing them keeps historical documents readable without a join. The check constraints `ck_sales_order_total` and `ck_invoice_total` make a document whose parts do not add up impossible to store, so a bug in a calculation cannot quietly become a record.

**Refund amounts.** A refund is a `NUMERIC(12,2)` amount with the same rounding rules, and `payment.refunded_amount` is the sum of the completed refunds for that payment, maintained by increment rather than recomputed on read. The check constraint keeps it between zero and the paid amount, so the printed figures can never say that more was refunded than was received.

**Where the rate comes from.** `store_setting.vat_rate` is the single source for new documents, seeded at `0.1400`. Each order, invoice and quotation copies the rate it used, and an order converted from a quotation copies the quotation's rate, so a later change to the setting cannot reach a document that was already issued.

## 8. Localization

The interface is bilingual, Arabic and English, and the data model serves both without duplicating business records.

**One language table.** `language` holds the supported languages and records which one the catalog presents as the default. The fallback is not read from this table: `store_setting.default_language_code` is the single authority, and `uq_language_default` allows only one row to carry the flag, which must stay on the language the setting names.

**One translation row per object per language.** `product_translation` and `category_translation` each hold the translated name and description for one object in one language, with a unique constraint on `(object_id, language_code)`. Adding a third language is two new `language` rows and a data import, not a schema change.

**Fallback.** The API asks for the requested language, then the default language from `store_setting.default_language_code`, then any available row. The fallback lives in one serializer mixin, so every endpoint behaves the same way.

**Why not two columns.** `name_ar` and `name_en` on `product` would break the moment the catalog needs a third language, and they would put language handling in every query. The requirements baseline (rule 22, change log item 4) explicitly replaced that approach.

**Why not one generic translation table.** A single table keyed by `(entity_type, entity_id, field, language)` cannot hold a foreign key to the row it translates, so a deleted product would leave orphan translations and the schema could no longer guarantee referential integrity. Two per-entity tables cost one extra table and keep every foreign key real.

**What is translated and what is not.** Product names, product descriptions, category names and category descriptions are translated. Enumeration values are stored as language-neutral codes and translated in the frontend. Product image alt text is stored once in the catalog's default language.

**Documents and language.** A past order or invoice must be printable in either language, so the product name is snapshotted in both languages on the line. That is the one place where two language values live in one row, and it is a historical snapshot, not duplicated catalog data.

**Right-to-left layout** is a frontend concern and has no database impact. Only the language code is stored.

## 9. Assumptions

- **A1.** An order reserves stock when it is placed, for a window taken from `store_setting.reservation_window_hours`, 48 hours by default. Reservation is not a deduction: placing an order raises `quantity_reserved` and leaves `quantity_on_hand` alone. Confirmation performs the deduction and consumes the reservation in one transaction. Effect on the schema: `inventory.quantity_reserved` with its two check constraints, `sales_order.reservation_expires_at`, `store_setting.reservation_window_hours`, and the reserve and release movement types in `stock_movement`. Decided in review; it replaces the earlier no-reservation assumption.
- **A2.** The reservation expiry job is a scheduled management command, run from cron or a worker at least every 15 minutes. It finds `PENDING_REVIEW` orders whose `reservation_expires_at` has passed, locks them, writes one release movement per line and cancels them with reason 'reservation expired'. Effect on the schema: `ix_sales_order_reservation_expiry` indexes exactly the rows the job scans; the release partial unique index makes a repeated run harmless. The job and its transaction are written out in `database-schema.md` section 4.4.
- **A3.** An expired reservation ends in `CANCELLED` with a reason, not in a sixth status value. Effect on the schema: `sales_order.status` stays at five values; `cancellation_reason` and `cancelled_at` carry the difference, and `ck_sales_order_cancelled_complete` requires both.
- **A4.** Either the customer or an administrator may cancel an order from `PENDING_REVIEW`. Effect on the schema: `cancelled_by_id` references `account`, so it holds whichever account cancelled.
- **A5.** Cancelling a confirmed order restores the deducted quantity with one `ORDER_CANCELLATION` movement per line, and voids the invoice in the same transaction. Effect on the schema: The cancellation partial unique index makes the restoration happen at most once; `invoice.status = 'VOID'` with amounts untouched.
- **A6.** Cancelling a delivered order is a return. Returns are out of scope for v1.0, so the service layer refuses the transition and no return table exists. Effect on the schema: The schema needs no change for this: a future returns table would reference the order and its lines, and `stock_committed_at` already records the deduction it would reverse.
- **A7.** Cancelling a confirmed order refunds the remaining balance of each completed payment by creating one `refund` row per payment, in the same transaction. Refunds are simulated. A cancelled order that was never paid stays `UNPAID`. Effect on the schema: the `refund` table, `payment.refunded_amount`, the five-value `payment.status` and the four-value `sales_order.payment_status`. Superseded in v1.1, where refunds became a first-class record instead of a flag.
- **A8.** Rejecting an order from `PENDING_REVIEW` releases its reservation, because a rejected order will never be confirmed. Effect on the schema: `rejected_at`, the release movement, and the same release partial unique index used by cancellation and expiry.
- **A9.** A quoted RFQ converts into an order at the quoted prices when the customer converts it, once. Conversion is the acceptance, and the order it creates still waits for administrator confirmation, so stock moves only then. Effect on the schema: `sales_order.quotation_id`, nullable and unique; `quotation.status` value `CONVERTED` with `converted_at`; the conversion transaction is in section 4.6. Corrected in revision 7: the earlier text contradicted this document's own A15 and section 4.6, and revision 4 recorded the correction without carrying it (finding F5 in the architecture package).
- **A10.** Super Admin is Django's `is_superuser` flag on an `ADMIN` account. Effect on the schema: `account.is_superuser` plus the two check constraints.
- **A11.** The cart belongs to the customer, not to a session. It survives logout, and a second sign-in on another device reads the same cart. Guest carts are not stored at all. Effect on the schema: `cart.customer_id` is unique, and `cart` carries no session reference. The `session` table added in v1.2 records authentication state only and nothing about carts, so the two never interact.
- **A12.** Invoices are numbered sequentially per year from a PostgreSQL sequence and are immutable after issue. Corrections happen by voiding and issuing a new document; credit notes are out of scope for v1.0. Effect on the schema: `invoice.invoice_number` unique, `invoice.status` with `ISSUED` and `VOID`.
- **A13.** The VAT rate is 14 percent, confirmed by the company. It is stored as a fraction in configuration, `0.1400`, never as a constant in code, and the first migration seeds it. Effect on the schema: `store_setting.vat_rate` is `NUMERIC(5,4)` with a `0.1400` default and a check that keeps it between 0 and 1; every document snapshots the rate it used.
- **A14.** VAT is stored as a fraction rather than a percentage, because the confirmed value is 0.14. An amount is `line_subtotal * vat_rate`, with no division by 100 anywhere. Effect on the schema: The four rate columns (`store_setting`, `sales_order`, `invoice`, `quotation`) are `NUMERIC(5,4)` with checks between 0 and 1.
- **A15.** A quotation that has been quoted can be converted into an order by the customer, at the quoted unit prices. Conversion is the acceptance: there is no accepted-but-not-ordered state. Effect on the schema: `sales_order.quotation_id`, unique; `quotation.status` value `CONVERTED` with `converted_at`; `ACCEPTED` was removed from the value list.
- **A16.** The converted order carries the quotation's snapshotted VAT rate, so the customer pays the total that was quoted, and it adds the current fixed shipping fee because a quotation covers goods only. Effect on the schema: The conversion copies `quotation.vat_rate` onto `sales_order.vat_rate` instead of reading `store_setting` again, and reads `store_setting.shipping_fee` for the order.
- **A17.** A quotation whose validity date has passed cannot be converted. The service layer refuses the conversion, the quotation moves to `EXPIRED`, and the customer requests a new quotation. Extending a quotation's validity is out of scope. Effect on the schema: `quotation.valid_until` and the `EXPIRED` status already exist; no extra column is needed.
- **A18.** One currency, the Egyptian pound. The currency columns exist so a second currency is a data change, not a schema change. Effect on the schema: `CHAR(3)` currency columns on `product`, `sales_order`, `invoice`, `payment`, `quotation` and `store_setting`, all defaulting to `EGP`.
- **A19.** Money is rounded half-up to two decimals per line, and every document total is the sum of its lines. Effect on the schema: `ROUND(..., 2)` in the line check constraints; `subtotal`, `vat_amount` and `total` on orders and invoices equal the sums of their lines.
- **A20.** Timestamps are stored in UTC and displayed in Africa/Cairo. Effect on the schema: Every timestamp column is `TIMESTAMPTZ`; Django runs with `USE_TZ = True`.
- **A21.** Document numbers follow `TH-ORD-YYYY-NNNNNN`, `TH-INV-YYYY-NNNNNN` and `TH-RFQ-YYYY-NNNNNN`, generated inside the writing transaction. Effect on the schema: `VARCHAR(20)` unique columns on `sales_order`, `invoice` and `quotation`.
- **A22.** Order lines snapshot the product name in both languages. If a product has no Arabic translation, the English name is copied into `name_ar_snapshot` at insert time. Effect on the schema: `name_en_snapshot` and `name_ar_snapshot` are both `NOT NULL` on `sales_order_item`, `invoice_item` and `quotation_item`.
- **A23.** A product has at most one primary image; any number of secondary images, ordered by `display_order`. Effect on the schema: Partial unique index `UNIQUE (product_id) WHERE is_primary` on `product_image`.
- **A24.** Accounts and products are deactivated, never deleted, once they own history. Effect on the schema: `account.status` with three values as of v1.2, `is_active` on `product` and `category`; `ON DELETE RESTRICT` from every document line.
- **A25.** Order status has five states: `PENDING_REVIEW`, `CONFIRMED`, `DELIVERED`, `CANCELLED`, `REJECTED`. Transitions run in one direction and are enforced in the service layer. Effect on the schema: `ck_sales_order_status` lists the five values; `delivered_at`, `cancelled_at`, `cancelled_by_id`, `cancellation_reason` and `rejected_at` record each terminal step.
- **A26.** Two different columns, described separately. `sales_order.payment_status` is the order rollup with four values: `UNPAID`, `PAID`, `PARTIALLY_REFUNDED`, `REFUNDED`. `payment.status` is one attempt with five values: `PENDING`, `COMPLETED`, `FAILED`, `PARTIALLY_REFUNDED`, `REFUNDED`. `refund.status` is one refund with four values: `PENDING`, `COMPLETED`, `FAILED`, `REJECTED`. Effect on the schema: three check constraints, and `sales_order.payment_status` widened to `VARCHAR(20)`. Corrected in v1.1.
- **A27.** A business customer's contact person is stored as a name, a phone and an email. The phone and email are nullable, but a business account must carry at least one of them, because a name alone cannot be reached when an administrator needs to confirm a bulk order. Effect on the schema: `customer_profile.contact_person_phone` and `contact_person_email`, both nullable, with `ck_customer_profile_contact_reachable` requiring one of them for `BUSINESS` and `ck_customer_profile_company_fields` requiring both to be empty for `INDIVIDUAL`.
- **A28.** The seller's legal name, address, phone and email are stored as settings and snapshotted onto every invoice. The seller's tax registration number is deliberately not stored. Effect on the schema: Four `seller_*` columns on `store_setting` and four `seller_*` snapshots on `invoice`. Adding a seller tax registration number later is one column on each table.
- **A29.** Categories are flat; a product belongs to exactly one category. Effect on the schema: `product.category_id` is `NOT NULL`; `category` has no `parent_id`.
- **A30.** One brand, HAZET. No brand table, no product variants, no sets or kits. Effect on the schema: Follows the scope in the requirements baseline.
- **A31.** Electronic invoicing is out of scope for v1.0. The system serves customers and administrators only, and no invoice is submitted to an external tax system. Effect on the schema: No change to the invoice tables: they keep their immutability, their void rule and their per-year numbering. Credit notes and any submission payload are out of scope.
- **A32.** Guest visitors produce no database rows. Effect on the schema: No visitor and no anonymous-cart table exists. The `session` table added in v1.2 holds authenticated sign-ins only; a guest produces no row in it.
- **A33.** A refund is a record against one completed payment. Several partial refunds may follow one another, and the last may complete the remaining balance. Effect on the schema: the `refund` table and `payment.refunded_amount`.
- **A34.** Only a `COMPLETED` refund counts towards the refunded amount. A `PENDING`, `FAILED` or `REJECTED` refund moves no money. Effect on the schema: `refunded_amount` is incremented only on completion, inside the same transaction.
- **A35.** A refund does not return stock. Restocking is a separate `ADMIN_ADJUSTMENT` movement. Effect on the schema: no column links `refund` to `inventory` or `stock_movement`.
- **A36.** Credit notes are out of scope for v1.1. Effect on the schema: no credit-note table; the invoice keeps its issued amounts.
- **A37.** A refresh token and an account token are stored only as a SHA-256 hash. Effect on the schema: `refresh_token.token_hash` and `account_token.token_hash`, both `CHAR(64)`, each with a format check and a unique index.
- **A38.** One sign-in produces one session, and a detected reuse revokes that session only. Effect on the schema: the `session` table with its idle and absolute deadlines, `refresh_token.session_id` replacing `family_id`, and `ix_refresh_token_session`. Decided in v1.2, replacing the earlier token-session assumption, because a session with no row of its own could not answer where the account was signed in or end one device without ending them all.
- **A39.** Forgot password is in scope for every actor: a customer, an administrator and a Super Admin each recover their own account through an emailed reset link. A Super Admin may also trigger a reset for an administrator account, and the administrator never sees or chooses the password. Effect on the schema: `account_token` with the `PASSWORD_RESET` purpose, `requested_by_id` for the assisted case, and the transaction in section 4.10. SMTP becomes a deployment dependency, recorded in the architecture package.
- **A40.** One `account_token` table serves all three purposes, `EMAIL_CHANGE`, `PASSWORD_RESET` and `REACTIVATION`. A token is single use, purpose bound, 15 minutes from issuance for every purpose (`AQ-16`) and stored only as a hash, and its purpose must match the endpoint that consumes it. Effect on the schema: `account_token` with `purpose`, `ck_account_token_purpose`, `ck_account_token_short_lived`, and single use enforced by a conditional update.
- **A41.** Account status is three states, `ACTIVE`, `SUSPENDED` and `DEACTIVATED`, held in a column rather than a boolean. Effect on the schema: `account.status` with `ck_account_status`, and `ix_account_role_status` in place of `ix_account_role_active`. A boolean could not distinguish a temporary hold from a closure, and the difference matters because one is reversible by the customer's next sign-in attempt and the other is not.
- **A42.** An access token is invalidated by a version, not only by its expiry. Effect on the schema: `account.token_version`, raised on every password change, password reset, email change, forced sign-out, suspension and deactivation; the access token carries the version it was issued with.
- **A43.** Every administrative action is recorded centrally, with the values before and after it, whether it succeeded or failed, and never with a credential. Effect on the schema: `audit_log`, its four indexes, and `ck_audit_log_no_secrets`. Its two `JSONB` columns are the approved exception to the no-`JSONB` convention in section 2.
- **A44.** Per-administrator permissions are stored as `ALLOW` and `DENY` rows over the Admin role baseline. `DENY` overrides the baseline, `ALLOW` adds to it, and neither bypasses a control or an invariant. The catalogue is defined in code and contains no Super Admin capability. Effect on the schema: `admin_permission` with `uq_admin_permission_account_code` and `ck_admin_permission_not_self_grant`.
- **A45.** A business application is reviewed, and the decision is stored on the profile: `PENDING_REVIEW`, `APPROVED` or `REJECTED`, with the reviewer, the time and the reason. A rejected customer may correct the application and resubmit, and the status returns to `PENDING_REVIEW` with the earlier decision kept in `audit_log`. A rejected **registration** stays a business profile; a rejected **upgrade** returns the profile to `INDIVIDUAL` with the company fields cleared. Effect on the schema: `customer_profile.approval_status`, `reviewed_by_id`, `reviewed_at`, `rejection_reason`, four check constraints and `ix_customer_profile_approval`.
- **A46.** There is no backend grace window on a rotated refresh token. A refresh that is ambiguous to the client is treated as a session expiry, and the frontend never reuses a rotated token; it serialises refreshes so one tab refreshes and the others wait. Effect on the schema: no grace column on `refresh_token`, and reuse detection stays strict in section 4.8.
- **A47.** Guest availability is `quantity_on_hand - quantity_reserved`, and a product reads as in stock only when that figure is above zero. Effect on the schema: `ix_inventory_available` is an expression index on the subtraction, and no stored `available` column exists, so the figure cannot drift from the two it is derived from.

## 10. Decisions resolved in review

Each of these was open in an earlier revision of this document and has been answered by the project owner. The answer is recorded with the change it caused in the schema, so the reasoning does not have to be reconstructed later.

| # | Decision | Answer | Schema consequence |
| --- | --- | --- | --- |
| R1 | Does accepting a quotation create an order? | Yes. The customer converts the quotation and the conversion creates the order at the quoted prices. | `sales_order.quotation_id`, nullable and unique; `quotation.status` gains `CONVERTED` (replacing `ACCEPTED`) with `converted_at`; the conversion transaction is section 4.6. |
| R2 | How is Super Admin represented, and how is privilege escalation prevented? | `is_superuser` on an `ADMIN` account, and only superusers create administrators. Escalation is prevented in the application layer, not by the column. | `account.is_superuser` with the two existing check constraints; new section 6; no serializer accepts `role`, `is_staff` or `is_superuser`; public registration forces `CUSTOMER`. |
| R3 | Does a second sign-in take over the customer's cart? | Each customer has their own account and their own cart. The cart is keyed by the customer, not by a session. | `cart.customer_id` unique, unchanged. No session table. |
| R4 | Does the system need Egyptian electronic invoicing? | Out of scope for v1.0. The system serves customers and administrators only. | No change to the invoice tables. Immutability and the void rule stay; credit notes, submission payloads and a gap-free numbering requirement are out of scope. |
| R5 | Should the business contact person carry a phone and an email? | Yes, both, as optional fields, with at least one of them required for a business account. | `customer_profile.contact_person_phone` and `contact_person_email`, plus `ck_customer_profile_contact_reachable`. |
| R6 | Are prices shown with or without VAT, and what is the rate? | Prices stay excluding VAT. The rate is 14 percent and the company has confirmed it. | `store_setting.vat_rate` seeded `0.1400`; the four rate columns are `NUMERIC(5,4)` holding a fraction, so 14 percent is 0.1400 and an amount is `line_subtotal * vat_rate`. |

| R7 | How are sessions authenticated, and where is the refresh token persisted? | Hybrid JWT: a short-lived access token held in JavaScript memory, and a refresh token in a Secure HttpOnly cookie, rotated on every use, single use, with reuse detection. | `refresh_token` with `token_hash`, `expires_at`, `revoked_at`, `revoked_reason` and `replaced_by_id`, inside a `session` that holds the device and the two deadlines; no storage for the access token; the rotation transaction is section 4.8 and the sign-in transaction is section 4.9. |
| R8 | Are partial refunds in scope, and how is a refund represented? | Yes. Full and partial refunds, several against one payment, and a final refund that completes the balance. A refund is its own record with its own status. | `refund` table; `payment.refunded_amount` with two check constraints; `payment.status` gains `PARTIALLY_REFUNDED`; `sales_order.payment_status` gains `PARTIALLY_REFUNDED` and is widened to `VARCHAR(20)`; the refund transaction is section 4.7. |
| R9 | Which module owns store configuration? | One module, `store_settings`, which owns `store_setting` and exposes it through a service. No other module reads the table directly. | No schema change. The module label on `store_setting` changes from `settings` to `store_settings`. |
| R10 | Who can recover a forgotten password, and how? | Everyone. A customer, an administrator and a Super Admin each use an emailed reset link, and a Super Admin can also trigger a reset for an administrator. | `account_token` with the `PASSWORD_RESET` purpose and `requested_by_id`; section 4.10; SMTP as a deployment dependency. |
| R11 | One token table or two? | One `account_token` table, serving `EMAIL_CHANGE` and `PASSWORD_RESET`, with the purpose checked at confirmation. The purpose set was widened to three by R20 (`AQ-17`). | `account_token.purpose` with `ck_account_token_purpose`; `payload` holds the pending address for an email change. |
| R12 | How is a signed-in device represented? | As its own session entity. One session is one device, refresh tokens belong to a session and rotate within it, the idle window is one day, the absolute window is seven days from creation, and rotation does not reset the absolute window. A reuse revokes that session only. | `session` with `started_at`, `last_used_at`, `idle_expires_at`, `absolute_expires_at`, `device_label`, `revoked_reason`; `refresh_token.session_id` replaces `family_id`; three new check constraints; section 4.9. |
| R13 | How does a password change take effect on access tokens already issued? | Through a version the account carries. | `account.token_version`, raised on every credential change, forced sign-out, suspension and deactivation. |
| R14 | What are the account states? | Three: `ACTIVE`, `SUSPENDED`, `DEACTIVATED`, in a column, not a boolean. | `account.status` with `ck_account_status`; `is_active` removed from `account`; `ix_account_role_status`. |
| R15 | Is there a central audit trail? | Yes, for all administrative actions, success and failure, with the values before and after and never a credential. | `audit_log`, four indexes, `ck_audit_log_no_secrets`; the `JSONB` exception is recorded in section 2. |
| R16 | Can two administrators differ in what they may do? | Yes, through `ALLOW` and `DENY` rows over the Admin baseline, from a code-defined catalogue that excludes Super Admin capabilities. | `admin_permission` with `uq_admin_permission_account_code` and `ck_admin_permission_not_self_grant`. |
| R17 | How is a business account approved? | A review queue with an approve or reject decision, a reviewer, a time and a reason; a rejection may be corrected and resubmitted; a rejected upgrade returns the profile to individual. | `customer_profile.approval_status`, `reviewed_by_id`, `reviewed_at`, `rejection_reason`, four check constraints, `ix_customer_profile_approval`. |
| R18 | Is there a grace window on a rotated refresh token? | No. Ambiguous failures are treated as session expiry, and the frontend serialises refreshes and never reuses a rotated token. | No grace column; reuse detection stays strict in section 4.8. |
| R19 | Must an administrator change their password at first sign-in? | Yes. The answer is `A-16`, and the project owner approved it on 9 December 2026 as the database change request `AQ-05` recorded in `docs/api/api-contract-specification.md` section 14.3. | `account.password_changed_at`, nullable, with the gate in the sign-in service; no other object |
| R20 | Which purposes may an account token carry? | Three: `PASSWORD_RESET`, `EMAIL_CHANGE` and `REACTIVATION`. The third was approved by the project owner on 9 December 2026 as the change request `AQ-17` recorded in `docs/api/api-contract-specification.md` section 14.5. | `ck_account_token_purpose` widened to three values; no column, key or index changes |
| R21 | Must every permission row name the Super Admin who wrote it? | Yes. The project owner answered on 10 December 2026: a grant or denial always has an accountable actor, and a row with no actor is refused rather than stored anonymously. | `admin_permission.granted_by_id` becomes NOT NULL; `ck_admin_permission_not_self_grant` simplifies to `granted_by_id <> account_id`; the foreign key action changes from SET NULL to RESTRICT; created in the first migration, so no backfill is needed |

Three earlier answers were resolved in revision 2 of this document. They are not part of the R1 to R21 question set above, so each is recorded below with its own identifier, which is what a decision cites:

| # | Decision | Answer | Schema consequence |
| --- | --- | --- | --- |
| S1 | Does an order hold stock between placement and confirmation? | Stock is reserved at order placement and deducted at confirmation, and available stock is on hand minus reserved, so a placed order can never drive availability below zero. Recorded as decision D-56 in `decision-and-conflict-register.md`. | `inventory.quantity_on_hand` and `quantity_reserved`, `stock_movement` as the append-only ledger, `ck_inventory_reserved_within_stock`, `ix_inventory_available` |
| S2 | Are the seller's details snapshotted on the invoice? | The seller's four details are snapshotted onto each invoice, without a tax registration number. | The four seller columns on `invoice` |
| S3 | Does the order lifecycle need more than placed and confirmed? | The order lifecycle gained a delivered state and cancellation. | `sales_order.status` values and `ck_sales_order_status` |

## 11. Answers to the product questions

The design questions this document raised are answered and recorded in section 10. Five product questions that v1.2 raised were answered by the project owner on 9 December 2026 as A-14 to A-19, and the table below records the answer and where it lives. Both documentation gaps, C-10 and C-11, are closed as of 9 December 2026; neither blocked the tables above.

| # | Question | What it would have changed | Where the answer is recorded |
| --- | --- | --- | --- |
| 1 | Does a business account need exactly one contact person, or may it have several? | One contact person today. Several would need a `customer_contact` table and the three `contact_person_*` columns would move to it. | `docs/use-cases/decision-and-conflict-register.md`, Q-11, answered as A-14 |
| 2 | May a customer close their account while an order is pending or an invoice is unpaid? | A closure rule in the service layer. If closure must be blocked, `account.status` keeps `DEACTIVATED` and the refusal is a service check, not a constraint. | Q-12, answered as A-15 |
| 3 | Must an administrator change their password at first sign-in? | One nullable `account.password_changed_at`, plus a check in the sign-in service. Nothing else moves. **Approved on 9 December 2026**: the column is in section 3.1 above, the change request `AQ-05` in `docs/api/api-contract-specification.md` section 14.3 is approved, and the decision is R19 in section 10. | Q-13, answered as A-16 |
| 4 | Is reading the audit trail itself a grantable permission, or never grantable to an ordinary administrator? | Whether `audit.read` appears in the `admin_permission` catalogue. The table is unchanged either way. | Q-14, Q-14b, answered as A-17 and A-18 |
| 5 | Should a reset or a sign-in be checked against an external list of compromised passwords? | An outbound dependency at reset time and possibly a settings row. No column change. | Q-15, answered as A-19 |

Two documentation gaps are recorded rather than fixed, because fixing them means inventing policy: the requirements baseline V3, is now committed as `docs/project-management/toolhub-requirements-v2.md`, and section 13 traces to its section 8 rule numbers as they are quoted there and never to invented identifiers (see `docs/use-cases/decision-and-conflict-register.md`, C-09), and committing it showed that section 13 traces three rules the file does not carry (C-11); and the phrase "sensitive operation" is used in the access rules without a definition, so the permission catalogue names operations explicitly instead of relying on the phrase (C-10).

## 12. Validation performed on this schema

Automated checks run against the schema tables in this document, and the results below are their output, re-run after every revision. The three documents of this package are maintained by hand from the same design and cross-checked against each other; the repository contains no generator and no single definition file, and `ERD.png` is the only artefact in this package rendered from a source inside it (`ERD.md` section 6); `docs/architecture/architecture-diagrams.png` is a separate rendering of `system-diagrams.md`:

- Table names are unique (27 tables).
- Every declared relationship maps to a real FK column (45 relationships).
- Every FK references an existing primary key or unique column (45 FK columns).
- Every table has exactly one surrogate primary key.
- Every table carries created_at and updated_at (data model principle 5), except `audit_log`, which is append only and carries `created_at` alone.
- Every monetary and rate column is NUMERIC (30 columns); no floating-point type anywhere.

Manual review against the 18 validation points of the design brief, plus two added in revision 4 for the decisions taken then (rows 19 and 20) and five added in revision 5 for v1.2 (rows 21 to 25):

| # | Check | Result |
| --- | --- | --- |
| 1 | Every FK references an existing PK or valid unique candidate key | Passed. All 45 foreign keys were checked programmatically against the target column's PK or unique flag. |
| 2 | Every relationship appears consistently in the schema and the ERD | Passed. The ERD, the schema document and the data dictionary are maintained separately from the same design and cross-checked against each other, so each of the 45 relationships appears in all three. |
| 3 | No required relationship is missing | Passed. Every table the workflows join is connected; `store_setting` is the only table with no outgoing document reference, which is correct for configuration. |
| 4 | No unnecessary duplicated data | Passed with four deliberate exceptions, each required by rule 16 and rule 24: product text on document lines, the shipping address on the order, the seller details on the invoice, and the financial breakdown on the invoice. Each is a snapshot of a past state, not a copy of current data. `quantity_reserved` is a second figure on inventory but not a copy: it is a separate fact, and available quantity is derived from both rather than stored. |
| 5 | Historical order and invoice data remain stable | Passed. No document line or invoice header reads the catalog or the settings, and every financial and identity input (price, VAT rate, shipping fee, address, seller details) is copied onto the document at creation. |
| 6 | Monetary calculations use exact numeric types | Passed. 26 monetary columns are `NUMERIC(12,2)` and 4 rate columns are `NUMERIC(5,4)` holding a fraction between 0 and 1; no float, real, double or money type exists. |
| 7 | Quantities cannot become negative | Passed. `quantity_on_hand >= 0`, `quantity_reserved >= 0`, `quantity_reserved <= quantity_on_hand`, `quantity_on_hand_after >= 0` and `quantity_reserved_after <= quantity_on_hand_after` on the ledger, and every line quantity `> 0`, each as a database check constraint. |
| 8 | SKU uniqueness is enforced | Passed. Unique index `uq_product_sku` on `product.sku`, a `VARCHAR(64)` column that accepts `/` and `-`. |
| 9 | Duplicate cart items are prevented | Passed. Unique index `uq_cart_item_cart_product` on `(cart_id, product_id)`. |
| 10 | Inventory confirmation rules are technically supportable | Passed. Placement locks the inventory rows and raises `quantity_reserved`; confirmation locks the same rows, re-checks both figures, lowers them together and writes the deduction. Available quantity never goes negative because the reservation was taken before it could be sold to anyone else. |
| 11 | Repeated confirmation cannot deduct stock twice | Passed. Three independent guards: `stock_committed_at` is set once inside the confirmation transaction, the status must be `PENDING_REVIEW`, and the partial unique index on `(sales_order_id, product_id) WHERE movement_type = 'ORDER_CONFIRMATION'` rejects a second deduction. The release, cancellation and reservation kinds each have the same kind of index. |
| 12 | Order status and payment status stay independent | Passed. Two separate columns with two separate check constraints, and no constraint ties one to the other. A refund changes payment status without moving the order, and a cancellation of an unpaid order changes order status without inventing a payment. |
| 13 | Guest browsing needs no user record | Passed. No visitor or anonymous-cart table exists, and the `session` table holds authenticated sign-ins only; the public catalog reads `product`, `product_translation`, `category` and `product_image`. |
| 14 | Both individual and business customers are supported | Passed. `customer_profile.customer_type` with a check constraint that requires company data for `BUSINESS` and forbids it for `INDIVIDUAL`. |
| 15 | RFQ operations never deduct inventory | Passed. `quotation` and `quotation_item` have no column, foreign key or trigger path to `inventory` or `stock_movement`. |
| 16 | The design implements cleanly with the Django ORM | Passed. Surrogate `BigAutoField` keys, single-column foreign keys, named check constraints, `UniqueConstraint` with `condition` for every partial index, `Index` with an `F()` expression for available quantity, and `TextChoices` values that mirror every check constraint. No composite primary key, no table inheritance, no database-specific column type. |
| 17 | No circular dependency or contradictory FK design | Passed. The foreign key graph is acyclic: configuration and catalog tables first, then cart, then orders, then billing. Every `ON DELETE` rule points from the dependent row to its owner. The order lifecycle has no cycle either: reservation, confirmation, cancellation and delivery are all recorded as new rows in an append-only ledger. |
| 18 | Every important assumption is documented | Passed. 47 assumptions are listed above, each with the schema consequence and, where relevant, the open decision it resolves provisionally. |
| 19 | Privilege cannot be escalated through the API, and no query is built by string concatenation | Passed by design and by rule: `role`, `is_staff` and `is_superuser` appear in no serializer's writable fields, registration forces `CUSTOMER`, administrator creation is a superuser-only endpoint, and every query goes through the ORM with bind parameters. Section 6 records the rules and the two check constraints that keep the three columns consistent with each other. |
| 20 | A quotation converts to at most one order, and an expired quotation cannot be converted | Passed. Unique index `uq_sales_order_quotation` on `sales_order.quotation_id`, the `CONVERTED` status with `ck_quotation_converted_complete`, and the service-layer check on `valid_until` inside the conversion transaction. |
| 21 | A session cannot outlive its absolute window, and rotation cannot extend it | Passed. `ck_session_absolute_window` holds the deadline to seven days from `started_at` and `ck_session_idle_window` holds the idle deadline to one day from `last_used_at`, so a rotation that tried to move the absolute deadline would fail the constraint rather than silently succeed. |
| 22 | A credential cannot reach the audit trail | Passed. `ck_audit_log_no_secrets` rejects a value map that carries any of seven credential keys, and no service passes a credential field at all. |
| 23 | One capability cannot be both granted and denied to the same administrator | Passed. `uq_admin_permission_account_code` makes the pair unique, so the resolution order never has to be decided at read time. |
| 24 | A verification token works once, for one purpose, and not after its deadline | Passed. `uq_account_token_hash`, `ck_account_token_purpose`, `ck_account_token_short_lived`, and consumption by a conditional update inside the transaction that performs the change. |
| 25 | A business profile cannot be in a review state it cannot be in | Passed. `ck_customer_profile_approval_individual` forbids any state but `NOT_REQUIRED` for an individual profile, and `ck_customer_profile_approval_decided` requires a reviewer and a time once a decision exists. |

## 13. Requirement traceability

| Rule (requirements baseline V3, section 8) | Where it lives in the design |
| --- | --- |
| 1. Same prices for all customers | `product.price` is the only price in the catalog. There is no customer price table and no price list column. |
| 2. Bulk purchases through RFQ | `quotation` and `quotation_item` carry requested quantities and quoted prices. A quotation becomes an order only through an explicit conversion by the customer, which is recorded in `sales_order.quotation_id` and in `quotation.status = 'CONVERTED'`. |
| 3. Admin confirms before stock is deducted | `sales_order.status` starts at `PENDING_REVIEW`. Checkout reserves; the confirmation transaction is the only code path that writes an `ORDER_CONFIRMATION` movement and the only one that lowers `quantity_on_hand`. |
| 4. Creating an order does not deduct stock | Checkout writes `sales_order`, `sales_order_item` and `ORDER_RESERVATION` movements. `quantity_on_hand` is unchanged; only `quantity_reserved` rises. |
| 5. RFQs never deduct inventory | The quotation tables have no path to stock. |
| 6. Fixed or zero shipping fee | `store_setting.shipping_fee` is a single amount, copied to `sales_order.shipping_fee` and `invoice.shipping_fee`. |
| 7. Public registration creates a Customer | `account.role` defaults to `CUSTOMER` and `ck_account_role_staff` forbids a customer from being staff. |
| 8. Admin cannot be chosen at registration | The registration serializer accepts no role field; the database default is the second line of defence. |
| 9. Admin accounts are created by authorised administrators | Only an endpoint that requires `is_superuser` writes `role = 'ADMIN'`. |
| 10. Customers see real stock quantities | `inventory.quantity_on_hand` is exposed to authenticated customer endpoints. |
| 11. Guests see no prices or stock | A serializer rule, not a storage rule: the guest product serializer omits `price` and `quantity_on_hand`. |
| 12. SKU is unique | `uq_product_sku`. |
| 13. Backend calculations are authoritative | Totals are computed in the service layer, and the check constraints on `sales_order`, `invoice` and their lines reject a document whose parts do not add up. |
| 14. Customers reach only their own records | Every customer-owned table hangs off `customer_profile`, so one queryset filter covers orders, invoices, quotations and addresses. |
| 15. Inventory never becomes negative | `ck_inventory_quantity_non_negative`, `ck_inventory_reserved_non_negative` and `ck_inventory_reserved_within_stock`, plus row locking in the placement, confirmation, cancellation and expiry transactions. |
| 16. Historical data does not change | Snapshot columns on every document line and on the invoice header, including the seller's four details, plus the immutability rule that no confirmed order or issued invoice is edited. |
| 17. Simulated payment is enough | `payment.method` accepts `CASH_ON_DELIVERY`, `BANK_TRANSFER` and `SIMULATED_CARD`; no gateway table or token column exists. |
| 18. No card data is stored | No card number, CVV, expiry or token column exists anywhere in the schema. |
| 19. Prices exclude tax, VAT is separate, the rate is configuration | `product.price` excludes VAT; `vat_rate` and `vat_amount` are their own columns on orders, invoices and quotations; the rate comes from `store_setting.vat_rate`. |
| 20. The VAT rate is snapshotted per document | `sales_order.vat_rate` and `invoice.vat_rate` are copied at issue time and never updated; changing `store_setting` cannot reach them. |
| 21. Business accounts carry company data | `customer_profile` company columns with `ck_customer_profile_company_fields` requiring them for `BUSINESS` and forbidding them for `INDIVIDUAL`. |
| 22. Translation table instead of duplicated columns | `language`, `product_translation` and `category_translation`, unique per object per language. |
| 23. SKU is a string | `product.sku VARCHAR(64)` with a surrogate `BIGINT` primary key. |
| 24. Every order and invoice line stores its sold price | `sales_order_item.unit_price` and `invoice_item.unit_price`, each copied at creation and never re-read from `product`. |
| 25. Fixed-precision decimals everywhere | `NUMERIC` columns at every layer, and a rule that the DRF serializer field is `DecimalField(max_digits=12, decimal_places=2)`. |
| 26. Refunds are full or partial, several per payment, never above the paid amount | `refund` with its own status; `payment.refunded_amount` guarded by `ck_payment_refunded_amount_range` and `ck_payment_refund_consistency`; the refund transaction in section 4.7. |
| 27. Order, payment and refund states are distinct | `sales_order.payment_status` (four values), `payment.status` (five values) and `refund.status` (four values), each with its own check constraint and its own meaning. |
| 28. Sessions are revocable and refresh tokens are single use | `session` with `revoked_at`, `revoked_reason` and its two deadlines; `refresh_token` with `revoked_reason`, `replaced_by_id` and `session_id`; the rotation, reuse and revocation rules in sections 4.8 and 4.9. |

Rules 1 to 28 are the numbered rules of section 8 of the requirements baseline, now at version 3, quoted here as they appear elsewhere in this package. The baseline is committed at `docs/project-management/toolhub-requirements-v2.md` (A-20, C-09) and numbers rules 1 to 28, so every row above has a source in the committed file: C-11 is closed, and rules 26 to 28 were added to the baseline rather than renumbered.

| Approved decision | Where it lives in the design |
| --- | --- |
| R10, password recovery for every actor | `account_token` with `PASSWORD_RESET`, `requested_by_id`, and section 4.10 |
| R12, a session per device | `session`, `refresh_token.session_id`, sections 4.8 and 4.9 |
| R13, a version that invalidates issued access tokens | `account.token_version` |
| R14, three account states | `account.status`, `ck_account_status` |
| R15, a central audit trail | `audit_log` and its four indexes |
| R16, per-administrator grants and denials | `admin_permission` |
| R17, business approval on the profile | `customer_profile.approval_status` and its three companions |

## 14. Not in this phase

- No Django models, migrations, `manage.py`, settings or database connection were created or changed.
- No SQL DDL was executed against any database.
- The package was committed and pushed as "docs: accounts and authentication use cases, database v1.2, architecture update" (`b1bd8af`), and the corrections in this revision were committed on top of it.

Refunds are in scope as of v1.1: full and partial, recorded as their own rows. Sessions, the audit trail, per-administrator permissions and account tokens are in scope as of v1.2.

Out of scope as agreed, and therefore absent from the schema rather than half-built: Egyptian electronic invoicing and any submission payload, credit notes, customer returns and restocking, product variants and sets, multiple currencies, multiple warehouses or stock locations, and customer-specific price lists.
