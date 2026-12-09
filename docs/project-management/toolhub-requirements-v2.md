# PROJECT ONBOARDING — TOOLHUB
## Requirements Baseline, Version 3

**Status:** this document supersedes the original onboarding message. It keeps every requirement from v1 and adds the decisions taken in review. Changes are listed in section 12.

**Version 3:** rules 1 to 25 are unchanged in meaning and number. Version 3 adds BR-26, BR-27 and BR-28, the three rules approved in review after version 2 was committed. The version 2 text is preserved in git history rather than as a second active file, and this document is the single authoritative baseline.

**Current stage:** database design is authorised. Implementation of any kind still waits for an explicitly assigned task.

---

# 1. Project Identity

**Project Name:** ToolHub

**Business Context:** Serco — الشركة المصرية المتحدة للتجارة

**Project Type:** E-commerce web application, delivered as a university software engineering project and then taken to production.

**University Context:** Software Engineering course project.

**Team Members:**
- Ibrahim Mohamed
- Ahmed Sabry
- Ahmed Salah

ToolHub is an e-commerce platform built on the real business context of Serco, an Egyptian trading business specialising in professional tools. The initial scope covers **HAZET professional hand tools**, rather than every brand and category the real business handles.

The project demonstrates a realistic e-commerce workflow: customer accounts, product browsing, carts, orders, quotations, inventory, billing and administration.

# 2. Business Background

Serco is an established Egyptian trading business with roughly 25 years of experience, associated with professional tools, particularly German tools and the HAZET brand.

It serves two customer segments:

- **B2C:** individuals buying tools for personal or professional use.
- **B2B:** businesses and organisations buying tools, potentially in bulk.

ToolHub reflects the real workflows of this business rather than a basic shopping-cart demonstration.

# 3. Product Intent

The system has two horizons, and the design must serve both without building the second one yet.

**Horizon 1 — academic deliverable.** The course project, scoped to the requirements in this document.

**Horizon 2 — production for Serco.** The team intends to take ToolHub to production for the company around the middle of next year. That is a stated intention, not a committed date, and it does not expand the scope of this document. It does change one thing: the data model must be able to grow into production without a rebuild.

The practical rule that follows from this:

> Do not build production features now. Do build the columns, constraints and boundaries that are expensive to add once real data exists.

# 4. Main Objective

Build a bilingual e-commerce application where customers browse HAZET products, register, manage carts, place orders and request quotations for bulk purchases, and where administrators manage the catalog, inventory, customers, orders, quotations and billing through a dashboard.

The system demonstrates the complete flow from product discovery to a confirmed order and a generated receipt.

# 5. Functional Requirements

## 5.1 Course minimum

User login, user registration, home page, add to cart, billing, receipt generation. The intended scope goes well beyond this minimum.

## 5.2 Customer storefront

Home page, product catalog, categories, product details, Arabic and English interfaces, registration and login, shopping cart, checkout, order placement, order history, order details, Request for Quotation, quotation history and details, invoice and receipt viewing, printable receipts and downloadable PDFs.

## 5.3 Customer types

**Individual (B2C):** a person who registers and buys.

**Business (B2B):** a representative who registers and buys on behalf of a company. A business account carries company details (see rule 20) that an individual account does not.

Both use the same shopping and ordering system. The differences are stored data and, where the rules require it, validation.

## 5.4 Guest users

Guests browse the catalog and view product information. Guests cannot see prices, cannot see stock quantities, cannot place orders, cannot request quotations, and cannot access customer orders, quotations or invoices. A guest is an anonymous visitor, not a stored user.

## 5.5 Product catalog

Products carry: SKU, Arabic and English name, description, category, price, image, active/inactive status, and inventory information. SKU is unique. Products with historical transactions are deactivated, never deleted.

## 5.6 Cart and ordering

Registered customers add products to a cart, change quantities, remove items, proceed to checkout and submit orders. The backend validates availability and calculates every financial value. The frontend is never trusted as the source of final prices or totals.

## 5.7 Request for Quotation

Customers request quotations for bulk quantities. The RFQ workflow is separate from normal ordering. An RFQ contains products and quantities, can carry customer notes, is reviewed by an admin, can receive an admin response with quoted prices and notes, can have a validity date, and never deducts inventory.

## 5.8 Inventory

Administrators manage stock. Inventory never becomes negative. Customers cannot order more than available stock. Creating an order does not deduct stock. Stock is deducted only after an admin confirms the order, and exactly once per confirmed order. All of this is enforced by the backend.

## 5.9 Orders and billing

