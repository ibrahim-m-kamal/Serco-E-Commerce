# ToolHub Data Dictionary

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | data-dictionary.md |
| Design version | 1.2 |
| Revision | 5, version 1.2: the session, the audit trail, per-administrator permissions, the account verification token, three account states, the token version and business approval. Revision 4, version 1.1: hybrid JWT authentication with refresh-token rotation and reuse detection, refunds as their own records, and the wider payment statuses. Revision 3 covered quotation conversion, privilege escalation, cart ownership, e-invoicing out of scope, contact person and VAT at 14 percent; revision 2 covered stock reservation, seller details and the order lifecycle |
| Status | **Approved** by the project owner on 10 December 2026 |
| Tables documented | 27 |
| Columns documented | 324 |

This document explains what each table holds, what every column means, and the rules a value must satisfy. It is written for a reader who has the schema in front of them but has not memorised the business rules, so it repeats the meaning of each field rather than pointing at `database-schema.md` for it.

It documents 27 tables and 324 columns, exactly the set defined in `database-schema.md`. If a field is not here, it is not in the design.

## How to use this document

Every table has the same four parts: what the table is for, a column-by-column explanation, the rules a value must satisfy, and how it connects to other tables. If you are writing a Django model for a table, read its section together with the matching section of `database-schema.md`, which holds the exact data types, defaults, indexes and constraint expressions.

## 1. `account`

**What it is for.** Stores every authenticated identity: customers and administrators. This is the project's custom Django User model, created in the first migration. It holds authentication data only; customer-specific data lives in customer_profile.

**Why it exists.** The project requires a custom User model from the first migration, and requires customer data to be separated from authentication data.

**Module:** accounts

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. Never exposed as a business identifier. | `1` | Required |  |
| `email` | `VARCHAR(254)` | Login identifier and the only credential used to sign in. | `ahmed.sabry@example.com` | Normalised to lower case before insert; unique across all accounts. | Unique key |
| `password` | `VARCHAR(128)` | Django password hash (PBKDF2 by default). Never a plaintext password. | `$pbkdf2_sha256$870000$...` | Written only by Django's password hashing helpers. |  |
| `first_name` | `VARCHAR(100)` | Given name of the person behind the account. | `Ahmed` | Required |  |
| `last_name` | `VARCHAR(100)` | Family name of the person behind the account. | `Sabry` | Required |  |
| `phone` | `VARCHAR(20)` | Contact phone number in international format. | `+201501996835` | Stored with country code; unique when present. | Unique key |
| `role` | `VARCHAR(10)` | Authorisation role of the account: CUSTOMER or ADMIN. | `CUSTOMER` | CHECK: value in ('CUSTOMER','ADMIN'). Public registration always writes CUSTOMER. |  |
| `is_staff` | `BOOLEAN` | Whether the account may use the administrative dashboard. | `false` | CHECK: is_staff must be true exactly when role = 'ADMIN'. |  |
| `is_superuser` | `BOOLEAN` | Super Admin elevation flag on an ADMIN account; may create other Admin accounts. | `false` | CHECK: is_superuser may be true only when is_staff is true. |  |
| `status` | `VARCHAR(12)` | Account lifecycle state: `ACTIVE`, `SUSPENDED` or `DEACTIVATED`. Only an `ACTIVE` account may sign in or reach a protected endpoint. | `ACTIVE` | CHECK: value in ('ACTIVE','SUSPENDED','DEACTIVATED'). `SUSPENDED` is a reversible hold, `DEACTIVATED` is a closure. Rows are never deleted once they own documents. |  |
| `token_version` | `INTEGER` | Raised whenever every access token already issued must stop being accepted. The access token carries the version it was issued with. | `3` | Defaults to 0; never decreases; raised on a password change, a password reset, an email change, a forced sign-out, a suspension and a deactivation. |  |
| `date_joined` | `TIMESTAMPTZ` | When the account was created. | `2026-11-02 10:04:00+02` | Required |  |
| `last_login` | `TIMESTAMPTZ` | When the account last signed in successfully. | `2026-12-08 21:31:12+02` | Nullable |  |
| `password_changed_at` | `TIMESTAMPTZ` | When the account holder last set a password of their own. NULL means the account still carries the password it was provisioned with, so the first-sign-in change is still owed. | `2026-12-09 10:12:44+02` | Nullable. Set by the password change, by a completed password reset and at registration; left NULL when an administrator is created with a temporary password. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- Only the two approved role values exist. (`ck_account_role`)
- An ADMIN is always staff and a CUSTOMER is never staff. (`ck_account_role_staff`)
- Super Admin is an elevation on an Admin account, not a third role. (`ck_account_superuser_staff`)

**Connections.**

- One row here can be referenced by many `customer_profile` rows. Every customer account has exactly one customer profile. An administrator account has no profile.
- One row here can be referenced by many `sales_order` rows. An administrator may confirm many orders; an unconfirmed order has no confirming administrator.
- One row here can be referenced by many `sales_order` rows. The account that cancelled the order, customer or administrator, may cancel many orders; an order that is not cancelled has none, and an order cancelled by the expiry job has none either.
- One row here can be referenced by many `stock_movement` rows. An account may appear on many movements, as the administrator who adjusted stock or the person who cancelled an order. System movements have no account.
- One row here can be referenced by many `quotation` rows. An administrator may respond to many RFQs; an unanswered RFQ has no responding administrator.

**Notes.**

- The table is named `account` because `user` is a reserved word in PostgreSQL.
- Django's built-in Groups and Permissions tables are not part of this design; authorisation is role-based.

## 2. `customer_profile`

**What it is for.** Holds the customer-specific half of a customer account: whether the customer is an individual or a business, and the company data that only a business account carries.

**Why it exists.** Rule 21 requires company data for business accounts and its absence for individual accounts, which does not belong on the authentication table.

**Module:** accounts

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `account_id` | `BIGINT` | The account this profile belongs to. One profile per customer account. | `1` | Must reference an account whose role is CUSTOMER (enforced in the service layer). | FK to `account.id` (ON DELETE CASCADE) |
| `customer_type` | `VARCHAR(10)` | Whether the customer buys as an individual or on behalf of a company. | `BUSINESS` | CHECK: value in ('INDIVIDUAL','BUSINESS'). |  |
| `company_name` | `VARCHAR(150)` | Registered company name. Required for a business account. | `النصر للأدوات الصناعية` | NOT NULL when customer_type = 'BUSINESS'; must be NULL otherwise. |  |
| `tax_registration_number` | `VARCHAR(30)` | Egyptian tax registration number (البطاقة الضريبية). | `512-345-678` | Required and non-empty when customer_type = 'BUSINESS'; NULL otherwise. |  |
| `commercial_register_number` | `VARCHAR(30)` | Commercial register number (السجل التجاري). | `123456` | Required and non-empty when customer_type = 'BUSINESS'; NULL otherwise. |  |
| `contact_person_name` | `VARCHAR(150)` | The person who buys on behalf of the company. | `محمود عبد الله` | Required and non-empty when customer_type = 'BUSINESS'; NULL otherwise. |  |
| `contact_person_phone` | `VARCHAR(20)` | Direct phone number of the company's contact person. | `+201001234567` | NULL for an individual. For a business account, at least one of this column and contact_person_email must be filled. |  |
| `contact_person_email` | `VARCHAR(254)` | Email address of the company's contact person. | `mahmoud@alnasser.example` | NULL for an individual. Stored lower case; at least one of this column and contact_person_phone must be filled for a business account. |  |
| `approval_status` | `VARCHAR(20)` | Business approval state: `NOT_REQUIRED`, `PENDING_REVIEW`, `APPROVED` or `REJECTED`. It gates business privileges and never changes the account's role. | `PENDING_REVIEW` | CHECK: value in ('NOT_REQUIRED','PENDING_REVIEW','APPROVED','REJECTED'); an individual profile may only hold `NOT_REQUIRED`. |  |
| `reviewed_by_id` | `BIGINT` | Administrator who approved or rejected the application. | `7` | Required once the status is `APPROVED` or `REJECTED`. | FK to `account.id` (ON DELETE SET NULL) |
| `reviewed_at` | `TIMESTAMPTZ` | When the decision was taken. | `2026-12-09 11:20:00+02` | Required once the status is `APPROVED` or `REJECTED`. |  |
| `rejection_reason` | `TEXT` | Why the application was rejected, in words the customer can act on. | `Commercial register number does not match the company name.` | Required when the status is `REJECTED`. |  |
| `preferred_language_code` | `VARCHAR(5)` | Interface and document language for this customer. | `ar` | Must reference an active language. | FK to `language.code` (ON DELETE RESTRICT) |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- Only the two approved customer types exist. (`ck_customer_profile_type`)
- Rule 21 enforced declaratively: company data exists for business accounts and is absent for individuals. (`ck_customer_profile_company_fields`)
- A business account's contact person can actually be reached: the name alone is not enough to confirm a bulk order. (`ck_customer_profile_contact_reachable`)

**Connections.**

- Each row belongs to one `account` through `account_id`. Every customer account has exactly one customer profile. An administrator account has no profile.
- Each row belongs to one `language` through `preferred_language_code`. Each customer profile names one preferred language; a language may be preferred by many customers.
- One row here can be referenced by many `address` rows. A customer may save zero or many delivery addresses; each address belongs to exactly one customer.
- One row here can be referenced by many `cart` rows. A customer has exactly one cart; each cart belongs to exactly one customer.
- One row here can be referenced by many `sales_order` rows. A customer places zero or many orders; every order belongs to exactly one customer.
- One row here can be referenced by many `quotation` rows. A customer submits zero or many RFQs; every RFQ belongs to exactly one customer.

**Notes.**

- A business account is still a single login; the company is described by this profile, not by extra user rows.
- A business profile stores the contact person's name together with at least one reachable contact channel (`contact_person_phone` or `contact_person_email`, enforced by `ck_customer_profile_contact_reachable`).

## 3. `address`

**What it is for.** Stores the saved delivery addresses a customer can choose from at checkout. Addresses are convenience data: an order keeps its own copy, so editing or deleting an address never changes a past order.

**Why it exists.** Customers need more than one delivery address, and orders must survive address edits.

**Module:** accounts

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `customer_id` | `BIGINT` | Owner of the address. | `1` | Required | FK to `customer_profile.id` (ON DELETE CASCADE) |
| `label` | `VARCHAR(50)` | Short customer-chosen name for the address. | `Warehouse - 6th of October` | Nullable |  |
| `recipient_name` | `VARCHAR(150)` | Name of the person receiving the shipment. | `Ahmed Sabry` | Required |  |
| `phone` | `VARCHAR(20)` | Phone number the courier calls. | `+201501996835` | Required |  |
| `line1` | `VARCHAR(200)` | Street address, building and street number. | `12 El Nasr Street, Building 4` | Required |  |
| `line2` | `VARCHAR(200)` | Second address line: floor, apartment, landmark. | `3rd floor, apartment 7` | Nullable |  |
| `city` | `VARCHAR(100)` | City or district of the delivery address. | `Giza` | Required |  |
| `governorate` | `VARCHAR(100)` | Egyptian governorate of the delivery address. | `Giza` | Required |  |
| `postal_code` | `VARCHAR(20)` | Postal code, when the customer supplies one. | `12511` | Nullable |  |
| `country` | `VARCHAR(100)` | Country of the delivery address. | `Egypt` | Required |  |
| `is_default` | `BOOLEAN` | Whether this is the address preselected at checkout. | `true` | At most one default address per customer. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Connections.**

