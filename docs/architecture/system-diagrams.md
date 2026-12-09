# ToolHub System Architecture: Diagrams

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce) |
| Document | `system-diagrams.md` |
| Package | System Architecture Design Package v1.1 |
| Version | 1.1 |
| Status | **Pending Review** |
| Date | 9 December 2026 |
| Diagrams | 5 Mermaid diagrams plus 1 rendered image |
| Rendering | Mermaid CLI 12.2.0 (`mmdc`) on headless Chrome |

## How to read this document

Each section contains one Mermaid diagram and a short explanation of what it shows and what it deliberately leaves out. The diagrams are the authoritative pictures; the image `architecture-diagrams.png` is a rendering of Diagram 2 only, and the Mermaid source stays authoritative if the two ever differ.

All five diagrams are consistent with the written architecture in the rest of the package: the same module names, the same tier names, the same table names.

---

## Diagram 1: System context

Who uses ToolHub, what the system is responsible for, and what sits outside it.

```mermaid
flowchart LR
    Guest(["Guest visitor"])
    Customer(["Customer<br/>individual or business"])
    Admin(["Administrator"])
    SuperAdmin(["Super Admin"])
    Scheduler(["Scheduler<br/>cron or task runner"])

    subgraph boundary["ToolHub system boundary"]
        direction TB
        Store["Customer storefront<br/>React"]
        Dash["Admin dashboard<br/>React"]
        API["REST API<br/>Django REST Framework"]
        Core["Business services and rules<br/>Django modules"]
        Data[("PostgreSQL 16")]
        Store --> API
        Dash --> API
        API --> Core
        Core --> Data
    end

    Guest -->|"browses catalog, no prices or stock"| Store
    Customer -->|"signs in, orders, requests quotations, views invoices"| Store
    Admin -->|"manages catalog, inventory, orders, quotations, billing"| Dash
    SuperAdmin -->|"creates administrator accounts"| Dash
    Scheduler -->|"runs the reservation expiry job"| Core
```

**What this shows.** Four human actors and one operational actor, all outside the boundary. Guests are an actor, not a database row: nothing is stored about a visitor, which is why the diagram places them outside the system box. The storefront and the dashboard are two interfaces onto one backend, not two systems.

**What is outside the boundary and absent from the diagram.** No payment gateway, no courier integration, no tax authority submission, no email or SMS provider, and no third-party identity provider. Version 1.1 integrates with nothing, which is why the context diagram is small. Adding a payment gateway later would add one node here and one adapter module in the backend; it would not change the rest of the picture.

---

## Diagram 2: High-level architecture

The three tiers, their responsibilities, and the direction of every dependency. This is the diagram rendered as `architecture-diagrams.png`.

```mermaid
flowchart LR
    subgraph client["Client tier (browser, outside the trust boundary)"]
        direction TB
        SF["Customer storefront<br/>React, React Router, Bootstrap"]
        AD["Admin dashboard<br/>React, React Router, Bootstrap"]
        AX["Axios API client<br/>base URL /api/v1<br/>credentials and CSRF header"]
        SF --> AX
        AD --> AX
    end

    subgraph server["Application tier (one Django deployment)"]
        direction TB
        JOB["Reservation expiry job<br/>management command"]
        DRF["DRF API layer<br/>routers, views, serializers<br/>authentication, permissions, validation"]
        SVC["Service layer<br/>business rules, transactions,<br/>cross-module calls"]
        ORM["Django ORM<br/>models, migrations, querysets"]
        JOB --> SVC
        DRF --> SVC
        SVC --> ORM
    end

    subgraph data["Data tier"]
        PG[("PostgreSQL 16<br/>constraints, indexes, row locks")]
    end

    AX -->|"HTTPS and JSON"| DRF
    ORM -->|"SQL"| PG
```

**What this shows.** Three tiers and one direction of dependency. The browser talks only to the DRF layer, and only over HTTPS with JSON. The DRF layer never computes a price; it validates shape, checks permission, and hands the work to a service. The service layer is where a business rule and its transaction live. The ORM is the only path to PostgreSQL, which is why SQL injection has no route through the application.

