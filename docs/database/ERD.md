# ToolHub Database Design: Entity Relationship Diagram (ERD)

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | ERD.md |
| Design version | 1.2 |
| Revision | 5, version 1.2: the session entity, the audit trail, per-administrator permissions, the account verification token, three account states, the token version, and business approval on the customer profile. Revision 4, version 1.1, revised after the owner's answers of 9 December 2026: hybrid JWT authentication with refresh-token rotation, full and partial refunds as separate records, the four-value order payment status, and the two documentation corrections in A9 and A26. Revision 3 covered quotation conversion, privilege escalation, cart ownership, e-invoicing out of scope, contact person and VAT at 14 percent; revision 2 covered stock reservation, seller details and the order lifecycle |
| Status | **Approved** by the project owner on 10 December 2026 |
| Database | PostgreSQL 16, accessed through the Django ORM |
| Entities | 27 tables |
| Source of truth | This file and `database-schema.md` describe the same model; `database-schema.md` is authoritative for exact types, lengths, constraints and indexes |
| Companion files | `ERD.png` (rendered from the Mermaid block below), `database-schema.md`, `data-dictionary.md` |

> Status note: this package is **Approved** by the project owner on 10 December 2026, with three changes approved during its review: the nullable `account.password_changed_at` attribute and the third `account_token` purpose on 9 December 2026 (`AQ-05` and `AQ-17`), and the required `admin_permission.granted_by_id` on 10 December 2026 (`database-schema.md` section 10 decisions R19, R20 and R21). No Django model, migration or SQL DDL has been written: approval covers the design, and implementation follows it. The decisions resolved in review are listed in `database-schema.md` section 10. The five product questions v1.2 raised are answered, `A-14` to `A-19`, and recorded in `database-schema.md` section 11; none of them changed a table in this diagram.

## 1. How to read this diagram

The diagram below is a Mermaid `erDiagram`. GitHub renders it directly in Markdown.
Cardinality is read along each line as *parent side* `--` *child side*. Mermaid mirrors its marks, so the same meaning is written differently on each side of a line. The four pairs, left then right:

| Meaning | Left of `--` | Right of `--` |
| --- | --- | --- |
| Exactly one | `\|\|` | `\|\|` |
| Zero or one | `\|o` | `o\|` |
| One or more | `}\|` | `\|{` |
| Zero or more | `}o` | `o{` |

- The symbol next to an entity is the number of rows of *that* entity that take part per row of the other entity.
- `PK` primary key, `FK` foreign key, `UK` unique key.
- Types are shown without length or precision so the diagram stays readable. The exact types (`VARCHAR(64)`, `NUMERIC(12,2)`, and so on) are in `database-schema.md`.