- Each row belongs to one `customer_profile` through `customer_id`. A customer may save zero or many delivery addresses; each address belongs to exactly one customer.

**Notes.**

- An order does not reference this table. It copies the address fields it needs (ship_* columns).
- Deleting an address cascades only within the address book; orders are unaffected.

## 4. `language`

**What it is for.** Lists the languages the application serves and records which one the catalog presents as the default. The translation fallback is `store_setting.default_language_code`, which this flag mirrors; the flag is not read for the fallback. Translation tables reference it so a translation cannot point at a language the application does not support.

**Why it exists.** Rule 22 needs a defined language set and a defined fallback for missing translations.

**Module:** localization

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `code` | `VARCHAR(5)` | ISO 639-1 language code, used as the primary key. | `ar` | Lower-case ISO 639-1 code. |  |
| `name` | `VARCHAR(50)` | Language name as its speakers write it. | `العربية` | Shown in the language switcher. |  |
| `is_default` | `BOOLEAN` | Whether this language is the default the catalog presents. It mirrors `store_setting.default_language_code` and is not the fallback source. | `false` | At most one row is true (`uq_language_default`), and it is the row `store_setting.default_language_code` names. |  |
| `is_active` | `BOOLEAN` | Whether the language is offered in the interface. | `true` | Required |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Connections.**

- One row here can be referenced by many `customer_profile` rows. Each customer profile names one preferred language; a language may be preferred by many customers.
- One row here can be referenced by many `category_translation` rows. Each translation row is written in exactly one language; a language holds many translation rows.
- One row here can be referenced by many `product_translation` rows. Each product translation is written in exactly one language; a language holds many product translations.
- One row here can be referenced by many `store_setting` rows. The single settings row names the fallback language; a language can be the fallback of that one row.

**Notes.**

- Seeded with ('ar','العربية',true) and ('en','English',false), and `store_setting.default_language_code` is seeded to `'ar'`, so the flag and the setting name the same language from the first migration. A later change to the setting through `PATCH admin/settings/` (`API-083`) must move the flag to the same row in the same transaction, because `uq_language_default` allows only one.
- Adding a third language later needs no schema change.

## 5. `category`

**What it is for.** Groups products into the catalog categories customers browse. The category itself holds only identity and lifecycle; its names live in category_translation.

**Why it exists.** Products must belong to categories, and category names are translatable.

**Module:** products

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `is_active` | `BOOLEAN` | Whether the category is shown in the storefront. | `true` | Required |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Connections.**

- One row here can be referenced by many `product` rows. A category contains zero or many products; every product belongs to exactly one category.
- One row here can be referenced by many `category_translation` rows. A category has one translation row per active language; each translation row belongs to exactly one category.

**Notes.**

- Categories are a flat list in v1.0. A nullable parent_id can be added later without rewriting data.

## 6. `category_translation`

**What it is for.** One row per category per language, holding the translated category name and description.

**Why it exists.** Rule 22: translatable text lives in translation rows, not in duplicated columns on category.

**Module:** localization

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `category_id` | `BIGINT` | The translated category. | `1` | Required | FK to `category.id` (ON DELETE CASCADE) |
| `language_code` | `VARCHAR(5)` | Language of this translation. | `ar` | Required | FK to `language.code` (ON DELETE RESTRICT) |
| `name` | `VARCHAR(150)` | Category name in this language. | `مفاتيح وأطقم` | Required; a category needs at least the default-language row. |  |
| `description` | `TEXT` | Optional longer category description in this language. | `مفاتيح ربط وأطقم مفاتيح احترافية` | Nullable |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Connections.**

- Each row belongs to one `category` through `category_id`. A category has one translation row per active language; each translation row belongs to exactly one category.
- Each row belongs to one `language` through `language_code`. Each translation row is written in exactly one language; a language holds many translation rows.

**Notes.**

- The API returns the requested language and falls back to the default language when a row is missing.

## 7. `product`

**What it is for.** The catalog item: the HAZET article number, its category, its standard price and its lifecycle state. Text content lives in product_translation; stock lives in inventory.

**Why it exists.** Products must be identifiable by a unique SKU, priced, categorised and deactivatable.

**Module:** products

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key; the identifier used by every other table. | `1001` | Required |  |
| `sku` | `VARCHAR(64)` | HAZET article number. A string because article numbers contain '/' and '-'. | `600N-17` | Unique. NOT NULL. Case-sensitive string comparison; imported values are stored exactly as supplied. | Unique key |
| `category_id` | `BIGINT` | Category the product belongs to. | `1` | Required; a category that still holds products cannot be deleted. | FK to `category.id` (ON DELETE RESTRICT) |
| `price` | `NUMERIC(12,2)` | Standard unit price, excluding VAT. | `1450.00` | CHECK price >= 0. Never a floating-point column. Rule 19: tax is added as a separate amount. |  |
| `currency` | `CHAR(3)` | Currency of the price. | `EGP` | ISO 4217 code, upper case. |  |
| `is_active` | `BOOLEAN` | Whether the product is visible and orderable in the storefront. | `true` | Products with history are deactivated, never deleted. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- A price can never be negative. (`ck_product_price`)
- Currency is a three-letter upper-case ISO code. (`ck_product_currency`)

**Connections.**

- Each row belongs to one `category` through `category_id`. A category contains zero or many products; every product belongs to exactly one category.
- One row here can be referenced by many `cart_item` rows. A product may appear in many carts; each cart item refers to exactly one product.
- One row here can be referenced by many `product_translation` rows. A product has one translation row per active language; each translation row belongs to exactly one product.
- One row here can be referenced by many `product_image` rows. A product may have zero or many images, at most one of them primary; each image belongs to exactly one product.
- One row here can be referenced by many `inventory` rows. Every product has exactly one inventory row; each inventory row describes exactly one product.
- One row here can be referenced by many `sales_order_item` rows. A product appears in zero or many order lines; every order line refers to exactly one product.
- One row here can be referenced by many `invoice_item` rows. A product appears in zero or many invoice lines; every invoice line refers to exactly one product.
- One row here can be referenced by many `stock_movement` rows. A product accumulates zero or many stock movements; each movement concerns exactly one product.
- One row here can be referenced by many `quotation_item` rows. A product may appear in many RFQ lines; every RFQ line refers to exactly one product.

**Notes.**

- A single brand is in scope, so there is no brand table. Adding one later is an additive migration.
- Variants and sets are out of scope (requirements v2 change log, item 7).

## 8. `product_translation`

**What it is for.** One row per product per language, holding the translated product name and description.

**Why it exists.** Rule 22: bilingual product text lives in translation rows, one per language.

**Module:** localization

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `product_id` | `BIGINT` | The translated product. | `1001` | Required | FK to `product.id` (ON DELETE CASCADE) |
| `language_code` | `VARCHAR(5)` | Language of this translation. | `en` | Required | FK to `language.code` (ON DELETE RESTRICT) |
| `name` | `VARCHAR(200)` | Product name in this language. | `HAZET Combination Spanner 17 mm` | Required; the service layer guarantees a default-language row exists for every active product. |  |
| `description` | `TEXT` | Product description in this language. | `Chrome-plated combination spanner, 17 mm, DIN 3113.` | Nullable |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Connections.**

- Each row belongs to one `product` through `product_id`. A product has one translation row per active language; each translation row belongs to exactly one product.
- Each row belongs to one `language` through `language_code`. Each product translation is written in exactly one language; a language holds many product translations.

**Notes.**

- Fallback order: requested language, then the default language from `store_setting.default_language_code`.
- The two GIN indexes need the pg_trgm extension, created by the first migration. They serve ILIKE '%term%' and the similarity operators, which is the documented search strategy in section 5.
- Description is nullable, so the GIN index is smaller than it looks: rows with no description are not indexed.

## 9. `product_image`

**What it is for.** Images attached to a product, with one image marked as the primary picture used in listings and on the product page.

**Why it exists.** Product images may be associated with products, and a product usually needs more than one.

**Module:** products

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `product_id` | `BIGINT` | The pictured product. | `1001` | Required | FK to `product.id` (ON DELETE CASCADE) |
| `image` | `VARCHAR(255)` | Storage path or key of the image file. | `products/hazet/600N-17-front.jpg` | Path inside the configured media storage; the file itself is not stored in the database. |  |
| `alt_text` | `VARCHAR(200)` | Accessible alternative text for the image. | `HAZET 600N-17 combination spanner` | Nullable |  |
| `is_primary` | `BOOLEAN` | Whether this is the product's main image. | `true` | At most one primary image per product. |  |
| `display_order` | `SMALLINT` | Order of the image inside the product gallery. | `1` | CHECK display_order >= 0. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- Gallery positions cannot be negative. (`ck_product_image_display_order`)

**Connections.**

- Each row belongs to one `product` through `product_id`. A product may have zero or many images, at most one of them primary; each image belongs to exactly one product.

## 10. `inventory`

**What it is for.** Current stock position of a product: exactly one row per product holding the quantity on hand and the quantity reserved by orders that are still waiting for confirmation. It is the row checkout and confirmation lock and update.

**Why it exists.** Stock must be tracked per product, must never go negative, must never be promised to two customers, and is written by the inventory module, not the catalog.

**Module:** inventory

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `product_id` | `BIGINT` | The product whose stock this row tracks. Exactly one row per product. | `1001` | Required | FK to `product.id` (ON DELETE CASCADE) |
| `quantity_on_hand` | `INTEGER` | Units physically in stock, including units already reserved by an order. | `24` | CHECK quantity_on_hand >= 0. Changed only through a stock_movement applied in the same transaction. |  |
| `quantity_reserved` | `INTEGER` | Units held for orders that are waiting for confirmation. | `6` | CHECK quantity_reserved >= 0 AND quantity_reserved <= quantity_on_hand. Raised at order placement, lowered when the order is confirmed, cancelled, rejected or expires. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- Rule 15: inventory must never become negative, enforced in the database as well as the application. (`ck_inventory_quantity_non_negative`)
- A reservation count cannot be negative. (`ck_inventory_reserved_non_negative`)
- A product can never hold more units reserved than it has on hand, so available stock can never be negative. (`ck_inventory_reserved_within_stock`)

**Connections.**

- Each row belongs to one `product` through `product_id`. Every product has exactly one inventory row; each inventory row describes exactly one product.

**Notes.**

