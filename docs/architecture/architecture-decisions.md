# ToolHub System Architecture: Decision Records

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `architecture-decisions.md` |
| Package | System Architecture Design Package v1.3.1 |
| Version | 1.3.1 |
| Status | **Approved** by the project owner on 10 December 2026 |
| Date | 9 December 2026, corrected and approved 10 December 2026 |
| Records | 43 decision records |
| Scope | Decisions and their reasoning. No implementation. |

## 1. How to read these records

Each record has a stable ID, a status, the context that forced the decision, the options that were considered, the decision or recommendation, and its consequences, including the ones that are inconvenient.

| Status | Meaning |
| --- | --- |
| **Approved** | Decided by the project owner, by the requirements baseline, or by the approved database design. A record that was recommended by this package and approved with it carries the date 10 December 2026. |
| **Proposed** | Recommended by this package, awaiting review. No record in this version carries it: the package was approved on 10 December 2026, so every recommendation in it is now a decision. The value stays in the legend because earlier versions used it. |
| **Pending Approval** | An open question that changes how the system is built. No record in this version carries it either: the questions that were open are answered in `architecture-overview.md` section 12. |

Statuses are used consistently across the package: the same ID in `architecture-overview.md`, `backend-modules.md` or `authentication-authorization.md` means the same record.

## 2. Index

| ID | Title | Status |
| --- | --- | --- |
| AD-01 | Modular monolith architecture | Approved |
| AD-02 | React single-page application over a DRF REST API | Approved |
| AD-03 | PostgreSQL with the Django ORM and migrations | Approved |
| AD-04 | Custom user model in the first migration, with a separate customer profile | Approved |
| AD-05 | Two role values, Super Admin as a flag | Approved |
| AD-06 | Backend module boundaries | **Approved**: nine modules, the ninth named `store_settings` |
| AD-07 | Authentication mechanism | **Approved**: hybrid JWT |
| AD-08 | Authorization enforced in the API, not in the interface | Approved principle; mechanics **approved** with the package |
| AD-09 | Stock reserved at placement, deducted at confirmation | Approved |
| AD-10 | Stock ledger with partial unique indexes for exactly-once effects | Approved |
| AD-11 | Documents snapshot their values | Approved |
| AD-12 | Order status and payment status are independent | Approved, extended in v1.1 with the partial refund state |
| AD-13 | Translation rows with a server-side fallback | Approved |
| AD-14 | The invoice is issued inside the confirmation transaction | Approved |
| AD-15 | A quoted RFQ converts into an order | Approved |
| AD-16 | A service layer inside each Django app | **Approved** (with the package, 10 December 2026) |
| AD-17 | API version in the URL path | **Approved** (with the package, 10 December 2026) |
| AD-18 | One error envelope with stable codes | **Approved** (with the package, 10 December 2026) |
| AD-19 | Cursor pagination on the catalog and order lists | **Approved** (with the package, 10 December 2026) |
| AD-20 | Money as decimal strings in JSON | **Approved** (with the package, 10 December 2026) |
| AD-21 | One React build with two route trees | **Approved** (with the package, 10 December 2026) |
| AD-22 | Same origin deployment, with a development proxy | **Approved** (with the package, 10 December 2026) |
| AD-23 | No cache, broker, queue, replica or container orchestrator | Approved |
| AD-24 | Invoice PDF rendered on demand, outside the transaction | **Approved** (with the package, 10 December 2026) |
| AD-25 | Refresh tokens rotate, are single use, and a reuse ends the family | **Approved** (owner, 9 December 2026) |
| AD-26 | Refunds are their own records, full or partial | **Approved** (owner, 9 December 2026) |
| AD-27 | Refund integrity: cumulative limit, idempotency, completed-only | **Approved** rules and mechanics |
| AD-28 | Security controls baseline: CSRF, XSS, headers, uploads, secrets, limits, audit | **Approved** |
| AD-29 | The order payment status is a derived rollup, never a hand-set value | **Approved** |
| AD-30 | A session entity, one per signed-in device, with an idle and an absolute deadline | **Approved** (owner, 9 December 2026) |
| AD-31 | Three account states, and a token version that invalidates access tokens already issued | **Approved** (owner, 9 December 2026) |
| AD-32 | One append-only audit trail for every administrative action, with two approved JSONB columns | **Approved** (owner, 9 December 2026) |
| AD-33 | Per-administrator `ALLOW` and `DENY` rows over the role baseline | **Approved** (owner, 9 December 2026) |
| AD-34 | Password reset by email for every actor, and one `account_token` table for reset and email change | **Approved** (owner, 9 December 2026) |
| AD-35 | Business approval lives on the customer profile, with resubmission after a rejection | **Approved** (owner, 9 December 2026) |
| AD-36 | Email delivery: Django's SMTP backend, after the transaction commits | **Approved** (with the package, 10 December 2026) |
| AD-37 | Customer reactivation is a Super Admin capability | **Approved** (permission matrix section 5.2, A-17, `API-072`); this record removes the contradiction |
| AD-38 | The four operations the contract adds are designed here | **Approved** (with the package, 10 December 2026) |
| AD-39 | The first-sign-in password gate is a DRF permission class | **Approved** (with the package, 10 December 2026) |
| AD-40 | Rate-limit counters live in Django's database cache | **Approved** (with the package, 10 December 2026) |
| AD-41 | Backup, restore and retention | **Approved** by the owner, 10 December 2026 |
| AD-42 | Performance and monitoring targets | **Approved** by the owner, 10 December 2026 |
| AD-43 | The Django admin site is a development tool | **Approved** by the owner, 10 December 2026 |

---

## AD-01 Modular monolith architecture

**Status:** Approved (requirements baseline section 7).

**Context.** The system has nine logical areas of responsibility, one team of three students, one deployment, and an academic deadline. It also has rules that span several areas at once, such as confirmation deducting stock and issuing an invoice in one transaction.

**Options considered.**
1. A single Django app with everything in it.
2. A modular monolith: one project, one deployment, separate apps with defined boundaries.
3. Microservices, with a service per domain and an API gateway.

**Decision.** Option 2. One Django project, one process, one database, with business modules that own their tables and expose services.

**Consequences.** Cross-module rules run in one database transaction, which is the only way to keep confirmation atomic. Deployment is a single artefact. The boundaries are conventions rather than network calls, so they must be enforced by review and by the dependency rules in `backend-modules.md`; nothing stops a careless import. Option 3 was rejected because it would move a transaction that must be atomic into a distributed protocol, and because a team of three cannot operate service discovery, message delivery guarantees and partial failure for a course project.

## AD-02 React single-page application over a DRF REST API

**Status:** Approved (requirements baseline section 7).

**Context.** Two interfaces are needed, a customer storefront and an administrative dashboard, both bilingual, both over the same data.

**Options considered.**
1. Django templates with server-rendered pages.
2. A React single-page application calling a Django REST Framework API.
3. Server-rendered React with a Node server.

**Decision.** Option 2, as approved. React with React Router, Bootstrap and Axios; DRF for the API.