```mermaid
erDiagram
    ACCOUNT ||--o| CUSTOMER_PROFILE : "has profile"
    LANGUAGE ||--o{ CUSTOMER_PROFILE : "prefers"
    CUSTOMER_PROFILE ||--o{ ADDRESS : "owns"
    CUSTOMER_PROFILE ||--|| CART : "owns cart"
    CART ||--o{ CART_ITEM : "contains"
    CATEGORY ||--o{ PRODUCT : "classifies"
    PRODUCT ||--o{ CART_ITEM : "added as"
    CATEGORY ||--o{ CATEGORY_TRANSLATION : "has translation"
    LANGUAGE ||--o{ CATEGORY_TRANSLATION : "translates into"
    PRODUCT ||--o{ PRODUCT_TRANSLATION : "has translation"
    LANGUAGE ||--o{ PRODUCT_TRANSLATION : "translates into"
    PRODUCT ||--o{ PRODUCT_IMAGE : "has image"
    PRODUCT ||--|| INVENTORY : "stock of"
    QUOTATION |o--o| SALES_ORDER : "converted into"
    CUSTOMER_PROFILE ||--o{ SALES_ORDER : "places"
    SALES_ORDER ||--|{ SALES_ORDER_ITEM : "contains"
    PRODUCT ||--o{ SALES_ORDER_ITEM : "sold as"
    ACCOUNT |o--o{ SALES_ORDER : "confirms"
    ACCOUNT |o--o{ SALES_ORDER : "cancels"
    SALES_ORDER ||--o| INVOICE : "billed by"
    INVOICE ||--|{ INVOICE_ITEM : "contains"
    SALES_ORDER_ITEM ||--o| INVOICE_ITEM : "invoiced as"
    PRODUCT ||--o{ INVOICE_ITEM : "billed as"
    SALES_ORDER ||--o{ PAYMENT : "paid by"
    PRODUCT ||--o{ STOCK_MOVEMENT : "moves"
    SALES_ORDER |o--o{ STOCK_MOVEMENT : "causes"
    ACCOUNT |o--o{ STOCK_MOVEMENT : "performs"
    CUSTOMER_PROFILE ||--o{ QUOTATION : "requests"
    QUOTATION ||--|{ QUOTATION_ITEM : "contains"
    PRODUCT ||--o{ QUOTATION_ITEM : "quoted as"
    ACCOUNT |o--o{ QUOTATION : "quotes"
    LANGUAGE ||--o| STORE_SETTING : "default for"
    ACCOUNT ||--o{ SESSION : "signs in"
    SESSION ||--o{ REFRESH_TOKEN : "owns"
    REFRESH_TOKEN |o--o| REFRESH_TOKEN : "replaced by"
    ACCOUNT |o--o{ SESSION : "revoked by"
    ACCOUNT ||--o{ CUSTOMER_PROFILE : "reviews"
    ACCOUNT |o--o{ AUDIT_LOG : "acts"
    ACCOUNT ||--o{ ADMIN_PERMISSION : "holds"
    ACCOUNT |o--o{ ADMIN_PERMISSION : "granted by"
    ACCOUNT ||--o{ ACCOUNT_TOKEN : "issued for"
    ACCOUNT |o--o{ ACCOUNT_TOKEN : "requested by"
    PAYMENT ||--o{ REFUND : "refunded by"
    ACCOUNT |o--o{ REFUND : "requests"
    ACCOUNT |o--o{ REFUND : "processes"
    ACCOUNT {
        bigint id PK
        varchar email UK
        varchar password
        varchar first_name
        varchar last_name
        varchar phone UK
        varchar role
        boolean is_staff
        boolean is_superuser
        varchar status
        integer token_version
        timestamptz date_joined
        timestamptz last_login
        timestamptz password_changed_at
        timestamptz created_at
        timestamptz updated_at
    }
    CUSTOMER_PROFILE {
        bigint id PK
        bigint account_id FK,UK
        varchar customer_type
        varchar company_name
        varchar tax_registration_number
        varchar commercial_register_number
        varchar contact_person_name
        varchar contact_person_phone
        varchar contact_person_email
        varchar approval_status
        bigint reviewed_by_id FK
        timestamptz reviewed_at
        text rejection_reason
        varchar preferred_language_code FK
        timestamptz created_at
        timestamptz updated_at
    }
    ADDRESS {
        bigint id PK
        bigint customer_id FK
        varchar label
        varchar recipient_name
        varchar phone
        varchar line1
        varchar line2
        varchar city
        varchar governorate
        varchar postal_code
        varchar country
        boolean is_default
        timestamptz created_at
        timestamptz updated_at
    }
    LANGUAGE {
        varchar code PK
        varchar name
        boolean is_default
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    CATEGORY {
        bigint id PK
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    CATEGORY_TRANSLATION {
        bigint id PK
        bigint category_id FK
        varchar language_code FK
        varchar name
        text description
        timestamptz created_at
        timestamptz updated_at
    }
    PRODUCT {
        bigint id PK
        varchar sku UK
        bigint category_id FK
        numeric price
        char currency
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    PRODUCT_TRANSLATION {
        bigint id PK
        bigint product_id FK
        varchar language_code FK
        varchar name
        text description
        timestamptz created_at
        timestamptz updated_at
    }
    PRODUCT_IMAGE {
        bigint id PK
        bigint product_id FK
        varchar image
        varchar alt_text
        boolean is_primary
        smallint display_order
        timestamptz created_at
        timestamptz updated_at
    }
    INVENTORY {
        bigint id PK
        bigint product_id FK,UK
        integer quantity_on_hand
        integer quantity_reserved
        timestamptz created_at
        timestamptz updated_at
    }
    STOCK_MOVEMENT {
        bigint id PK
        bigint product_id FK
        bigint sales_order_id FK
        varchar movement_type
        integer quantity_delta
        integer reserved_delta
        integer quantity_on_hand_after
        integer quantity_reserved_after
        bigint performed_by_id FK
        varchar reason
        timestamptz created_at
        timestamptz updated_at
    }
    CART {
        bigint id PK
        bigint customer_id FK,UK
        timestamptz created_at
        timestamptz updated_at
    }
    CART_ITEM {
        bigint id PK
        bigint cart_id FK
        bigint product_id FK
        integer quantity
        timestamptz created_at
        timestamptz updated_at
    }
    SALES_ORDER {
        bigint id PK
        varchar order_number UK
        bigint customer_id FK
        bigint quotation_id FK,UK
        varchar status
        varchar payment_status
        char currency
        numeric subtotal
        numeric vat_rate
        numeric vat_amount
        numeric shipping_fee
        numeric total
        varchar ship_recipient_name
        varchar ship_phone
        varchar ship_line1
        varchar ship_line2
        varchar ship_city
        varchar ship_governorate
        varchar ship_postal_code
        varchar ship_country
        text customer_note
        text admin_note
        timestamptz placed_at
        timestamptz confirmed_at
        timestamptz stock_committed_at
        bigint confirmed_by_id FK
        timestamptz reservation_expires_at
        timestamptz delivered_at
        timestamptz cancelled_at
        bigint cancelled_by_id FK
        text cancellation_reason
        timestamptz rejected_at
        timestamptz created_at
        timestamptz updated_at
    }
    SALES_ORDER_ITEM {
        bigint id PK
        bigint sales_order_id FK
        bigint product_id FK
        varchar sku_snapshot
        varchar name_en_snapshot
        varchar name_ar_snapshot
        numeric unit_price
        integer quantity
        numeric line_subtotal
        numeric line_vat_amount
        numeric line_total
        timestamptz created_at
        timestamptz updated_at
    }
    INVOICE {
        bigint id PK
        varchar invoice_number UK
        bigint sales_order_id FK,UK
        varchar status
        char currency
        numeric subtotal
        numeric vat_rate
        numeric vat_amount
        numeric shipping_fee
        numeric total
        varchar billed_to_name
        varchar billed_to_tax_registration_number
        varchar billed_to_commercial_register_number
        text billed_to_address
        varchar seller_name
        text seller_address
        varchar seller_phone
        varchar seller_email
        timestamptz issued_at
        timestamptz created_at
        timestamptz updated_at
    }
    INVOICE_ITEM {
        bigint id PK
        bigint invoice_id FK
        bigint sales_order_item_id FK,UK
        bigint product_id FK
        varchar sku_snapshot
        varchar name_en_snapshot
        varchar name_ar_snapshot
        numeric unit_price
        integer quantity
        numeric line_subtotal
        numeric line_vat_amount
        numeric line_total
        timestamptz created_at
        timestamptz updated_at
    }
    PAYMENT {
        bigint id PK
        bigint sales_order_id FK
        varchar method
        varchar status
        numeric amount
        numeric refunded_amount
        char currency
        varchar reference
        timestamptz paid_at
        timestamptz refunded_at
        timestamptz created_at
        timestamptz updated_at
    }
    QUOTATION {
        bigint id PK
        varchar quotation_number UK
        bigint customer_id FK
        varchar status
        text customer_note
        text admin_note
        char currency
        numeric vat_rate
        numeric quoted_subtotal
        numeric quoted_vat_amount
        numeric quoted_total
        date valid_until
        bigint responded_by_id FK
        timestamptz responded_at
        timestamptz submitted_at
        timestamptz converted_at
        timestamptz created_at
        timestamptz updated_at
    }
    QUOTATION_ITEM {
        bigint id PK
        bigint quotation_id FK
        bigint product_id FK
        varchar sku_snapshot
        varchar name_en_snapshot
        varchar name_ar_snapshot
        integer requested_quantity
        numeric quoted_unit_price
        numeric quoted_line_total
        timestamptz created_at
        timestamptz updated_at
    }
    STORE_SETTING {
        smallint id PK
        numeric vat_rate
        numeric shipping_fee
        char currency
        varchar default_language_code FK
        smallint reservation_window_hours
        varchar seller_legal_name
        text seller_address
        varchar seller_phone
        varchar seller_email
        timestamptz created_at
        timestamptz updated_at
    }
    REFRESH_TOKEN {
        bigint id PK
        bigint session_id FK
        char token_hash UK
        timestamptz issued_at
        timestamptz expires_at
        timestamptz revoked_at
        varchar revoked_reason
        bigint replaced_by_id FK,UK
        timestamptz created_at
        timestamptz updated_at
    }
    SESSION {
        bigint id PK
        bigint account_id FK
        timestamptz started_at
        timestamptz last_used_at
        timestamptz idle_expires_at
        timestamptz absolute_expires_at
        varchar device_label
        varchar user_agent
        inet ip_address
        timestamptz revoked_at
        varchar revoked_reason
        bigint revoked_by_id FK
        timestamptz created_at
        timestamptz updated_at
    }
    AUDIT_LOG {
        bigint id PK
        bigint actor_account_id FK
        varchar actor_role
        varchar action
        varchar target_type
        bigint target_id
        varchar target_label
        varchar outcome
        varchar reason
        jsonb previous_values
        jsonb new_values
        inet ip_address
        varchar user_agent
        uuid request_id
        timestamptz created_at
    }
    ADMIN_PERMISSION {
        bigint id PK
        bigint account_id FK
        varchar permission_code UK
        varchar effect
        bigint granted_by_id FK
        varchar reason
        timestamptz created_at
        timestamptz updated_at
    }
    ACCOUNT_TOKEN {
        bigint id PK
        bigint account_id FK
        varchar purpose
        char token_hash UK
        varchar payload
        timestamptz expires_at
        timestamptz consumed_at
        bigint requested_by_id FK
        inet requested_ip
        timestamptz created_at
        timestamptz updated_at
    }
    REFUND {
        bigint id PK
        varchar refund_number UK
        bigint payment_id FK
        numeric amount
        char currency
        varchar status
        text reason
        text internal_note
        varchar idempotency_key
        bigint requested_by_id FK
        bigint processed_by_id FK
        timestamptz requested_at
        timestamptz processed_at
        timestamptz completed_at
        text failure_reason
        timestamptz created_at
        timestamptz updated_at
    }
```

