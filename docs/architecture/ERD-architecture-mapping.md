# ToolHub System Architecture: Database to Module Mapping

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `ERD-architecture-mapping.md` |
| Package | System Architecture Design Package v1.3.1 |
| Version | 1.3.1 |
| Status | **Approved** by the project owner on 10 December 2026 |
| Date | 9 December 2026, corrected and approved 10 December 2026 |
| Source | `docs/database/ERD.md`, `docs/database/database-schema.md`, `docs/database/data-dictionary.md` (revision 8, 27 tables, 45 foreign keys) |
| Rule | The database design is unchanged by this document. |

## 1. Purpose

This document maps every table in the approved database design to the backend module that owns it, explains why that module is the right owner, names the other modules that touch it, and records the cross-module concerns that follow.

It is a mapping, not a redesign. No table, column, key, constraint or relationship is changed, added or removed. Where the mapping disagrees with a label in the database package, the disagreement is written down in section 8 rather than resolved silently.

## 2. How ownership was decided

Four questions, asked in this order. The first one that gives a clear answer decides.

1. **Which module makes the decisions that change this table?** The module whose business rules write the row owns it. `inventory` owns `stock_movement` because inventory decides when a movement exists, not because the rows are about stock.
2. **Which module would break if the table's rules changed?** The module that has to be re-tested when the rule changes is the owner. `sales_order` belongs to `orders` because every order transition is an orders rule.
3. **Which module creates the row, and which only reads it?** The creator owns it. `billing` creates the invoice during confirmation, but the invoice's lifecycle, numbering and immutability are billing rules, so billing owns it even though `orders` triggers its creation.
4. **Which module would have to import the most to use it?** Ownership goes to the side that removes the most dependencies, not the side that is closest to the table.

A table with exactly one owner is not a formality. It is what lets a reader answer "where does this change?" without searching the codebase.

## 3. The mapping