- Available quantity is not a stored column: it is `quantity_on_hand - quantity_reserved`, so the two stored values can never disagree with a third one.
- The row is created together with its product (quantity 0) so every product always has a stock position.
- It is a separate table rather than a column on product because stock is owned by the inventory module, is locked and written during order confirmation, and grows into movements without touching the catalog table.

## 11. `stock_movement`

**What it is for.** An append-only ledger of every change to a stock position: the reservation made when an order is placed, the release of that reservation, the deduction made when an order is confirmed, the restoration made when a confirmed order is cancelled, and manual corrections made by an administrator.

**Why it exists.** It makes 'a reservation is released once' and 'inventory is deducted exactly once per confirmed order' database guarantees through partial unique indexes, and it leaves an audit trail for every stock change.

**Module:** inventory

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `product_id` | `BIGINT` | Product whose stock position changed. | `1001` | Required | FK to `product.id` (ON DELETE RESTRICT) |
| `sales_order_id` | `BIGINT` | The order that caused the movement. NULL for manual adjustments. | `250` | Nullable | FK to `sales_order.id` (ON DELETE RESTRICT) |
| `movement_type` | `VARCHAR(30)` | What caused the movement. | `ORDER_RESERVATION` | CHECK: value in ('ORDER_RESERVATION','ORDER_RESERVATION_RELEASE','ORDER_CONFIRMATION','ORDER_CANCELLATION','ADMIN_ADJUSTMENT'). |  |
| `quantity_delta` | `INTEGER` | Signed change applied to quantity on hand. Zero for a pure reservation or release. | `-2` | Sign is fixed per movement type; see ck_stock_movement_direction. |  |
| `reserved_delta` | `INTEGER` | Signed change applied to quantity reserved. Zero for a deduction, a restoration or a manual adjustment. | `3` | Sign is fixed per movement type; see ck_stock_movement_direction. |  |
| `quantity_on_hand_after` | `INTEGER` | Quantity on hand immediately after this movement. | `22` | CHECK quantity_on_hand_after >= 0; must equal the locked inventory value after the change. |  |
| `quantity_reserved_after` | `INTEGER` | Quantity reserved immediately after this movement. | `6` | CHECK quantity_reserved_after >= 0 AND quantity_reserved_after <= quantity_on_hand_after. |  |
| `performed_by_id` | `BIGINT` | Administrator who performed a manual adjustment, or the customer or administrator who cancelled the order. NULL for system movements. | `3` | Nullable | FK to `account.id` (ON DELETE SET NULL) |
| `reason` | `VARCHAR(200)` | Why the stock changed. Required for manual adjustments, and used for a cancellation or an expiry. | `Damaged in storage, written off` | CHECK: not null when movement_type = 'ADMIN_ADJUSTMENT'. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- Only the five approved movement kinds exist. (`ck_stock_movement_type`)
- Each movement kind can only move the figure it is meant to move, in the direction it is meant to move it. A reservation never changes quantity on hand, and a deduction never raises it. (`ck_stock_movement_direction`)
- No movement may leave a negative stock position. (`ck_stock_movement_after`)
- The recorded position after a movement still obeys the reserved-within-stock rule. (`ck_stock_movement_after_within`)
- Every order movement names its order; a manual adjustment never does. (`ck_stock_movement_order_link`)
- Every manual correction states a reason. (`ck_stock_movement_reason`)

**Connections.**

- Each row belongs to one `product` through `product_id`. A product accumulates zero or many stock movements; each movement concerns exactly one product.
- Each row belongs to one `sales_order` through `sales_order_id`. An order causes at most one movement of each kind per product: a reservation, a release, a deduction and a restoration. A manual adjustment has no order.
- Each row belongs to one `account` through `performed_by_id`. An account may appear on many movements, as the administrator who adjusted stock or the person who cancelled an order. System movements have no account.

**Notes.**

- Rows are append-only: the application never updates or deletes a movement.
- Each movement type has its own partial unique index on (sales_order_id, product_id), so every transition of an order can touch a given product at most once, whatever the application code does later.
- The four order movement types map one to one onto the order lifecycle: reserve at placement, release on cancellation, rejection or expiry, deduct at confirmation, restore on cancellation after confirmation.
- Reversing a confirmed order is an ORDER_CANCELLATION movement, not a deletion or an edit, because orders are immutable.

## 12. `cart`

**What it is for.** The persistent shopping cart of a registered customer. One cart per customer, holding the items the customer intends to buy.

**Why it exists.** Registered customers maintain a cart across visits; guests use a client-side cart and store nothing.

**Module:** cart

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `customer_id` | `BIGINT` | Customer who owns the cart. One cart per customer. | `1` | Required | FK to `customer_profile.id` (ON DELETE CASCADE) |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Connections.**

- Each row belongs to one `customer_profile` through `customer_id`. A customer has exactly one cart; each cart belongs to exactly one customer.
- One row here can be referenced by many `cart_item` rows. A cart holds zero or many items; each item belongs to exactly one cart.

**Notes.**

- Guest carts are not stored: a guest cannot check out, so there is nothing to keep.
- The cart survives logout; a second sign-in on another device reads the same cart because it is keyed by customer, not by session.

## 13. `cart_item`

**What it is for.** One product line inside a cart, with the quantity the customer intends to buy.

**Why it exists.** The cart must support adding, updating and removing items without duplicate product lines.

**Module:** cart

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `cart_id` | `BIGINT` | Cart that holds the line. | `1` | Required | FK to `cart.id` (ON DELETE CASCADE) |
| `product_id` | `BIGINT` | Product added to the cart. | `1001` | Required | FK to `product.id` (ON DELETE CASCADE) |
| `quantity` | `INTEGER` | Number of units the customer wants. | `3` | CHECK quantity > 0. Availability is checked at checkout, not stored here. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- A cart line with zero or negative quantity is meaningless. (`ck_cart_item_quantity`)

**Connections.**

- Each row belongs to one `cart` through `cart_id`. A cart holds zero or many items; each item belongs to exactly one cart.
- Each row belongs to one `product` through `product_id`. A product may appear in many carts; each cart item refers to exactly one product.

**Notes.**

- No price is stored on a cart line: the current product price is shown and re-validated at checkout.

## 14. `sales_order`

**What it is for.** A customer's order: the document created at checkout, which reserves stock, is reviewed and confirmed or rejected by an administrator, and carries the financial totals, the shipping address, the shipping fee and the reservation deadline that applied at the time of purchase.

**Why it exists.** Orders must preserve historical values, separate order status from payment status, and never deduct stock on creation.

**Module:** orders

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `250` | Required |  |
| `order_number` | `VARCHAR(20)` | Human-facing order number shown to the customer and the admin. | `TH-ORD-2026-000250` | Unique; generated from a PostgreSQL sequence inside the checkout transaction. | Unique key |
| `customer_id` | `BIGINT` | Customer who placed the order. | `1` | Required | FK to `customer_profile.id` (ON DELETE RESTRICT) |
| `quotation_id` | `BIGINT` | The RFQ this order was converted from, when it came from one. | `40` | Unique, so one quotation can produce at most one order. NULL for an order placed from the cart. | FK to `quotation.id` (ON DELETE RESTRICT) |
| `status` | `VARCHAR(20)` | Lifecycle state of the order itself. | `CONFIRMED` | CHECK: value in ('PENDING_REVIEW','CONFIRMED','DELIVERED','REJECTED','CANCELLED'). |  |
| `payment_status` | `VARCHAR(20)` | Order-level payment rollup, tracked separately from order status. Derived from the completed payments and the completed refunds; never set by hand. | `PARTIALLY_REFUNDED` | CHECK: value in ('UNPAID','PAID','PARTIALLY_REFUNDED','REFUNDED'). |  |
| `currency` | `CHAR(3)` | Currency of every amount on the order. | `EGP` | ISO 4217 code, upper case. |  |
| `subtotal` | `NUMERIC(12,2)` | Sum of the order lines, excluding VAT. | `4350.00` | CHECK subtotal >= 0; equals the sum of sales_order_item.line_subtotal. |  |
| `vat_rate` | `NUMERIC(5,4)` | VAT rate as a fraction, snapshotted when the order was placed. | `0.1400` | CHECK 0 <= vat_rate <= 1. Copied from store_setting at checkout, or from the quotation when the order came from one, and never updated afterwards. |  |
| `vat_amount` | `NUMERIC(12,2)` | VAT charged on this order, as a separate amount. | `609.00` | CHECK vat_amount >= 0; equals the sum of sales_order_item.line_vat_amount. |  |
| `shipping_fee` | `NUMERIC(12,2)` | Fixed shipping fee applied at the time of purchase. | `75.00` | CHECK shipping_fee >= 0. Copied from store_setting; never distance-based. |  |
| `total` | `NUMERIC(12,2)` | Grand total payable: subtotal + VAT + shipping. | `5034.00` | CHECK total = subtotal + vat_amount + shipping_fee. |  |
| `ship_recipient_name` | `VARCHAR(150)` | Recipient name copied from the chosen address at checkout. | `Ahmed Sabry` | Required |  |
| `ship_phone` | `VARCHAR(20)` | Delivery phone number copied at checkout. | `+201501996835` | Required |  |
| `ship_line1` | `VARCHAR(200)` | First address line copied at checkout. | `12 El Nasr Street, Building 4` | Required |  |
| `ship_line2` | `VARCHAR(200)` | Second address line copied at checkout. | `3rd floor, apartment 7` | Nullable |  |
| `ship_city` | `VARCHAR(100)` | City copied at checkout. | `Giza` | Required |  |
| `ship_governorate` | `VARCHAR(100)` | Governorate copied at checkout. | `Giza` | Required |  |
| `ship_postal_code` | `VARCHAR(20)` | Postal code copied at checkout. | `12511` | Nullable |  |
| `ship_country` | `VARCHAR(100)` | Country copied at checkout. | `Egypt` | Required |  |
| `customer_note` | `TEXT` | Optional note the customer adds at checkout. | `Please call before delivery.` | Nullable |  |
| `admin_note` | `TEXT` | Optional internal note written by the reviewing administrator. | `Confirmed by phone on 9 December.` | Nullable |  |
| `placed_at` | `TIMESTAMPTZ` | When the customer submitted the order. | `2026-12-09 09:02:11+02` | Required |  |
| `confirmed_at` | `TIMESTAMPTZ` | When an administrator confirmed the order. | `2026-12-09 11:20:45+02` | Nullable |  |
| `stock_committed_at` | `TIMESTAMPTZ` | When this order's stock deduction was committed. | `2026-12-09 11:20:45+02` | Set in the same transaction as the confirmation; NULL means no stock was deducted for this order. |  |
| `confirmed_by_id` | `BIGINT` | Administrator who confirmed the order. | `3` | Nullable | FK to `account.id` (ON DELETE SET NULL) |
| `reservation_expires_at` | `TIMESTAMPTZ` | Moment the stock reservation stops holding units for this order. | `2026-12-11 09:02:11+02` | Set at placement to placed_at plus store_setting.reservation_window_hours. CHECK it is later than placed_at. |  |
| `delivered_at` | `TIMESTAMPTZ` | When the order was marked delivered. | `2026-12-14 17:40:00+02` | Required when status = 'DELIVERED'. |  |
| `cancelled_at` | `TIMESTAMPTZ` | When the order was cancelled. | `2026-12-09 15:02:00+02` | Required when status = 'CANCELLED'. |  |
| `cancelled_by_id` | `BIGINT` | Account that cancelled the order: the customer or an administrator. | `1` | Nullable | FK to `account.id` (ON DELETE SET NULL) |
| `cancellation_reason` | `TEXT` | Why the order was cancelled, including 'reservation expired' when the scheduled job cancels it. | `Not needed any more` | Required when status = 'CANCELLED'. |  |
| `rejected_at` | `TIMESTAMPTZ` | When an administrator rejected the order. | `2026-12-09 10:15:00+02` | Required when status = 'REJECTED'. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- Only the five approved order states exist. (`ck_sales_order_status`)
- Payment state is a closed, independent set of values. (`ck_sales_order_payment_status`)
- Currency is a three-letter upper-case ISO code. (`ck_sales_order_currency`)
- A VAT rate is a fraction between 0 and 1. (`ck_sales_order_vat_rate`)
- No negative money on an order. (`ck_sales_order_amounts`)
- The stored total always equals its parts, so a document cannot be internally inconsistent. (`ck_sales_order_total`)
- A confirmed order always records who confirmed it, when, and that its stock was deducted. (`ck_sales_order_confirmed_complete`)
- Stock is only ever committed by a confirmation, so a commit timestamp always comes with the confirming administrator and time. (`ck_sales_order_commit_consistent`)
- Only a confirmed order can be delivered, and a delivered order records when. (`ck_sales_order_delivered_complete`)
- A cancelled order records when and why, whether a person cancelled it or the reservation expired. (`ck_sales_order_cancelled_complete`)
- A rejected order records when the decision was taken. (`ck_sales_order_rejected_complete`)
- A reservation always expires after the order was placed. (`ck_sales_order_reservation_window`)