**The trust boundary.** It sits between the Axios client and the DRF layer, marked by the tier labels. Everything to the left is untrusted: request bodies, query strings, headers and cookies all arrive as claims until the API has authenticated them, checked the permission, validated the payload and re-read the authoritative values from the database.

**Two things the diagram keeps separate on purpose.** The expiry job enters through the service layer, not through the API, because it is an internal scheduled task with no HTTP request behind it. Product images are not drawn as a tier here: the application writes the files and the web server serves them, which is a deployment concern and appears in Diagram 5.

---

## Diagram 3: Frontend and backend components

How the React application is organised on one side and the Django application on the other, and which piece of each tier does what.

```mermaid
flowchart LR
    subgraph fe["React application (one build)"]
        direction TB
        Routes["Router<br/>storefront routes and admin routes"]
        Pages["Feature pages<br/>catalog, product, cart, checkout,<br/>orders, quotations, invoices, account,<br/>admin screens"]
        Shared["Shared components<br/>layout, forms, tables, feedback"]
        Ctx["Context providers<br/>auth state, locale and direction,<br/>cart summary"]
        ApiMod["API modules<br/>one file per backend resource"]
        Client["Axios instance<br/>interceptors for CSRF, errors, 401"]
        Routes --> Pages
        Pages --> Shared
        Pages --> Ctx
        Pages --> ApiMod
        ApiMod --> Client
    end

    subgraph be["Django project"]
        direction TB
        URLs["URL configuration<br/>/api/v1"]
        Views["DRF viewsets and API views"]
        Perm["Permission classes<br/>IsCustomer, IsAdmin, IsSuperAdmin"]
        Ser["Serializers<br/>shape and validation"]
        Services["Service functions<br/>rules and transactions"]
        Selectors["Selectors<br/>read querysets"]
        Models["Models<br/>27 tables across 9 modules"]
        URLs --> Views
        Views --> Perm
        Views --> Ser
        Views --> Services
        Views --> Selectors
        Services --> Models
        Selectors --> Models
    end

    Client -->|"HTTP request"| URLs
    Views -->|"JSON response"| Client
```

**What this shows.** The frontend has one place where HTTP happens (the Axios instance) and one module per backend resource above it, so a page never builds a URL by hand. The backend has a fixed request path: URL, view, permission, serializer, service or selector, model. Reads go through selectors, writes go through services. That split is what keeps a rule from being re-implemented in a view.

**Why the arrows only go one way.** The frontend imports nothing from the backend and knows nothing about tables. The backend knows nothing about React components, routes or local state. The only contract between them is the JSON API described in `api-architecture.md`.

---

## Diagram 4: Backend modular structure

The nine Django modules and the dependencies allowed between them.

```mermaid
flowchart TB
    ORD["orders<br/>sales_order, sales_order_item"]
    BILL["billing<br/>invoice, invoice_item, payment"]
    CART["cart<br/>cart, cart_item"]
    QUOT["quotations<br/>quotation, quotation_item"]
    PROD["products<br/>category, product, product_image"]
    ACCT["accounts<br/>account, customer_profile, address"]
    CFG["store_settings<br/>store_setting"]
    INV["inventory<br/>inventory, stock_movement"]
    L10N["localization<br/>language, category_translation,<br/>product_translation"]

    ORD --> BILL
    ORD --> CART
    ORD --> INV
    ORD --> PROD
    ORD --> ACCT
    ORD --> CFG
    QUOT --> PROD
    QUOT --> ACCT
    QUOT --> CFG
    QUOT --> ORD
    CART --> PROD
    CART --> ACCT
    PROD --> INV
    PROD --> L10N
    ACCT --> L10N
    CFG --> L10N
    BILL -.-> ORD
```