| # | Table | Owning module | Why this module | Other modules that interact | Concern |
| --- | --- | --- | --- | --- | --- |
| 1 | `account` | `accounts` | Authentication, role and privilege are accounts rules; the custom user model ships in the first migration | Every module that records who did something: `orders` (`confirmed_by_id`, `cancelled_by_id`), `quotations` (`responded_by_id`), `inventory` (`performed_by_id`) | Those modules store a reference only and never write to `account` |
| 2 | `customer_profile` | `accounts` | Customer identity and the business-account rules | `cart`, `orders`, `quotations` read it to scope their querysets to the signed-in customer | The profile is the anchor for row-level access; a view that filters by anything else is a bug |
| 3 | `address` | `accounts` | A customer's address book is part of the customer record | `orders` reads one address to copy it onto the order | The order copies the fields and keeps no reference, so editing an address cannot alter a past order |
| 4 | `language` | `localization` | The supported language set and the single default are one concern | `accounts` (preferred language), `store_settings` (default language), and every translated read | A foundation table with no business rules of its own |
| 5 | `category` | `products` | The catalog structure | `localization` writes its translation rows; `inventory` filters by it in listings | A category with active products cannot be deactivated |
| 6 | `category_translation` | `localization` | Translated text and the fallback rule are one concern | `products` writes rows through the localization service | Carries a foreign key to `category`, so the data points at the catalog while the code is called from the catalog (section 6) |
| 7 | `product` | `products` | Catalog identity, SKU and price | `inventory` (stock position), `cart` (lines), `orders`, `quotations`, `billing` (document lines) | Every other module holds a reference or a snapshot; none writes catalog fields |
| 8 | `product_translation` | `localization` | Same reason as `category_translation` | `products` writes rows through the localization service | Same foreign key note as row 6 |
| 9 | `product_image` | `products` | Images belong to the catalog record | None outside `products` | File handling is a products concern |
| 10 | `inventory` | `inventory` | The stock position and its two figures | `products` opens the row; `orders` reserves, commits, releases and restores | The only table whose figures change inside another module's transaction, and the reason `inventory` exposes services rather than letting callers write |
| 11 | `stock_movement` | `inventory` | The ledger and its partial unique indexes are inventory's guarantee | `orders` triggers the movements; `billing` never touches it | Append-only. No update and no delete path exists |
| 12 | `cart` | `cart` | The customer's cart and its single-per-customer rule | `orders` locks it at checkout and clears it | Created with the profile, so `accounts` calls `cart` once at registration |
| 13 | `cart_item` | `cart` | Cart lines, quantities and the unique per-product rule | `orders` reads the lines at checkout | Holds quantities only, never an amount |
| 14 | `sales_order` | `orders` | The order document and its whole lifecycle | `inventory` (movements reference it), `billing` (one invoice per order, payments), `quotations` (the conversion link) | Two other modules hold a foreign key to it; neither writes its status |
| 15 | `sales_order_item` | `orders` | Order lines and their snapshots | `billing` (each invoice line bills one order line) | Snapshots make the line independent of the catalog |
| 16 | `invoice` | `billing` | Issuance, numbering, immutability and voiding are billing rules | `orders` triggers issuance inside confirmation | One per order, unique on `sales_order_id`, amounts never updated |
| 17 | `invoice_item` | `billing` | Invoice lines and their snapshots | `orders` only through the link to the order line | Each order line is billed exactly once, enforced by a unique key |
| 18 | `payment` | `billing` | Simulated payment records and their status rules | `orders` reads the rollup on the order | Holds no card data by design |
| 19 | `quotation` | `quotations` | The RFQ document, its statuses and its validity | `orders` reads it during conversion and stores the link | No path to inventory exists |
| 20 | `quotation_item` | `quotations` | Requested and quoted quantities and prices | `orders` copies the quoted price and snapshots during conversion | The quoted price lives here, which is what makes conversion meaningful |
| 21 | `store_setting` | `store_settings` | The single settings row | `orders`, `quotations`, `billing` read values at document creation; `accounts` reads nothing | Values are copied onto documents and never read back by them |
| 22 | `refresh_token` | `accounts` | A refresh token is a credential, and credentials are the accounts module's business. Issuing, rotating and revoking them is one rule set with one owner | `accounts` only. No other module reads the table or calls its rotation service | Holds hashes, never tokens. The access token is not stored anywhere |
| 23 | `refund` | `billing` | A refund is a money operation against a payment, and the invoice and payment rules already live in billing | `orders` creates one refund per completed payment when a confirmed order is cancelled, by calling the billing service | Never touches the invoice amounts. The cumulative limit is enforced under a lock on the payment row |
| 24 | `session` | `accounts` | A session is a credential: opening it, moving its deadlines and revoking it are the same rule set as the token pair it holds | `accounts` only. No other module reads the table | One row per device. Holds the device description and the two deadlines, never a token |
| 25 | `audit_log` | `accounts` | Every module writes audit rows through one function, so the shape of a row and the rule that a credential never enters it are decided in one place | Every module calls `accounts.record_audit` inside its own transaction; no module reads another's rows directly | Append only. The application's database role holds `INSERT` and `SELECT` and no `UPDATE` or `DELETE` |
| 26 | `admin_permission` | `accounts` | It changes what an account may do, which is the accounts module's subject, and the permission classes it feeds live there | Every administrative endpoint consults `accounts.effective_permissions`; no module reads the table directly | A grant or denial never changes a constraint or an invariant in another module |
| 27 | `account_token` | `accounts` | A verification token is a credential for the account's own identity, and the flows it serves are account flows | `accounts` only | Holds a hash and, for an email change, the pending address. Never a raw token |

**Counts.** 27 tables, nine modules, every table owned exactly once. `accounts` owns 8, `localization` 3, `products` 3, `inventory` 2, `cart` 2, `orders` 2, `quotations` 2, `billing` 4, `store_settings` 1.

## 4. The mapping in the other direction

| Module | Tables it owns | Tables it reads or references |
| --- | --- | --- |
| `accounts` | `account`, `customer_profile`, `address`, `refresh_token` | `language` |
| `localization` | `language`, `category_translation`, `product_translation` | `category`, `product` (foreign keys) |
| `products` | `category`, `product`, `product_image` | `language` and the translation tables, through localization |
| `inventory` | `inventory`, `stock_movement` | `product`, `sales_order`, `account` (foreign keys) |
| `cart` | `cart`, `cart_item` | `customer_profile`, `product` |
| `orders` | `sales_order`, `sales_order_item` | `customer_profile`, `address`, `product`, `cart`, `quotation`, `store_setting`, and the invoice it triggers |
| `quotations` | `quotation`, `quotation_item` | `customer_profile`, `product`, `store_setting` |
| `billing` | `invoice`, `invoice_item`, `payment`, `refund` | `sales_order`, `sales_order_item`, `product`, `store_setting`, `account` (the requester and the processor of a refund) |
| `store_settings` | `store_setting` | `language` |

## 5. Cross-module concerns

Seven relationships cross a module boundary in a way that needs a rule, not just a foreign key.

**1. `orders` writes stock figures inside `inventory`.** The order service calls `inventory.reserve`, `commit`, `release` and `restore`, which own the arithmetic and the ledger rows. `orders` never writes `quantity_on_hand` itself. The reason is that the ledger and the figures must change together, and only one module can be responsible for that pair.

