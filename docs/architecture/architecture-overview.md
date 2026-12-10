# ToolHub System Architecture: Overview

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `architecture-overview.md` |
| Package | System Architecture Design Package v1.3.1 |
| Version | 1.3.1 |
| Status | **Approved** by the project owner on 10 December 2026 |
| Date | 9 December 2026, corrected and approved 10 December 2026 |
| Audience | Project team, academic supervisor, project owner |
| Depends on | `docs/database/ERD.md`, `docs/database/database-schema.md`, `docs/database/data-dictionary.md` (revision 8, 27 tables, 45 foreign keys), `docs/api/api-contract-specification.md` (84 operations, approved 9 December 2026), Requirements Baseline V3 |
| Scope | Architecture design and documentation only. No application code, no database changes. |

> Status note: this package is **Approved** by the project owner on 10 December 2026, as version 1.3.1. It records what is decided, the reasoning behind each decision, and the two operational decisions that belong to the deployment phase. Implementation may start against it, and when reality forces a change the decision record changes first and the code second.

## Changes in version 1.3.1

Version 1.3.1 raises the version of this package and adds nothing to its text. Two corrections made on the project owner's instruction of 10 December 2026 had landed inside approved packages without a version change: section 2 of `authentication-authorization.md` now names the `sid` claim, the per-request session check and the revocation that follows, and row API-014 of the API contract now agrees with `AQ-07`. Both are recorded as finding RF-32 in `decision-and-conflict-register.md`. Version 1.3.1, and version 1.1.1 of the contract, record that the approved text and its version number agree again. No business rule, decision, diagram, count or approval status changes, and the package stays Approved as of 10 December 2026. The section below records what version 1.3 itself changed.

## Changes in version 1.3

Version 1.3 is a correction pass over the whole package, prepared on 10 December 2026 after an independent review of version 1.2. It closes the defects that review found and answers the questions the package had left open, using the approved API contract and the approved database design as the sources of truth wherever the two disagreed. It changes no business rule the owner has already decided, and it leaves every approval status exactly as the owner left it.

| # | Change | Where it lands |
| --- | --- | --- |
| 1 | Email delivery is part of the system. Django's SMTP backend sends the three account links after the transaction commits, with one retry and a logged failure, and never inside the transaction. | AD-36, sections 8 and 9 below, `system-diagrams.md` diagrams 1 and 5, `authentication-authorization.md` section 8.4, `backend-modules.md` section 8, `.env.example` |
| 2 | Customer reactivation is Super Admin only, as the permission matrix and the contract's `API-072` already say; an ordinary Admin may suspend and deactivate, not reinstate. | AD-37, `authentication-authorization.md` section 10.3, `api-architecture.md` section 9.9 |
| 3 | O4 is closed on the contract's rule: a payment is recorded only against a confirmed or delivered order, `409 ORDER_STATE_CONFLICT` otherwise. | Section 12 O4 below, `api-architecture.md` section 9.8, `key-workflows.md` section 12 |
| 4 | The four operations the contract adds beyond the endpoint map are designed: `auth/reactivate/`, `me/close/`, `cart/merge/` and `PATCH admin/accounts/{id}/`, with service functions, permission checks and screens. | AD-38, `api-architecture.md` sections 9.1, 9.5 and 9.9, `backend-modules.md` section 8, `key-workflows.md` sections 3.3, 8.6 and 8.8, `authentication-authorization.md` sections 3.4 and 10.3 |
| 5 | The first-sign-in password gate has an owner: a DRF permission class, applied to every authenticated operation except the four the contract exempts. `auth/me/` returns the contract's field set. | AD-39, `authentication-authorization.md` section 10.2b, `api-architecture.md` sections 6 and 9.1 |
| 6 | A guest receives `availability` and no quantity, as the contract requires. | `backend-modules.md` section 4.3, `api-architecture.md` section 5, `key-workflows.md` section 3.2 |
| 7 | Rate limits are counted in a database-backed Django cache, so the count is shared across processes without a cache server and without a new business table. | AD-40, `authentication-authorization.md` section 8.2, section 9 below |
| 8 | The audit trail's scope is stated as the contract defines it: administrative actions plus the security and document events the contract names, with the action-code catalogue in one place. | `authentication-authorization.md` section 8.7, `key-workflows.md` section 12 |
| 9 | Two scheduled commands exist, not one: reservations expire and quotations expire. | AD-23, sections 9 and 12 below, `system-diagrams.md` diagram 5, `key-workflows.md` section 6.2 |
| 10 | The open-decision register agrees with the rest of the package: every question in section 12 is recorded as answered. | Section 12 below, `key-workflows.md` section 12, `authentication-authorization.md` section 14 |
| 11 | Counts, version fields, diagram coverage, `.env.example`, `README.md` and cross-references are corrected, and finding F5 records the schema document's stale A9. | Sections 11 and 13 below, every document header, `system-diagrams.md` diagram 4, `.env.example`, `README.md`, `docs/database/database-schema.md` |
| 12 | The operational decisions are made: backup, restore and retention, and the performance and monitoring targets. | O15 and O16 in section 12 below, AD-41 and AD-42 |
| 13 | Every permission row must name the Super Admin who wrote it. | `database-schema.md` revision 8 and decision R21, `authentication-authorization.md` section 10.2a |
| 14 | The permission catalogue is stated at its approved 18 codes in both documents, and the contract's verification table records that its map and the architecture's map now agree. | `permission-matrix.md` section 8.2, `api-contract-specification.md` section 7 |
| 15 | The package is approved, and every document says so. | Every document header and status line |