**Consequences.** The frontend is a separate build with its own state, which is why the backend must be authoritative for every financial value. Two interfaces share one API and one permission model, so a rule is written once. The cost is that nothing renders without JavaScript, and search engines see an empty page, which matters for a real storefront and not for this project.

## AD-03 PostgreSQL with the Django ORM and migrations

**Status:** Approved (requirements baseline sections 7 and 9).

**Context.** The design relies on behaviour SQLite does not provide: check constraints, partial unique indexes, expression indexes, `SELECT ... FOR UPDATE`, and trigram search.

**Options considered.**
1. SQLite for development, PostgreSQL in production.
2. PostgreSQL from the first commit, through the ORM and committed migrations.
3. Hand-written SQL against PostgreSQL, without the ORM.

**Decision.** Option 2.

**Consequences.** The concurrency behaviour that the architecture depends on is exercised from day one, so a locking bug appears in development rather than in the demo. Every developer runs PostgreSQL locally, which is the main cost. Option 3 was rejected because the ORM's bind parameters are the primary defence against SQL injection, and because the schema must ship as migrations.

## AD-04 Custom user model in the first migration, with a separate customer profile

**Status:** Approved (requirements baseline section 6, database design).

**Context.** The project needs authentication data and customer data, and the two have different lifecycles. Changing the user model after the first migration is the most expensive migration in a Django project.

**Options considered.**
1. Django's default `User`, with a profile in a second table.
2. A custom user model from the first migration, holding authentication data only, with `customer_profile` for customer data.
3. One wide table holding both.

**Decision.** Option 2, with the table named `account` because `user` is reserved in PostgreSQL.

**Consequences.** Company fields, customer type and preferred language live on the profile, where the business rules for business accounts can be enforced without touching the authentication table. An administrator has an account and no profile. The cost is one extra join on most customer queries, which the indexes already cover.

## AD-05 Two role values, Super Admin as a flag

**Status:** Approved (requirements baseline section 6, database-schema section 10 R2).

**Context.** The system has customers, administrators, and an elevated administrator who may create other administrators. A third role value would need its own permission set and its own migration path.

**Options considered.**
1. Three role values: `CUSTOMER`, `ADMIN`, `SUPER_ADMIN`.
2. Two role values with `is_superuser` as the elevation.
3. A separate permissions table with per-user grants.

**Decision.** Option 2. `role` holds `CUSTOMER` or `ADMIN`; `is_superuser` marks the elevated administrator; two check constraints keep `role`, `is_staff` and `is_superuser` consistent.

**Consequences.** The permission model stays small enough to reason about, and Django's own `is_superuser` semantics apply. The cost is that a future need for a third kind of administrator, such as a read-only auditor, would need a new mechanism rather than a new role value.

## AD-06 Backend module boundaries

**Status:** **Approved** by the project owner on 9 December 2026: nine modules, with the ninth named `store_settings`.

**Context.** The requirements baseline confirms seven modules. The approved database design labels its tables with nine module names, adding `localization` and `store_settings`. The architecture has to pick one story.

**Options considered.**
1. Seven modules only: put `language` and the translation tables inside `products`, and `store_setting` inside `billing`.
2. Nine modules: add `localization` and `store_settings` as small, low-dependency modules.
3. A different split, for example a `catalog` module merging products and inventory.

**Decision.** Option 2, approved. The ninth module is named `store_settings`, not `configuration` as version 1.0 proposed, so the module name, the Django app and the table it owns all read the same. `store_settings` owns global configuration and exposes one read service and one update service; no other module reads the table or a Django setting for a commercial value. The confirmed dependency direction is `accounts` to `localization`, and `accounts` does not depend on `products`.

**Consequences.** With nine modules, `accounts` does not depend on the catalog, and the translation fallback has one home. With seven, `accounts` would import `products` to validate a language code and `orders` and `quotations` would import `billing` for a tax rate, both of which point the dependency graph the wrong way. Option 3 was rejected because inventory must be able to lock and change stock without the catalog module in the same transaction, and because the confirmed list already separates them. Option 1 is recorded in `backend-modules.md` section 9 as the road not taken, with its costs.

## AD-07 Authentication mechanism

**Status:** **Approved** by the project owner on 9 December 2026: hybrid JWT. See `authentication-authorization.md`.

**Context.** A browser-only React application, a DRF backend, a public storefront and an administrative dashboard, with a requirement that a deactivated administrator loses access immediately.

**Options considered.**
1. Django session authentication with cookies and CSRF protection.
2. JWT with an access and refresh token pair.

**Decision.** Option 2, in the hybrid form: a short-lived access token (15 minutes) held in JavaScript memory and sent as a Bearer token, and a refresh token (7 days) in a `Secure`, `HttpOnly`, `SameSite=Lax` cookie scoped to the authentication endpoints, rotated on every use, single use, with reuse detection and family revocation. The access token carries the account id and a token version and no role, so permission is always read from the account row. Session authentication was this package's recommendation in version 1.0 and is now the documented alternative, with the comparison kept in `authentication-authorization.md` section 9.

**Consequences.** A stolen refresh token is usable at most once, and a replay ends the whole family, which signs the legitimate holder out too. A database leak exposes only token hashes. Permissions are read from the database on every request, so a demoted or deactivated administrator loses access at once. The costs are real and are accepted: the team writes the rotation and reuse-detection service, the client needs a single-flight refresh queue, and the refresh and sign-out endpoints need their own CSRF defence (origin and header checks, `SameSite`, and a CORS allowlist) because they carry a cookie. Session authentication would have needed none of that custom code; it is documented in `authentication-authorization.md` section 9 with the two things the approved design buys instead.

## AD-08 Authorization enforced in the API, not in the interface

**Status:** Approved principle (requirements baseline, database-schema section 6). **The mechanics are approved** with the package on 10 December 2026.

**Context.** The frontend can hide a button, but the API can be called directly. Row-level access matters as much as role access: a customer must not read another customer's order.

**Options considered.**
1. Frontend route guards and hidden controls.
2. Permission classes plus queryset scoping on the server.
3. Database row-level security policies.

**Decision.** Option 2. Permission classes decide whether a view is reachable, and every customer-owned queryset starts from the authenticated customer, so an identifier in a URL cannot widen it.

**Consequences.** A wrong identifier produces 404 rather than 403, which avoids confirming that a document exists. Option 3 was rejected as unnecessary complexity for one application role, and because the permission rules depend on request context that is easier to express in Python.

## AD-09 Stock reserved at placement, deducted at confirmation

**Status:** Approved (database-schema assumption A1, decided in review).

**Context.** The approved rule is that creating an order does not deduct stock, and that an administrator's confirmation is what removes units. That rule alone allows two customers to order the last unit and both be accepted.

**Options considered.**
1. No reservation: check availability at checkout, deduct at confirmation, and let the administrator reject or partially fulfil the loser.
2. Reserve at placement, deduct at confirmation.
3. Deduct at placement and restore on rejection.