Order creation, admin review and confirmation, order status tracking, financial totals, invoice generation, receipt generation. Order status and payment status are separate concepts. Historical order and invoice information stays accurate even if product data or prices change later.

## 5.10 Administrative dashboard

Management of products, categories, inventory, customers, orders, quotations, invoices and billing, plus basic statistics and relevant settings. This is an academic administrative dashboard, not a complete ERP.

# 6. Roles and Account Structure

**Guest** — anonymous visitor, not stored as a user.

**Customer** — registered account, individual or business. Browses, sees prices and stock, manages a cart, places orders, requests quotations.

**Admin** — authorised administrative account. Manages products, inventory, customers, orders, quotations and billing.

**Super Admin** — an Admin with elevated permissions. Can create regular Admin accounts.

There are two role values only, CUSTOMER and ADMIN. Super Admin is an elevation on an Admin account, not a third role value.

The project uses a custom User model from the first migration. Customer-specific information is separated from account and authentication information.

# 7. Technology Stack and Architecture

**Frontend:** React.js, Bootstrap, custom CSS, React Router, Axios.

**Backend:** Python, Django, Django REST Framework.

**Database:** PostgreSQL, through the Django ORM.

**Development and testing:** Git and GitHub, Postman, Django testing or pytest, React Testing Library, Figma for UI/UX.

**Project management:** Microsoft Project, JIRA.

React talks to DRF over HTTP and JSON. The backend is a modular monolith with logical modules for accounts, products, inventory, cart, orders, quotations and billing.

PostgreSQL runs locally from day one. SQLite is not an acceptable development substitute, because the design relies on behaviour SQLite does not have.

# 8. Approved Business Rules

These are project requirements, not suggestions. Rules 1 to 18 come from v1 and are unchanged. Rules 19 onwards are new.

1. All customers have the same product prices. There is no separate B2B price list.
2. Bulk purchases are handled through RFQ.
3. Admin must review and confirm an order before inventory is deducted.
4. Creating an order does not deduct stock.
5. RFQs never deduct inventory.
6. Shipping uses a fixed fee or zero. No address-based shipping calculation.
7. Public registration always creates a Customer account.
8. Admin cannot be selected during public registration.
9. Admin accounts are created through authorised administrative functionality.
10. Registered customers can see actual available stock quantities.
11. Guests cannot see prices or actual stock quantities.
12. Product SKU is unique.
13. Backend calculations are authoritative for prices and totals.
14. Customers can access only their own orders, quotations and invoices.
15. Inventory must never become negative.
16. Historical order and invoice data must not change when current product information or prices change.
17. Simulated payment methods are sufficient. No real payment gateway.
18. The system must not store credit-card information.

**New in v2**

19. **Prices are stored excluding tax.** VAT is applied as a separate amount and shown separately on orders and invoices. The VAT rate is a configuration value, never a hard-coded constant in code or a literal in a template.
20. **The VAT rate is snapshotted on each order and invoice.** A later change to the rate must not alter any historical document. The team confirms the current applicable rate with the company's accountant; the system does not assume it.
21. **Business accounts store company data:** company name, tax registration number, commercial register number, and a contact person. These are required for a business account and absent for an individual account.
22. **Bilingual content is stored in a translation table,** not in duplicated columns. Every translatable field has one row per language, and the API returns the requested language with a defined fallback.
23. **SKU is a unique string field, not a numeric key.** HAZET article numbers contain characters such as `/` and `-`. The primary key stays a separate internal identifier.
24. **Every order line and invoice line stores the price it was sold at,** as a value, not as a reference to the current product price. Rule 16 depends on this.
25. **All monetary values use a fixed-precision decimal type,** never a floating-point type, at every layer including the database column, the model field and the API payload.

26. **A refund may be full or partial, and it may never exceed what is still refundable.** The refundable amount is the payment amount minus the refunds already completed against it, and the limit is held by the billing module, which refuses a refund that would cross it.
27. **Order status, payment status and refund status are three separate fields,** each with its own lifecycle, and one never stands in for another. An order can be delivered while its payment is partly refunded, so a single status column cannot describe it.
28. **Sessions are revocable and refresh tokens are single-use.** Every refresh token is valid for exactly one rotation: using it issues a new one and retires the old one, reuse of a retired token is treated as theft and ends that session family, and an individual session or all sessions can be revoked, which stops access tokens already issued for that session immediately.

# 9. Data Model Principles

These are agreed principles for the database design. They are not a schema.