## Changes in version 1.2

Version 1.2 records the project owner's second round of answers, given on 9 December 2026 in response to the ten questions this phase raised, and carries them through the architecture package and the database package. It supersedes version 1.1 wherever the two differ, and it changes no business rule that version 1.1 had already settled.

| # | Change | Where it lands |
| --- | --- | --- |
| 1 | A session entity, one row per signed-in device, with a one-day idle deadline and a seven-day absolute deadline that rotation never extends. Refresh tokens belong to a session, and a detected reuse revokes that session only. | AD-30, `authentication-authorization.md` sections 2, 3.2 to 3.4, `key-workflows.md` workflow 6, `database-schema.md` section 3.24, `data-dictionary.md` section 24 |
| 2 | Three account states, `ACTIVE`, `SUSPENDED` and `DEACTIVATED`, in a column rather than a boolean, and `account.token_version` to invalidate access tokens already issued. | AD-31, `database-schema.md` section 3.1, `data-dictionary.md` section 1 |
| 3 | Password reset by email is in scope for every actor, including an assisted reset a Super Admin triggers for an administrator. One `account_token` table serves both reset and email change. | AD-34, `authentication-authorization.md` sections 3.4, 8.1 and 14, `key-workflows.md` sections 8.6 and 8.7, `api-architecture.md` section 9.1, `database-schema.md` sections 3.27 and 4.10 |
| 4 | A central append-only audit trail for every administrative action, success or failure, with the values before and after and never a credential. Its two `JSONB` columns are an approved exception to the no-`JSONB` convention. | AD-32, `database-schema.md` sections 2 and 3.25, `authentication-authorization.md` section 8.7, `data-dictionary.md` section 25 |
| 5 | Per-administrator `ALLOW` and `DENY` rows over the Admin role baseline, from a code-defined catalogue that excludes Super Admin capabilities. | AD-33, `authentication-authorization.md` sections 10.2a and 11, `backend-modules.md` section 4.1, `database-schema.md` section 3.26 |
| 6 | Business approval lives on the customer profile: a review queue, an approve or reject decision with a reviewer, a time and a reason, resubmission after a rejection, and a rejected upgrade that returns the profile to individual. | AD-35, `database-schema.md` section 3.2, `api-architecture.md` sections 9.2 and 9.9, `data-dictionary.md` section 2 |
| 7 | There is no backend grace window on a rotated refresh token. Ambiguous failures are treated as a session expiry, and the client serialises refreshes across tabs and never reuses a rotated token. | AD-25, `authentication-authorization.md` section 4, `key-workflows.md` section 8.3 |
| 8 | The `ERD.png` regeneration command documented in `ERD.md` did not work with the mermaid-cli version in use; it is corrected to the command that runs. | Finding F4 in section 13 below, `docs/database/ERD.md` section 6 |

## Changes in version 1.1

Version 1.1 records the project owner's decisions of 9 December 2026 and carries them through every document in the package. It supersedes version 1.0 wherever the two differ.

| # | Change | Where it lands |
| --- | --- | --- |
| 1 | Authentication is approved as hybrid JWT: a short-lived access token in JavaScript memory, a refresh token in a `Secure` `HttpOnly` cookie, rotated on every use, single use, with reuse detection and session revocation, later amended to session revocation. Session authentication becomes the documented alternative. | `authentication-authorization.md` (rewritten), AD-07 and AD-25, `api-architecture.md` auth endpoints, `database-schema.md` section 4.8 |
| 2 | Refunds are in scope: full and partial, several against one payment, the last one completing the balance, and the cumulative total never above the paid amount. A refund is its own record. | `key-workflows.md` refund flow, AD-26 and AD-27, `database-schema.md` section 4.7 and table `refund`, `data-dictionary.md` section 23 |
| 3 | `sales_order.payment_status` gains `PARTIALLY_REFUNDED` (four values), `payment.status` gains `PARTIALLY_REFUNDED` (five values), and `refund.status` is a separate four-value column. The three are never conflated. | `database-schema.md`, `data-dictionary.md` section 24, AD-12 |
| 4 | Nine modules are confirmed, with `store_settings` as the ninth name (not `configuration`), and `accounts` depends on `localization` and not on `products`. | `backend-modules.md`, AD-06, `system-diagrams.md`, `ERD-architecture-mapping.md` |
| 5 | The two database text inconsistencies in the version 1.0 findings (A9 and A26) are corrected in the database documents, so the finding is closed rather than carried. | `docs/database/ERD.md`, `database-schema.md` section 9, findings F1 and F2 in section 13 below |


