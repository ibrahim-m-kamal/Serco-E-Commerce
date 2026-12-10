# ToolHub System Architecture: Backend Modules

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `backend-modules.md` |
| Package | System Architecture Design Package v1.3.1 |
| Version | 1.3.1 |
| Status | **Approved** by the project owner on 10 December 2026 |
| Date | 9 December 2026, corrected and approved 10 December 2026 |
| Depends on | `docs/database/database-schema.md`, `docs/database/ERD.md` |
| Scope | Module design and structure. No application code is written in this phase. |

## 1. Purpose

This document divides the Django backend into modules, gives each module one clear responsibility, assigns every one of the 27 database tables to exactly one owner, and states which modules may call which.

The goal is not a perfect domain model. It is a division the team can hold in their heads: when a rule needs to change, there is one obvious file to open, and when two modules disagree, there is a written rule about which one is right.

## 2. Proposed Django project structure

```text
backend/
├── manage.py
├── requirements/
│   ├── base.txt                 # Django, DRF, psycopg, Pillow, django-environ
│   ├── dev.txt                  # test and lint tooling
│   └── prod.txt                 # WSGI server and PDF renderer
├── config/                      # the Django project package
│   ├── settings/
│   │   ├── base.py              # shared settings, reads the environment
│   │   ├── dev.py               # DEBUG on, local database
│   │   └── prod.py              # DEBUG off, secure cookies, allowed hosts
│   ├── urls.py                  # includes each module's urls under /api/v1
│   ├── wsgi.py
│   └── asgi.py
├── common/                      # shared code, no tables, no business rules
│   ├── audit.py                 # dependency-neutral facade delegating lazily to accounts.services.record_audit
│   ├── models.py                # TimestampedModel abstract base (created_at, updated_at)
│   ├── permissions.py           # IsCustomer, IsAdmin, IsSuperAdmin, IsOwner
│   ├── pagination.py            # DefaultPagination, CatalogCursorPagination
│   ├── exceptions.py            # domain exceptions and the DRF exception handler
│   ├── localization.py          # language resolution and the translation fallback mixin
│   └── tests/
└── apps/
    ├── accounts/
    ├── localization/
    ├── products/
    ├── inventory/
    ├── cart/
    ├── orders/
    ├── quotations/
    ├── billing/
    └── store_settings/
```

Each module follows the same internal shape, so a reader who has opened one module can navigate all of them:

```text
apps/<module>/
├── models.py           # tables this module owns
├── managers.py         # custom querysets, when a query is reused
├── selectors.py        # read queries used by views and by other modules
├── services.py         # business rules and transaction boundaries
├── serializers.py      # request and response shapes
├── views.py            # DRF viewsets and API views
├── permissions.py      # module-specific permission classes, when needed
├── urls.py             # routes for this module
├── admin.py            # optional, development only
├── migrations/
└── tests/
    ├── test_services.py
    ├── test_api.py
    └── test_permissions.py
```

**Why this shape.** Django's default layout puts everything in `views.py` and `models.py`, and a project of this size survives that until the first rule that needs a transaction across three tables. Separating `selectors` (reads) from `services` (writes) means the business rules live in one place per use case, the views stay thin, and the tests can call a service function without going through HTTP.

**Why `common/` is not an app.** It holds an abstract base class and a few helpers. It has no tables, no migrations and no business rules, so it is a plain Python package rather than a Django app.

## 3. The request path and the service boundary

Every write follows the same path. Knowing this path is what stops a rule from being implemented twice.

| Layer | Its job | What does not belong there |
| --- | --- | --- |
| View (DRF) | Parse the request, resolve the URL, check permission, call one service or selector, return a response | Business rules, arithmetic on money, direct model writes |
| Serializer | Validate the shape and the types of the input, and shape the output | Reading other tables to make a decision, state transitions |
| Service | Enforce the rule, open the transaction, lock rows, call other modules, write the result | HTTP concerns, response formatting, permission checks |
| Selector | Read queries used by more than one place | Writes |
| Model | Table definition, relationships, small derived properties, `clean()` for single-row rules | Multi-row rules, cross-module calls, transactions |
| Database | Referential integrity, uniqueness, check constraints, row locks | Rules that need to see another row or a previous state |

**The service boundary rule.** A module may import another module's `services` and `selectors`. It may not import another module's `models` to write to them, and it may not import another module's `views` or `serializers`. Foreign keys to another module's table are declared as lazy string references (`'orders.SalesOrder'`), which the ORM resolves at runtime without a Python import. That single convention is what keeps the import graph acyclic while the database graph stays fully connected.

**Why services and not model methods.** A model method can only see its own row and its own transaction. Confirming an order needs the order, its lines, several inventory rows, the settings row and an invoice, all inside one transaction, and it needs to be callable from the API and from the expiry job. That is a service function.

## 4. The modules

### 4.1 `accounts`

**Responsibility.** Everything about who a person is and what they may do: the account, the customer profile, the delivery addresses, the session and the token pair that authenticate a request, the single-use account tokens behind a password reset, an email change and a self-reactivation, the per-administrator permissions, the audit trail, the mailer that delivers the account links, and the permission classes the rest of the API relies on.