**Connections.**

- Each row belongs to one `quotation` through `quotation_id`. A quotation produces at most one order, and only when the customer converts it. An order placed from the cart has no quotation.
- Each row belongs to one `customer_profile` through `customer_id`. A customer places zero or many orders; every order belongs to exactly one customer.
- Each row belongs to one `account` through `confirmed_by_id`. An administrator may confirm many orders; an unconfirmed order has no confirming administrator.
- Each row belongs to one `account` through `cancelled_by_id`. The account that cancelled the order, customer or administrator, may cancel many orders; an order that is not cancelled has none, and an order cancelled by the expiry job has none either.
- One row here can be referenced by many `sales_order_item` rows. An order contains one or many lines; every line belongs to exactly one order.
- One row here can be referenced by many `invoice` rows. An order has exactly one invoice once confirmed, and at most one ever; every invoice bills exactly one order.
- One row here can be referenced by many `payment` rows. An order may have zero or many payment attempts; every payment belongs to exactly one order.
- One row here can be referenced by many `stock_movement` rows. An order causes at most one movement of each kind per product: a reservation, a release, a deduction and a restoration. A manual adjustment has no order.

**Notes.**

- Orders are immutable once confirmed: financial columns and lines are never updated. A correction is a new document (credit note), which is out of v1.0 scope.
- Status moves in one direction: PENDING_REVIEW to CONFIRMED to DELIVERED, with CANCELLED reachable from PENDING_REVIEW and from CONFIRMED, and REJECTED only from PENDING_REVIEW. The allowed transitions are enforced in the service layer, not by a constraint.
- Cancelling a delivered order is a return, which v1.0 does not model: no return table exists, and the service layer refuses the transition. The schema already holds everything a return would need to reference (the order, its lines, the committed stock movement), so adding returns later is additive.
- The order copies the shipping address and the shipping fee instead of referencing address and store_setting, so later edits cannot rewrite history.

## 15. `sales_order_item`

**What it is for.** One product line of an order, with the quantity, the unit price and the product text exactly as they were at the moment of sale.

**Why it exists.** Rule 24 requires the sold price on the line; rule 16 requires the line to survive later product and price changes.

**Module:** orders

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `sales_order_id` | `BIGINT` | Order the line belongs to. | `250` | Required | FK to `sales_order.id` (ON DELETE CASCADE) |
| `product_id` | `BIGINT` | Product sold. Kept as a reference so reporting can group by product. | `1001` | Required | FK to `product.id` (ON DELETE RESTRICT) |
| `sku_snapshot` | `VARCHAR(64)` | Article number as it was at the time of sale. | `600N-17` | Required |  |
| `name_en_snapshot` | `VARCHAR(200)` | English product name as it was at the time of sale. | `HAZET Combination Spanner 17 mm` | Required |  |
| `name_ar_snapshot` | `VARCHAR(200)` | Arabic product name as it was at the time of sale. | `مفتاح ربط مشترك ١٧ مم` | Required |  |
| `unit_price` | `NUMERIC(12,2)` | Price per unit actually sold, excluding VAT. | `1450.00` | CHECK unit_price >= 0. Copied from product.price at checkout, never re-read afterwards. |  |
| `quantity` | `INTEGER` | Units ordered on this line. | `3` | CHECK quantity > 0. |  |
| `line_subtotal` | `NUMERIC(12,2)` | Line amount excluding VAT. | `4350.00` | CHECK line_subtotal = ROUND(unit_price * quantity, 2). |  |
| `line_vat_amount` | `NUMERIC(12,2)` | VAT charged on this line. | `609.00` | CHECK line_vat_amount >= 0; equals ROUND(line_subtotal * vat_rate, 2) at insert time. |  |
| `line_total` | `NUMERIC(12,2)` | Line amount including VAT. | `4959.00` | CHECK line_total = line_subtotal + line_vat_amount. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- No zero or negative order line. (`ck_sales_order_item_quantity`)
- A sold price cannot be negative. (`ck_sales_order_item_unit_price`)
- The stored line subtotal matches price times quantity exactly. (`ck_sales_order_item_subtotal`)
- A line total always equals its parts. (`ck_sales_order_item_total`)

**Connections.**

- Each row belongs to one `sales_order` through `sales_order_id`. An order contains one or many lines; every line belongs to exactly one order.
- Each row belongs to one `product` through `product_id`. A product appears in zero or many order lines; every order line refers to exactly one product.
- One row here can be referenced by many `invoice_item` rows. Each order line is billed by exactly one invoice line; every invoice line bills exactly one order line.

**Notes.**

- The product name is snapshotted in both languages so a historical document can be printed in either language without reading current catalog text.
- A missing Arabic translation is stored as the English name at insert time (documented fallback).

## 16. `invoice`

**What it is for.** The financial document issued for a confirmed order. It keeps its own copy of the financial breakdown, the VAT rate and the billed party's details.

**Why it exists.** Invoices must preserve their financial breakdown and must not change when the order, product or VAT configuration changes later.

**Module:** billing

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `88` | Required |  |
| `invoice_number` | `VARCHAR(20)` | Human-facing invoice number. | `TH-INV-2026-000088` | Unique; generated from a PostgreSQL sequence when the invoice is issued. | Unique key |
| `sales_order_id` | `BIGINT` | The order this invoice bills. One invoice per order. | `250` | Required | FK to `sales_order.id` (ON DELETE RESTRICT) |
| `status` | `VARCHAR(10)` | Document state of the invoice. | `ISSUED` | CHECK: value in ('ISSUED','VOID'). |  |
| `currency` | `CHAR(3)` | Currency of every amount on the invoice. | `EGP` | ISO 4217 code, upper case. |  |
| `subtotal` | `NUMERIC(12,2)` | Sum of the invoice lines, excluding VAT. | `4350.00` | CHECK subtotal >= 0. |  |
| `vat_rate` | `NUMERIC(5,4)` | VAT rate as a fraction, snapshotted at issue time. | `0.1400` | CHECK 0 <= vat_rate <= 1; a later change to store_setting.vat_rate never alters this value. |  |
| `vat_amount` | `NUMERIC(12,2)` | VAT charged, shown as its own amount. | `609.00` | CHECK vat_amount >= 0. |  |
| `shipping_fee` | `NUMERIC(12,2)` | Shipping fee billed on this invoice. | `75.00` | CHECK shipping_fee >= 0. |  |
| `total` | `NUMERIC(12,2)` | Grand total of the invoice. | `5034.00` | CHECK total = subtotal + vat_amount + shipping_fee. |  |
| `billed_to_name` | `VARCHAR(200)` | Billed party name at issue time: company name for a business account, otherwise the person's name. | `النصر للأدوات الصناعية` | Required |  |
| `billed_to_tax_registration_number` | `VARCHAR(30)` | Billed party's tax registration number at issue time. | `512-345-678` | Nullable |  |
| `billed_to_commercial_register_number` | `VARCHAR(30)` | Billed party's commercial register number at issue time. | `123456` | Nullable |  |
| `billed_to_address` | `TEXT` | Billed party's address as printed on the invoice. | `12 El Nasr Street, Giza, Egypt` | Required |  |
| `seller_name` | `VARCHAR(200)` | Seller legal name as printed on the invoice, copied from store_setting at issue. | `Serco - الشركة المصرية المتحدة للتجارة` | Required |  |
| `seller_address` | `TEXT` | Seller address as printed on the invoice, copied at issue. | `14 El Horreya Street, Giza, Egypt` | Required |  |
| `seller_phone` | `VARCHAR(20)` | Seller phone as printed on the invoice, copied at issue. | `+20233361234` | Required |  |
| `seller_email` | `VARCHAR(254)` | Seller email as printed on the invoice, copied at issue. | `sales@serco.example` | Required |  |
| `issued_at` | `TIMESTAMPTZ` | When the invoice was issued. | `2026-12-09 11:21:02+02` | Required |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- An invoice is either in force or voided; it is never edited. (`ck_invoice_status`)
- Currency is a three-letter upper-case ISO code. (`ck_invoice_currency`)
- A VAT rate is a fraction between 0 and 1. (`ck_invoice_vat_rate`)
- No negative money on an invoice. (`ck_invoice_amounts`)
- The printed breakdown always adds up. (`ck_invoice_total`)

**Connections.**

- Each row belongs to one `sales_order` through `sales_order_id`. An order has exactly one invoice once confirmed, and at most one ever; every invoice bills exactly one order.
- One row here can be referenced by many `invoice_item` rows. An invoice contains one or many lines; every invoice line belongs to exactly one invoice.

**Notes.**

- Issued in the same transaction that confirms the order, so a confirmed order always has an invoice.
- Voiding sets status = 'VOID'; the amounts stay untouched for audit. Credit notes are out of v1.0 scope.
- The seller's four details are snapshotted at issue, so changing the company address in store_setting later cannot rewrite an invoice that was already printed.
- Cancelling a confirmed order voids its invoice in the same transaction. The invoice is never deleted and its amounts are never edited.

## 17. `invoice_item`