## 1. Purpose

This document is the entry point to the ToolHub System Architecture Design Package v1.3.1. It explains what the system is, which decisions are already settled, how the pieces fit together, where the boundaries are, and which questions the project owner answered.

The package answers one question for the project team: **what is the shape of the system we are about to build, and why is it shaped that way?**

It does not contain code, database changes, or implementation instructions. It describes structure, responsibilities, rules, and the reasoning behind them, so that the team can build the system in the next phase without re-deciding the same questions.

## 2. What is in the package

| # | File | Question it answers |
| --- | --- | --- |
| 1 | `architecture-overview.md` | What are we building, what is approved, what is open? |
| 2 | `system-diagrams.md` | What does the system look like as a picture? |
| 3 | `backend-modules.md` | How is the Django backend divided, and who owns what? |
| 4 | `api-architecture.md` | How do the frontend and backend talk to each other? |
| 5 | `authentication-authorization.md` | How do users sign in, and how are permissions enforced? |
| 6 | `key-workflows.md` | How do the seven main business workflows run, step by step? |
| 7 | `architecture-decisions.md` | Which decisions were made, and on what grounds? |
| 8 | `ERD-architecture-mapping.md` | Which module owns each database table, and why? |
| 9 | `architecture-diagrams.png` | The high-level architecture diagram as an image |

The database design is **not** repeated in these documents. The approved files in `docs/database/` remain the single source of truth for tables, columns, types and constraints. This package references them.

## 3. Project context

ToolHub is a bilingual e-commerce application built on the real business context of Serco, an Egyptian trading business specialising in professional tools. The academic scope covers HAZET hand tools only.

The system serves five kinds of user:

| Actor | Who they are | What they do in ToolHub |
| --- | --- | --- |
| Guest | An anonymous visitor with no account | Browses the catalog and reads product information. Sees no prices and no stock quantities, and sees general availability as in stock or out of stock. |
| Customer (individual) | A registered person buying for themselves | Sees prices and stock, manages a cart, places orders, requests quotations, views invoices and receipts. |
| Customer (business) | A representative buying for a company | The same as an individual, plus company details stored on the account and a business approval that a Super Admin reviews. |
| Admin | An authorised administrative account with `is_superuser` false | Manages products, categories, inventory, customers, orders, quotations and billing through the dashboard, within the permissions its `ALLOW` and `DENY` rows leave it. |
| Super Admin | An authorised administrative account with `is_superuser` true | Everything an Admin can do, plus the capabilities the permission catalogue excludes from ordinary administrators: administrator accounts and their `ALLOW` and `DENY` rows, reactivating a suspended customer, and reading the audit trail. |
| Super Admin | An Admin with elevated permissions | Everything an Admin can do, plus creating other Admin accounts. |

There are two role values, `CUSTOMER` and `ADMIN`. Super Admin is the `is_superuser` flag on an `ADMIN` account, not a third role. This is fixed by the approved database design and is reflected throughout this package.

The functional scope is: catalog browsing, registration and sign in, cart, checkout, order management with administrator confirmation, request for quotation (RFQ), inventory management, invoicing, simulated payment, and an administrative dashboard, all in Arabic and English.

Two horizons matter. The academic deliverable is the course project. The team also intends to take ToolHub into production for Serco, so the architecture leaves room to grow without a rebuild, while building only what the course scope requires.

## 4. Architecture goals

The architecture is judged against these goals, in this order:

1. **Correctness of business rules.** Prices, stock, totals and status transitions are decided by the backend. A rule that matters financially cannot depend on the browser behaving.
2. **Data integrity under concurrency.** Two administrators confirming the same order, or two customers taking the last unit, must not corrupt stock. This is a transactional design question, not a UI question.
3. **Understandability.** A third-year Computer Science student joining the team should be able to find where a rule lives and change it without touching unrelated code.
4. **Proportionality.** No message broker, no microservices, no cache layer, no Kubernetes. One deployable backend, one database.
5. **Room to grow.** The database already carries the columns and constraints that are expensive to add later (VAT snapshots, seller details, translation rows, document numbers). The architecture must not block them.
6. **Bilingual by design.** Arabic and English are supported in the data model, the API and the interface, with right-to-left layout in the frontend.

## 5. Approved technology stack