## 2. Entity overview

| # | Entity | Module | Responsibility |
| --- | --- | --- | --- |
| 1 | `account` | accounts | The project requires a custom User model from the first migration, and requires customer data to be separated from authentication data. |
| 2 | `customer_profile` | accounts | Rule 21 requires company data for business accounts and its absence for individual accounts, which does not belong on the authentication table. |
| 3 | `address` | accounts | Customers need more than one delivery address, and orders must survive address edits. |
| 4 | `language` | localization | Rule 22 needs a defined language set and a defined fallback for missing translations. |
| 5 | `category` | products | Products must belong to categories, and category names are translatable. |
| 6 | `category_translation` | localization | Rule 22: translatable text lives in translation rows, not in duplicated columns on category. |
| 7 | `product` | products | Products must be identifiable by a unique SKU, priced, categorised and deactivatable. |
| 8 | `product_translation` | localization | Rule 22: bilingual product text lives in translation rows, one per language. |
| 9 | `product_image` | products | Product images may be associated with products, and a product usually needs more than one. |
| 10 | `inventory` | inventory | Stock must be tracked per product, must never go negative, must never be promised to two customers, and is written by the inventory module, not the catalog. |
| 11 | `stock_movement` | inventory | It makes 'a reservation is released once' and 'inventory is deducted exactly once per confirmed order' database guarantees through partial unique indexes, and it leaves an audit trail for every stock change. |
| 12 | `cart` | cart | Registered customers maintain a cart across visits; guests use a client-side cart and store nothing. |
| 13 | `cart_item` | cart | The cart must support adding, updating and removing items without duplicate product lines. |
| 14 | `sales_order` | orders | Orders must preserve historical values, separate order status from payment status, and never deduct stock on creation. |
| 15 | `sales_order_item` | orders | Rule 24 requires the sold price on the line; rule 16 requires the line to survive later product and price changes. |
| 16 | `invoice` | billing | Invoices must preserve their financial breakdown and must not change when the order, product or VAT configuration changes later. |
| 17 | `invoice_item` | billing | Rule 24 requires the sold price on invoice lines; the invoice must be readable and stable on its own. |
| 18 | `payment` | billing | Payment is modelled separately from order status, and the academic project must record simulated payments without storing sensitive credentials. |
| 19 | `quotation` | quotations | Bulk buying is handled through RFQ, which is a separate workflow from ordering and never touches inventory. |
| 20 | `quotation_item` | quotations | The requested and the quoted information must both survive, and a quoted price needs a place to live. |
| 21 | `store_setting` | store_settings | Rule 19 forbids a hard-coded VAT rate, and shipping is a fixed fee that the administrator sets in one place. |
| 22 | `refresh_token` | accounts | Rotation, single-use refresh tokens and reuse detection cannot be enforced by a stateless token, so each issued refresh token needs a server-side row with its session, its expiry and its revocation state. |
| 23 | `refund` | billing | A refund is a financial operation with its own lifecycle, status and audit trail. It cannot be a flag on the payment, because a payment may be refunded several times in part. |
| 24 | `session` | accounts | A signed-in device needs its own row: the session list, the idle deadline, the absolute deadline and a revocation that ends one device rather than all of them. A bare session could not answer any of those. |
| 25 | `audit_log` | accounts | Every administrative action has to be provable afterwards, with the values before and after it, whether it succeeded or failed, and without a credential in it. |
| 26 | `admin_permission` | accounts | Two administrators must be able to differ in what they may do, and a denial has to be a stored fact that survives a redeploy and shows up in a review. |
| 27 | `account_token` | accounts | A password reset and an email change both need proof that the person following the link controls the mailbox: a token that expires, works once and cannot cross purposes. |

## 3. Relationships

Every relationship below is one foreign key on the child table. The cardinality column is the business rule, not just the column's nullability.