**What it is for.** One billed line of an invoice, with its own copy of the quantity, unit price and product text, plus a link to the order line it bills.

**Why it exists.** Rule 24 requires the sold price on invoice lines; the invoice must be readable and stable on its own.

**Module:** billing

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `invoice_id` | `BIGINT` | Invoice the line belongs to. | `88` | Required | FK to `invoice.id` (ON DELETE CASCADE) |
| `sales_order_item_id` | `BIGINT` | Order line this invoice line bills. One invoice line per order line. | `1` | Required | FK to `sales_order_item.id` (ON DELETE RESTRICT) |
| `product_id` | `BIGINT` | Product billed, kept for reporting. | `1001` | Required | FK to `product.id` (ON DELETE RESTRICT) |
| `sku_snapshot` | `VARCHAR(64)` | Article number as printed on the invoice. | `600N-17` | Required |  |
| `name_en_snapshot` | `VARCHAR(200)` | English product name as printed on the invoice. | `HAZET Combination Spanner 17 mm` | Required |  |
| `name_ar_snapshot` | `VARCHAR(200)` | Arabic product name as printed on the invoice. | `مفتاح ربط مشترك ١٧ مم` | Required |  |
| `unit_price` | `NUMERIC(12,2)` | Price per unit billed, excluding VAT. | `1450.00` | CHECK unit_price >= 0. |  |
| `quantity` | `INTEGER` | Units billed on this line. | `3` | CHECK quantity > 0. |  |
| `line_subtotal` | `NUMERIC(12,2)` | Line amount excluding VAT. | `4350.00` | CHECK line_subtotal = ROUND(unit_price * quantity, 2). |  |
| `line_vat_amount` | `NUMERIC(12,2)` | VAT charged on this line. | `609.00` | CHECK line_vat_amount >= 0. |  |
| `line_total` | `NUMERIC(12,2)` | Line amount including VAT. | `4959.00` | CHECK line_total = line_subtotal + line_vat_amount. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- No zero or negative billed line. (`ck_invoice_item_quantity`)
- A billed price cannot be negative. (`ck_invoice_item_unit_price`)
- The stored line subtotal matches price times quantity exactly. (`ck_invoice_item_subtotal`)
- A line total always equals its parts. (`ck_invoice_item_total`)

**Connections.**

- Each row belongs to one `invoice` through `invoice_id`. An invoice contains one or many lines; every invoice line belongs to exactly one invoice.
- Each row belongs to one `sales_order_item` through `sales_order_item_id`. Each order line is billed by exactly one invoice line; every invoice line bills exactly one order line.
- Each row belongs to one `product` through `product_id`. A product appears in zero or many invoice lines; every invoice line refers to exactly one product.

**Notes.**

- Values are copied from the order line at issue time; the invoice never reads current prices.

## 18. `payment`

**What it is for.** A simulated payment attempt against an order: method, amount and outcome. No card data is stored, because no real gateway is used.

**Why it exists.** Payment is modelled separately from order status, and the academic project must record simulated payments without storing sensitive credentials.

**Module:** billing

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `sales_order_id` | `BIGINT` | Order being paid. | `250` | Required | FK to `sales_order.id` (ON DELETE RESTRICT) |
| `method` | `VARCHAR(20)` | Simulated payment method chosen by the customer. | `CASH_ON_DELIVERY` | CHECK: value in ('CASH_ON_DELIVERY','BANK_TRANSFER','SIMULATED_CARD'). |  |
| `status` | `VARCHAR(20)` | Outcome of this payment attempt. `PARTIALLY_REFUNDED` and `REFUNDED` describe a completed payment that has been refunded in part or in full. | `PARTIALLY_REFUNDED` | CHECK: value in ('PENDING','COMPLETED','FAILED','PARTIALLY_REFUNDED','REFUNDED'). |  |
| `amount` | `NUMERIC(12,2)` | Amount this payment covers. | `5034.00` | CHECK amount > 0; must equal the order total for a completed payment. |  |
| `refunded_amount` | `NUMERIC(12,2)` | Sum of the completed refunds recorded against this payment. Never edited directly: incremented in the transaction that completes a refund. | `1200.00` | CHECK refunded_amount >= 0 AND refunded_amount <= amount; must be zero unless the status is PARTIALLY_REFUNDED or REFUNDED. |  |
| `currency` | `CHAR(3)` | Currency of the payment. | `EGP` | ISO 4217 code, upper case. |  |
| `reference` | `VARCHAR(64)` | Simulated transaction reference generated by the application. | `SIM-20261209-000123` | Nullable |  |
| `paid_at` | `TIMESTAMPTZ` | When the payment completed. | `2026-12-09 12:00:00+02` | Required when status = 'COMPLETED'. |  |
| `refunded_at` | `TIMESTAMPTZ` | When the first completed refund against this payment was recorded. | `2026-12-10 09:12:00+02` | Required when status is 'PARTIALLY_REFUNDED' or 'REFUNDED'. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- Only the approved simulated methods exist. (`ck_payment_method`)
- Payment state is a closed set of values. (`ck_payment_status`)
- A payment of zero is not a payment. (`ck_payment_amount`)
- Currency is a three-letter upper-case ISO code. (`ck_payment_currency`)
- A completed payment always records when it completed. (`ck_payment_paid_at`)
- A refunded or partly refunded payment always records when the first refund completed. (`ck_payment_refunded_at`)
- A refund can only follow a completed payment. (`ck_payment_refunded_after_paid`)
- The refunded total is never negative and never exceeds the amount paid. (`ck_payment_refunded_amount_range`)
- The status and the refunded total cannot disagree: `PARTIALLY_REFUNDED` means a positive total below the amount, `REFUNDED` means a total equal to the amount, and every other status means zero. (`ck_payment_refund_consistency`)

**Connections.**

- Each row belongs to one `sales_order` through `sales_order_id`. An order may have zero or many payment attempts; every payment belongs to exactly one order.
- Each row may have zero or many `refund` rows through `refund.payment_id`. A payment that carries refunds cannot be deleted.

**Notes.**

- Multiple attempts are allowed per order. The order's `payment_status` is recomputed from the completed payments and completed refunds after any change, in the same transaction.
- A refund never edits `amount` or `paid_at`. It adds a `refund` row and increments `refunded_amount`, which moves `status` to `PARTIALLY_REFUNDED` or `REFUNDED`.
- Cancelling a confirmed order creates one refund per completed payment for its remaining balance, in the same transaction as the cancellation. A cancelled order that was never paid keeps `payment_status = 'UNPAID'`.
- A payment that is `PENDING` or `FAILED` can never be refunded. Its refunded total stays at zero.
- No card number, CVV, expiry or gateway token column exists anywhere in this design (rule 18).
- An order that carries payments cannot be deleted: `sales_order_id` is ON DELETE RESTRICT, the same rule `invoice` and `refund` follow. Cancelling an order or refunding a payment changes a status; neither deletes a financial row.

## 19. `quotation`

**What it is for.** A request for quotation (RFQ): the customer's bulk request, the administrator's response with quoted prices, and the validity period of that response.

**Why it exists.** Bulk buying is handled through RFQ, which is a separate workflow from ordering and never touches inventory.

**Module:** quotations

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `40` | Required |  |
| `quotation_number` | `VARCHAR(20)` | Human-facing RFQ number. | `TH-RFQ-2026-000040` | Unique; generated from a PostgreSQL sequence on submission. | Unique key |
| `customer_id` | `BIGINT` | Customer who submitted the request. | `1` | Required | FK to `customer_profile.id` (ON DELETE RESTRICT) |
| `status` | `VARCHAR(20)` | State of the RFQ in the review workflow. | `QUOTED` | CHECK: value in ('SUBMITTED','UNDER_REVIEW','QUOTED','CONVERTED','REJECTED','EXPIRED','CANCELLED'). |  |
| `customer_note` | `TEXT` | What the customer asks for: quantities context, delivery needs. | `Need 50 units of each item for a workshop setup.` | Nullable |  |
| `admin_note` | `TEXT` | Administrator's response note shown to the customer. | `Prices valid for 14 days, delivery within 10 working days.` | Nullable |  |
| `currency` | `CHAR(3)` | Currency of the quoted amounts. | `EGP` | ISO 4217 code, upper case. |  |
| `vat_rate` | `NUMERIC(5,4)` | VAT rate as a fraction applied to the quotation, snapshotted when it was quoted. | `0.1400` | CHECK vat_rate IS NULL OR (0 <= vat_rate <= 1). |  |
| `quoted_subtotal` | `NUMERIC(12,2)` | Quoted sum of the lines, excluding VAT. | `72500.00` | CHECK quoted_subtotal IS NULL OR quoted_subtotal >= 0. |  |
| `quoted_vat_amount` | `NUMERIC(12,2)` | Quoted VAT amount. | `10150.00` | CHECK quoted_vat_amount IS NULL OR quoted_vat_amount >= 0. |  |
| `quoted_total` | `NUMERIC(12,2)` | Quoted grand total. | `82650.00` | CHECK quoted_total IS NULL OR quoted_total = quoted_subtotal + quoted_vat_amount. |  |
| `valid_until` | `DATE` | Last day the quoted prices are honoured. | `2026-12-23` | Required once the RFQ has been quoted. |  |
| `responded_by_id` | `BIGINT` | Administrator who quoted the request. | `3` | Nullable | FK to `account.id` (ON DELETE SET NULL) |
| `responded_at` | `TIMESTAMPTZ` | When the administrator responded. | `2026-12-09 13:10:00+02` | Nullable |  |
| `submitted_at` | `TIMESTAMPTZ` | When the customer submitted the request. | `2026-12-08 16:45:00+02` | Required |  |
| `converted_at` | `TIMESTAMPTZ` | When the quotation was converted into an order. | `2026-12-09 16:20:00+02` | Required when status = 'CONVERTED'. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- Only the approved RFQ states exist. CONVERTED replaces the earlier ACCEPTED value: acceptance and conversion are one action. (`ck_quotation_status`)
- Currency is a three-letter upper-case ISO code. (`ck_quotation_currency`)
- A VAT rate is a fraction between 0 and 1. (`ck_quotation_vat_rate`)
- No negative quoted money. (`ck_quotation_amounts`)
- A quoted total always equals its parts. (`ck_quotation_total`)
- A quoted or converted RFQ always records who quoted it, when, the total and the validity date. (`ck_quotation_responded_complete`)
- A converted quotation records when it became an order. (`ck_quotation_converted_complete`)

**Connections.**

- Each row belongs to one `customer_profile` through `customer_id`. A customer submits zero or many RFQs; every RFQ belongs to exactly one customer.
- Each row belongs to one `account` through `responded_by_id`. An administrator may respond to many RFQs; an unanswered RFQ has no responding administrator.
- One row here can be referenced by many `sales_order` rows. A quotation produces at most one order, and only when the customer converts it. An order placed from the cart has no quotation.
- One row here can be referenced by many `quotation_item` rows. An RFQ contains one or many lines; every line belongs to exactly one RFQ.