| Layer | Technology | Status |
| --- | --- | --- |
| Frontend | React.js | Approved |
| UI framework | Bootstrap + custom CSS | Approved |
| Frontend routing | React Router | Approved |
| HTTP client | Axios | Approved |
| Backend language | Python | Approved |
| Backend framework | Django | Approved |
| API framework | Django REST Framework | Approved |
| Database | PostgreSQL 16 | Approved |
| Database access | Django ORM and migrations | Approved |
| API communication | REST over HTTP with JSON | Approved |
| Architecture style | Modular Monolith | Approved |
| Testing | Django testing or pytest, React Testing Library, Postman | Approved |
| Version control | Git and GitHub | Approved |

This phase adds no technology to that list. Where a library is recommended (for example a PDF renderer for invoice downloads), it is named as a recommendation with its cost, not as an approved dependency.

## 6. Approved architecture decisions

These decisions come from the requirements baseline and the approved database design. This package preserves them and does not re-open them.

| ID | Decision | Source |
| --- | --- | --- |
| A1 | Modular monolith: one Django project, separate business apps, no microservices | Requirements baseline section 7 |
| A2 | React frontend talks to Django REST Framework over HTTP and JSON | Requirements baseline section 7 |
| A3 | PostgreSQL with the Django ORM and committed migrations; SQLite is not an acceptable substitute | Requirements baseline section 7 and section 9 |
| A4 | The backend is authoritative for prices, stock, totals and status changes; the frontend never decides them | Requirements baseline rules 11 to 13 |
| A5 | Custom User model (`account`) in the first migration, with customer data in a separate `customer_profile` | Requirements baseline section 6, database design |
| A6 | Two role values only, `CUSTOMER` and `ADMIN`; Super Admin is `is_superuser` on an `ADMIN` account | Requirements baseline section 6, database-schema section 10 (R2) |
| A7 | Public registration creates Customer accounts only; administrators are created through a superuser-only endpoint | Requirements baseline rules 7 to 9, database-schema section 6 |
| A8 | Creating an order does not deduct stock; stock is deducted only when an administrator confirms, exactly once | Requirements baseline rules 3 and 4, database design |
| A9 | Stock is reserved when an order is placed, so the last unit cannot be promised twice | Database-schema section 10 and assumption A1 (decided in review) |
| A10 | RFQs never touch inventory | Requirements baseline rule 5, database design |
| A11 | A quoted RFQ can be converted by the customer into an order at the quoted prices, once (confirmed by the project owner on 9 December 2026) | Database-schema section 10 (R1) and section 4.6 |
| A12 | Order status and payment status are independent columns with independent rules | Requirements baseline rule, database design |
| A13 | Historical documents are immutable: order lines and invoice lines snapshot SKU, both product names, unit price, VAT rate and amounts | Requirements baseline rules 16, 19, 20 and 24 |
| A14 | Shipping is a fixed fee or zero, read from `store_settings` and snapshotted onto the document | Requirements baseline rule 6 |
| A15 | Payment is simulated only; no card data is stored anywhere | Requirements baseline rules 17 and 18 |
| A16 | Bilingual text lives in translation rows, one per object per language, with a defined fallback | Requirements baseline rule 22 |
| A17 | Money is `NUMERIC` at every layer, never floating point | Requirements baseline rule 25 |
| A18 | One currency (EGP) in v1.0; currency columns exist so a second currency is a data change | Database assumption A18 |
| A19 | A sign-in opens a session for one device, with a one-day idle deadline and a seven-day absolute deadline; a reuse revokes that session only | Database-schema section 10 (R12), AD-30 |
| A20 | Account state is three values in a column, and `account.token_version` invalidates access tokens already issued | Database-schema section 10 (R13, R14), AD-31 |
| A21 | Password recovery by email is in scope for every actor, and one `account_token` table serves reset and email change | Database-schema section 10 (R10, R11), AD-34 |
| A22 | Every administrative action is recorded in one append-only audit trail, with the values before and after and never a credential | Database-schema section 10 (R15), AD-32 |
| A23 | Per-administrator grants and denials sit over the role baseline, and no grant can bypass a control or an invariant | Database-schema section 10 (R16), AD-33 |
| A24 | A business application is reviewed, decided with a reason, and may be corrected and resubmitted | Database-schema section 10 (R17), AD-35 |

## 7. High-level architecture

The system has three tiers, and each tier has one job.

**Client tier (browser).** A React single-page application, built with React Router for navigation, Bootstrap and custom CSS for presentation, and Axios for HTTP. It renders two areas: the customer storefront and the admin dashboard. It holds interface state (which page, which filters, what is typed in a form, whether a request is loading) and nothing authoritative about money or stock.

**Application tier (Django).** One Django project, deployed as one process, organised into business modules. Each module owns a slice of the domain: accounts, localization, products, inventory, cart, orders, quotations, billing, store_settings. Inside a module, the request path is consistent: a DRF view receives the request, a serializer validates its shape, a service function runs the business rule inside a transaction, and the ORM writes the result. Django REST Framework provides routing, authentication, permissions, serialization, validation and pagination.