- Money is decimal with two places, in the database and in the model.
- Prices are snapshotted onto order and invoice lines at the moment of sale.
- Orders and invoices are immutable after they are issued. Corrections happen through a new document, never an edit.
- Products are deactivated, never deleted, once they carry history. Order lines protect the products they reference.
- Every table carries created and updated timestamps.
- The custom User model exists in the very first migration. Changing it later is the most expensive migration in a Django project.
- Bilingual fields live in translation rows, unique per object and language.
- Inventory quantity is a constraint-backed value that cannot go below zero, enforced in the database as well as the application.
- Every schema change ships as a committed migration. No hand-edited production database.

# 10. Database Design Goals

The database should be understandable, consistent, properly normalised, natural to express in the Django ORM, and shaped by the workflows in section 5. Small enough for a course project, complete enough to support the agreed scope, with no speculative entities.

The design starts from a clean slate. `docs/database/` currently holds only a placeholder, and the README links to an ERD that does not exist. No earlier draft is approved.

The design is reviewed and approved step by step before any model is written.

# 11. Open Decisions

Still to settle before or during the ERD:

1. **Stock between order and confirmation.** An order holds no stock, but inventory can never go negative. If two customers order the last unit and an admin confirms both, one must fail. Decide whether stock is reserved at order placement, or whether the admin rejects or partially fulfils at confirmation.
2. **Does an accepted quotation become an order?** The two paths are separate in this document and never explicitly join. If a customer accepts a quote at the quoted prices, does that create an order? If not, the quoted price has nowhere to live.
3. **How Super Admin is represented.** A flag on the user, or Django's built-in superuser flag. One answer, because the permission model and the create-admin rule depend on it.
4. **Cart and sessions.** Confirm the cart is customer-only, and decide what happens to a cart on logout or when a second session signs in.
5. **E-invoicing.** If invoices must be submitted to an electronic invoicing system, that constrains the invoice shape: sequential numbering, immutability after issue, correction by credit note. Worth confirming with the company's accountant before the invoice table is finalised.

# 12. Change Log from v1

| # | Change | Reason |
|---|---|---|
| 1 | Added section 3, Product Intent: academic now, production for Serco around mid-next-year | Confirmed by the team. It changes how much room the schema must leave. |
| 2 | Added rules 19 and 20: VAT as a separate amount, rate snapshotted per document | v1 never mentioned tax. A commercial invoice without a tax breakdown cannot be used by the real business. |
| 3 | Added rule 21: business account company fields | v1 said "stored where appropriate", which is not a specification. |
| 4 | Added rule 22 and replaced the duplicated-columns approach with a translation table | The catalog will be imported from supplier data, and more fields will need translating than product name. |
| 5 | Added rule 23: SKU is a string, not a number | HAZET article numbers contain `/` and `-`. |
| 6 | Added rules 24 and 25, and section 9 | v1 required historical accuracy (rule 16) but did not say how to achieve it. |
| 7 | Dropped the earlier suggestion of a set or kit composition table | Not a requirement in v1, and out of scope for the course project. |
| 8 | Added section 11, open decisions | These are real gaps that will produce a wrong schema if guessed. |

## Change Log from v2 to v3

| # | Change | Reason |
|---|---|---|
| 1 | Added BR-26: a refund may be full or partial and never exceeds what is still refundable | Approved in review. The refund limit was documented in the billing design but not stated as a baseline rule. |
| 2 | Added BR-27: order, payment and refund statuses are three separate fields | Approved in review. A single status column cannot describe a delivered order with a partly refunded payment. |
| 3 | Added BR-28: revocable sessions and single-use refresh tokens | Approved in review. Rotation, reuse detection and session revocation were approved authentication decisions with no baseline rule behind them. |

# 13. How We Work

- Understand the business before designing technical solutions.
- Explain important technical decisions when asked.
- Identify missing requirements and contradictions instead of filling them silently.
- Never invent business rules.
- Avoid unnecessary entities, attributes, abstractions and complexity.
- Prefer clear, maintainable, practical solutions.
- Respect the approved requirements in section 8.
- Work incrementally.
- Verify work before reporting it complete.
- Be transparent about assumptions and unresolved decisions.
- Every implementation task is explicitly assigned. Do not start additional tasks because they seem useful.
- GitHub access does not imply authorisation to change the repository. Write operations happen only on an assigned task.

# 14. Communication

Communicate in English, in clear technical language. When explaining a technical concept, separate what it is, why it is needed, how it relates to ToolHub, and whether it is an approved requirement or a suggestion. Do not hide assumptions behind terminology.