| # | Parent | Child | FK on child | Cardinality (parent : child) | ON DELETE | Meaning |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `account` | `customer_profile` | `account_id` | exactly one : zero or one | CASCADE | Every customer account has exactly one customer profile. An administrator account has no profile. |
| 2 | `language` | `customer_profile` | `preferred_language_code` | exactly one : zero or more | RESTRICT | Each customer profile names one preferred language; a language may be preferred by many customers. |
| 3 | `customer_profile` | `address` | `customer_id` | exactly one : zero or more | CASCADE | A customer may save zero or many delivery addresses; each address belongs to exactly one customer. |
| 4 | `customer_profile` | `cart` | `customer_id` | exactly one : exactly one | CASCADE | A customer has exactly one cart; each cart belongs to exactly one customer. |
| 5 | `cart` | `cart_item` | `cart_id` | exactly one : zero or more | CASCADE | A cart holds zero or many items; each item belongs to exactly one cart. |
| 6 | `category` | `product` | `category_id` | exactly one : zero or more | RESTRICT | A category contains zero or many products; every product belongs to exactly one category. |
| 7 | `product` | `cart_item` | `product_id` | exactly one : zero or more | CASCADE | A product may appear in many carts; each cart item refers to exactly one product. |
| 8 | `category` | `category_translation` | `category_id` | exactly one : zero or more | CASCADE | A category has one translation row per active language; each translation row belongs to exactly one category. |
| 9 | `language` | `category_translation` | `language_code` | exactly one : zero or more | RESTRICT | Each translation row is written in exactly one language; a language holds many translation rows. |
| 10 | `product` | `product_translation` | `product_id` | exactly one : zero or more | CASCADE | A product has one translation row per active language; each translation row belongs to exactly one product. |
| 11 | `language` | `product_translation` | `language_code` | exactly one : zero or more | RESTRICT | Each product translation is written in exactly one language; a language holds many product translations. |
| 12 | `product` | `product_image` | `product_id` | exactly one : zero or more | CASCADE | A product may have zero or many images, at most one of them primary; each image belongs to exactly one product. |
| 13 | `product` | `inventory` | `product_id` | exactly one : exactly one | CASCADE | Every product has exactly one inventory row; each inventory row describes exactly one product. |
| 14 | `quotation` | `sales_order` | `quotation_id` | zero or one : zero or one | RESTRICT | A quotation produces at most one order, and only when the customer converts it. An order placed from the cart has no quotation. |
| 15 | `customer_profile` | `sales_order` | `customer_id` | exactly one : zero or more | RESTRICT | A customer places zero or many orders; every order belongs to exactly one customer. |
| 16 | `sales_order` | `sales_order_item` | `sales_order_id` | exactly one : one or more | CASCADE | An order contains one or many lines; every line belongs to exactly one order. |
| 17 | `product` | `sales_order_item` | `product_id` | exactly one : zero or more | RESTRICT | A product appears in zero or many order lines; every order line refers to exactly one product. |
| 18 | `account` | `sales_order` | `confirmed_by_id` | zero or one : zero or more | SET NULL | An administrator may confirm many orders; an unconfirmed order has no confirming administrator. |
| 19 | `account` | `sales_order` | `cancelled_by_id` | zero or one : zero or more | SET NULL | The account that cancelled the order, customer or administrator, may cancel many orders; an order that is not cancelled has none, and an order cancelled by the expiry job has none either. |
| 20 | `sales_order` | `invoice` | `sales_order_id` | exactly one : zero or one | RESTRICT | An order has exactly one invoice once confirmed, and at most one ever; every invoice bills exactly one order. |
| 21 | `invoice` | `invoice_item` | `invoice_id` | exactly one : one or more | CASCADE | An invoice contains one or many lines; every invoice line belongs to exactly one invoice. |
| 22 | `sales_order_item` | `invoice_item` | `sales_order_item_id` | exactly one : zero or one | RESTRICT | Each order line is billed by exactly one invoice line; every invoice line bills exactly one order line. |
| 23 | `product` | `invoice_item` | `product_id` | exactly one : zero or more | RESTRICT | A product appears in zero or many invoice lines; every invoice line refers to exactly one product. |
| 24 | `sales_order` | `payment` | `sales_order_id` | exactly one : zero or more | RESTRICT | An order may have zero or many payment attempts; every payment belongs to exactly one order. A payment is financial history, so an order that carries payments cannot be deleted. |
| 25 | `product` | `stock_movement` | `product_id` | exactly one : zero or more | RESTRICT | A product accumulates zero or many stock movements; each movement concerns exactly one product. |
| 26 | `sales_order` | `stock_movement` | `sales_order_id` | zero or one : zero or more | RESTRICT | An order causes at most one movement of each kind per product: a reservation, a release, a deduction and a restoration. A manual adjustment has no order. |
| 27 | `account` | `stock_movement` | `performed_by_id` | zero or one : zero or more | SET NULL | An account may appear on many movements, as the administrator who adjusted stock or the person who cancelled an order. System movements have no account. |
| 28 | `customer_profile` | `quotation` | `customer_id` | exactly one : zero or more | RESTRICT | A customer submits zero or many RFQs; every RFQ belongs to exactly one customer. |
| 29 | `quotation` | `quotation_item` | `quotation_id` | exactly one : one or more | CASCADE | An RFQ contains one or many lines; every line belongs to exactly one RFQ. |
| 30 | `product` | `quotation_item` | `product_id` | exactly one : zero or more | RESTRICT | A product may appear in many RFQ lines; every RFQ line refers to exactly one product. |
| 31 | `account` | `quotation` | `responded_by_id` | zero or one : zero or more | SET NULL | An administrator may respond to many RFQs; an unanswered RFQ has no responding administrator. |
| 32 | `language` | `store_setting` | `default_language_code` | exactly one : zero or one | RESTRICT | The single settings row names the fallback language; a language can be the fallback of that one row. The cardinality comes from `ck_store_setting_singleton`, not from a unique rule on this column. |
| 33 | `session` | `refresh_token` | `session_id` | exactly one : zero or more | CASCADE | One session is one signed-in device and holds the whole rotation chain of that device. A token belongs to exactly one session. |
| 34 | `refresh_token` | `refresh_token` | `replaced_by_id` | zero or one : zero or one | SET NULL | A rotated token points at the token that replaced it. Each token replaces at most one other token, enforced by a partial unique index. |
| 35 | `payment` | `refund` | `payment_id` | exactly one : zero or more | RESTRICT | A completed payment may be refunded once in full, or several times in part. Every refund belongs to exactly one payment. |
| 36 | `account` | `refund` | `requested_by_id` | zero or one : zero or more | SET NULL | The account that asked for the refund, customer or administrator. |
| 37 | `account` | `refund` | `processed_by_id` | zero or one : zero or more | SET NULL | The administrator who processed it. A pending refund has none. |
| 38 | `account` | `session` | `account_id` | exactly one : zero or more | CASCADE | An account may be signed in on several devices at once; each session belongs to exactly one account. |
| 39 | `account` | `session` | `revoked_by_id` | zero or one : zero or more | SET NULL | The account that ended the session, when a person ended it: the customer from their session list, or an administrator. A session ended by a deadline or by a detected reuse has none. |
| 40 | `account` | `customer_profile` | `reviewed_by_id` | zero or one : zero or more | SET NULL | The administrator who approved or rejected the business application. One administrator reviews many applications; a profile that has not been decided has none. |
| 41 | `account` | `audit_log` | `actor_account_id` | zero or one : zero or more | SET NULL | The account that performed the action. A system action, or a failed sign-in against an address that matches no account, has none. |
| 42 | `account` | `admin_permission` | `account_id` | exactly one : zero or more | CASCADE | The administrator a grant or denial applies to. Every row belongs to exactly one administrator, and a removed administrator takes their rows with them. |
| 43 | `account` | `admin_permission` | `granted_by_id` | exactly one : zero or more | RESTRICT | The Super Admin who wrote the grant. One Super Admin writes many, and every row names one: a grant without an accountable actor is refused. An account is deactivated rather than deleted, so the restriction never fires in practice. |
| 44 | `account` | `account_token` | `account_id` | exactly one : zero or more | CASCADE | The account a reset or email-change link was issued for. |
| 45 | `account` | `account_token` | `requested_by_id` | zero or one : zero or more | SET NULL | The Super Admin who triggered an assisted reset. A request the account holder made themselves has none. |