**Data tier (PostgreSQL).** The single relational store, reached only through the Django ORM. It enforces what it can prove inside a row or between rows: foreign keys, unique keys, check constraints, partial unique indexes. Rules that span several rows, or describe a transition rather than a state, are enforced in the service layer and backed by row locks and by the stock ledger.

The direction of dependency is one way: the browser depends on the API, the API depends on the modules, the modules depend on the ORM, and the ORM depends on the database. The database never calls upward, and no module reads the browser's opinion about a price.

The full component picture, the request and response flow, and the trust boundaries are in `system-diagrams.md`. The reasoning for choosing a modular monolith is in `architecture-decisions.md` (AD-01).

## 8. System boundaries

**Inside ToolHub:**

- The storefront experience for guests and customers, in Arabic and English.
- Customer accounts, profiles, addresses and sign in.
- The product catalog, categories, translations, images and activation state.
- Cart and checkout, with price, stock and total calculation.
- Order lifecycle: placement, administrator review, confirmation, rejection, delivery, cancellation.
- Stock reservation, deduction, restoration and the stock ledger.
- RFQ creation, administrator quoting, validity, conversion to an order.
- Invoice issuance, invoice PDF rendering, simulated payment recording and refunds on cancellation.
- The administrative dashboard: catalog, inventory, customers, orders, quotations, billing and summary statistics.
- Store configuration: VAT rate, shipping fee, currency, default language, reservation window, seller details.

**Outside ToolHub (v1.0):**

- Real payment processing. There is no gateway integration and no card storage.
- Delivery and courier tracking. An order is marked delivered by an administrator; there is no logistics integration.
- Egyptian electronic invoicing, tax submission and credit notes.
- Customer returns and exchanges. Cancelling a delivered order is refused by design.
- SMS, marketing mail, and order or invoice notifications. No notification channel is designed for them. Email is used only where an approved account flow depends on it: the password reset, the email-change verification and the self-reactivation link. The delivery component is in section 9 and the decision is AD-36.
- Multi-warehouse stock, multiple currencies, customer-specific price lists, product variants, kits and sets.
- A public API for third parties. The API serves the two React areas only.

**Operations, decided with the package.** The owner decided the operational baseline on 10 December 2026, so it is not discovered later: a nightly logical dump of the database kept for thirty days, one restore rehearsed before go-live, `audit_log` rows kept for twelve months, and the throttle cache counters kept for seven days (O15, AD-41). The performance and monitoring targets are p95 under 800 ms for catalog reads, under 1.5 s for checkout, an alert on any 5xx response, and a slow-query log for any query above 200 ms (O16, AD-42). These are operating commitments of the deployment, not properties of the code, and nothing in the architecture depends on the numbers being different.

**Where the trust boundary sits.** The browser is outside the trust boundary. Every request is treated as untrusted input until DRF has authenticated it, checked permission, validated the payload and the service layer has re-read the authoritative values from the database. Hiding a button, guarding a React route, or validating a form in JavaScript improves the experience and provides no security.

## 9. Main architectural components

| Component | Responsibility | Owns |
| --- | --- | --- |
| Customer storefront (React) | Catalog browsing, cart, checkout, order and quotation history, invoices, account pages, Arabic and English layout | Interface state only |
| Admin dashboard (React) | Catalog, inventory, order queue, RFQ queue, invoices, customers, settings, summary figures | Interface state only |
| Axios API client (React) | One configured HTTP client: base URL, credentials, CSRF header, error normalization, loading state | Request and response plumbing |
| DRF API layer (Django) | Routing, authentication, permissions, serialization, validation, pagination, error responses | The public contract of the API |
| Service layer (Django) | Business rules, transaction boundaries, cross-module calls, idempotency guards | Every state change that matters |
| Module models (Django ORM) | Table definitions, relationships, model-level validation, queryset helpers | Mapping between Python objects and tables |
| PostgreSQL | Storage, referential integrity, uniqueness, check constraints, row locks | Data integrity that the database can prove |
| store_settings module | The single settings row: VAT rate, shipping fee, currency, default language, reservation window, seller details | Values that documents copy at issue time |
| Email delivery (Django SMTP backend) | Sends the password-reset, email-change and self-reactivation links, after the transaction commits, with one retry and a logged failure | The rendered message and the delivery outcome, never the token value |
| Throttle counters (Django database cache) | Shared counters behind the sign-in, reset and write limits | Request counts with an expiry, in Django's own cache table |
| Scheduled jobs | Two management commands run from the host scheduler: one releases lapsed reservations and cancels the orders, one moves lapsed quotations to `EXPIRED` | Time-based stock release and quotation expiry |

## 10. Architectural principles

These principles are applied consistently across the package, and each one is traceable to a rule or a database decision.