**Decision.** Option 2. Placement raises `quantity_reserved`; confirmation lowers both `quantity_on_hand` and `quantity_reserved`.

**Consequences.** The approved rule holds literally, because `quantity_on_hand` never changes at placement. Two customers cannot be promised the same unit. The cost is a second figure on the inventory row, a reservation deadline on the order, and a scheduled job that releases lapsed reservations. Option 3 was rejected because it contradicts the approved rule directly. Option 1 remains the simpler design if the owner prefers it, and `key-workflows.md` section 10 records what would change.

## AD-10 Stock ledger with partial unique indexes for exactly-once effects

**Status:** Approved (database design).

**Context.** "Deduct exactly once" and "release exactly once" are rules about transitions, not about a single row's state. A check constraint cannot see a previous state or a concurrent transaction.

**Options considered.**
1. A service-layer flag, such as a boolean on the order.
2. A ledger table with one partial unique index per movement kind.
3. A database trigger.

**Decision.** Option 2, with `stock_movement` recording every change and four partial unique indexes on `(sales_order_id, product_id)` filtered by `movement_type`.

**Consequences.** The guarantee survives a future code path that forgets a check, and the ledger doubles as an audit trail. The cost is one extra insert per line per transition, and a rule that every figure change must write a ledger row. Option 1 was rejected because it depends on every future caller remembering to look. Option 3 was rejected because a trigger is harder to test and to debug than a constraint plus a service.

## AD-11 Documents snapshot their values

**Status:** Approved (requirements baseline rules 16, 19, 20, 24; database design).

**Context.** A printed invoice must not change when a product is renamed, a price is corrected, the VAT rate is adjusted or an address is edited.

**Options considered.**
1. Documents reference current data and render from it.
2. Documents copy the values they print at issue time.

**Decision.** Option 2, on every document line and on the order and invoice headers.

**Consequences.** Historical documents are stable and readable without joins. The cost is duplicated text and amounts by design, which the database validation section records as a deliberate exception to normalisation. It also means a correction is a new document or a void, never an edit.

## AD-12 Order status and payment status are independent

**Status:** Approved (requirements baseline, database design).

**Context.** An order can be confirmed and unpaid, confirmed and paid, cancelled after payment, or rejected before any payment. One status column cannot express that without inventing a value per combination.

**Options considered.**
1. One status column covering both concerns.
2. Two columns with separate value lists and separate rules.
3. A payment-driven order status, where paying moves the order.

**Decision.** Option 2.

**Consequences.** A refund does not move the order, and a cancellation of an unpaid order does not invent a payment. Screens must show both, which is a small interface cost. Option 3 was rejected because it would make the order's lifecycle depend on a simulated payment, and because it cannot represent an order that is delivered but unpaid. Version 1.1 extends the payment side with a third column: `sales_order.payment_status` (four values, the order rollup), `payment.status` (five values, one attempt) and `refund.status` (four values, one refund operation). AD-29 records why they stay separate.

## AD-13 Translation rows with a server-side fallback

**Status:** Approved (requirements baseline rule 22, database design).

**Context.** Arabic and English are both required, and the catalog will eventually be imported from supplier data where more fields will need translating.

**Options considered.**
1. `name_ar` and `name_en` columns on each table.
2. One generic translation table keyed by entity type, entity id and field.
3. One translation table per translated entity.

**Decision.** Option 3, with `language`, `product_translation` and `category_translation`, and a fallback chain implemented once on the server.

**Consequences.** Adding a third language is data, not a schema change. Foreign keys stay real, so a deleted product cannot leave orphan translations. The cost is a join on every catalog read and a fallback rule that must be applied consistently, which is why it lives in one serializer mixin. Option 2 was rejected because it cannot hold a foreign key to the row it translates.

## AD-14 The invoice is issued inside the confirmation transaction

**Status:** Approved (database design, sections 4.2 and 4.3).

**Context.** The approved design requires that a confirmed order always has an invoice and that a confirmed order never exists without one.

**Options considered.**
1. Issue the invoice at order placement.
2. Issue the invoice inside the confirmation transaction.
3. Issue the invoice asynchronously after confirmation.

**Decision.** Option 2, with `billing.issue_invoice(order)` called by the `orders` service before the commit.

**Consequences.** One transaction guarantees both rows exist or neither does, and it is the single cross-module call inside a transaction in the system. The cost is a longer transaction that holds the inventory row lock for the extra inserts, which is measured in milliseconds and is why nothing else, such as PDF rendering or email, happens inside it. Option 1 was rejected because it would create invoices for orders that may be rejected. Option 3 was rejected because it allows a window where a confirmed order has no invoice.

## AD-15 A quoted RFQ converts into an order

**Status:** Approved (database-schema section 10 R1 and section 4.6; confirmed again by the project owner on 9 December 2026).

**Context.** Bulk buying runs through RFQ, which is a separate path from ordering. The requirements baseline left open whether accepting a quote creates an order. If it does not, the quoted price has nowhere to live as a transaction.

**Options considered.**
1. A quotation never becomes an order; the customer re-enters the cart at catalog prices.
2. The customer converts a quoted RFQ into an order at the quoted prices, once.
3. Acceptance automatically creates an order without a further customer action.

**Decision.** Option 2. Conversion is the customer's explicit act, it happens once, and the order it creates still waits for administrator confirmation.

**Consequences.** A quoted price is honoured and recorded. The RFQ path itself still never touches inventory; the order that conversion creates reserves stock and follows the normal confirmation path. Option 1 was rejected because the quoted price would be lost. Option 3 was rejected because it would turn an administrator's quote into an order without the customer agreeing to it.

## AD-16 A service layer inside each Django app

**Status:** **Approved** with the package on 10 December 2026.

**Context.** Django's default layout puts logic in views and models. Multi-row rules, transactions and cross-module calls fit badly in either.

**Options considered.**
1. Fat models and thin views.
2. A `services.py` and a `selectors.py` in each app, with thin views.
3. A separate domain package outside the Django apps.

**Decision.** Option 2.

**Consequences.** Each use case has one function that opens the transaction, and it can be called from an API view or from a management command without going through HTTP. Reads are separated from writes, which keeps querysets in one place. The cost is more files, and the discipline of not putting a rule back into a view. Option 1 was rejected because a model method cannot see other tables cleanly, and option 3 because it separates the code from the models it operates on for no gain at this size.

## AD-17 API version in the URL path

**Status:** **Approved** with the package on 10 December 2026.

**Context.** The API will change during the project, and the frontend and backend are deployed together.

**Options considered.**
1. No versioning.
2. Version in the URL: `/api/v1/`.
3. Version in a request header.

**Decision.** Option 2.

**Consequences.** The version is visible in logs, in the browser and in Postman. A breaking change is a new path, and adding fields stays inside the current version. Option 3 is tidier in theory and harder to debug in practice for this team.

## AD-18 One error envelope with stable codes

**Status:** **Approved** with the package on 10 December 2026.

**Context.** Two React areas consume the API, and both must react to the same failures the same way, including business conflicts such as insufficient stock.