**Main features.**
- Public registration, which always creates a `CUSTOMER` account and its profile in one transaction.
- Sign in, refresh and sign out, with the approved hybrid JWT pair: a short-lived access token in memory and a rotated, single-use refresh token in an `HttpOnly` cookie, inside a session that belongs to one device.
- Refresh-token rotation, reuse detection and session revocation, including the revocations a password change, a password reset, an email change, a suspension or a deactivation triggers.
- The customer's session list: read the devices that are signed in, end one, or sign out everywhere.
- Password recovery for every actor: a request that emails a single-use link, and a confirmation that sets the password, revokes every session and raises the token version. A Super Admin may trigger the same reset for an administrator, who never sees or chooses the password.
- Email change: a request that emails a single-use link to the new address, and a confirmation that moves the login identifier, revokes every session and raises the token version.
- Self-reactivation of an account the customer closed, in two calls of one endpoint: a preview that verifies the password and emails a single-use token, and a confirmation that restores the account and issues no session. An account an administrator suspended or closed is never reactivated this way.
- Self-closure of the customer's own account, refused while an order or an invoice is outstanding.
- Administrator status: a Super Admin suspends or reinstates an administrator account, with a refusal on the caller's own account and on the last active Super Admin.
- The mailer: one function that renders and sends an account link, called after the transaction commits, with one retry and a logged failure.
- Business approval: the customer's submission, the administrator's review queue, and the approve or reject decision with a reason, including resubmission after a rejection.
- Per-administrator permissions: the `ALLOW` and `DENY` rows a Super Admin writes over the Admin role baseline, and the resolution the permission classes apply.
- The audit trail: one append-only row for every administrative action, success or failure, with the values before and after and never a credential.
- Profile read and update, with the company fields required for a business account and forbidden for an individual one.
- Address book: create, list, update, delete, set default.
- Administrator account creation, restricted to a Super Admin.
- Customer listing and deactivation for the dashboard.
- The permission classes `IsCustomer`, `IsAdmin`, `IsSuperAdmin` used by every other module.

**Database entities owned.** `account`, `customer_profile`, `address`, `session`, `refresh_token`, `account_token`, `admin_permission`, `audit_log`.

**APIs exposed.** Registration, sign in, refresh, sign out, current account, password change, password reset request and confirmation, email change request and confirmation, self-reactivation, self-closure, session list and revocation, profile, addresses, business application and resubmission, customer list for administrators, customer suspension, deactivation and reactivation, administrator status, the business review queue and its decision, administrator account creation, administrator permission read and write, and the audit trail read. The full list is in `api-architecture.md` sections 9.1 and 9.9.

**Depends on.** `localization`, to validate and read the preferred language code.

**Must not own.** Prices, orders, stock, invoices, permissions for another module's resources, or the decision to make an account an administrator through any public path.

**Business rules.**
1. Public registration creates a `CUSTOMER` account only. The registration serializer has no writable `role`, `is_staff` or `is_superuser` field, and the service sets `role` and `is_staff` explicitly.
2. An `ADMIN` account has no `customer_profile`. A `CUSTOMER` account has exactly one, created in the same transaction as the account.
3. `is_staff` is true exactly when `role` is `ADMIN`; `is_superuser` can only be true on a staff account. Both are database check constraints and both are respected by the service.
4. A `BUSINESS` profile requires company name, tax registration number, commercial register number, contact person name and at least one of contact phone or contact email. An `INDIVIDUAL` profile carries none of them.
5. Accounts are never deleted. `account.status` holds one of three states: `ACTIVE`, `SUSPENDED` and `DEACTIVATED`. Only an `ACTIVE` account may sign in or reach a protected endpoint, and the history of an inactive account stays readable to administrators.
6. Sign in opens a session: one session per device, an idle window of one day, an absolute window of seven days from sign-in, and one refresh token inside it. The access token carries the account id and the current `token_version`.
7. A refresh token is single use. The refresh transaction marks the presented row `ROTATED`, links it to its successor, moves `last_used_at` and `idle_expires_at` forward and leaves `absolute_expires_at` alone, so a captured token is usable at most once and a busy device still ends seven days after it signed in.
8. A refresh token presented after it was revoked, while its session is still live, is a reuse. That session is revoked with `REUSE_DETECTED` and the request is refused, which signs out the legitimate holder of that device too. The account's other sessions keep working. That is the intended behaviour, because the token was replayed.
9. A password change, a password reset, an email change, a forced sign-out, a suspension and a deactivation each revoke every live session of the account with their own reason and raise `account.token_version`, which invalidates every access token already issued.
10. A password reset and an email change are driven by one `account_token` row: single use, purpose bound, valid for 15 minutes from issuance, the same lifetime for every purpose (`AQ-16`), stored only as a hash, and consumed by a conditional update inside the transaction that performs the change. An email change takes the new address from the token row, never from the request body.
11. The raw refresh token and the raw account token are never stored, logged or returned in a response body. Only their SHA-256 hashes reach the database.
12. A business application is reviewed. `customer_profile.approval_status` starts at `PENDING_REVIEW`, becomes `APPROVED` or `REJECTED` with a reviewer, a time and a reason, and returns to `PENDING_REVIEW` when a rejected customer resubmits. A rejected registration stays a business profile; a rejected upgrade returns the profile to `INDIVIDUAL` with the company fields cleared.
13. Only a Super Admin writes `admin_permission` rows. The effective permission set is the Admin baseline minus every `DENY` plus every `ALLOW`, and no row can bypass a control or an invariant.
14. Every administrative action in this module writes an `audit_log` row in the same transaction, and a refused one writes a `FAILURE` row after its transaction rolls back. The action codes, the target types and the outcomes are the approved catalogue in `docs/api/api-authentication-authorization.md` section 8, which is the one place they are listed.
15. Self-reactivation runs in two calls on one endpoint. The first verifies the password, refuses a `SUSPENDED` account or one an administrator closed with `403 REACTIVATION_NOT_PERMITTED`, writes a `REACTIVATION` purpose `account_token` and emails it, and changes no state. The second consumes the token, sets `ACTIVE`, raises `token_version` and issues no session: the customer signs in afterwards like anyone else. A missing, expired, consumed or wrong-purpose token is `400 TOKEN_INVALID`, and a failed attempt changes nothing.
16. Self-closure requires the current password. It is refused with `409 OBLIGATIONS_PENDING`, naming the document, while a `PENDING_REVIEW` order or an unpaid invoice exists, and it never cancels an order on its own. On success the account is `DEACTIVATED`, every session is revoked with `ACCOUNT_DEACTIVATED`, `token_version` is raised and the closure is audited.
17. An administrator's status is changed by a Super Admin only. The caller may not target their own account (`409 SELF_TARGET_FORBIDDEN`) and the last active Super Admin may not be suspended (`409 LAST_SUPER_ADMIN`). Suspension revokes every session of the target with `ADMIN_REVOKED` and raises its `token_version`; reinstatement restores the account and its permission rows, never its sessions. A customer's status is changed by an Admin holding `customers.deactivate`, but reactivation is Super Admin only and only from `SUSPENDED`.