1. **The backend decides, the frontend displays.** Prices, availability, totals, fees, statuses and permissions are computed and enforced on the server. The frontend may pre-validate for a better experience, but a request that bypasses the frontend must still be safe.
2. **Documents are snapshots.** An order line, invoice line or quotation line stores the values it was issued with. Reading a document never reaches back into the catalog or into `store_settings`.
3. **One module owns each table.** A table has exactly one owning module. Other modules reach it through that module's service or selector, never by writing to it directly. The mapping is in `ERD-architecture-mapping.md`.
4. **Transactions are short and explicit.** A service function opens one `transaction.atomic()` block, locks what it needs in a fixed order, writes, and commits. Nothing slow happens inside a transaction.
5. **Every state change is guarded more than once.** The service checks the state, the row lock makes the check reliable, and a database constraint or partial unique index refuses the duplicate if the check is ever bypassed.
6. **Configuration is data, not code.** The VAT rate, shipping fee and reservation window are read from `store_setting`, never written as literals in code or templates.
7. **One origin in deployment.** The built React application and the API are served from the same origin, so cookies are first-party and cross-origin configuration is not needed in production.
8. **Nothing is deleted if it has history.** Accounts, products and categories are deactivated. Documents are never edited after issue; a correction is a new state, a void or a cancellation.

## 11. Design assumptions

The approved database design records 47 assumptions, A1 to A47. The architecture depends on these in particular, and repeats them so a reader of this package is not surprised by them.

| # | Assumption | Where it comes from |
| --- | --- | --- |
| S1 | An order reserves stock at placement (`quantity_reserved` rises) and deducts it only at confirmation (`quantity_on_hand` falls). Placing an order never changes `quantity_on_hand`. | database-schema assumption A1 |
| S2 | The reservation window is `store_setting.reservation_window_hours`, 48 hours by default, and the deadline is stored on the order. | A1 |
| S3 | A scheduled management command releases lapsed reservations every 15 minutes or less and cancels the order with the reason `reservation expired`. | A2 |
| S4 | An expired reservation ends as `CANCELLED` with a reason, not as an extra status value. | A3 |
| S5 | Either the customer or an administrator may cancel an order while it is `PENDING_REVIEW`. | A4 |
| S6 | Cancelling a confirmed order restores stock once and voids the invoice in the same transaction. | A5 |
| S7 | Cancelling a delivered order is a return, which v1.0 does not model, so the transition is refused. | A6 |
| S8 | A paid order that is cancelled has the remaining balance of each completed payment refunded, as a `refund` row created in the cancellation transaction, and the order's payment status follows the refunded total. | A7, A33 |
| S9 | Rejecting an order releases its reservation. | A8 |
| S10 | The cart belongs to the customer, not to a session. It survives sign out, and a second device reads the same cart. | A11 |
| S11 | Guest visitors produce no database rows. There is no session, visitor or anonymous cart table. | A32 |
| S12 | Timestamps are stored in UTC and displayed in Africa/Cairo. | A20 |
| S13 | The VAT rate is 0.1400 (14 percent), stored as a fraction, seeded by the first migration. | A13, A14 |
| S14 | Document numbers follow `TH-ORD-YYYY-NNNNNN`, `TH-INV-YYYY-NNNNNN` and `TH-RFQ-YYYY-NNNNNN`. | A21 |
| S15 | One currency, EGP, with currency columns present for the future. | A18 |
| S16 | A refund is a record against one completed payment, not a flag. Several partial refunds may follow one another, and only a completed refund moves money. | A33, A34 |
| S17 | A refund does not restock. Restocking is a separate `ADMIN_ADJUSTMENT` stock movement. | A35 |
| S18 | A refresh token is stored only as a hash, one session per sign-in, and a detected reuse revokes the whole session. | A37, A38 |

One architecture consequence follows from S1 and S11 and is worth stating plainly: a guest can browse and see no prices, and a guest cannot hold a server-side cart. A guest may build a cart in the browser, and it is merged into the customer cart at sign in; the owner confirmed that on 9 December 2026, so it is a workflow rather than an open decision, written out in `key-workflows.md`.

## 12. Unresolved decisions

These are the questions this package could not close on its own. Each one carries a recommendation so the review has something concrete to accept or reject.