**Options considered.**
1. DRF's default error shapes, which differ between field errors and exceptions.
2. One envelope with `code`, `message` and `details`, produced by a single exception handler.
3. HTTP status alone, with a message string.

**Decision.** Option 2, with 409 for state and stock conflicts and 400 for validation.

**Consequences.** The frontend branches on a stable code rather than on prose. The cost is a custom exception handler and a mapping table that must be maintained. Option 1 was rejected because the frontend would need to know three shapes, and option 3 because a status code cannot distinguish "not enough stock" from "already confirmed".

## AD-19 Cursor pagination on the catalog and order lists

**Status:** **Approved** with the package on 10 December 2026.

**Context.** Offset pagination costs more as pages get deeper, and the catalog is the most frequently paged list in the system.

**Options considered.**
1. Page-number pagination everywhere.
2. Cursor pagination on the catalog and customer order lists, page numbers on administrative screens.
3. No pagination, with a hard row cap.

**Decision.** Option 2.

**Consequences.** Page 200 costs the same as page 1 on the storefront, and administrative screens keep a page number that a human can reason about. The cost is two pagination behaviours to document and to test. Option 3 was rejected because a capped list silently hides data.

## AD-20 Money as decimal strings in JSON

**Status:** **Approved** with the package on 10 December 2026: the representation of an approved type (requirements baseline rule 25).

**Context.** Amounts are `NUMERIC` in the database and `Decimal` in Python. JSON has no decimal type.

**Options considered.**
1. JSON numbers.
2. JSON strings with two decimals.
3. Integer minor units, such as piastres.

**Decision.** Option 2.

**Consequences.** No client can introduce a binary rounding error by parsing a number, and a total that is one piastre out is impossible. The cost is that the frontend must parse for arithmetic and must never re-serialise an amount it did not compute. Option 1 was rejected because JavaScript numbers are binary floating point. Option 3 would work and would change every payload and the database layer's contract, which is too large a change for the benefit.

## AD-21 One React build with two route trees

**Status:** **Approved** with the package on 10 December 2026.

**Context.** The storefront and the dashboard share an API client, error handling, localization and design system, but have different audiences.

**Options considered.**
1. Two separate React applications.
2. One application with storefront routes and lazily loaded admin routes.
3. One application with no separation between the areas.

**Decision.** Option 2.

**Consequences.** One build, one deployment, one API client and one localization layer. A storefront visitor never downloads the dashboard bundle. The cost is that the admin area is one route guard away from the storefront, which is why the guard is described as a convenience and every administrative endpoint enforces the role itself.

## AD-22 Same origin deployment, with a development proxy

**Status:** **Approved** with the package on 10 December 2026, and assumed by the authentication decision.

**Context.** Session cookies are first-party only when the frontend and the API share an origin. In development they usually do not.

**Options considered.**
1. Separate origins, with CORS, credentialed requests and a `SameSite=None` cookie.
2. Same origin in production, with a development proxy that makes the browser see one origin in development too.
3. Serve the React build from Django in every environment.

**Decision.** Option 2. The frontend development server proxies `/api` to Django, and the production reverse proxy serves the built files and forwards `/api`.

**Consequences.** No CORS configuration, no third-party cookie behaviour, and the same relative API base URL in both environments. The cost is one proxy rule in the development configuration and one in the deployment, and a developer who runs the API without the proxy will see 404s that look like routing bugs. Option 3 was rejected because Django would have to serve the frontend during development, losing hot reload.

## AD-23 No cache, broker, queue, replica or container orchestrator

**Status:** Approved (requirements baseline section 7, database-schema section 5.6).

**Context.** A production system of this size often accumulates infrastructure that is not needed at the size the project actually is.

**Options considered.**
1. Add Redis, a task queue, a read replica and containers, for growth.
2. Add none of them; use scheduled management commands for the periodic jobs.
3. Add a queue only, for the expiry jobs.

**Decision.** Option 2.

**Consequences.** The deployment stays small enough to run on one host and to explain in a viva. The cost is that the expiry jobs depend on a scheduler the team must configure, and that nothing is asynchronous, which is acceptable because the two slow operations, the invoice PDF and the account email, are rendered on request and sent after the commit respectively. There are two periodic jobs, not one: `orders.expire_reservations` releases lapsed stock reservations, and `quotations.expire_lapsed` moves lapsed quotations to `EXPIRED`. Both are separate management commands invoked by the host scheduler, and neither calls the other. Each of these can be added later behind the same service boundary if a measurement justifies it.

This decision is about infrastructure, not about every use of memory. Django's database cache is a table in the same database, so counting rate-limit attempts in it adds no cache server and no second service (AD-40).

## AD-24 Invoice PDF rendered on demand, outside the transaction

**Status:** **Approved** by the project owner (Ibrahim) on 10 December 2026 (on-demand rendering approved with the package; PDF rendering library selection `fpdf2` + `uharfbuzz` formally approved on 10 December 2026 following the technical spike).

**Context.** Customers and administrators need a printable invoice and a downloadable bilingual (Arabic/English) PDF (`API-063`). The invoice rows are immutable once issued.

**Options considered.**
1. Render the PDF inside the confirmation transaction and store the file.
2. Render on demand from the stored rows, outside any transaction.
3. Store the PDF and also render on demand.

**Decision.** Option 2, implemented programmatically using **`fpdf2`** with **`uharfbuzz`** for OpenType Arabic shaping and Unicode BiDi text handling.

**Approved Technical Baseline (Spike Reference: `docs/project-management/technical-spikes/pdf-rendering-library-evaluation.md`).**
- **PDF engine:** `fpdf2` (tested spike version: `2.9.0`).
- **Arabic shaping / BiDi:** `uharfbuzz` (tested spike version: `0.57.0`).
- **Initial font candidate:** Amiri Regular and Amiri Bold, licensed under SIL Open Font License 1.1.
- **Rendering strategy:** On-demand, in-memory PDF byte generation (`pdf.output()`), strictly outside database transactions.
- **Tested baseline vs. production pins:** `fpdf2==2.9.0` and `uharfbuzz==0.57.0` are recorded strictly as the spike-tested baseline; actual production dependency pins must be established and verified when Phase 2 implementation dependencies are introduced.

**Rationale.**
- Correct Arabic glyph shaping and connected letters in the tested bilingual dataset.
- Correct top-to-bottom multi-line RTL table wrapping (unlike `ReportLab` + `arabic-reshaper` + `python-bidi`, which reversed wrapped lines).
- Correct mixed Arabic/English paragraph rendering without manual segment splitting.
- Zero external native OS libraries required in the tested Windows environment (unlike `WeasyPrint`, which failed on Windows import due to missing `libgobject-2.0-0` / GTK3 DLLs).
- Suitable in-memory byte output matching `API-063` and transaction-isolation requirements.