### 4.2 `localization`

**Responsibility.** The set of supported languages and every translated string in the catalog, plus the fallback rule that makes the API return one language consistently.

**Main features.**
- The language list, with exactly one default language.
- Read and write access to `category_translation` and `product_translation` rows.
- The fallback resolver used by every serializer that returns translated text.
- Language resolution for a request: the requested language, then the configured default, then any available row.

**Database entities owned.** `language`, `category_translation`, `product_translation`.

**APIs exposed.** A public language list. Translations are written through the catalog endpoints, as a nested field on a product or category, not through a separate public endpoint.

**Depends on.** Nothing in code, which is what makes it the foundation module. Its translation tables do carry foreign keys to `category` and `product`, declared as lazy references, so the data points at the catalog while the calls run from the catalog into this module. `ERD-architecture-mapping.md` section 6 explains why that is not a cycle.

**Must not own.** Which language a customer prefers (that value lives on `customer_profile`), or the interface strings of the React application, which are frontend assets.

**Business rules.**
1. Exactly one language is the default, enforced by a partial unique index.
2. One translation row per object per language, enforced by a unique constraint.
3. A missing translation falls back to the configured default language, then to any available row. The fallback is implemented once, in `common/localization.py`, so every endpoint behaves the same way.
4. Every active product has a translation in the default language. The catalog service refuses to activate a product without one.
5. Enumeration values (statuses, movement types, payment methods) are stored as language-neutral codes and translated in the frontend. They are not translation rows.

**Why translations are owned here rather than by `products`.** Two reasons. `language` is referenced by `customer_profile`, so keeping it in `products` would make `accounts` depend on the catalog, which is the wrong direction. And the fallback rule has to be identical for products and categories, so it belongs in one module rather than being copied.

### 4.3 `products`

**Responsibility.** The catalog: categories, products, their bilingual text, their images, and whether they are active.

**Main features.**
- Category list and management.
- Product list with filtering, search and pagination, in two shapes: public and customer.
- Product detail by SKU.
- Product and category creation and update, including nested translations.
- Product image upload, ordering and primary image selection.
- Activation and deactivation.
- Opening the stock position for a new product.

**Database entities owned.** `category`, `product`, `product_image`.

**APIs exposed.** Public category and product reads; administrator writes for categories, products and images.

**Depends on.** `localization` for translations, `inventory` for the stock position that every product must have.

**Must not own.** Stock quantities or stock changes, prices of past documents, cart contents, or the decision to show a price to a guest (that is a serializer choice made with the permission model).

**Business rules.**
1. SKU is unique and is a string, because HAZET article numbers contain `/` and `-`. The internal primary key is a separate identifier.
2. A product belongs to exactly one category, and categories are flat.
3. A product is deactivated, never deleted, once it carries history. `ON DELETE RESTRICT` from the document lines makes deletion impossible anyway.
4. Creating a product opens its inventory row in the same transaction. A product without a stock position is not a valid state.
5. A product cannot be activated without a default-language translation.
6. At most one image per product is primary; secondary images are ordered by `display_order`.
7. `product.price` excludes VAT. The catalog never applies tax; documents do.
8. The public product serializer omits price, currency and every stock quantity. It sends one stock field to a guest: `availability`, `IN_STOCK` or `OUT_OF_STOCK`, derived from the quantity on hand without disclosing it. That is the field the approved contract requires (`API-031`, `RB-11`), and it lets a guest see whether a product can be bought without revealing how many are left. A customer serializer adds `price`, `currency` and `available_quantity`.

### 4.4 `inventory`

**Responsibility.** The stock position of every product and the ledger of every change to it. This module is the only writer of `inventory.quantity_on_hand`, `inventory.quantity_reserved` and `stock_movement`.

**Main features.**
- Open the stock position for a new product.
- Reserve stock for an order at placement.
- Commit stock at confirmation: consume the reservation and deduct the on-hand quantity.
- Release a reservation without a sale: cancellation, rejection or expiry.
- Restore stock when a confirmed order is cancelled.
- Manual adjustment by an administrator, with a reason.
- The stock ledger, queryable by product, by order and by movement type.
- Low-stock listing, ordered by available quantity.

**Database entities owned.** `inventory`, `stock_movement`.

**APIs exposed.** Administrator stock listing, single product stock, manual adjustment, movement history.

**Depends on.** `products` only as a data reference through the foreign key. It imports no `products` code.

**Must not own.** The decision to confirm an order, the price of anything, or the creation of the order that caused a movement. Inventory reacts to a caller that has already decided.