**2. `orders` triggers the invoice inside its own transaction.** `billing.issue_invoice(order)` receives the order object and writes the invoice. Billing never imports the orders module and never queries the order on its own initiative during confirmation, which keeps the code graph acyclic. The transaction belongs to `orders` because the order is the aggregate being changed.

**3. `quotations` creates an order during conversion.** `quotations.convert` calls `orders.place_order_from_quotation`, which reserves stock and writes the order at the quoted prices. The order then belongs to `orders`. `quotations` keeps only the link and its own status.

**4. `products` creates the inventory row.** A product without a stock position is not a valid state, so product creation calls `inventory.open_stock_position` inside the same transaction. `inventory` imports no products code.

**5. `products` writes translations through `localization`.** The catalog service calls `localization.upsert_translations` rather than writing the translation tables directly, so the "one row per object per language" rule and the fallback have a single implementation.

**6. `store_settings` is read, never written, by the document modules.** Orders, quotations and billing read `store_setting` at creation and copy the values. No document module may update the settings row, and no document reads it again after issue. `store_settings` owns the row and exposes one read interface and one update service; it imports no other module.

**7. `orders` triggers refunds through `billing`.** Cancelling a confirmed order calls `billing.refund_remaining(payment)` for each completed payment, inside the cancellation transaction. Billing owns the cumulative limit, the idempotency key and the status transitions; `orders` never writes `payment.refunded_amount` or `refund.status`. The order's own `payment_status` is then recomputed by `billing`, which is the only module that reads both the payments and the refunds.

## 6. Two graphs, not one

The architecture has two dependency graphs, and confusing them is the most common way a modular monolith acquires a cycle.

| Graph | What an edge means | Direction | Shape |
| --- | --- | --- | --- |
| **Code graph** | Module A imports and calls module B | From the caller to the module it uses | Drawn in `system-diagrams.md`, Diagram 4. Acyclic by the rules in `backend-modules.md` section 7. |
| **Data graph** | A row in table A references a row in table B | From the dependent row to the row it belongs to | The 45 foreign keys in `database-schema.md`. Also acyclic, following document lineage. |

A module can be above another in one graph and below it in the other, and that is normal. `localization` is called by `products` (code), while `product_translation` references `product` (data). `billing` is called by `orders` (code), while `invoice` references `sales_order` (data). Neither arrangement is a cycle, because each graph is considered on its own.

**The cross-module foreign keys, in full.** 24 of the 45 foreign keys cross a module boundary. The other 21 are internal to a module and are not listed. Version 1.3 added the three the list had left out: `inventory.product_id`, `refund.requested_by_id` and `refund.processed_by_id`. The ownership map in section 5 already treated all three as cross-module, and section 5 item 7 depends on the two refund references, so the count and the list now agree with it.

| Foreign key | From | To | Reads as |
| --- | --- | --- | --- |
| `customer_profile.preferred_language_code` | `accounts` | `localization` | A customer prefers one language |
| `category_translation.category_id` | `localization` | `products` | A translation belongs to one category |
| `product_translation.product_id` | `localization` | `products` | A translation belongs to one product |
| `cart.customer_id` | `cart` | `accounts` | A cart belongs to one customer |
| `cart_item.product_id` | `cart` | `products` | A line refers to one product |
| `quotation.customer_id` | `quotations` | `accounts` | An RFQ belongs to one customer |
| `quotation.responded_by_id` | `quotations` | `accounts` | One administrator answered it |
| `quotation_item.product_id` | `quotations` | `products` | A line refers to one product |
| `sales_order.customer_id` | `orders` | `accounts` | An order belongs to one customer |
| `sales_order.confirmed_by_id` | `orders` | `accounts` | One administrator confirmed it |
| `sales_order.cancelled_by_id` | `orders` | `accounts` | One account cancelled it |
| `sales_order.quotation_id` | `orders` | `quotations` | The order came from one quotation |
| `sales_order_item.product_id` | `orders` | `products` | A line refers to one product |
| `invoice.sales_order_id` | `billing` | `orders` | An invoice bills one order |
| `invoice_item.sales_order_item_id` | `billing` | `orders` | An invoice line bills one order line |
| `invoice_item.product_id` | `billing` | `products` | A line refers to one product |
| `payment.sales_order_id` | `billing` | `orders` | A payment belongs to one order |
| `refund.requested_by_id` | `billing` | `accounts` | One account requested the refund |
| `refund.processed_by_id` | `billing` | `accounts` | One account completed, failed or rejected it |
| `inventory.product_id` | `inventory` | `products` | One stock position per product, keyed by the product |
| `stock_movement.product_id` | `inventory` | `products` | A movement concerns one product |
| `stock_movement.sales_order_id` | `inventory` | `orders` | A movement was caused by one order |
| `stock_movement.performed_by_id` | `inventory` | `accounts` | One account performed the adjustment |
| `store_setting.default_language_code` | `store_settings` | `localization` | The settings name the fallback language |