**Implementation Constraints.**
1. **Directional isolation:** Invoice formatting must handle LTR sequences inside RTL Arabic text (invoice numbers, SKUs, dates, tax registration numbers, and currency values). Unicode directional isolates (`U+2066` and `U+2069`) are a proposed mitigation from the spike; their behavior must be verified against actual generated PDFs and regression tests rather than assumed.
2. **Font packaging:** Production must not rely on OS-installed fonts. Selected font files must be bundled with the application, preserving the applicable SIL OFL 1.1 license file and attribution requirements.
3. **Linux verification:** Because the spike was executed on Windows only, a Linux smoke test must be included in implementation/CI acceptance criteria before production readiness.
4. **Dependency reproducibility:** Preserve `fpdf2==2.9.0` and `uharfbuzz==0.57.0` as the spike baseline and verify final production pins when introducing Phase 2 dependencies.
5. **Programmatic PDF layout:** Invoice layout is maintained programmatically in Python using `fpdf2`, not through Django HTML/CSS templates.

**Consequences.** Nothing slow happens while inventory rows are locked, and no file storage is needed for a document that can be regenerated exactly from its own rows. The cost is CPU per download, programmatic layout maintenance in Python, and mandatory bilingual RTL/BiDi visual regression and Linux smoke testing, plus the fact that a change to the layout changes the appearance of old invoices, which is acceptable because the amounts and the parties are stored, not rendered from current data. Option 1 was rejected because it would hold row locks during a rendering job.

---

## AD-25 Refresh tokens rotate, are single use, and a reuse ends the session

**Status:** **Approved** by the project owner on 9 December 2026, as part of the authentication decision.

**Context.** A refresh token is the long-lived half of the pair. If it is a signed value that the server trusts until it expires, a stolen token gives an attacker a session for its whole lifetime, and nothing reveals the theft. The approved design already stores one row per issued refresh token, so the question is what those rows are for.

**Options considered.**
1. A long-lived refresh token, not rotated, with a blacklist consulted on refresh.
2. A refresh token rotated on every use, single use, with reuse detection and family revocation.
3. A long-lived refresh token with no server-side record at all.

**Decision.** Option 2, amended the same day by AD-30: the chain lives inside a session, so the unit that is revoked is one device rather than a bare family id.

**Consequences.** Every refresh costs one insert and one update, and `refresh_token.session_id` links the chain, so the rotation history is auditable. A token presented twice is treated as stolen: that session is revoked, which signs out the legitimate holder of that device as well. That is the intended trade, because the alternative leaves an attacker with a working session. Two clients refreshing with the same token at the same moment is the reuse case, so the client must keep one refresh in flight and queue the rest. The owner also decided there is no backend grace window: an ambiguous refresh is treated as a session expiry, and a rotated token is never reused. Option 3 was rejected because a token the server cannot revoke is a session the server cannot end, and because reuse cannot be detected without a row.

## AD-26 Refunds are their own records, full or partial

**Status:** **Approved** by the project owner on 9 December 2026.

**Context.** Version 1.0 modelled a refund as a flag on the payment: one completed payment, cancelled, marked `REFUNDED`. The owner put refunds in scope as full and partial, several against one payment, with a final refund that completes the balance.

**Options considered.**
1. A status flag on `payment` plus a `refunded_at` timestamp, as in version 1.0.
2. A `refund` table with one row per refund operation, and `payment.refunded_amount` as the running total.
3. A separate refund document with its own lines per order line.

**Decision.** Option 2.

**Consequences.** A payment can carry several refunds, each with its own amount, reason, requester, processor and status, and the audit trail is the rows themselves. The invoice is untouched: a refund is not an invoice correction, and credit notes are explicitly out of scope (A36). Option 3 was rejected for this scope because a refund against a payment does not need to re-allocate amounts to lines, and it would double the document machinery for no business rule the project has. The order's payment rollup is recomputed from the payments and refunds after every change (AD-29).

## AD-27 Refund integrity: cumulative limit, idempotency, completed-only

**Status:** Approved rules. **The mechanics below are approved** with the package on 10 December 2026.

**Context.** Three ways a refund system goes wrong: it refunds more than was paid, it refunds twice for one request, or it treats a failed attempt as money moved. All three are cheap to prevent in the schema and expensive to correct afterwards.

**Options considered.**
1. Application checks only.
2. Database constraints plus a row lock in the service.
3. Constraints, a lock, and a client-supplied idempotency key.

**Decision.** Option 3.

**Consequences.** `ck_payment_refunded_amount_range` refuses a total above the paid amount and below zero, `ck_payment_refund_consistency` refuses a status that disagrees with the total, `uq_refund_idempotency` refuses a duplicate key for the same payment, and the service reads the remaining balance under `SELECT ... FOR UPDATE` so two concurrent partial refunds cannot both consume it. Only a `COMPLETED` refund increments `payment.refunded_amount`; a pending, failed or rejected refund leaves it untouched. A refund does not restock (A35), so the stock ledger and the money record cannot drift into each other.

## AD-28 Security controls baseline: CSRF, XSS, headers, uploads, secrets, limits, audit

**Status:** **Approved** by the project owner on 9 December 2026, as part of the authentication decision.

**Context.** The approved mechanism has two kinds of endpoint: those authenticated by a Bearer header, and those that carry a cookie. Treating them the same is how a project ends up with a CSRF hole on one and a token in `localStorage` on the other.

**Options considered.**
1. One CSRF strategy for every endpoint.
2. Separate rules per credential type, with the cookie endpoints defended by origin and header checks.
3. Rely on `SameSite` alone.

**Decision.** Option 2, with this baseline: Bearer endpoints need no CSRF token because a header is not attached automatically; the refresh, sign-out, sign-in and registration endpoints require an allowed `Origin` (or `Referer`), a custom `X-Requested-With` header, `SameSite=Lax`, and a CORS allowlist with no wildcard. `HttpOnly` is recorded honestly: it stops a script reading the refresh token, and it does not stop a script acting as the user while the page is open, which is why escaping by default, no `dangerouslySetInnerHTML`, a CSP without `unsafe-inline` and dependency review are part of the same decision.

**Consequences.** The defence is four independent checks rather than one, which costs a few lines in a shared decorator and removes the single point of failure. Option 3 was rejected because `SameSite` behaviour varies with browser and with older clients. The rest of the baseline is fixed here so it is not rediscovered per endpoint: password hashing with Django's hasher and its validators, rate limits on sign in, registration, refresh, password change and refunds, secrets from the environment with `.env` ignored, uploads restricted by type and size with re-encoding and a generated name, least privilege for the database role, and append-only audit rows for sign-in, administrative transitions, payments and refunds. Section 8 of `authentication-authorization.md` holds the full list.

## AD-29 The order payment status is a derived rollup, never a hand-set value

**Status:** **Approved** by the project owner on 9 December 2026, as part of the refund decision.

**Context.** Three columns describe money, and version 1.0's database text mixed two of them in assumption A26. With partial refunds in scope, the order-level column has four values and the payment column has five, and a screen or a service that sets either one by hand will eventually disagree with the rows underneath.