**Business rules.**
1. Available quantity is `quantity_on_hand - quantity_reserved`. It is computed, never stored, so it cannot drift.
2. Neither figure can be negative, and `quantity_reserved` can never exceed `quantity_on_hand`. Three check constraints enforce this.
3. Every change writes a `stock_movement` row in the same transaction as the figure change. A figure that changed without a ledger row is a bug, not a shortcut.
4. Each order can produce at most one movement of each kind per product. Four partial unique indexes on `(sales_order_id, product_id)` filtered by `movement_type` make a second reservation, release, deduction or restoration fail at the database.
5. Rows are locked with `SELECT ... FOR UPDATE` in a fixed order (`product_id` ascending) so two transactions touching the same products cannot deadlock.
6. A reservation is not a deduction. `quantity_on_hand` never falls when an order is placed.
7. A manual adjustment requires a stated reason and the administrator who performed it.

### 4.5 `cart`

**Responsibility.** The server-side cart of a registered customer: which products, in which quantities, and nothing financial.

**Main features.**
- Read the current cart with product information and current prices for display.
- Add an item, or raise the quantity if the product is already in the cart.
- Change a quantity.
- Remove an item.
- Clear the cart, which checkout does after a successful order.

**Database entities owned.** `cart`, `cart_item`.

**APIs exposed.** Cart read, cart item create, update and delete.

**Depends on.** `accounts` for the customer profile that owns the cart, `products` for the active product a line refers to.

**Must not own.** Prices as stored values, totals, stock, or checkout. A cart holds quantities; it never holds an amount that could be mistaken for a price. It also does not reserve stock: a cart is a wish list, an order is a claim.

**Business rules.**
1. One cart per customer, enforced by a unique constraint, created with the profile.
2. One line per product per cart, enforced by a unique constraint on `(cart_id, product_id)`.
3. Quantity is a positive integer. The service refuses zero and negative quantities rather than deleting silently.
4. Only active products can be added.
5. Adding a quantity that exceeds availability is not refused at cart time. Availability is checked at checkout, where the authoritative figures are locked. Refusing early would give a false sense of safety and would still need the checkout check.
6. The cart belongs to the customer, not to a session, so it survives sign out and is shared across devices.

### 4.6 `orders`

**Responsibility.** The order as a document and its lifecycle: checkout, order creation, the administrator's review, confirmation, rejection, delivery and cancellation. This is the orchestrating module for the two most important use cases in the system.

**Main features.**
- Place an order from the cart: validate, price, snapshot, reserve stock, clear the cart.
- Place an order from a converted quotation.
- List and read orders, scoped to the customer or to all orders for an administrator.
- Confirm an order: deduct stock once, issue the invoice.
- Reject an order: release the reservation.
- Cancel an order from `PENDING_REVIEW` (customer or administrator) or from `CONFIRMED` (administrator only).
- Mark an order delivered.
- Expire lapsed reservations from a scheduled command.

**Database entities owned.** `sales_order`, `sales_order_item`.

**APIs exposed.** Order create, list, detail, confirm, reject, cancel, deliver, and the payment sub-resource reads and writes that billing serves.

**Depends on.** `accounts` (customer and address), `products` (current price and both product names at snapshot time), `inventory` (reserve, commit, release, restore), `cart` (the lines being checked out), `store_settings` (VAT rate, shipping fee, reservation window), `billing` (invoice issuance, voiding and refund inside the same transaction). It does not import `quotations`: during conversion the quotation arrives as an argument, and the order's link to it is a lazy foreign key.

**Must not own.** Stock arithmetic (inventory owns it), invoice amounts (billing owns them), payment status transitions (billing owns them), or the price of a product (products owns it).

**Business rules.**
1. Creating an order does not deduct stock. It reserves stock, which raises `quantity_reserved` and leaves `quantity_on_hand` alone.
2. Every financial value on the order is computed on the server from locked, freshly read data. The client's totals are ignored.
3. Each line snapshots SKU, both product names, the unit price, the line subtotal, the line VAT amount and the line total. Later catalog changes cannot reach it.
4. The order snapshots the VAT rate, the shipping fee, the currency and the delivery address. It stores no reference to the address row.
5. An order starts at `PENDING_REVIEW` with payment status `UNPAID`.
6. Order status has five values and one direction: `PENDING_REVIEW` to `CONFIRMED` to `DELIVERED`, `PENDING_REVIEW` to `CANCELLED` or `REJECTED`, and `CONFIRMED` to `CANCELLED`. Any other transition is refused by the service.
7. Confirmation deducts stock exactly once, consumes the reservation, sets `stock_committed_at` and issues the invoice, all in one transaction.
8. A lapsed reservation cannot be confirmed: the expiry job owns that order at that point.
9. Cancelling a confirmed order restores stock once, refunds a completed payment and voids the invoice, in one transaction.
10. A delivered order cannot be cancelled. Cancelling a delivered order is a return, which v1.0 does not model.
11. Order status and payment status move independently. A refund changes payment status without moving the order; a cancellation of an unpaid order changes order status without inventing a payment.

### 4.7 `quotations`

**Responsibility.** The request for quotation: the customer's request, the administrator's quoted response, the validity window, and the one-way conversion into an order.

**Main features.**
- Create an RFQ with products, requested quantities and a customer note.
- List and read RFQs, scoped to the customer or to all for an administrator.
- Respond with quoted unit prices, a validity date and an administrator note.
- Convert a quoted RFQ into an order at the quoted prices.
- Withdraw an RFQ (customer) or reject one (administrator).
- Expire quotations whose validity date has passed.

**Database entities owned.** `quotation`, `quotation_item`.

**APIs exposed.** RFQ create, list, detail, respond, convert, cancel and reject.

**Depends on.** `accounts` (the customer who asked), `products` (the products and their names at request and quote time), `store_settings` (the VAT rate to quote with), `orders` (the conversion, which creates the order).

