# ToolHub

ToolHub is a planned bilingual (Arabic and English) B2B/B2C e-commerce platform specializing in professional HAZET tools. Its intended experience supports right-to-left (RTL) Arabic and left-to-right (LTR) English interfaces.

> **Current status:** ToolHub is in the planning and database design stage. No application features have been implemented or deployed.

## Business Context

Professional tools are used by both individual customers and business buyers with bulk purchasing needs. ToolHub is intended to provide a focused online destination for HAZET tools, with product discovery, standard ordering, and a request-for-quotation (RFQ) path for bulk requirements.

## Project Objectives

- Plan a bilingual e-commerce experience for Arabic- and English-speaking users.
- Support both B2C purchases and B2B bulk quotation requests.
- Establish a clear foundation for catalog, order, inventory, and document workflows.
- Plan role-appropriate customer and administrative experiences.

## Planned Features

- Guest product browsing and catalog/category discovery.
- Customer registration and login.
- Shopping cart and order placement/management.
- Bulk request for quotation (RFQ).
- Inventory management.
- Invoice and receipt generation.
- Admin dashboard.
- Arabic and English interfaces with RTL/LTR support.

These are planned capabilities; none are currently implemented.

## User Roles

- **Guest:** Browse the product catalog and categories.
- **Customer:** Register or sign in, manage a cart, place orders, and submit bulk RFQs.
- **Admin:** Manage day-to-day catalog, inventory, orders, and RFQ workflows.
- **Super Admin:** Oversee platform administration and administrative access.

Role descriptions express intended project scope, not existing functionality.

## Technology Stack

| Area | Planned technologies |
| --- | --- |
| Frontend | React.js, Bootstrap, CSS, React Router, Axios |
| Backend | Python, Django, Django REST Framework |
| Database | PostgreSQL, Django ORM |
| Development and testing | Git, GitHub, Postman, Django Testing/Pytest, React Testing Library |

## High-Level System Architecture

The planned web frontend will communicate with a Django REST Framework backend over HTTP APIs. The backend will use Django ORM to access a PostgreSQL database. The architecture is intended to keep the presentation layer, API/business services, and persistent data layer distinct. This is a high-level plan; no components have been built yet.

## Database Design

The database design is published in `docs/database/`: `ERD.md` with its rendered [ERD.png](docs/database/ERD.png), `database-schema.md` and `data-dictionary.md`. The API contract is in `docs/api/`, and the architecture package is in `docs/architecture/`, starting from `architecture-overview.md`.

## Documentation Structure

```text
docs/
├── database/            # Data model, schema and data dictionary
├── api/                 # Approved API contract, data models, errors and traceability
├── architecture/        # Architecture package: overview, diagrams, modules, decisions
├── use-cases/           # Use cases, permission matrix and the decision register
├── ui-ux/               # User experience and interface design
├── testing/             # Test planning and results
├── project-management/  # Planning and project tracking
└── screenshots/         # Approved project screenshots
```

## Team Members

- Ibrahim Mohamed
- Ahmed Sabry
- Ahmed Salah

## Project Status

**Planning and database design stage.** The repository currently contains only initial structure, configuration examples, and project documentation. No features have been implemented, and the platform has not been deployed.