**Options considered.**
1. One status column for everything, as version 1.0's A26 text implied.
2. Three columns, each with its own value list, and the order column derived by one function.
3. Three columns, with the order column updated wherever a payment or refund is written.

**Decision.** Option 2.

**Consequences.** `sales_order.payment_status` is recomputed, in the same transaction, from the completed payments and the completed refunds, by one service function in `billing`. `payment.status` describes one attempt. `refund.status` describes one refund operation. No endpoint accepts a payment status as input. Option 3 was rejected because the rule would then exist in as many places as there are writers, and the first one to be forgotten produces an order that says `PAID` with a refund against it. The database keeps the three value lists as check constraints so an out-of-set value cannot be stored even by a migration.


## AD-30 A session entity, one per signed-in device

**Status:** **Approved** by the project owner on 9 December 2026.

**Context.** The approved authentication design stored one `refresh_token` row per issued token, linked into a chain by a `family_id` UUID that had no row of its own. That answered "is this token still valid" and nothing else. It could not answer "where am I signed in", could not end one device without ending every device, and could not express two different deadlines, because a bare id cannot carry a start time, a last use or a device description.

**Options considered.**
1. Keep the bare `family_id` and derive the session list from the token rows.
2. Add a `session` table, one row per sign-in, with the refresh tokens belonging to it.
3. Keep one refresh token per device, not rotated, and treat the row as the session.

**Decision.** Option 2.

**Consequences.** A session holds `started_at`, `last_used_at`, `idle_expires_at`, `absolute_expires_at`, the device description and the revocation state. The idle window is one day from the last refresh and the absolute window is seven days from sign-in; rotation moves the first and never the second, and `ck_session_absolute_window` and `ck_session_idle_window` hold both in the row rather than in configuration. A detected reuse revokes that session only, so a replayed token on one device does not sign the customer out everywhere. `refresh_token.session_id` replaces `family_id`, and `user_agent` and `ip_address` move to the session, where they describe one device instead of being repeated on every rotation row. Option 1 was rejected because the session list would be a window function over the token table and the two deadlines would have no home. Option 3 was rejected because it gives up rotation, and with it reuse detection.

## AD-31 Three account states, and a token version that invalidates access tokens already issued

**Status:** **Approved** by the project owner on 9 December 2026.

**Context.** `account.is_active` was a boolean. It could not distinguish a temporary suspension from a permanent closure, and the two are different events with different audit and support consequences. Separately, a password change revoked every refresh token but left access tokens alive for up to fifteen minutes, which is exactly the window an attacker who has just been locked out would use.

**Options considered.**
1. Keep `is_active`, and treat every inactive account the same.
2. Add `account.status` with three values, and add `account.token_version` for access-token invalidation.
3. Add a blacklist table of revoked access-token identifiers.

**Decision.** Option 2.

**Consequences.** `account.status` is `ACTIVE`, `SUSPENDED` or `DEACTIVATED`, with `ck_account_status` and `ix_account_role_status` in place of `ix_account_role_active`. The allowed transitions are enforced in the service layer, because a constraint can see a row's state but not the path it took. `account.token_version` is raised on a password change, a password reset, an email change, a forced sign-out, a suspension and a deactivation; the access token carries the version it was issued with and the permission layer compares it on every request, so invalidation is immediate and needs no per-request lookup of anything but the account row it already reads. Option 3 was rejected because a blacklist grows with every sign-out and has to be consulted on every request, which is a worse trade than one integer on a row that is read anyway.

## AD-32 One append-only audit trail, with two approved JSONB columns

**Status:** **Approved** by the project owner on 9 December 2026.

**Context.** The design recorded stock movements and nothing else. No table answered "who suspended this customer, when, and what did the record say before". Business approval, permission changes, status changes, resets and content edits all need that answer, and an application log file does not survive a redeploy or a container.

**Options considered.**
1. A per-module history table for each entity that needs one.
2. One central `audit_log`, with the changed fields stored in two `JSONB` columns.
3. One central `audit_log`, with a fixed set of columns for every possible field.

**Decision.** Option 2. The two `JSONB` columns are an explicitly approved exception to the design's no-`JSONB` convention, recorded as such in `database-schema.md` section 2.

**Consequences.** Every administrative action writes one row, in the same transaction as the change, with the actor, the actor's role at the time, the action code, the target, the outcome, the reason and the values before and after. A refused action writes a `FAILURE` row after its transaction rolls back. `ck_audit_log_no_secrets` rejects a value map that carries a credential key, and `ck_audit_log_failure_changed_nothing` stops a failure claiming values after it. The table is append only: the application's role holds `INSERT` and `SELECT` and no `UPDATE` or `DELETE`. The action code is checked for shape but not against a closed list, because the set grows with each phase and a missing enum value would fail a real administrative action at run time. Option 1 was rejected because the same rule would be written once per module and the cross-cutting question ("what did this administrator do this month") would need a union over ten tables. Option 3 was rejected because a fixed column set cannot hold a shape that differs by action, and a serialised string could not be queried.

**Note added in version 1.3.** The approved API contract of 9 December 2026 audits more than administrative actions: it names sign in, failed sign in, sign out, refresh reuse, self-reactivation, self-closure, order placement, payment recording, refunds, permission changes and every read of the trail itself (`api-authentication-authorization.md` section 8). That wider set is what `authentication-authorization.md` section 8.7 now states. This decision is unchanged: one append-only table, the same rules, the same two `JSONB` columns. What the note records is the consequence, so it is not discovered later: an administrator granted `audit.read` can read customer sign-in rows with their IP address and user agent, and the table grows with customer traffic as well as with administrative work, which is why the owner set a twelve-month retention rule on 10 December 2026 (O15 in `architecture-overview.md`, AD-41).

## AD-33 Per-administrator `ALLOW` and `DENY` rows over the role baseline

**Status:** **Approved** by the project owner on 9 December 2026.

**Context.** Two administrators were identical. The only way to give one of them the refund queue was to give it to everybody, and there was no way to take one capability away from one administrator without inventing a fourth role.

**Options considered.**
1. Add more roles.
2. A per-account permission table with `ALLOW` and `DENY` effects over the role baseline, from a code-defined catalogue.
3. Django's built-in per-object permissions.

**Decision.** Option 2.

**Consequences.** `admin_permission` holds one row per administrator per capability, unique on `(account_id, permission_code)`, so a capability cannot be both granted and denied. `DENY` overrides the baseline, `ALLOW` adds to it, and the resolution order is fixed. The catalogue is defined in code and contains no Super Admin capability, so no row can reach a Super Admin action; `ck_admin_permission_not_self_grant` stops a grant that names its own holder, and the service refuses a row against a Super Admin's account. No row can bypass a control or an invariant: the permission layer gates endpoints and service methods and is never consulted by a constraint, a state machine or a server-side total. Option 1 was rejected because roles multiply and each combination has to be maintained. Option 3 was rejected because Django's permission tables are keyed to Django's own content types and are not part of this design.

## AD-34 Password reset by email for every actor, and one `account_token` table