**Must not own.** Inventory in any form. There is no stock read and no stock write anywhere in this module, and the quotation tables have no path to `inventory`. It also does not own the order it creates: after conversion the order belongs to `orders` and follows the normal path.

**Business rules.**
1. An RFQ never touches stock. Requesting, quoting, expiring and converting all leave stock untouched; only the order that conversion creates reserves stock, and that is the `orders` module doing its normal job.
2. An RFQ has one or more lines, each with a requested quantity and, after quoting, a quoted unit price.
3. Quoting writes the quoted prices, the VAT rate, the totals, the validity date and the responding administrator, and moves the RFQ to `QUOTED`, in one transaction.
4. Statuses run `SUBMITTED`, `UNDER_REVIEW`, `QUOTED`, `CONVERTED`, `REJECTED`, `EXPIRED`, `CANCELLED`.
5. Conversion is the acceptance. There is no accepted-but-not-ordered state.
6. A quotation converts at most once. The unique index on `sales_order.quotation_id` makes a second conversion fail at the database even if two requests arrive together.
7. A quotation whose validity date has passed cannot be converted; it moves to `EXPIRED` and the customer requests a new one.
8. The converted order carries the quotation's VAT rate and the current fixed shipping fee, and then waits for an administrator like any other order.

### 4.8 `billing`

**Responsibility.** The money documents after the order is confirmed: the invoice, its lines, the simulated payments recorded against the order, and the refunds recorded against those payments.

**Main features.**
- Issue one invoice for a confirmed order, inside the confirmation transaction.
- Read invoices and invoice detail, scoped to the customer or to all for an administrator.
- Render an invoice as a PDF for printing or download, after the transaction commits.
- Record a simulated payment attempt and roll the order's payment status up.
- Record a refund against a completed payment: full or partial, several against one payment, with the cumulative total never above the amount paid.
- Void an invoice and refund the remaining balance of each completed payment when a confirmed order is cancelled.

**Database entities owned.** `invoice`, `invoice_item`, `payment`, `refund`.

**APIs exposed.** Invoice list, invoice detail, invoice PDF, payment list and payment creation for an order, refund list for a payment, refund creation, and refund processing for an administrator.

**Depends on.** `store_settings` for the seller details, the currency and the VAT rate used at issue time. It receives the order object as an argument rather than importing `orders` code, and its foreign key to the order is a lazy string reference.

**Must not own.** The order status, the decision to confirm or cancel, stock, or the catalog price. Billing reads the order it is given and writes the documents that follow from it.

**Business rules.**
1. One invoice per order, enforced by a unique constraint on `sales_order_id`.
2. The invoice is issued in the same transaction as the confirmation. A confirmed order without an invoice is not a valid state.
3. The invoice copies every amount it prints, the billed party's details and the four seller details. It never reads current settings or the catalog.
4. An issued invoice is never edited. Voiding sets `status = 'VOID'` and leaves every amount untouched.
5. Invoice numbers are unique and sequential per year, generated inside the writing transaction.
6. A payment is a row with a method, an amount, a status and a simulated reference. No card number, expiry, CVV or gateway token is stored anywhere.
7. Payment status on the order is a rollup maintained by the same service call that records the payment or the refund.
8. A refund only follows a completed payment. A pending or failed payment has nothing to refund and the service refuses it.
9. Several partial refunds may follow one payment. The sum of the completed refunds never exceeds the amount paid: the service reads the remaining balance under a row lock, and `ck_payment_refunded_amount_range` refuses any total above the paid amount.
10. Only a completed refund moves money. A pending, failed or rejected refund leaves `payment.refunded_amount` untouched.
11. A refund request carries an idempotency key. A repeat with the same key returns the original refund instead of creating a second one, which `uq_refund_idempotency` enforces.
12. A refund never edits the invoice. It is a new `refund` row plus an increment on the payment, and the invoice keeps the amounts it was issued with. Credit notes are out of scope.
13. A refund does not restock. Restocking is an `ADMIN_ADJUSTMENT` stock movement recorded by `inventory` with its own reason.
14. The PDF is rendered after the transaction commits, never inside it, because rendering is slow and the invoice rows are already immutable.

### 4.9 `store_settings`

**Responsibility.** The single settings row that every new document reads: VAT rate, shipping fee, currency, default language, reservation window, and the seller details printed on invoices.

**Main features.**
- Read the current settings, for administrators and for the modules that need a value at document creation.
- Update the settings, with validation on the rate range and the fee.
- Provide the one row the first migration seeds.

**Database entities owned.** `store_setting`.

**APIs exposed.** Administrator settings read and update.

**Depends on.** `localization`, for the default language code.

**Must not own.** The values already copied onto a document. Changing the VAT rate here must not, and cannot, alter an existing order or invoice.

**Business rules.**
1. Exactly one settings row exists. It is seeded by the first migration with the VAT rate `0.1400`, currency `EGP` and a reservation window of 48 hours.
2. The VAT rate is a fraction between 0 and 1, never a percentage, so an amount is `line_subtotal * vat_rate` with no division by 100 anywhere in the system.
3. Settings are read once per document creation and copied onto the document. No document reads settings again after it is issued.
4. Shipping is a fixed amount or zero. There is no address-based or distance-based calculation anywhere in the system.
5. The default language must exist in the language table.

**Naming note.** The project owner named this module `store_settings` on 9 December 2026. The module name, the Django app and its app label are all `store_settings`, and the table name, `store_setting`, is unchanged. Version 1.0 of this document called the app `store_settings` to avoid confusion with Django's own settings module; the owner chose `store_settings` instead, which avoids the same confusion and matches the table it owns. Nothing else about the module changes.