**Notes.**

- No inventory column or link exists on an RFQ: submitting, quoting and accepting an RFQ never change stock (rule 5).
- A quotation is accepted by converting it: the conversion creates the order, so there is no accepted-but-not-ordered state and no way to convert the same quotation twice.
- The conversion is the only path from a quotation to an order, and it goes through the normal order path, including the stock reservation and the administrator's confirmation.

## 20. `quotation_item`

**What it is for.** One product line of an RFQ: the requested quantity, the product text at request time, and the unit price the administrator quoted for it.

**Why it exists.** The requested and the quoted information must both survive, and a quoted price needs a place to live.

**Module:** quotations

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `quotation_id` | `BIGINT` | RFQ the line belongs to. | `40` | Required | FK to `quotation.id` (ON DELETE CASCADE) |
| `product_id` | `BIGINT` | Product the customer asked about. | `1001` | Required | FK to `product.id` (ON DELETE RESTRICT) |
| `sku_snapshot` | `VARCHAR(64)` | Article number at request time. | `600N-17` | Required |  |
| `name_en_snapshot` | `VARCHAR(200)` | English product name at request time. | `HAZET Combination Spanner 17 mm` | Required |  |
| `name_ar_snapshot` | `VARCHAR(200)` | Arabic product name at request time. | `مفتاح ربط مشترك ١٧ مم` | Required |  |
| `requested_quantity` | `INTEGER` | Units the customer asked to be quoted for. | `50` | CHECK requested_quantity > 0. |  |
| `quoted_unit_price` | `NUMERIC(12,2)` | Unit price quoted by the administrator, excluding VAT. | `1380.00` | CHECK quoted_unit_price IS NULL OR quoted_unit_price >= 0; NULL until the RFQ is quoted. |  |
| `quoted_line_total` | `NUMERIC(12,2)` | Quoted amount for this line, excluding VAT. | `69000.00` | CHECK quoted_line_total IS NULL OR quoted_line_total = ROUND(quoted_unit_price * requested_quantity, 2). |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- A request for zero units is meaningless. (`ck_quotation_item_requested_quantity`)
- A quoted price cannot be negative. (`ck_quotation_item_quoted_price`)
- A quoted line total always matches its price and quantity. (`ck_quotation_item_line_total`)

**Connections.**

- Each row belongs to one `quotation` through `quotation_id`. An RFQ contains one or many lines; every line belongs to exactly one RFQ.
- Each row belongs to one `product` through `product_id`. A product may appear in many RFQ lines; every RFQ line refers to exactly one product.

**Notes.**

- The quoted price lives here and nowhere else; it never overwrites product.price and never changes an order.

## 21. `store_setting`

**What it is for.** The single row of application-wide commercial settings: the VAT rate, the fixed shipping fee, the currency and the default language.

**Why it exists.** Rule 19 forbids a hard-coded VAT rate, and shipping is a fixed fee that the administrator sets in one place.

**Module:** store_settings

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `SMALLINT` | Primary key, constrained to the value 1 so the table holds exactly one row. | `1` | CHECK id = 1. |  |
| `vat_rate` | `NUMERIC(5,4)` | VAT rate as a fraction of the price, applied to new orders, invoices and quotations. | `0.1400` | CHECK 0 <= vat_rate <= 1. Stored as a fraction, so 14 percent is 0.1400 and an amount is line_subtotal * vat_rate. Documents snapshot the value they used; changing it never rewrites history. |  |
| `shipping_fee` | `NUMERIC(12,2)` | Fixed shipping fee applied to new orders. | `75.00` | CHECK shipping_fee >= 0. |  |
| `currency` | `CHAR(3)` | Currency used for all prices and documents. | `EGP` | ISO 4217 code, upper case. |  |
| `default_language_code` | `VARCHAR(5)` | Language used when a translation is missing and when no language is requested. It is the only source for the translation fallback. | `ar` | Required | FK to `language.code` (ON DELETE RESTRICT) |
| `reservation_window_hours` | `SMALLINT` | How long an order holds its stock reservation before the expiry job releases it. | `48` | CHECK reservation_window_hours >= 1 AND reservation_window_hours <= 720. Read at order placement; changing it never alters an existing order's deadline. |  |
| `seller_legal_name` | `VARCHAR(200)` | Seller legal name printed on invoices. | `Serco - الشركة المصرية المتحدة للتجارة` | Required |  |
| `seller_address` | `TEXT` | Seller address printed on invoices. | `14 El Horreya Street, Giza, Egypt` | Required |  |
| `seller_phone` | `VARCHAR(20)` | Seller phone printed on invoices. | `+20233361234` | Required |  |
| `seller_email` | `VARCHAR(254)` | Seller email printed on invoices. | `sales@serco.example` | Required |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert; never edited by hand. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 08:40:03+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- Exactly one settings row can exist. (`ck_store_setting_singleton`)
- A VAT rate is a fraction between 0 and 1, so 14 percent is 0.1400. (`ck_store_setting_vat_rate`)
- Shipping is a fixed non-negative fee. (`ck_store_setting_shipping_fee`)
- Currency is a three-letter upper-case ISO code. (`ck_store_setting_currency`)
- A reservation window is between one hour and thirty days. (`ck_store_setting_reservation_window`)

**Connections.**

- Each row belongs to one `language` through `default_language_code`. The single settings row names the fallback language; a language can be the fallback of that one row.

**Notes.**

- The VAT rate is a configuration value, seeded at 0.1400 because the company confirmed 14 percent. It lives in this row and never in code or a template.
- The reservation window is configuration, not a constant in code: the scheduled expiry job and the checkout both read this row.
- The seller details are settings, not hard-coded text in an invoice template, and they are snapshotted onto each invoice at issue.
- Shipping is a single fee, never distance-based (rule 6).
- Dashboard statistics are calculated from business tables; no statistics table exists.

## 22. `refresh_token`

**What it is for.** The server-side record of one issued refresh token: a hash of the token, the session it belongs to, its place in that session's rotation chain, its expiry and its revocation state.

**Why it exists.** A stateless token cannot be made single use. Rotation, reuse detection and "sign out everywhere" all need a row that can be marked used, linked to its successor, and revoked together with the session that owns it.

**Module:** accounts

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `session_id` | `BIGINT` | Session this token belongs to. One session is one device. | `9` | Required | FK to `session.id` (ON DELETE CASCADE) |
| `token_hash` | `CHAR(64)` | Lower-case hexadecimal SHA-256 of the raw refresh token. The raw value is never stored. | `9f2c...` (64 hex characters) | Required; CHECK: 64 lower-case hex characters; UNIQUE. |  |
| `issued_at` | `TIMESTAMPTZ` | When this token was issued. | `2026-12-09 08:15:22+02` | Defaults to now(). |  |
| `expires_at` | `TIMESTAMPTZ` | Absolute expiry of this token. | `2027-01-08 08:15:22+02` | Required; CHECK expires_at > issued_at. |  |
| `revoked_at` | `TIMESTAMPTZ` | When the token was revoked. Empty on the one live token of a session. | `2026-12-09 09:00:00+02` | Required when revoked_reason is set. |  |
| `revoked_reason` | `VARCHAR(30)` | Why it was revoked. | `ROTATED` | CHECK: value in ('ROTATED','LOGOUT','LOGOUT_ALL','SESSION_REVOKED','REUSE_DETECTED','PASSWORD_CHANGED','PASSWORD_RESET','EMAIL_CHANGED','ACCOUNT_SUSPENDED','ACCOUNT_DEACTIVATED','ADMIN_REVOKED','IDLE_TIMEOUT','ABSOLUTE_TIMEOUT','EXPIRED'). |  |
| `replaced_by_id` | `BIGINT` | The token issued in its place by rotation. | `2` | Required when the reason is 'ROTATED'; UNIQUE where present. | FK to `refresh_token.id` (ON DELETE SET NULL) |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 09:00:00+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- The stored value is a hash, never a token and never a truncated one. (`ck_refresh_token_hash`)
- A token cannot expire before it was issued. (`ck_refresh_token_expiry`)
- Revocation has a closed set of reasons. (`ck_refresh_token_revoked_reason`)
- A revoked token says when and why; a live token says neither. (`ck_refresh_token_revoked_complete`)
- A rotated token always points at its successor. (`ck_refresh_token_rotated_replaced`)
- One token is the successor of at most one token, so the rotation chain is a chain. (`uq_refresh_token_replaced`)

**Connections.**

- Each row belongs to one `session` through `session_id`. An account may have several live sessions at once, one per device.
- Each row may point at one successor through `replaced_by_id`, and that link is unique.

**Notes.**

- One row per issued token, including every rotation. A session with twenty rotations is twenty rows: nineteen revoked with `ROTATED`, one live.
- A refresh request whose token row is already revoked is a reuse. Every row of that session is revoked with `REUSE_DETECTED` in one transaction and the request is refused. The legitimate holder is signed out too, which is the correct outcome, because the token was replayed.
- Logout revokes the presented token and its session with `LOGOUT`. A password change revokes every session of the account with `PASSWORD_CHANGED`. Deactivating an account revokes every session with `ACCOUNT_DEACTIVATED`.
- The access token is never stored. It is a signed JWT with a short life, and this table holds nothing about it.
- Expired rows are deleted by a cleanup job after the retention window. A deleted token cannot be presented, because the lookup by hash finds nothing.

## 23. `refund`

**What it is for.** One refund operation against a completed payment, full or partial, with its own status, requester, reason and audit trail.

**Why it exists.** A refund is a financial operation, not a flag. One payment can be refunded several times in part, each with its own reason and approver, and the order and the invoice must keep showing what actually happened.

**Module:** billing

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `7` | Required |  |
| `refund_number` | `VARCHAR(20)` | Customer-facing reference. | `TH-RFD-2026-000004` | Required; UNIQUE. |  |
| `payment_id` | `BIGINT` | The payment being refunded. | `310` | Required | FK to `payment.id` (ON DELETE RESTRICT) |
| `amount` | `NUMERIC(12,2)` | Amount of this refund. | `1200.00` | CHECK amount > 0; together with the other completed refunds it never exceeds the payment amount. |  |
| `currency` | `CHAR(3)` | Currency of the refund. Must match the payment's currency. | `EGP` | ISO 4217 code, upper case. |  |
| `status` | `VARCHAR(20)` | State of this refund operation. | `COMPLETED` | CHECK: value in ('PENDING','COMPLETED','FAILED','REJECTED'). |  |
| `reason` | `TEXT` | Why the refund was requested. Shown to the customer. | `Damaged item returned` | Nullable |  |
| `internal_note` | `TEXT` | Administrator note, not shown to the customer. | `Approved by store manager` | Nullable |  |
| `idempotency_key` | `VARCHAR(64)` | Client-supplied key that makes a repeated request return the original refund instead of creating a second one. | `cancel-order-250` | UNIQUE per payment where present. |  |
| `requested_by_id` | `BIGINT` | Account that asked for the refund. | `42` | Nullable | FK to `account.id` (ON DELETE SET NULL) |
| `processed_by_id` | `BIGINT` | Administrator who processed it. | `1` | Required when the refund is completed. | FK to `account.id` (ON DELETE SET NULL) |
| `requested_at` | `TIMESTAMPTZ` | When the refund was requested. | `2026-12-10 09:00:00+02` | Defaults to now(). |  |
| `processed_at` | `TIMESTAMPTZ` | When an administrator began processing it. | `2026-12-10 09:10:00+02` | Nullable; CHECK processed_at >= requested_at. |  |
| `completed_at` | `TIMESTAMPTZ` | When the refund completed. Only a completed refund moves money. | `2026-12-10 09:12:00+02` | Required when the refund is completed; CHECK completed_at >= processed_at. |  |
| `failure_reason` | `TEXT` | Why a refund failed or was rejected. | `Payment already refunded in full` | Required when the status is 'FAILED' or 'REJECTED'. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-10 09:00:00+02` | Set by the database on insert. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-10 09:12:00+02` | Set on insert and refreshed on every update (Django auto_now). |  |