**Status:** **Approved** by the project owner on 9 December 2026. This reverses the earlier position that password reset was out of scope.

**Context.** A storefront with real customers needs a recovery path that does not depend on an administrator being awake. Administrators and Super Admins need one too, and a Super Admin has to be able to unblock an administrator without ever knowing their password. An email change needs the same proof of mailbox control, so the two flows need the same kind of token.

**Options considered.**
1. Two tables, one per purpose.
2. One `account_token` table with a `purpose` column, single use, short lived, stored as a hash.
3. A signed token with no server-side row.

**Decision.** Option 2.

**Consequences.** A reset link, an email change link and a self-reactivation link are each valid for 15 minutes from issuance (`AQ-16`); `ck_account_token_short_lived` caps every token at 15 minutes in the database. Single use is a conditional update inside the transaction that performs the change, so two requests cannot both consume one link. Issuing a token invalidates the account's earlier live token of the same purpose, so only the newest link works. An email change takes the new address from the token row, never from the request body, so a stolen session cannot redirect a confirmation. Confirming either one revokes every session and raises `token_version`. The request response is identical whether or not the address matches an account, so the endpoint cannot be used to enumerate customers. SMTP becomes a real deployment dependency, recorded as AD-36 and in section 9 of `architecture-overview.md`: the message is sent after the transaction commits, never inside it. Option 1 was rejected because the two flows share every rule and differ only in the purpose and the lifetime. Option 3 was rejected because a signed token cannot be made single use or invalidated when a new one is requested.

## AD-35 Business approval lives on the customer profile

**Status:** **Approved** by the project owner on 9 December 2026.

**Context.** The design had no approval step: a business account was created and immediately held business privileges. Nothing recorded who accepted a company's commercial register number, or why an application was refused.

**Options considered.**
1. A separate `business_application` table with its own history.
2. Four columns on `customer_profile`: `approval_status`, `reviewed_by_id`, `reviewed_at` and `rejection_reason`.
3. A status column only, with the reviewer left to the audit trail.

**Decision.** Option 2.

**Consequences.** `approval_status` is `NOT_REQUIRED`, `PENDING_REVIEW`, `APPROVED` or `REJECTED`. An individual profile may only hold `NOT_REQUIRED`, a decided application must record who decided it and when, and a rejection must carry a reason the customer can act on. A rejected customer resubmits into `PENDING_REVIEW`, and the earlier decision survives in `audit_log`. A rejected registration stays a business profile; a rejected upgrade returns the profile to `INDIVIDUAL` with the company fields cleared, because the company-field constraint forbids them on an individual profile. Approval gates business privileges and never changes `account.role`. Option 1 was rejected because it would duplicate the company fields or need a second identity for the same company. Option 3 was rejected because the decision has to be readable from the row, not only from a trail someone has to join.

## AD-36 Email delivery: Django's SMTP backend, after the transaction commits

**Status:** **Approved** with the package on 10 December 2026. It adds no capability the approved flows do not already require: a password reset, an email change and a self-reactivation each need one message delivered to one address.

**Context.** Three approved flows depend on email, and version 1.2 designed none of the delivery: no component owned sending, no transport was chosen, no failure behaviour existed, and `backend-modules.md` implied a send inside the transaction that writes the token. The last of those contradicts the package's own rule that nothing slow happens inside a transaction.

**Options considered.**
1. Django's SMTP backend against a transactional provider, sending after the commit, with one retry and a logged failure.
2. A provider HTTP API behind a small adapter module, called after the commit.
3. Send inside the request transaction, as the service catalogue read in version 1.2.

**Decision.** Option 1. `accounts/mail.py` renders the message and sends it from a callback registered with `transaction.on_commit`. One retry, then the failure is logged at error level. The development and test settings use the console and in-memory backends, so no provider is needed to run the project.