### 3.1 Relationship groups

**Account and customer.** `account` to `customer_profile` is one-to-one: a customer has one profile, an administrator has none. `customer_profile` to `address` is one-to-many, and an address never reaches into a past order because the order keeps its own copy of the address fields.

**Catalog and stock.** `category` to `product` is one-to-many. `product` to `inventory` is one-to-one: every product has exactly one stock position, created with the product, holding the quantity on hand and the quantity reserved. `product` to `stock_movement` is one-to-many and records every change to that position: reservations, releases, deductions, restorations and manual adjustments.

**Cart.** `customer_profile` to `cart` is one-to-one, and `cart` to `cart_item` is one-to-many. `cart_item` also points at `product`, so a product can sit in many carts while a cart can hold each product only once, enforced by a unique constraint on `(cart_id, product_id)`.

**Orders.** `customer_profile` to `sales_order` is one-to-many. `sales_order` to `sales_order_item` is one-to-many and every order has at least one line. Each line points at `product` with `ON DELETE RESTRICT`, so a product that has been sold cannot be deleted. `account` reaches `sales_order` twice: `confirmed_by_id` records the administrator who confirmed the order and `cancelled_by_id` records whoever cancelled it. `sales_order` to `stock_movement` is one-to-many, and it is how an order's whole stock history hangs together.

**Billing.** A `payment` may be followed by zero or more `refund` rows, each carrying its own amount, status and audit fields; `payment.refunded_amount` holds the completed total, which is how the database can refuse a refund beyond the paid amount. `sales_order` to `invoice` is one-to-one: an order has at most one invoice, and the unique constraint on `sales_order_id` makes a second one impossible. `invoice` to `invoice_item` is one-to-many, and each invoice line points at exactly one order line through `sales_order_item_id`, which is unique, so no order line is billed twice. `sales_order` to `payment` is one-to-many because a simulated payment can be attempted more than once. A payment is financial history: `payment.sales_order_id` and `refund.payment_id` are `ON DELETE RESTRICT`, so an order that carries payments, or a payment that carries refunds, cannot be deleted.

**Quotations.** `customer_profile` to `quotation` is one-to-many and `quotation` to `quotation_item` is one-to-many. `quotation_item` points at `product` but has no path to `inventory` and no path to `sales_order`, which is what makes it impossible for an RFQ to touch stock or silently become an order.

### 3.2 One-to-one relationships

- `account` → `customer_profile` (exactly one : zero or one). Every customer account has exactly one customer profile. An administrator account has no profile.
- `customer_profile` → `cart` (exactly one : exactly one). A customer has exactly one cart; each cart belongs to exactly one customer.
- `product` → `inventory` (exactly one : exactly one). Every product has exactly one inventory row; each inventory row describes exactly one product.
- `quotation` → `sales_order` (zero or one : zero or one). A quotation produces at most one order, and only when the customer converts it. An order placed from the cart has no quotation.
- `sales_order` → `invoice` (exactly one : zero or one). An order has exactly one invoice once confirmed, and at most one ever; every invoice bills exactly one order.
- `sales_order_item` → `invoice_item` (exactly one : zero or one). Each order line is billed by exactly one invoice line; every invoice line bills exactly one order line.
- `language` → `store_setting` (exactly one : zero or one). The single settings row names the fallback language; a language can be the fallback of that one row. The zero-or-one does not rest on a unique rule on `default_language_code`: `ck_store_setting_singleton` (`id = 1`) allows at most one settings row at all, which is what makes the column a single-valued reference. `store_setting.default_language_code` is the only source for the translation fallback; `language.is_default` mirrors it for the language catalog and is not read for the fallback.

### 3.3 Many-to-many relationships

The model contains no many-to-many table, because none of the requirements needs one. The two relationships that look like many-to-many are resolved by a table that carries its own data and its own rules:

- **Products in carts** is `cart_item`. It is not a plain join table: it carries `quantity`, and it must be unique per `(cart, product)`.
- **Products in orders, invoices and RFQs** are `sales_order_item`, `invoice_item` and `quotation_item`. Each carries quantity, a price and product text snapshotted at the time of the document, so none of them can be reduced to a link table.

A category hierarchy (a category containing categories) would be a self-referencing one-to-many, not a many-to-many, and it is out of scope for v1.0.

## 4. Important design decisions