**What this shows.** Nine modules and the dependencies between them, drawn from the caller to the module it uses. The diagram draws code dependencies only. Foreign keys form a second graph, described in `ERD-architecture-mapping.md` section 6, and a module can sit above another in one graph and below it in the other without either graph containing a cycle. Every solid arrow is a Python import: the module at the tail calls a function or reads a queryset exposed by the module at the head. The graph has no cycle. Each node names the tables the module owns, so the diagram doubles as an ownership map. The exact purpose of each arrow is listed in the dependency table in `backend-modules.md`, and the per-table mapping is in `ERD-architecture-mapping.md`.

**The one dashed arrow.** `billing` declares its foreign key to the order as a lazy string reference and receives the order object as an argument, so it imports no `orders` code. That is how one invoice points at one order without creating a cycle. The same rule lets `orders` hold a foreign key to `quotation` without importing the quotations module, which is why that data edge is not drawn here.

**Reading the arrows in practice.** `orders` is the orchestrator of the checkout and confirmation use cases, so it depends on every module those use cases touch. `inventory`, `cart` and `billing` never import `orders`, and `quotations` imports it only to create the order during conversion. `products` calls `inventory` once, when it opens the stock position for a new product, and `inventory` imports no products code: it reaches product rows through its foreign key, which is declared as a lazy string reference. `localization` is the only module with no outgoing arrow, which is what a foundation module should look like.

**What is deliberately absent.** No event bus, no broker, no service registry, no shared domain layer above the modules. A call between two modules is an ordinary Python function call, which is the whole point of a modular monolith. The rules that keep those calls clean are in `backend-modules.md`.

---

## Diagram 5: Logical deployment

Where each piece runs, and how the pieces reach each other. This is a logical view, not a decision about a hosting provider.

```mermaid
flowchart TB
    subgraph user["User device"]
        Browser["Web browser<br/>storefront and dashboard"]
    end

    subgraph host["Application host"]
        direction TB
        Proxy["Reverse proxy or web server<br/>TLS termination<br/>serves the built React files<br/>proxies /api to the application"]
        WSGI["WSGI server<br/>gunicorn workers"]
        Django["Django application<br/>settings from environment"]
        Cron["System scheduler<br/>runs management commands"]
        Media[("Media directory<br/>product images")]
        Proxy -->|"/api/v1"| WSGI
        WSGI --> Django
        Cron -->|"expiry job"| Django
        Proxy -->|"/media"| Media
        Django -->|"writes image files"| Media
    end

    subgraph dbhost["Database host"]
        PG[("PostgreSQL 16<br/>one database, one schema")]
    end

    Browser -->|"HTTPS 443"| Proxy
    Django -->|"TCP 5432, credentials from environment"| PG
```

**What this shows.** One origin from the browser's point of view: the built React files and the API are both served through the same proxy, so cookies are first-party and the frontend calls `/api/v1/...` with a relative URL. The Django process is separate from PostgreSQL and reaches it with credentials that come from environment variables. The scheduler runs the reservation expiry command against the same application code.

**Logical, not physical.** The three boxes may be one virtual machine with a local PostgreSQL, three managed services, or anything in between. Nothing in the architecture depends on that choice, and this phase deliberately does not make it. The distinction matters because the logical view is stable while the physical view is a deployment decision that belongs to a later phase.

**What is missing on purpose.** No load balancer, no read replica, no cache server, no object storage, no container orchestrator. Each of those is a decision with a cost, and the project has no requirement that pays for it yet.

---

## Diagram consistency notes

- **Names.** Module names match the Django app names in `backend-modules.md`. Table names match `docs/database/database-schema.md`. Actor names match the requirements baseline.
- **The reservation.** Diagram 4 shows `orders` calling `inventory`, and `key-workflows.md` explains why: placing an order reserves stock and confirming it deducts stock. The two are separate transactions and separate ledger rows.
- **The invoice.** Diagram 4 shows the invoice being issued by `billing` inside the confirmation transaction started by `orders`. That is the one cross-module call inside a transaction, and it is explained in `backend-modules.md` and in `key-workflows.md`.
- **Validation.** Every Mermaid block in this package was rendered with Mermaid CLI 12.2.0 during preparation, and every block parses and renders. The rendered high-level diagram was inspected visually for legibility and for agreement with the Mermaid source.

**Package status: Pending Review.**