**Consequences.** The token row is committed before the message leaves, so a provider failure can never roll back a token that the customer will receive, and a provider success can never leave a live link with no row behind it. A failed send is invisible to the caller, because the contract answers `202` whether or not delivery succeeded; the remedy is to request the link again, which invalidates the previous token for that purpose, so no resend endpoint is invented. The deployment gains a configuration surface: `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `EMAIL_USE_TLS` and `DEFAULT_FROM_EMAIL`, all with placeholders in `.env.example`. No `notifications` module is created: the only messages the system sends are account links, all of them sent by account flows, and a module for one function would add a dependency edge and suggest a capability the scope does not have. Option 2 was rejected because it buys provider portability the project does not need at this size, at the cost of a module and a retry path of its own. Option 3 was rejected because it holds row locks during a network call and couples token creation to provider availability.

## AD-37 Customer reactivation is a Super Admin capability

**Status:** **Approved**, by the permission matrix section 5.2, decision A-17 and the contract's `API-072`. This record removes a contradiction in the architecture rather than deciding anything new.

**Context.** The access matrix in `authentication-authorization.md` gave an ordinary Admin "read, suspend, reactivate, deactivate" on customer accounts, and the endpoint map let an Admin set a customer's status to `ACTIVE`. The approved permission matrix and the approved contract both reserve reactivation to a Super Admin, and only from `SUSPENDED`. An implementer reading only the architecture would have built the wider rule.

**Options considered.**
1. Follow the approved sources: an Admin may suspend and deactivate under `customers.deactivate`; only a Super Admin may reinstate.
2. Give Admins reinstatement and change the approved decision.

**Decision.** Option 1.

**Consequences.** Two rows of the architecture change: the access matrix and `PATCH customers/{id}/`. Suspension stays a two-person control, because the administrator who suspends cannot quietly restore the account. A customer who closed their own account is never restored by an administrator at all: that path is `auth/reactivate/`, which requires the password and an emailed single-use token. The same governance principle applies to administrator accounts through `PATCH admin/accounts/{id}/`, which is Super Admin only and refuses the caller's own account and the last active Super Admin. Option 2 was rejected because it weakens a recorded decision for operational convenience and would have to be changed in the matrix, the contract and the tests.

## AD-38 The four operations the contract adds are designed here

**Status:** **Approved** with the package on 10 December 2026, and consistent with the approved contract: none of the four changes a rule the owner has decided.

**Context.** The approved contract adds four operations to the endpoint map: `POST auth/reactivate/` (UC-AA-25), `POST me/close/` (UC-AA-16), `POST cart/merge/` (UC-AA-24) and `PATCH admin/accounts/{id}/` (UC-AA-19). Version 1.2 mentioned them in a footnote and designed none of them: no endpoint row, no service function, no screen, and no permission entry. The module boundaries and the service layer were therefore never checked against four approved operations.

**Options considered.**
1. Design all four now, in the same package.
2. Approve the package for the 80 mapped operations and defer the four.

**Decision.** Option 1. Each one gets an endpoint row, a service function in `backend-modules.md` section 8, a permission rule, a workflow and a screen: `accounts.request_reactivation` and `accounts.confirm_reactivation`, `accounts.close_account`, the existing `cart.merge_guest_cart`, and `accounts.set_admin_status`.

**Consequences.** The endpoint map covers all 84 approved operations in 77 rows, and `backend-modules.md` owns a function for every one of them. Three flows that touch credentials and sessions are now written down rather than assumed: the reactivation opens no session, the closure requires the current password and refuses while an obligation is outstanding, and administrator reinstatement restores permissions but never sessions. Deferring would have meant a package that cannot be implemented against its own contract. Option 2 was rejected because it leaves a security-sensitive flow and the mechanism behind administrator suspension undesigned, and the cost of designing them is one section in each of three documents.

## AD-39 The first-sign-in password gate is a DRF permission class

**Status:** **Approved** with the package on 10 December 2026, implementing the approved `AQ-05` gate.

**Context.** `AQ-05` requires a first-sign-in password change, and the contract answers `403 PASSWORD_CHANGE_REQUIRED` on every authenticated operation except four. Version 1.2 mentioned the gate once, in a status column, and gave it no owner: no permission class, no middleware, no service. An implementer had no place to put it.

**Options considered.**
1. A DRF permission class, listed in `DEFAULT_PERMISSION_CLASSES` after `IsAuthenticated`, with the four exemptions declared on their views.
2. Middleware.
3. An authentication class.

**Decision.** Option 1.

**Consequences.** The gate applies to every authenticated endpoint without each view having to remember it, and a new endpoint is covered the day it is written. The four exemptions are visible in one place, on the four views, so a reviewer can check them against the contract. `auth/me/` returns `must_change_password`, which is what lets the frontend route a new administrator to the change screen instead of showing a dashboard where every call answers `403`. Option 2 was rejected because middleware cannot see the resolved view or the DRF user reliably and would have to re-parse the token. Option 3 was rejected because it would make an authorization rule part of establishing identity, so a blocked request would look unauthenticated when it is authenticated and refused.

## AD-40 Rate-limit counters live in Django's database cache

**Status:** **Approved** with the package on 10 December 2026.

**Context.** `authentication-authorization.md` requires the sign-in, reset, reactivation and write limits to be counted across every application process, because the deployment may run more than one. Version 1.2 said "counted in the database", and the approved schema has no table that counts anything: `audit_log` is append-only with `INSERT` and `SELECT` only. A cache server contradicts AD-23, and per-process counters are weaker than the document claims.

**Options considered.**
1. A new business table through an approved schema revision, with a cleanup job.
2. A shared cache server, which contradicts AD-23.
3. Per-process counters in memory, which weaken the limit to "N per process".
4. Django's database cache: counters stored in a Django-owned cache table inside the same database, written through the cache backend DRF's throttling classes already use.

**Decision.** Option 4.

**Consequences.** One count across every application process, no second service, no broker and no new business table, so AD-23 stands. The cache table is Django infrastructure created by `manage.py createcachetable`; it is not one of the approved 27 tables, no module reads it, and no workflow depends on its contents, so the approved schema is untouched. Django culls expired entries on writes, and the counters are kept for seven days (AD-41), which is enough for a limit measured in minutes. The costs are honest: one write per throttled attempt, and a counter store that lives and dies with the database, which is the right trade at this size. Option 1 was rejected because it needs a schema revision and a cleanup job for data that is disposable. Option 2 was rejected because it contradicts an approved decision. Option 3 was rejected because a limit that only holds inside one process is not the control the document describes.

## AD-41 Backup, restore and retention

**Status:** **Approved** by the project owner on 10 December 2026.

**Context.** The system issues invoices, and nothing in version 1.2 said how the database behind them is protected or how long any of it is kept. The audit trail makes the question sharper: after the contract widened it to customer sign-in events, it holds personal data and grows with customer traffic.

**Options considered.**
1. A nightly logical dump to a second location, kept for thirty days, with one restore rehearsed before go-live.
2. Continuous archiving with point-in-time recovery.
3. Whatever the hosting provider offers, decided at deployment.

**Decision.** Option 1. A nightly `pg_dump` in custom format, written outside the application host, kept for thirty days. One restore is rehearsed before go-live. `audit_log` rows are kept for twelve months. The throttle cache counters are kept for seven days.

**Consequences.** The recovery point objective is up to twenty-four hours and the recovery time objective is a few hours; both are acceptable for a trading system of this size and are stated here so nobody assumes better. The nightly job is a third scheduled task beside the two expiry commands, run by the same host scheduler. Retention is a maintenance concern, not an application one: the application's database role keeps `INSERT` and `SELECT` on `audit_log` and no `DELETE`, so the twelve-month rule is applied by a scheduled maintenance task running under a separate role that holds `DELETE` on that one table. `API-081` stays true as written, because it describes the API: no endpoint deletes an audit row, and none ever will. The throttle counters need no job of their own, because they live in the cache table Django prunes on write. Option 2 was rejected because the volume does not justify the operational care it needs. Option 3 was rejected because a recovery promise made by a hosting provider is not a decision this package can record.

## AD-42 Performance and monitoring targets

**Status:** **Approved** by the project owner on 10 December 2026.

**Context.** The package explained pagination, indexes and locking and stated no target, so "fast enough" was a matter of opinion at review time and no regression could be called a regression.

**Options considered.**
1. State targets now, measured at the application, with an alert on any server error and a slow-query log.
2. Defer the numbers to the deployment phase.
3. Adopt a framework's generic targets without measuring them.

**Decision.** Option 1. p95 under 800 ms for catalog reads, p95 under 1.5 s for checkout, an alert on any 5xx response, and a slow-query log for any statement above 200 ms.

**Consequences.** The targets are measured where the user feels them, at the reverse proxy and the application, not on a developer machine. The slow-query log is a PostgreSQL setting (`log_min_duration_statement` at 200 ms), so it costs nothing in application code. The 5xx alert needs one small external check of the health endpoint plus the error log, which is the only monitoring this package requires. A catalog read means a list or a detail response, both already paginated and indexed. Nothing in the design has to change to meet these numbers; what changes is that a future change which breaks one of them is now visible. Options 2 and 3 were rejected because a target set after the code is written is a description of the code, not a requirement.

## AD-43 The Django admin site is a development tool

**Status:** **Approved** by the project owner on 10 December 2026.

**Context.** Django ships an admin site, and the question of whether it is a second operational interface had never been answered. Two administrative interfaces mean two permission models, two audit paths and a way around the dashboard's rules.

**Options considered.**
1. Enable it in production for superusers.
2. Disable it entirely.
3. Register models for development debugging only, and never route it in production.

**Decision.** Option 3. The admin site is available with `DEBUG` on, for local inspection, and production settings do not route `/django-admin/` at all.

**Consequences.** The React dashboard is the only operational interface, which is what makes the permission model, the audit trail and the password gate single and checkable. A production incident is diagnosed through the API, the logs and the database, not through an interface that bypasses every rule this package states. Option 1 was rejected because the admin site would let a superuser change rows without a service, an audit row or a permission check. Option 2 was rejected because local inspection of a fixture is genuinely useful during development.

**Package status: Approved by the project owner on 10 December 2026.**