**Rules that apply across columns.**

- A refund of zero is not a refund. (`ck_refund_amount`)
- Currency is a three-letter upper-case ISO code. (`ck_refund_currency`)
- Refund state is a closed set of values. (`ck_refund_status`)
- A completed refund records when it completed and who processed it. (`ck_refund_completed`)
- A failed or rejected refund always says why. (`ck_refund_failure_reason`)
- Time runs forward: processing follows the request, and completion follows processing. (`ck_refund_processed_after_requested`, `ck_refund_completed_after_processed`)
- A repeated request with the same key cannot create a second refund for the same payment. (`uq_refund_idempotency`)

**Connections.**

- Each row belongs to one `payment` through `payment_id`. A payment may have zero or many refunds.
- Each row may name the account that requested it and the administrator who processed it, through `requested_by_id` and `processed_by_id`.

**Notes.**

- A refund never touches `payment.amount`, `payment.paid_at`, `sales_order.total` or any `invoice` amount. It is a new row plus an increment on `payment.refunded_amount`.
- The cumulative limit is enforced three times over: the refund service reads the remaining balance under a row lock on the payment, `ck_payment_refunded_amount_range` refuses a total above the paid amount, and `uq_refund_idempotency` refuses a duplicate request.
- Only `COMPLETED` refunds count. A `PENDING`, `FAILED` or `REJECTED` refund leaves `payment.refunded_amount` untouched, so a failed attempt can never make an order look refunded.
- A refund does not return stock. Restocking is an `ADMIN_ADJUSTMENT` stock movement recorded separately, with its own reason.
- Credit notes are out of scope for v1.1. If the company later needs one, it is a new `credit_note` table referencing the invoice, and the invoice stays untouched.

## 24. `session`

**What it is for.** One signed-in device. It records when the sign-in started, when the device last used the session, the two deadlines that end it, the device description a customer sees in their session list, and how and why it was revoked.

**Why it exists.** v1.1 had no session row. A refresh token carried a bare `family_id`, so the system could revoke a session but could not answer "where am I signed in", could not apply an idle deadline separate from an absolute one, and could not end one device without ending them all.

**Module:** accounts

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `9` | Required |  |
| `account_id` | `BIGINT` | Account this session belongs to. | `42` | Required | FK to `account.id` (ON DELETE CASCADE) |
| `started_at` | `TIMESTAMPTZ` | When the sign-in that created this session happened. The absolute deadline is measured from here. | `2026-12-09 08:15:22+02` | Defaults to now(). |  |
| `last_used_at` | `TIMESTAMPTZ` | When a refresh last succeeded in this session. | `2026-12-09 09:40:11+02` | Defaults to now(); updated on every rotation. |  |
| `idle_expires_at` | `TIMESTAMPTZ` | Deadline for inactivity: one day after the last refresh. | `2026-12-10 09:40:11+02` | Required; must not pass `absolute_expires_at`, and must not be more than a day after `last_used_at`. |  |
| `absolute_expires_at` | `TIMESTAMPTZ` | Deadline for the session's whole life: seven days after it started. Rotation never moves it. | `2026-12-16 08:15:22+02` | Required; must not be more than seven days after `started_at`. |  |
| `device_label` | `VARCHAR(120)` | Short human description derived from the user agent. | `Chrome on Windows` | Nullable; never trusted for anything. |  |
| `user_agent` | `VARCHAR(255)` | Raw client user agent at sign-in. | `Mozilla/5.0 ...` | Nullable. |  |
| `ip_address` | `INET` | Client address at sign-in. Personal data, kept no longer than the row. | `197.31.x.x` | Nullable. |  |
| `revoked_at` | `TIMESTAMPTZ` | When the session ended. | `2026-12-09 22:01:00+02` | Required when `revoked_reason` is set. |  |
| `revoked_reason` | `VARCHAR(30)` | Why it ended. | `LOGOUT` | CHECK against thirteen reasons; required when `revoked_at` is set. |  |
| `revoked_by_id` | `BIGINT` | Who ended it, when a person did. | `42` | Nullable; null when a deadline or a detected reuse ended it. | FK to `account.id` (ON DELETE SET NULL) |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 08:15:22+02` | Set by the database on insert. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 09:40:11+02` | Set on insert and refreshed on every update. |  |

**Rules that apply across columns.**

- The idle deadline never sits beyond the session's own end. (`ck_session_deadlines_ordered`)
- The absolute life is seven days from sign-in, and the idle window is one day from the last refresh, both held in the row. (`ck_session_absolute_window`, `ck_session_idle_window`)
- A live session says neither when nor why it ended; an ended session says both. (`ck_session_revoked_complete`)
- Revocation has a closed set of reasons. (`ck_session_revoked_reason`)

**Connections.** A session belongs to one account and holds that device's whole refresh-token chain. Revoking the session revokes its tokens by the application's rule, not by a cascade, so the trail of why each token died survives.

## 25. `audit_log`

**What it is for.** One administrative action, recorded with its actor, its target, its outcome and the values before and after it.

**Why it exists.** v1.1 recorded stock movements and nothing else. No table answered "who suspended this customer, when, and what did the record say before".

**Module:** accounts

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `actor_account_id` | `BIGINT` | Account that performed the action. | `7` | Nullable for a system action or an unknown address. | FK to `account.id` (ON DELETE SET NULL) |
| `actor_role` | `VARCHAR(20)` | The actor's role at the time, as a snapshot. | `ADMIN` | Nullable. |  |
| `action` | `VARCHAR(60)` | The action code. | `CUSTOMER_SUSPENDED` | Required; upper case with underscores, three characters or more. The catalogue is defined in code. |  |
| `target_type` | `VARCHAR(30)` | The kind of record acted on. | `ACCOUNT` | CHECK against the fourteen record kinds. |  |
| `target_id` | `BIGINT` | Primary key of the target row. | `42` | Nullable for an action with no single row. |  |
| `target_label` | `VARCHAR(120)` | Human identification of the target at the time. | `ahmed.sabry@example.com` | Nullable. |  |
| `outcome` | `VARCHAR(10)` | `SUCCESS` or `FAILURE`. | `SUCCESS` | Required; CHECK against the two values. |  |
| `reason` | `VARCHAR(500)` | Why the action was taken, or why it was refused. | `Unpaid invoice on a closed account.` | Nullable. |  |
| `previous_values` | `JSONB` | The changed fields and their values before the action. | `{"status":"ACTIVE"}` | Nullable; must be an object; must carry no credential key. |  |
| `new_values` | `JSONB` | The changed fields and their values after the action. | `{"status":"SUSPENDED"}` | Nullable; must be an object; null on every failure; must carry no credential key. |  |
| `ip_address` | `INET` | Client address of the request. | `197.31.x.x` | Nullable. |  |
| `user_agent` | `VARCHAR(255)` | Client user agent of the request. | `Mozilla/5.0 ...` | Nullable. |  |
| `request_id` | `UUID` | Correlation identifier for one request. | `5f1c...` | Nullable. |  |
| `created_at` | `TIMESTAMPTZ` | When the action happened. | `2026-12-09 12:04:00+02` | Required; the row is append only. |  |

**Rules that apply across columns.**

- The value maps are objects of field to value, never a scalar or a string. (`ck_audit_log_values_object`)
- A failed action changed nothing, so it cannot claim values after it. (`ck_audit_log_failure_changed_nothing`)
- A credential can never be written into the trail. (`ck_audit_log_no_secrets`)

**Connections.** An audit row points at the account that acted and, through `target_type` and `target_id`, at the record it changed. It is not a foreign key to the target, because one column cannot reference fourteen tables; the target label keeps the row readable after the target moves on.

## 26. `admin_permission`

**What it is for.** One per-administrator grant or denial, layered on top of the Admin role baseline.

**Why it exists.** v1.1 gave an administrator one role and no way to vary it, so the only way to give one administrator the refund queue was to give it to everybody.

**Module:** accounts

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `account_id` | `BIGINT` | The administrator this row applies to. | `7` | Required; always an `ADMIN` account. | FK to `account.id` (ON DELETE CASCADE) |
| `permission_code` | `VARCHAR(60)` | Code of the capability, from the catalogue defined in code. | `refund.approve` | Required; lower case, a resource optionally followed by an action; unique per administrator. |  |
| `effect` | `VARCHAR(5)` | `ALLOW` adds beyond the baseline, `DENY` removes from it. | `DENY` | CHECK: value in ('ALLOW','DENY'). |  |
| `granted_by_id` | `BIGINT` | Super Admin who wrote the row. | `1` | Required; must differ from `account_id`. | FK to `account.id` (ON DELETE RESTRICT) |
| `reason` | `VARCHAR(500)` | Why the grant or denial exists. | `Covers refunds while the billing lead is on leave.` | Nullable. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 10:00:00+02` | Set by the database on insert. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 10:00:00+02` | Set on insert and refreshed on every update. |  |

**Rules that apply across columns.**

- One row per administrator per capability, so `ALLOW` and `DENY` cannot both exist for one code. (`uq_admin_permission_account_code`)
- An administrator cannot write their own grant. (`ck_admin_permission_not_self_grant`)

**Connections.** Every row belongs to one administrator and names the Super Admin who wrote it. The effective permission set is the Admin baseline plus every `ALLOW` minus every `DENY`.

## 27. `account_token`

**What it is for.** One single-use, purpose-bound verification token: a password reset link, an email change confirmation or a self-reactivation confirmation.

**Why it exists.** Forgot password is in scope for every actor, and changing an email address needs the same proof. Both need a token that expires, works once and cannot cross purposes.

**Module:** accounts