**The interface other modules use.** `store_settings` exposes one read service, `current()`, returning an immutable settings object with the VAT rate, shipping fee, currency, default language code, reservation window and seller details, and one write service, `update_settings(data)`, which validates and saves. No other module imports the model, queries the table, or reads Django settings for a commercial value. That is what "the module owns global configuration" means in practice: one row, one owner, one way in.

## 5. Entity ownership

Every table has exactly one owning module. This table is the summary; `ERD-architecture-mapping.md` gives the reasoning for each one and the cross-module interactions.

| # | Table | Owning module |
| --- | --- | --- |
| 1 | `account` | `accounts` |
| 2 | `customer_profile` | `accounts` |
| 3 | `address` | `accounts` |
| 4 | `language` | `localization` |
| 5 | `category` | `products` |
| 6 | `category_translation` | `localization` |
| 7 | `product` | `products` |
| 8 | `product_translation` | `localization` |
| 9 | `product_image` | `products` |
| 10 | `inventory` | `inventory` |
| 11 | `stock_movement` | `inventory` |
| 12 | `cart` | `cart` |
| 13 | `cart_item` | `cart` |
| 14 | `sales_order` | `orders` |
| 15 | `sales_order_item` | `orders` |
| 16 | `invoice` | `billing` |
| 17 | `invoice_item` | `billing` |
| 18 | `payment` | `billing` |
| 19 | `quotation` | `quotations` |
| 20 | `quotation_item` | `quotations` |
| 21 | `store_setting` | `store_settings` |
| 22 | `refresh_token` | `accounts` |
| 23 | `refund` | `billing` |
| 24 | `session` | `accounts` |
| 25 | `audit_log` | `accounts` |
| 26 | `admin_permission` | `accounts` |
| 27 | `account_token` | `accounts` |

## 6. Inter-module dependencies

Every allowed dependency, why it exists, and what crosses the boundary.

| From | To | Why | What crosses |
| --- | --- | --- | --- |
| `accounts` | `localization` | Validate and read the customer's preferred language | A language code and its display name |
| `store_settings` | `localization` | The default language must exist | A language code |
| `products` | `localization` | Write and read translated catalog text | Translation rows, through the localization service |
| `products` | `inventory` | Open the stock position for a new product | A product reference |
| `cart` | `accounts` | A cart belongs to a customer profile | A profile reference |
| `cart` | `products` | Only active products can be added, and the cart shows current prices | A product reference and current price, for display only |
| `quotations` | `accounts` | An RFQ belongs to a customer | A profile reference |
| `quotations` | `products` | The products requested, and their names at request and quote time | Product references and name snapshots |
| `quotations` | `store_settings` | The VAT rate to quote with | A rate value |
| `quotations` | `orders` | Conversion creates the order at the quoted prices | The quotation object and its lines, as an argument |
| `orders` | `accounts` | The customer and the delivery address being copied onto the order | A profile and an address, read through a selector |
| `orders` | `products` | Current price and both product names at snapshot time | A product reference, a price and two names |
| `orders` | `inventory` | Reserve at placement, commit at confirmation, release on rejection or expiry, restore on cancellation | Order lines and quantities |
| `orders` | `cart` | The lines being checked out, and clearing them afterwards | Cart lines |
| `orders` | `store_settings` | VAT rate, shipping fee and reservation window for a new order | Three values |
| `orders` | `billing` | Issue the invoice inside the confirmation transaction, void it on cancellation, and refund the remaining balance of each completed payment | The order object, and one payment reference per refund |
| `billing` | `orders` | The invoice's foreign key to its order | A lazy string reference only, no code import |

Seventeen dependencies, one of which is a model reference rather than a code import. `accounts` has no dependency on `products`: a refresh token needs an account, not a catalog, and the previous version of this table listed a dependency that the approved module set removes. The dependency graph in `system-diagrams.md` (Diagram 4) draws exactly these.

**Approved cross-app wiring rules (without introducing circular top-level imports or Django signals):**
- **Registration → Cart (`accounts.register_customer`):** `accounts.register_customer` creates the `account`, `customer_profile`, and initial `cart` inside one `transaction.atomic()` block by invoking `cart.services.ensure_cart(profile)` via a **function-local synchronous import**. Any failure rolls back the entire registration. No Django signal is used.
- **Universal Audit Facade (`common.audit.record_audit`):** `AuditLog` remains owned solely by `accounts`. All nine apps invoke `common.audit.record_audit(...)`, a dependency-neutral facade that delegates lazily to `accounts.services.record_audit(...)`. `SUCCESS` audit rows write inside the caller's transaction; `FAILURE` audit rows that must survive rollback write in an independent transaction after rollback. No new audit app and no Django signals are introduced.

## 7. Avoiding circular dependencies

Five rules keep the graph acyclic. They are cheap to follow and expensive to undo.

1. **One direction per pair.** If module A calls module B, module B does not call A. When two modules seem to need each other, one of them is holding a responsibility that belongs to the other.
2. **Pass data, do not reach for it.** A module that needs something from a module above it receives it as an argument. `billing.issue_invoice(order)` is the model case: billing never queries the order table on its own initiative during confirmation.
3. **Lazy string foreign keys.** A foreign key to another module's table is declared as `'app.Model'`, never as an import. The ORM resolves it, the migration works, and no import edge is created.
4. **The orchestrator is the module that owns the aggregate.** Checkout and confirmation belong to `orders` because the order is the aggregate being changed. The modules it calls do their own part and return, without calling back into `orders`.
5. **No shared mutable state between modules.** There is no global service locator, no event bus and no signal that mutates another module's data. If a change must reach a second module, the orchestrating service calls it explicitly, inside the same transaction, where a reader can see it.