- **Custom user table named `account`.** The project needs a custom User model from the first migration. The table is named `account` because `user` is reserved in PostgreSQL, and it holds authentication data only, with customer data in `customer_profile`.
- **Super Admin is a flag, not a role.** `account.role` has two values, `CUSTOMER` and `ADMIN`. `is_superuser` marks the elevated administrator who may create other administrators. Two check constraints keep the combinations honest: `is_staff` is true exactly when the role is `ADMIN`, and `is_superuser` can only be true on a staff account.
- **Stock lives in its own table.** `inventory` is a one-to-one child of `product` and holds two figures: `quantity_on_hand` and `quantity_reserved`. Available quantity is the difference and is never stored, so the two stored figures cannot disagree with a third. Keeping stock out of `product` means the inventory module owns the row it locks during placement and confirmation, and the row can grow into a movement history without touching the catalog.
- **Stock is reserved at placement and deducted at confirmation.** Placing an order raises `quantity_reserved` and leaves `quantity_on_hand` untouched, so the approved rule that creating an order does not deduct stock still holds literally. Confirmation is still the only place a unit leaves the warehouse: it lowers both figures in one transaction. The reservation window is `store_setting.reservation_window_hours`, 48 hours by default, and the deadline is stored on the order as `reservation_expires_at`.
- **A stock ledger makes each transition happen exactly once.** `stock_movement` records every change with the order and the kind that caused it, and each of the four order movement kinds has its own partial unique index on `(sales_order_id, product_id)`. An order can therefore reserve, release, deduct and restore a given product at most once each, whatever the application code does later. A service-layer flag alone would depend on every future code path remembering to check it.
- **Order lines and invoice lines snapshot the sale.** Each line stores the SKU, the product name in both languages, the unit price and the VAT amount it was sold with. That is what makes rule 16 true: changing a product name, a price or the VAT rate later cannot alter a past order or invoice.
- **The order copies the shipping address.** `sales_order` stores `ship_*` columns and does not reference `address`. A customer can edit or delete an address at any time without rewriting an order that was shipped to it.
- **Shipping fee and VAT rate are snapshotted, not looked up.** Both are copied from `store_setting` onto the order, and the VAT rate is copied again onto the invoice. The settings row is the source for new documents only.
- **Payment is a separate table with a simulated status.** `payment` records attempts and outcomes. `refund` is a second table rather than a flag on the payment, because a payment can be refunded several times in part, each with its own status, reason, requester and idempotency key. `sales_order.payment_status` is the order-level rollup the billing screens read, kept in step by the same service call that records the payment or the refund. Payment status never drives order status, and the reverse is also true: cancelling a paid order changes both, but each through its own rule.
- **Seller details are snapshotted onto the invoice.** The seller's legal name, address, phone and email are settings in `store_setting` and are copied onto each invoice at issue. An invoice printed last month must still show the address the company had then, so the printed document never reads current settings.
- **Refunds are separate financial records, never edits.** A refund reduces neither the invoice total nor the order total. It writes its own row, and `payment.refunded_amount` is incremented by exactly the completed amount, guarded by a check constraint that keeps it between zero and the paid amount. The invoice keeps the amount it was issued with, which is why a refunded order still shows its original invoice and a refund record beside it.
- **Authentication state is stored, the access token is not.** `refresh_token` holds a SHA-256 hash of each refresh token, its session, its expiry and its revocation, which is what makes rotation, single use and reuse detection enforceable. The access token is a short-lived JWT that is never written to the database.
- **Invoices are one per order and never edited.** A unique `sales_order_id` prevents a second invoice for the same order. The invoice copies the amounts it prints, so it stays readable on its own. Voiding sets `status = 'VOID'` and leaves every amount untouched, and cancelling a confirmed order voids its invoice in the same transaction rather than deleting it.
- **A quotation converts into an order, once.** The customer converts an accepted quotation and the conversion creates the order, using the quoted unit prices instead of the catalog prices and keeping the snapshots the quotation already holds. `sales_order.quotation_id` is unique, so one quotation produces one order and a second attempt fails at the database. The order then follows the normal path: it reserves stock and waits for an administrator.
- **Privilege is enforced in the application layer, not by a column.** `role`, `is_staff` and `is_superuser` are data. The check constraints keep them consistent with each other, and the API decides on every request what an administrator may do. No serializer accepts a privilege field, registration forces `CUSTOMER`, and only a superuser-only endpoint creates administrators. Section 6 writes the rules out.
- **Translations are per-entity tables, not one generic table.** A single `translation(entity_type, entity_id, field, language, value)` table would have no foreign key to the object it translates, which conflicts with the requirement that every FK reference a real key, and it would put the shape of every translatable field in data instead of in the schema. `product_translation` and `category_translation` keep real foreign keys, one row per object per language, and a unique constraint that prevents duplicates.
- **Statuses are strings with check constraints.** PostgreSQL `ENUM` types were rejected because adding a state later is awkward and the values are a code-level concern. Named `CHECK` constraints give the same protection with an ordinary migration.
- **Categories are flat.** The requirements say products belong to categories and say nothing about sub-categories. A nullable `parent_id` can be added later without touching existing rows, so the hierarchy is left out rather than guessed.
- **No dashboard statistics table.** Every figure the dashboard needs (order counts, revenue, low stock, pending RFQs) is a query over the business tables. A statistics table would be a cache that can disagree with the truth.

## 5. Assumptions

These are minimal assumptions made where the requirements are silent. Each one is repeated in `database-schema.md` next to the table it affects.