| ID | Question | Recommendation | Status |
| --- | --- | --- | --- |
| O1 | Session authentication or JWT for the React clients? | **Decided by the owner on 9 December 2026: hybrid JWT.** Access token in memory, refresh token in a `Secure` `HttpOnly` cookie, rotation, single use, reuse detection, and revocation by session. Session authentication is documented as the alternative. | **Accepted** (AD-07, AD-25, AD-30) |
| O2 | Keep the seven confirmed backend modules, or add two small ones for localization and store settings? | **Decided by the owner on 9 December 2026: nine modules**, with the ninth named `store_settings` and not `configuration`. `store_settings` owns global configuration and every other module consumes it through its interface. `accounts` depends on `localization` and not on `products`. | **Accepted** (AD-06) |
| O3 | May a guest build a cart in the browser before signing in? | **In scope.** Client-side only, in `localStorage`, merged into the customer cart at sign in, because guest carts are never stored. The merge re-prices every line and caps it at the available quantity. | **Accepted**, workflow in `key-workflows.md` |
| O4 | When may a simulated payment be recorded? The database issues the invoice at confirmation, but a payment row can point at any order, and the approved refund rules cover completed payments only. | **Decided, and the contract already carries it.** A payment is recorded only against a `CONFIRMED` or `DELIVERED` order; `PENDING_REVIEW` and `CANCELLED` answer `409 ORDER_STATE_CONFLICT`, and a second successful payment on the same order answers `PAYMENT_ALREADY_RECORDED`. The rejection path therefore never holds a payment to refund. | **Accepted** (`AQ-01`, `API-065`, `api-architecture.md` section 9.8) |
| O5 | Who may change the VAT rate in store configuration? | **Answered by the approved catalogue.** Any Admin holding `settings.manage`, which the Admin baseline grants and a `DENY` row can remove. No Super-Admin-only restriction, because historical documents snapshot the rate and cannot be affected by a later change. | **Accepted** (`settings.manage`, `api-authentication-authorization.md` section 7.1) |
| O6 | Where do invoice PDFs come from? | Rendered on demand in memory after the transaction commits, not stored as files. Endpoint is in the approved contract (`API-063`); **approved by the owner on 10 December 2026: `fpdf2` + `uharfbuzz`** (tested spike baseline `fpdf2==2.9.0`, `uharfbuzz==0.57.0`; initial font candidate Amiri Regular + Bold, SIL OFL 1.1; spike report at `docs/project-management/technical-spikes/pdf-rendering-library-evaluation.md`). | **Accepted** (AD-24) |
| O7 | One React build with two route trees, or two separate applications? | One build, with the admin area lazy-loaded and guarded by role. No state management library in v1.0. This is the design `api-architecture.md` section 12 documents. | **Accepted** (AD-21) |
| O8 | Should the Django admin site be available? | Development only, for superusers, as a debugging aid. The React dashboard is the operational interface, and the Django admin is never enabled in production. | **Accepted** (AD-43) |
| O9 | Error envelope and status codes | A single error object with `code`, `message` and `details`, and the status code table in `api-architecture.md`. The approved contract adopts this envelope, so it is no longer a proposal. | **Accepted** (`api-contract-specification.md` section 3) |
| O10 | Does a business account need exactly one contact person, or may it have several? | One, stored on the profile. Several would add a `customer_contact` table and change the application form and the review queue. | **Accepted** (`A-14`, `key-workflows.md` section 5.1) |
| O11 | May a customer close their account while an order is pending or an invoice is unpaid? | No: the closure is refused with `409 OBLIGATIONS_PENDING`, which names the outstanding document, because closing would leave a document no one can act on. | **Accepted** (`A-15`, `API-018`, `key-workflows.md` section 8.8) |
| O12 | Must an administrator change their password at first sign-in? | Required. `account.password_changed_at` is in the approved schema and the gate answers `403 PASSWORD_CHANGE_REQUIRED` on every authenticated operation except the four the contract exempts. | **Accepted** (`A-16`, `AQ-05`, AD-39) |
| O13 | Is reading the audit trail a grantable permission, or never grantable to an ordinary administrator? | Grantable. `audit.read` is absent from the Admin baseline, a Super Admin may grant it, and every read is itself audited. | **Accepted** (`A-18`, `API-081`) |
| O14 | Should a reset or a sign-in be checked against an external list of compromised passwords? | Not in v1.2. It adds an outbound dependency at reset time and a privacy question about what is sent to the service. | **Accepted** (`A-19`) |
| O15 | What are the backup, restore and retention arrangements for the database and its documents? | **Decided by the owner on 10 December 2026:** a nightly logical dump kept for thirty days, one restore rehearsed before go-live, `audit_log` rows kept for twelve months, and the throttle cache counters kept for seven days. | **Accepted** (AD-41) |
| O16 | What performance and monitoring targets apply? | **Decided by the owner on 10 December 2026:** p95 under 800 ms for catalog reads, under 1.5 s for checkout, an alert on any 5xx response, and a slow-query log for any query above 200 ms. | **Accepted** (AD-42) |

Every question in this section is answered and carried through the package. O1 to O6 and O9 to O14 were answered by the project owner on 9 December 2026, O15 and O16 on 10 December 2026, and O7 and O8 were approved with the package on the same day. No decision in this package waits on a further answer, and a new question is added here rather than settled in a comment or a conversation.

## 13. Findings requiring review in the database package

The database design was inspected in full and treated as authoritative. Four inconsistencies were found in it, three during version 1.0 and one during version 1.2. F1 to F3 are corrected or closed in the database documents themselves, because the owner asked for the database package to be updated rather than only described. F4 is corrected in revision 5. F5 was found in version 1.3 and is corrected in revision 7 of `database-schema.md`.