**What would break the rule, and what to do instead.** If `inventory` needed to know about orders to compute something, the computation belongs in `orders` using inventory's figures. If `billing` needed to change an order's status, the change belongs in `orders`, and billing reports the outcome back to the caller. Both are signs to move code, not to add an import.

## 8. Service function catalogue

The functions below are the public surface of each module. A view calls one of them, and a module calls another module's function only from this list.

| Module | Function | Transaction | Calls |
| --- | --- | --- | --- |
| `accounts` | `register_customer` | atomic | creates account, profile, and initial cart (via function-local `cart.services.ensure_cart(profile)` inside the same tx) |
| `accounts` | `sign_in` | atomic | verifies the password, opens a session and its first refresh token, issues the pair |
| `accounts` | `rotate_refresh_token` | atomic | hashes, looks up, checks the session and its two deadlines, detects reuse, revokes a session, issues the successor |
| `accounts` | `revoke_session` | atomic | one device: logout or the customer's session list |
| `accounts` | `revoke_all_sessions` | atomic | password change, password reset, email change, suspension, deactivation, forced sign-out; raises the token version |
| `accounts` | `request_password_reset` | atomic | writes an `account_token`, invalidates the account's earlier live reset token, queues the email for after the commit |
| `accounts` | `confirm_password_reset` | atomic | consumes the token conditionally, sets the password, revokes every session, raises the token version |
| `accounts` | `request_email_change` | atomic | writes an `account_token` with the pending address in `payload`, queues the email to the new address for after the commit |
| `accounts` | `confirm_email_change` | atomic | consumes the token, moves the address from `payload`, revokes every session, raises the token version |
| `accounts` | `change_password` | atomic | requires the current password, revokes every session, raises the token version |
| `accounts` | `submit_business_application` | atomic | sets `PENDING_REVIEW`, or returns a rejected application to it |
| `accounts` | `review_business_application` | atomic | approve or reject with a reason; a rejected upgrade returns the profile to individual |
| `accounts` | `set_account_status` | atomic | suspends, reactivates or deactivates a customer; reactivation is Super Admin only and only from `SUSPENDED`; revokes sessions and raises the token version |
| `accounts` | `set_admin_status` | atomic | Super Admin only; suspends or reinstates an administrator, refuses the caller and the last active Super Admin, revokes sessions with `ADMIN_REVOKED` |
| `accounts` | `request_reactivation` | atomic | verifies the password, refuses a suspended or administratively closed account, writes a `REACTIVATION` token and emails it; changes no state |
| `accounts` | `confirm_reactivation` | atomic | consumes the `REACTIVATION` token, sets `ACTIVE`, raises the token version, issues no session, audits the change |
| `accounts` | `close_account` | atomic | requires the current password, refuses while an order or an invoice is outstanding, deactivates, revokes every session, raises the token version |
| `accounts` | `send_account_link` | after commit | renders and sends one account link through the mailer, with one retry and a logged failure |
| `accounts` | `set_admin_permission` | atomic | Super Admin only; writes the row and its audit entry |
| `accounts` | `effective_permissions` | read only | baseline minus `DENY` plus `ALLOW` |
| `accounts` | `record_audit` | caller's transaction (`SUCCESS`) / post-rollback independent tx (`FAILURE`) | appends one `audit_log` row; invoked across all nine apps via `common.audit.record_audit(...)` |
| `accounts` | `create_admin_account` | atomic | superuser only |
| `accounts` | `update_profile` | atomic | validates company fields by customer type |
| `localization` | `upsert_translations` | caller's transaction | writes translation rows |
| `localization` | `resolve_translation` | read only | applies the fallback chain |
| `products` | `create_product` | atomic | opens the stock position |
| `products` | `update_product` | atomic | updates catalog fields and translations |
| `products` | `set_product_active` | atomic | refuses activation without a default translation |
| `inventory` | `open_stock_position` | caller's transaction | creates the inventory row |
| `inventory` | `reserve` | caller's transaction | locks rows, raises reserved, writes movements |
| `inventory` | `commit` | caller's transaction | locks rows, lowers on hand and reserved, writes movements |
| `inventory` | `release` | caller's transaction | locks rows, lowers reserved, writes movements |
| `inventory` | `restore` | caller's transaction | locks rows, raises on hand, writes movements |
| `inventory` | `adjust` | atomic | manual adjustment with a reason |
| `cart` | `add_item`, `update_item`, `remove_item` | atomic | validates the product and the quantity |
| `cart` | `clear` | caller's transaction | deletes the lines after checkout |
| `cart` | `merge_guest_cart` | atomic | merges the browser-side cart into the stored cart, re-priced and capped at available stock |
| `orders` | `place_order` | atomic | reserves, snapshots, clears the cart |
| `orders` | `place_order_from_quotation` | caller's transaction | reserves, snapshots at quoted prices |
| `orders` | `confirm_order` | atomic | commits stock, sets status, issues the invoice |
| `orders` | `reject_order` | atomic | releases the reservation |
| `orders` | `cancel_order` | atomic | releases or restores, refunds, voids the invoice |
| `orders` | `mark_delivered` | atomic | refuses any status but `CONFIRMED` |
| `orders` | `expire_reservations` | one transaction per order | releases and cancels lapsed orders |
| `quotations` | `create_rfq` | atomic | writes the request and its lines |
| `quotations` | `respond` | atomic | writes quoted prices, totals and validity |
| `quotations` | `convert` | atomic | calls `orders.place_order_from_quotation` |
| `quotations` | `cancel`, `reject` | atomic | refuses illegal states |
| `quotations` | `expire_lapsed` | one transaction per quotation | moves past-validity quotations to `EXPIRED` |
| `billing` | `issue_invoice` | caller's transaction | writes the invoice and its lines |
| `billing` | `record_payment` | atomic | writes the payment and rolls up payment status |
| `billing` | `void_invoice` | caller's transaction | sets `VOID`, amounts untouched |
| `billing` | `request_refund` | atomic | locks the payment, checks the remaining balance and the idempotency key, writes a `PENDING` refund |
| `billing` | `process_refund` | atomic | completes, fails or rejects the refund and moves the payment status |
| `billing` | `refund_remaining` | caller's transaction | refunds the remaining balance of one completed payment during cancellation |
| `store_settings` | `current` | read only | returns the settings row |
| `store_settings` | `update_settings` | atomic | validates and saves |