| # | Assumption | Effect on the schema |
| --- | --- | --- |
| A1 | An order reserves stock when it is placed, for a window taken from `store_setting.reservation_window_hours`, 48 hours by default. Reservation is not a deduction: placing an order raises `quantity_reserved` and leaves `quantity_on_hand` alone. Confirmation performs the deduction and consumes the reservation in one transaction. | `inventory.quantity_reserved` with its two check constraints, `sales_order.reservation_expires_at`, `store_setting.reservation_window_hours`, and the reserve and release movement types in `stock_movement`. Decided in review; it replaces the earlier no-reservation assumption. |
| A2 | The reservation expiry job is a scheduled management command, run from cron or a worker at least every 15 minutes. It finds `PENDING_REVIEW` orders whose `reservation_expires_at` has passed, locks them, writes one release movement per line and cancels them with reason 'reservation expired'. | `ix_sales_order_reservation_expiry` indexes exactly the rows the job scans; the release partial unique index makes a repeated run harmless. The job and its transaction are written out in `database-schema.md` section 4.4. |
| A3 | An expired reservation ends in `CANCELLED` with a reason, not in a sixth status value. | `sales_order.status` stays at five values; `cancellation_reason` and `cancelled_at` carry the difference, and `ck_sales_order_cancelled_complete` requires both. |
| A4 | Either the customer or an administrator may cancel an order from `PENDING_REVIEW`. | `cancelled_by_id` references `account`, so it holds whichever account cancelled. |
| A5 | Cancelling a confirmed order restores the deducted quantity with one `ORDER_CANCELLATION` movement per line, and voids the invoice in the same transaction. | The cancellation partial unique index makes the restoration happen at most once; `invoice.status = 'VOID'` with amounts untouched. |
| A6 | Cancelling a delivered order is a return. Returns are out of scope for v1.0, so the service layer refuses the transition and no return table exists. | The schema needs no change for this: a future returns table would reference the order and its lines, and `stock_committed_at` already records the deduction it would reverse. |
| A7 | Cancelling a confirmed order refunds the remaining balance of its completed payments by creating one `refund` row per payment, in the same transaction. Refunds are simulated. A cancelled order that was never paid stays `UNPAID`. | `refund` table, `payment.refunded_amount`, the five-value `payment.status` and the four-value `sales_order.payment_status`. Superseded in v1.1: refunds are now a first-class record, not a flag on the payment. |
| A8 | Rejecting an order from `PENDING_REVIEW` releases its reservation, because a rejected order will never be confirmed. | `rejected_at`, the release movement, and the same release partial unique index used by cancellation and expiry. |
| A9 | A quoted RFQ converts into an order at the quoted prices when the customer converts it, once. Conversion is the acceptance, and the order it creates still waits for administrator confirmation. | `sales_order.quotation_id`, nullable and unique; `quotation.status` value `CONVERTED` with `converted_at`; the conversion transaction is in `database-schema.md` section 4.6. Corrected in v1.1: the earlier text contradicted R1 and relationship 14. |
| A10 | Super Admin is Django's `is_superuser` flag on an `ADMIN` account. | `account.is_superuser` plus the two check constraints. |
| A11 | The cart belongs to the customer, not to a session. It survives logout, and a second sign-in on another device reads the same cart. Guest carts are not stored at all. | `cart.customer_id` is unique, and `cart` carries no session reference. The `session` table added in v1.2 records authentication state only and nothing about carts. |
| A12 | Invoices are numbered sequentially per year from a PostgreSQL sequence and are immutable after issue. Corrections happen by voiding and issuing a new document; credit notes are out of scope for v1.0. | `invoice.invoice_number` unique, `invoice.status` with `ISSUED` and `VOID`. |
| A13 | The VAT rate is 14 percent, confirmed by the company. It is stored as a fraction in configuration, `0.1400`, never as a constant in code, and the first migration seeds it. | `store_setting.vat_rate` is `NUMERIC(5,4)` with a `0.1400` default and a check that keeps it between 0 and 1; every document snapshots the rate it used. |
| A14 | VAT is stored as a fraction rather than a percentage, because the confirmed value is 0.14. An amount is `line_subtotal * vat_rate`, with no division by 100 anywhere. | The four rate columns (`store_setting`, `sales_order`, `invoice`, `quotation`) are `NUMERIC(5,4)` with checks between 0 and 1. |
| A15 | A quotation that has been quoted can be converted into an order by the customer, at the quoted unit prices. Conversion is the acceptance: there is no accepted-but-not-ordered state. | `sales_order.quotation_id`, unique; `quotation.status` value `CONVERTED` with `converted_at`; `ACCEPTED` was removed from the value list. |
| A16 | The converted order carries the quotation's snapshotted VAT rate, so the customer pays the total that was quoted, and it adds the current fixed shipping fee because a quotation covers goods only. | The conversion copies `quotation.vat_rate` onto `sales_order.vat_rate` instead of reading `store_setting` again, and reads `store_setting.shipping_fee` for the order. |
| A17 | A quotation whose validity date has passed cannot be converted. The service layer refuses the conversion, the quotation moves to `EXPIRED`, and the customer requests a new quotation. Extending a quotation's validity is out of scope. | `quotation.valid_until` and the `EXPIRED` status already exist; no extra column is needed. |
| A18 | One currency, the Egyptian pound. The currency columns exist so a second currency is a data change, not a schema change. | `CHAR(3)` currency columns on `product`, `sales_order`, `invoice`, `payment`, `quotation` and `store_setting`, all defaulting to `EGP`. |
| A19 | Money is rounded half-up to two decimals per line, and every document total is the sum of its lines. | `ROUND(..., 2)` in the line check constraints; `subtotal`, `vat_amount` and `total` on orders and invoices equal the sums of their lines. |
| A20 | Timestamps are stored in UTC and displayed in Africa/Cairo. | Every timestamp column is `TIMESTAMPTZ`; Django runs with `USE_TZ = True`. |
| A21 | Document numbers follow `TH-ORD-YYYY-NNNNNN`, `TH-INV-YYYY-NNNNNN` and `TH-RFQ-YYYY-NNNNNN`, generated inside the writing transaction. | `VARCHAR(20)` unique columns on `sales_order`, `invoice` and `quotation`. |
| A22 | Order lines snapshot the product name in both languages. If a product has no Arabic translation, the English name is copied into `name_ar_snapshot` at insert time. | `name_en_snapshot` and `name_ar_snapshot` are both `NOT NULL` on `sales_order_item`, `invoice_item` and `quotation_item`. |
| A23 | A product has at most one primary image; any number of secondary images, ordered by `display_order`. | Partial unique index `UNIQUE (product_id) WHERE is_primary` on `product_image`. |
| A24 | Accounts and products are deactivated, never deleted, once they own history. | `account.status` with three values as of v1.2, `is_active` on `product` and `category`; `ON DELETE RESTRICT` from every document line. |
| A25 | Order status has five states: `PENDING_REVIEW`, `CONFIRMED`, `DELIVERED`, `CANCELLED`, `REJECTED`. Transitions run in one direction and are enforced in the service layer. | `ck_sales_order_status` lists the five values; `delivered_at`, `cancelled_at`, `cancelled_by_id`, `cancellation_reason` and `rejected_at` record each terminal step. |
| A26 | Two different columns, described separately. `sales_order.payment_status` is the order-level rollup with four values: `UNPAID`, `PAID`, `PARTIALLY_REFUNDED`, `REFUNDED`. `payment.status` is one payment attempt with five values: `PENDING`, `COMPLETED`, `FAILED`, `PARTIALLY_REFUNDED`, `REFUNDED`. `refund.status` is one refund operation with four values: `PENDING`, `COMPLETED`, `FAILED`, `REJECTED`. | `ck_sales_order_payment_status`, `ck_payment_status`, `ck_refund_status`; `sales_order.payment_status` widened to `VARCHAR(20)` to hold `PARTIALLY_REFUNDED`. Corrected in v1.1: the earlier text mixed the two columns. |
| A27 | A business customer's contact person is stored as a name, a phone and an email. The phone and email are nullable, but a business account must carry at least one of them, because a name alone cannot be reached when an administrator needs to confirm a bulk order. | `customer_profile.contact_person_phone` and `contact_person_email`, both nullable, with `ck_customer_profile_contact_reachable` requiring one of them for `BUSINESS` and `ck_customer_profile_company_fields` requiring both to be empty for `INDIVIDUAL`. |
| A28 | The seller's legal name, address, phone and email are stored as settings and snapshotted onto every invoice. The seller's tax registration number is deliberately not stored. | Four `seller_*` columns on `store_setting` and four `seller_*` snapshots on `invoice`. Adding a seller tax registration number later is one column on each table. |
| A29 | Categories are flat; a product belongs to exactly one category. | `product.category_id` is `NOT NULL`; `category` has no `parent_id`. |
| A30 | One brand, HAZET. No brand table, no product variants, no sets or kits. | Follows the scope in the requirements baseline. |
| A31 | Electronic invoicing is out of scope for v1.0. The system serves customers and administrators only, and no invoice is submitted to an external tax system. | No change to the invoice tables: they keep their immutability, their void rule and their per-year numbering. Credit notes and any submission payload are out of scope. |
| A32 | Guest visitors produce no database rows. | No visitor and no anonymous-cart table exists. The `session` table added in v1.2 holds authenticated sign-ins only; a guest produces no row in it. |
| A33 | A refund is a record against one completed payment. Several partial refunds may follow one another, and the last of them may complete the remaining balance. | `refund` with its own status and `payment.refunded_amount`, guarded by `ck_payment_refunded_amount_range`. |
| A34 | Only a `COMPLETED` refund counts towards the refunded amount. A `PENDING`, `FAILED` or `REJECTED` refund moves no money. | `payment.refunded_amount` is incremented only on completion, inside the same transaction. |
| A35 | A refund does not return stock. Physical returns and restocking are separate operations that an administrator records as a stock adjustment, never as a side effect of a refund. | No column links `refund` to `inventory` or `stock_movement`. |
| A36 | Credit notes are out of scope for v1.1. A refund is recorded beside the invoice, and the invoice keeps its issued amounts. | No credit-note table; `invoice` is unchanged apart from its link to the payments it bills. |
| A37 | A refresh token and an account token are stored only as a SHA-256 hash. The raw refresh token exists only in the cookie and in the response that issued it; the raw account token exists only in the email. | `refresh_token.token_hash` and `account_token.token_hash`, both `CHAR(64)`, each with a format check and a unique index. |
| A38 | One sign-in produces one session. Rotation keeps the session, a detected reuse revokes that session only, and the account's other devices keep working. | The `session` entity with its idle and absolute deadlines; `refresh_token.session_id` replacing `family_id`. Decided in v1.2. |
| A39 | Forgot password is in scope for every actor: a customer, an administrator and a Super Admin each recover their own account through an emailed reset link, and a Super Admin may also trigger a reset for an administrator. | `account_token` with the `PASSWORD_RESET` purpose and `requested_by_id`; SMTP becomes a deployment dependency. |
| A40 | One `account_token` entity serves all three purposes, `EMAIL_CHANGE`, `PASSWORD_RESET` and `REACTIVATION`, single use, purpose bound, 15 minutes from issuance for every purpose (`AQ-16`) and stored only as a hash. | `account_token` with `purpose`, `payload` for the pending address, and the five check constraints. |
| A41 | Account status is three states, `ACTIVE`, `SUSPENDED` and `DEACTIVATED`, in a column rather than a boolean. | `account.status` with `ck_account_status`; `is_active` removed from `account`. |
| A42 | An access token is invalidated by a version, not only by its expiry. | `account.token_version`, raised on every credential change, forced sign-out, suspension and deactivation. |
| A43 | Every administrative action is recorded centrally, with the values before and after, success or failure, and never a credential. | `audit_log` with its four indexes and `ck_audit_log_no_secrets`; its two `JSONB` columns are the approved exception to the no-`JSONB` convention. |
| A44 | Per-administrator permissions are `ALLOW` and `DENY` rows over the Admin role baseline. `DENY` overrides the baseline, `ALLOW` adds to it, and neither bypasses a control or an invariant. | `admin_permission` with `uq_admin_permission_account_code` and `ck_admin_permission_not_self_grant`. |
| A45 | A business application is reviewed and the decision is stored on the profile, with a reviewer, a time and a reason. A rejection may be corrected and resubmitted; a rejected upgrade returns the profile to individual. | `customer_profile.approval_status`, `reviewed_by_id`, `reviewed_at`, `rejection_reason`, four check constraints. |
| A46 | There is no backend grace window on a rotated refresh token. An ambiguous refresh is treated as a session expiry, and the frontend serialises refreshes and never reuses a rotated token. | No grace column on `refresh_token`; reuse detection stays strict. |
| A47 | Guest availability is `quantity_on_hand - quantity_reserved`, and a product reads as in stock only above zero. | `ix_inventory_available`, an expression index on the subtraction; no stored available column. |

## 6. Regenerating the PNG

`ERD.png` was rendered from the Mermaid block in this file with Mermaid CLI 10.9.1 (`mmdc`) on headless Chrome, at 4x scale with a white background. To reproduce it:

```bash
# extract the mermaid block from ERD.md into ERD.mmd, then:
npx --yes @mermaid-js/mermaid-cli@10.9.1 -i ERD.mmd -o ERD.png -b white -s 4
```

The version is pinned deliberately. Mermaid CLI 12.x renders the same source with a different default theme and a different entity layout, so the published image would change shape and colour for a one-word type correction; 10.9.1 reproduces the diagram as it has been reviewed. The `-w` width flag is not used: it was removed in 12.x, and the scale flag alone sets the output size here.

Any change to the diagram must be made in the Mermaid block first, then the PNG regenerated, so the two cannot drift apart.