| # | Finding | Effect | Recommendation |
| --- | --- | --- | --- |
| F1 | `ERD.md` assumption A9 said that accepting a quotation does not create an order and that "there is no link from `quotation` to `sales_order`". This contradicted the same document's relationship 14, its decision list, `database-schema.md` section 10 (R1) and section 4.6, all of which define `sales_order.quotation_id` as a unique link created by conversion. | Text only. The schema itself was consistent and supports conversion. | **Corrected in revision 4.** A9 now describes conversion at the quoted prices, with no inventory effect until an administrator confirms the resulting order. |
| F2 | `ERD.md` assumption A26 described "payment status" as having four values, then listed the payment attempt states, mixing the order-level rollup with the attempt status. | Text only. No schema effect. | **Corrected in revision 4.** A26 now separates the three columns: `sales_order.payment_status` with four values, `payment.status` with five, and `refund.status` with four. |
| F3 | Section 11 of the requirements baseline V3 still lists five open decisions (stock between order and confirmation, quotation conversion, Super Admin representation, cart and sessions, e-invoicing) that the database design has since answered. Two documents therefore disagree about what is still open. | Process risk: a reader may treat an answered question as open, or the reverse. | Closed on 9 December 2026. The answers are R1 to R6 of `database-schema.md` section 10 and they are recorded as formal decisions D-56 to D-60 in `decision-and-conflict-register.md`. The baseline file itself is historical and is not rewritten. |
| F4 | `ERD.md` section 6 documented the command `npx @mermaid-js/mermaid-cli ... -w 4000` for regenerating `ERD.png`. Mermaid CLI 12.x rejects `-w`, so the documented command fails and the diagram cannot be re-rendered by following the instructions. | Documentation only; the diagram itself was correct. | **Corrected in revision 5, and the version re-pinned on 9 December 2026.** The command in `ERD.md` section 6 is now `npx --yes @mermaid-js/mermaid-cli@10.9.1 -i ERD.mmd -o ERD.png -b white -s 4`, and `ERD.png` was re-rendered with it for 27 entities. The 12.2.0 command that revision 5 named does not reproduce the published image: 12.x changes the default theme and the entity layout, so the version is pinned to the one that renders the diagram as reviewed. |
| F5 | Finding F1 was recorded as closed in versions 1.1 and 1.2, but the same defect was still present in `database-schema.md` assumption A9, which said that accepting a quotation creates no order and that there is no link from `quotation` to `sales_order`. The same document's assumption A15 and section 4.6 define the conversion link, and its revision line claimed the correction was already carried. | Text only, and it is the text the architecture cites for quotation conversion. The DDL was consistent throughout. | **Corrected in revision 6.** A9 in `database-schema.md` now describes conversion at the quoted prices, with no inventory effect until an administrator confirms the resulting order. The architecture's own A11 is unchanged. |

A fifth, smaller item was not an inconsistency but a naming gap. The database design labels its tables with nine module names, while the requirements baseline confirms seven modules. Section 12 O2 closed that gap: nine modules, with the ninth named `store_settings`. `backend-modules.md` documents the nine and the dependency direction between them.

## 14. How to read the package

1. Start here for context, approvals and open questions.
2. Read `system-diagrams.md` next. Five diagrams, each with a short explanation, give the whole shape in a few minutes.
3. Read `backend-modules.md` for the module responsibilities and the dependency rules, then `ERD-architecture-mapping.md` to see where each of the 27 tables lives.
4. Read `api-architecture.md` for the contract between the two tiers. Its section 12 also holds the React structure, routing, state and localization design.
5. Read `authentication-authorization.md` before writing any endpoint, because the permission model applies to all of them.
6. Read `key-workflows.md` for the seven flows that carry the business rules, including the transaction and locking behaviour, the sign-in and refresh flow, and the refund flow.
7. Use `architecture-decisions.md` when someone asks why a choice was made, or wants to change it.

Terminology is consistent across the files: module names are the Django app names, table names are the database names in lower case, status values are the exact strings from the data dictionary, and every decision carries the same ID it has in `architecture-decisions.md`.

## 15. Status and next steps

**Package status: Approved by the project owner on 10 December 2026.**

The work that follows this phase, now that the package is approved:

1. Read section 12 as the record of the answers. Every question there is decided, and the decision record for each one is named beside it.
2. Point at the record of the answers instead of editing the baseline, which is committed verbatim (finding F3): the pointer is in `traceability-matrix.md` section 1 and `database-schema.md` section 10 rows R1 to R6.
3. Begin implementation with the Django project skeleton, the custom user model and its first migration, then the catalog, then cart and checkout, then confirmation and billing.
4. Keep this package as the reference during implementation. When reality forces a change, change the decision record first and the code second.

No implementation, migration, SQL statement or repository push was performed as part of this phase.