Two rows say "after commit" on purpose. A mail send is a network call to a provider, and the package's own rule is that nothing slow happens inside a transaction (section 10 of `architecture-overview.md`, AD-14). The service writes its rows, registers the send with `transaction.on_commit`, and returns; a provider failure is logged at error level and does not roll back the token. The API still answers `202`, as the approved contract specifies, so a failed send is invisible to the caller: the remedy is to request the link again, which invalidates the previous token for that purpose.

Several functions say "caller's transaction" on purpose. `inventory.reserve`, `commit`, `release` and `restore`, `billing.issue_invoice`, `void_invoice` and `refund_remaining`, and `orders.place_order_from_quotation` must run inside the transaction opened by the orchestrating service. They must not open their own, because a nested commit would let a half-finished checkout become visible.

## 9. Why there are nine modules, and how they depend on each other

The requirements baseline confirms seven modules: `accounts`, `products`, `inventory`, `cart`, `orders`, `quotations`, `billing`. The approved database design labels its tables with nine module names, adding `localization` and `store_settings`. The project owner confirmed the nine on 9 December 2026, and named the ninth `store_settings` rather than `configuration` (O2 in `architecture-overview.md`, AD-06). The nine are `accounts`, `localization`, `products`, `inventory`, `cart`, `orders`, `quotations`, `billing`, `store_settings`.

**`localization`.** `language` is referenced by `customer_profile`, `category_translation`, `product_translation` and `store_setting`. It has to live somewhere. Inside `products`, it would make `accounts` depend on the catalog, which inverts the dependency graph. Inside `accounts`, it would make the catalog depend on accounts for its own text. A small module with no dependencies of its own is the cheapest correct answer, and the fallback rule then has one home instead of two. The confirmed dependency direction is `accounts` to `localization`, and nothing in the other direction: a preferred language is a code the accounts module validates against the language table, and `localization` knows nothing about accounts.

**`store_settings`.** `store_setting` is read by `orders`, `quotations` and `billing` when they create a document. Putting it inside any one of them makes the other two depend on that module for a value none of them owns, and makes the settings screen live inside, say, the billing app. A one-table module with no business logic of its own removes both problems, and the owner confirmed it owns global configuration: the other modules consume it through `current()` and never read the table or Django settings for a commercial value.

**The cost.** Two more apps in the project tree, two more `apps.py` files, and a slightly longer import list. **The alternative** that version 1.0 offered, putting `language` and the two translation tables inside `products` and `store_setting` inside `billing`, would also work, but it makes `accounts` import the catalog and makes `orders` and `quotations` import billing for a rate. The owner chose the nine, so the alternative is recorded and not pursued.

No other module exists. Everything the confirmed scope needs fits the nine, including the two additions v1.1 brings: `refresh_token` inside `accounts`, because a credential is an accounts concern, and `refund` inside `billing`, because it is a money operation against a payment.

There is no `notifications` module either. The only messages the system sends are account links, all of them sent by account flows, so the mailer is a module-level helper in `accounts` (`accounts/mail.py`) rather than a tenth app. A separate module would add a dependency edge from `accounts` to it for one function, and would suggest a notification capability the scope does not have. If a later phase adds order or invoice mail, that is the point at which an adapter module earns its place, and it is recorded as a new decision rather than grown quietly inside `accounts` (AD-36).

## 10. Recommendations for the implementation phase

1. **Start with `accounts`, `localization` and `store_settings`.** They are the foundation, the custom user model ships in the first migration, and the settings row is seeded there.
2. **Build `products` and `inventory` together.** The stock position is created with the product, so the two are tested as a pair.
3. **Write the checkout and confirmation transactions first, with tests, before any screen.** They carry the hardest rules, and a screen built on top of a wrong transaction hides the problem.
4. **Keep every serializer's field list explicit.** No `fields = '__all__'` anywhere, especially on accounts and products.
5. **Assert the query count in list endpoints.** `assertNumQueries` on the catalog and order lists is the cheapest defence against the N+1 pattern.
6. **Write the permission tests with the endpoints.** For every customer-owned document, a test that a second customer gets 404, and for every administrative endpoint, a test that a customer gets 403.
7. **Keep the expiry job small and idempotent.** One transaction per order, a bounded batch, and a re-check of the status inside the lock.
8. **Build the refresh service before the first authenticated endpoint.** Rotation, reuse detection and session revocation are the parts that are expensive to retrofit, and their tests are the ones a reviewer will ask to see.
9. **Write the refund service against the payment lock, not against a read.** Two partial refunds that each read the balance without a lock will both succeed and both be wrong.
10. **Send every account link after the commit, and test the failure path.** A test that a provider exception leaves the token row in place and answers `202` is cheaper than discovering the coupling in production.
11. **Test the three status columns separately.** A test that asserts `sales_order.payment_status`, `payment.status` and `refund.status` after a partial refund, a final refund and a failed refund catches the conflation the design forbids.

**Package status: Approved by the project owner on 10 December 2026.**