Every one of these is declared in Django as a lazy string reference (`'products.Product'`, `'orders.SalesOrder'`), so the ORM resolves it without a Python import. That is the mechanism that keeps the code graph acyclic while the data graph stays fully connected.

## 7. Rules the mapping imposes on the implementation

1. **One writer per table.** A module writes only the tables it owns. A cross-module change goes through the owning module's service.
2. **Reads may cross, writes may not.** A module may read another module's table through a selector or through a foreign key join. It may not update or delete a row it does not own.
3. **Lazy references only.** Every cross-module foreign key is a string reference. An import of another module's `models` is a review finding.
4. **No shared querysets.** A module that needs another module's data asks for it through a named selector, so the query shape is owned by the module that understands the data.
5. **The document lineage is one way.** A document never points back at a document that depends on it, which is why `sales_order` has no invoice field and `invoice` holds the link.
6. **A migration belongs to the module that owns the table.** A schema change to `stock_movement` is an `inventory` migration, even when the change is requested by `orders`.

## 8. Findings requiring review

These were found while mapping the design. Three of them were text defects inside `docs/database/` and are now corrected there, in revisions 4 and 6, because the owner asked for the database package to be updated rather than only described. The third is outside this package's authority, and the fourth is closed by the owner's module decision.

| # | Finding | Where | Effect | Recommendation |
| --- | --- | --- | --- | --- |
| F1 | Assumption A9 stated that accepting a quotation does not create an order and that "there is no link from `quotation` to `sales_order`". This contradicted relationship 14 in the same document, its decision list, `database-schema.md` section 10 (R1) and section 4.6, all of which define `sales_order.quotation_id` as a unique link created by conversion. | `ERD.md` assumption A9 | Text only. The schema was consistent and supports conversion. | **Corrected in revision 4.** A9 now describes conversion at the quoted prices, and records that the RFQ never touches inventory and that stock moves only when an administrator confirms the resulting order. |
| F2 | Assumption A26 described order payment status as having four values and then listed the payment-attempt states, mixing the order rollup with the attempt status. | `ERD.md` assumption A26, `database-schema.md` section 3.18 | Text only. No schema effect. | **Corrected in revision 4.** A26 now separates the three columns: `sales_order.payment_status` with four values, `payment.status` with five, and `refund.status` with four. |
| F3 | Section 11 of the requirements baseline still lists five open decisions that the database design has since answered: stock between order and confirmation, quotation conversion, how Super Admin is represented, cart and sessions, and e-invoicing. Two approved documents therefore disagree about what is still open. | `toolhub-requirements-v2.md` section 11, against `database-schema.md` section 10 | Process risk: a reader may treat an answered question as open, or an open one as answered. | Closed on 9 December 2026. The answers are R1 to R6 of `database-schema.md` section 10 and they are recorded as formal decisions D-56 to D-60 in `decision-and-conflict-register.md`. The baseline file itself is historical and is not rewritten. |
| F5 | Finding F1 was recorded as corrected in revision 4, but `database-schema.md` assumption A9 still carried the old text in versions 1.1 and 1.2: accepting a quotation creates no order, and there is no link from `quotation` to `sales_order`. That contradicts the same document's A15 and section 4.6, and the document's own revision line claimed the correction was carried. | `docs/database/database-schema.md` assumption A9 | Text only, and it is the text this mapping cites for the conversion link. The DDL was consistent throughout. | **Corrected in revision 7.** A9 now describes conversion at the quoted prices with no inventory effect until an administrator confirms the order, which is what A15 and section 4.6 already said. |
| F4 | The database package labels its tables with nine module names, including `localization` and `settings`, while the requirements baseline confirms seven backend modules. | `ERD.md` section 2, `database-schema.md` section 1 | A reader cannot tell whether the two extra areas are modules or just groupings. | **Closed in v1.1.** The owner confirmed nine modules and named the ninth `store_settings`. The module name, the Django app and its app label are all `store_settings`; the table name is unchanged. |

**What was checked and found consistent.** All 27 tables have exactly one owner. No table is unowned. No table has two owners. No foreign key is missing from the mapping. The ownership assignment introduces no new relationship, and no module owns a table whose rules it does not decide.

## 9. What this mapping does not change

- No table, column, type, length, default, check constraint, unique index or foreign key.
- No assumption in the database package.
- No module in the confirmed list, and no additional module beyond the two proposed in AD-06.
- No implementation: no model, no migration, no SQL statement, no repository push.

**Package status: Approved by the project owner on 10 December 2026.**