| Column | Data type | Meaning | Example | Validation | Relationship |
| --- | --- | --- | --- | --- | --- |
| `id` | `BIGINT` | Internal surrogate key. | `1` | Required |  |
| `account_id` | `BIGINT` | Account the token was issued for. | `42` | Required. | FK to `account.id` (ON DELETE CASCADE) |
| `purpose` | `VARCHAR(20)` | `PASSWORD_RESET`, `EMAIL_CHANGE` or `REACTIVATION`. | `PASSWORD_RESET` | CHECK against the three values; must match the endpoint that consumes it. |  |
| `token_hash` | `CHAR(64)` | Lower-case hexadecimal SHA-256 of the raw token. | `4a1f...` | Required; 64 lower-case hex characters; UNIQUE. |  |
| `payload` | `VARCHAR(254)` | For an email change, the address the account would move to. | `new.address@example.com` | Required for `EMAIL_CHANGE`. |  |
| `expires_at` | `TIMESTAMPTZ` | When the link stops working: 15 minutes after `created_at`, the same lifetime for `PASSWORD_RESET`, `EMAIL_CHANGE` and `REACTIVATION` (`AQ-16`). | `2026-12-09 12:19:00+02` | Required; after `created_at`; no more than 15 minutes after it, whatever the purpose. |  |
| `consumed_at` | `TIMESTAMPTZ` | When the token was used. | `2026-12-09 12:11:00+02` | Nullable while the token is still usable. |  |
| `requested_by_id` | `BIGINT` | The Super Admin who triggered an assisted reset. | `1` | Nullable for a self-service request. | FK to `account.id` (ON DELETE SET NULL) |
| `requested_ip` | `INET` | Address the request came from. | `197.31.x.x` | Nullable. |  |
| `created_at` | `TIMESTAMPTZ` | Row creation timestamp (UTC). | `2026-12-09 12:04:00+02` | Set by the database on insert. |  |
| `updated_at` | `TIMESTAMPTZ` | Last modification timestamp (UTC). | `2026-12-09 12:11:00+02` | Set on insert and refreshed on every update. |  |

**Rules that apply across columns.**

- The stored value is a hash, never a token and never a truncated one. (`ck_account_token_hash`)
- No token lives longer than 15 minutes, whatever its purpose. (`ck_account_token_short_lived`, `AQ-16`)
- An email change token always carries the address it is confirming. (`ck_account_token_payload`)

**Connections.** A token belongs to one account and names the administrator who requested it, when an administrator did. Consumption is a conditional update inside the transaction that performs the change, so a link cannot be used twice.

## 28. Status and type values

Every status or type column is a `VARCHAR` with a check constraint, so the database enforces the value list. This appendix gives the meaning of each value, because a code without its meaning is not documentation.

**`sales_order.status`**

| Value | Meaning |
| --- | --- |
| `PENDING_REVIEW` | Placed by the customer. Stock is reserved and the order is waiting for an administrator. |
| `CONFIRMED` | An administrator confirmed it: stock is deducted once, the reservation is consumed and the invoice is issued. |
| `DELIVERED` | The customer has received the order. It can no longer be cancelled. |
| `CANCELLED` | Ended before delivery, either by a person or by the reservation expiry job. A reason and a time are recorded. |
| `REJECTED` | An administrator refused the order during review. The reservation is released. |

**`sales_order.payment_status`**

| Value | Meaning |
| --- | --- |
| `UNPAID` | No completed payment is recorded for this order. |
| `PAID` | The completed payments cover the order total, and nothing has been refunded. |
| `PARTIALLY_REFUNDED` | Part of what was paid has been refunded, and a positive balance remains. |
| `REFUNDED` | Everything that was paid has been refunded. |

**`stock_movement.movement_type`**

| Value | Meaning |
| --- | --- |
| `ORDER_RESERVATION` | Stock claimed by an order at placement. Lowers available quantity and leaves stock on hand untouched. |
| `ORDER_RESERVATION_RELEASE` | The claim ended without a sale: cancellation, rejection or expiry. Returns the units to available quantity. |
| `ORDER_CONFIRMATION` | The sale happened. Removes the units from stock on hand and consumes the reservation. |
| `ORDER_CANCELLATION` | A confirmed order was cancelled. Puts the units back into stock on hand. |
| `ADMIN_ADJUSTMENT` | An administrator corrected the stock figure, with a stated reason. |

**`payment.status`**

| Value | Meaning |
| --- | --- |
| `PENDING` | Attempt created, not settled yet. |
| `COMPLETED` | The simulated payment succeeded. |
| `FAILED` | The simulated payment did not succeed. |
| `PARTIALLY_REFUNDED` | The payment succeeded and part of it has been refunded. |
| `REFUNDED` | The payment succeeded and all of it has been refunded. |

**`refund.status`**

| Value | Meaning |
| --- | --- |
| `PENDING` | Requested, not processed yet. Moves no money. |
| `COMPLETED` | The simulated refund succeeded and the refunded amount was incremented. |
| `FAILED` | The simulated refund did not succeed. The refunded amount is untouched. |
| `REJECTED` | An administrator refused the request. The refunded amount is untouched. |

**The three status columns are not interchangeable.** `sales_order.payment_status` is a rollup of the whole order. `payment.status` is one attempt. `refund.status` is one refund operation. An order can be `PARTIALLY_REFUNDED` while one of its payments is `REFUNDED` and another is `COMPLETED`, and the refund rows show how it got there.

**`payment.method`**

| Value | Meaning |
| --- | --- |
| `CASH_ON_DELIVERY` | Paid to the courier on delivery. |
| `BANK_TRANSFER` | Paid by transfer and recorded by an administrator. |
| `SIMULATED_CARD` | A simulated card payment for demonstration. No card data is stored. |

**`invoice.status`**

| Value | Meaning |
| --- | --- |
| `ISSUED` | The invoice is in force. |
| `VOID` | The invoice was voided, for example because its confirmed order was cancelled. Amounts are kept unchanged. |

**`quotation.status`**

| Value | Meaning |
| --- | --- |
| `SUBMITTED` | The customer sent the request. |
| `UNDER_REVIEW` | An administrator is preparing the response. |
| `QUOTED` | Prices, totals and a validity date have been given. |
| `CONVERTED` | The customer accepted the quote and it became an order at the quoted prices. A converted quotation cannot be converted again. |
| `REJECTED` | The request was declined. |
| `EXPIRED` | The validity date passed without acceptance. |
| `CANCELLED` | The customer withdrew the request. |

**`account.role`**

| Value | Meaning |
| --- | --- |
| `CUSTOMER` | A storefront account with a customer profile. |
| `ADMIN` | An administrative account that may use the dashboard. |

**`customer_profile.customer_type`**

| Value | Meaning |
| --- | --- |
| `INDIVIDUAL` | A person buying for themselves. Company fields are empty. |
| `BUSINESS` | A representative buying for a company. Company fields are required. |

## 29. Glossary

| Term | Meaning in ToolHub |
| --- | --- |
| Account | A row in `account`: the credentials and role of a person who can sign in. |
| Customer | An account with role `CUSTOMER` and a `customer_profile` row. Individual or business. |
| Business account | A customer whose profile carries company name, tax registration number, commercial register number and contact person. |
| Admin | An account with role `ADMIN` and `is_staff = true`. |
| Super Admin | An admin with `is_superuser = true`, allowed to create other admins. |
| Guest | A visitor with no account. Nothing is stored about them. |
| SKU | The HAZET article number, for example `600N-17`. A string, unique across the catalog. |
| Snapshot | A copy of a value taken at the moment a document was created, kept so the document never changes afterwards. |
| Line | One product row inside a document: an order line, an invoice line or an RFQ line. |
| Document | A stored business record that is issued once and then read: an order, an invoice, an RFQ. |
| Subtotal | The sum of the document's lines before VAT. |
| VAT | Value added tax, stored as its own amount and never mixed into the price. |
| Quantity on hand | The units physically in stock. It only falls when an order is confirmed and only rises when a confirmed order is cancelled or an administrator adjusts stock. |
| Quantity reserved | Units held for orders that are waiting for confirmation. A reservation does not remove a unit from stock; it stops the unit being promised twice. |
| Available quantity | `quantity_on_hand - quantity_reserved`. This is what a customer may order and what the storefront shows. |
| Reservation | The claim an order places on stock at checkout. It expires after `store_setting.reservation_window_hours`, 48 hours by default. |
| Reservation expiry | The moment `reservation_expires_at` passes. The scheduled job then releases the reservation and cancels the order with reason 'reservation expired'. |
| Confirmation | The administrator's act that deducts the reserved stock once, consumes the reservation and issues the invoice. |
| Delivered | An order the administrator has marked as received by the customer. Delivered orders cannot be cancelled. |
| Cancellation | Ending an order before delivery. From `PENDING_REVIEW` it releases the reservation; from `CONFIRMED` it restores the deducted stock, refunds the remaining balance of each completed payment and voids the invoice. |
| Return | Sending back a delivered order. Out of scope for v1.1; no return table exists, and a refund does not restock. |
| Refund | The simulated reversal of a completed payment, recorded as its own `refund` row with its own status, amount, reason and audit trail. |
| Partial refund | A refund smaller than the amount paid. Several partial refunds may follow one another; the last one may complete the balance. |
| Access token | A short-lived signed JWT, held in the browser's JavaScript memory and sent as a Bearer token. Never stored in the database. |
| Refresh token | A long-lived opaque token, held in a Secure HttpOnly cookie and stored server-side as a hash. Used once, then rotated. |
| Session | One signed-in device. Refresh tokens rotate inside a session, the idle deadline is one day, the absolute deadline is seven days from sign-in, and a detected reuse revokes that session only. |
| Token version | A number on the account, carried by each access token. Raising it stops every access token already issued, which is how a password change takes effect immediately. |
| Audit trail | The `audit_log` rows: who did what, to which record, with the values before and after, whether it succeeded, and never a credential. |
| Permission grant | An `ALLOW` or `DENY` row in `admin_permission`, layered on the Admin role baseline. A denial wins over the baseline. |
| Account token | A single-use, purpose-bound link token for a password reset or an email change, stored only as a hash. |
| Rotation | Replacing a refresh token with a new one on every use, and marking the old one used, so a stolen token is usable at most once. |
| Reuse detection | Refusing a refresh token that was already used or revoked while its session is still live, and revoking that session, because the token was replayed. |
| Idempotency key | A client-supplied value that makes a repeated request return the original record instead of creating a second one. Used on refunds. |
| Stock movement | One recorded change to a stock position: a reservation, a release, a deduction, a restoration or a manual adjustment. |
| Seller details | The company name, address, phone and email printed on an invoice. Stored as settings and snapshotted per invoice. |
| RFQ | Request for quotation: a bulk request that is quoted by an administrator and never touches stock. |
| Conversion | The customer's act of turning a quoted RFQ into an order at the quoted prices. It is the acceptance, it happens once, and the order it creates still waits for an administrator's confirmation. |
| VAT rate | A fraction held in `store_setting` (0.1400 for 14 percent) and snapshotted onto each document. |
| Soft deactivation | Setting a row inactive instead of deleting it: `account.status = 'DEACTIVATED'` for accounts, `is_active = false` for products and categories. |
| Translation row | One row holding a translatable field for one object in one language. |

