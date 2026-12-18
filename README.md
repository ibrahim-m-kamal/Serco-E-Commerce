# ToolHub (Serco E-Commerce)

ToolHub is a bilingual (Arabic RTL default / English LTR) B2B/B2C e-commerce and business operations platform for Serco, specializing in professional HAZET tools.

## Current Implementation Status

- **Backend (Phase 1 + Phase 2 WP-01 through WP-10):** Complete — 9 Django modular-monolith apps (`localization`, `accounts`, `store_settings`, `products`, `inventory`, `cart`, `orders`, `quotations`, `billing`), 27/27 PostgreSQL 16 tables, 84/84 API endpoints under `/api/v1/`.
- **Frontend (WP-F01 through WP-F08 + UI/UX Phases 4.2, 4.4–4.6 & 5):** Complete — React 19 + React Router 8 Framework Mode (SSR + CSR) + Vite 8 + Bootstrap 5, including bilingual RTL/LTR foundation, HAZET Design System & Light/Dark/System Theme Architecture (Phase 4.2), Authentication/Register UX & Global Toast Notifications (Phases 4.4–4.6), Public Storefront & Catalog, Cart/Checkout/Orders/Invoices/Quotations, dedicated Customer Portal (Phase 5), and full Admin Operations & Governance Dashboard (WP-F06 through WP-F08).

## Standardized Runtime Versions

Pinned in `.python-version`, `.nvmrc`, and `frontend/package.json`:

| Runtime | Standard Version | Minimum Supported |
| --- | --- | --- |
| Python | `3.13.2` | `3.13.x` |
| Node.js | `24.13.0` | `>=20.19.0` |
| npm | `11.6.2` | `>=10.x` |
| PostgreSQL | `16.x` (tested `16.16`) | `16.0` (PostgreSQL only; SQLite is prohibited) |

## Technology Stack

| Area | Implemented Stack |
| --- | --- |
| **Backend** | Python 3.13.2, Django 6.1.4, Django REST Framework 3.18.3, PostgreSQL 16, `psycopg 3.3.10`, `PyJWT`, `cryptography`, `Pillow 13.0.0`, `fpdf2 2.9.0` + `uharfbuzz 0.57.0` |
| **Frontend** | React 19.3.1 (JavaScript/JSX), React Router 8.5.4 Framework Mode, Vite 8.4.2, Bootstrap 5.3.9, React Bootstrap 2.10.10, Axios, TanStack Query 5, React Hook Form + Zod 4, Motion |
| **Testing & Quality** | `pytest 9.2.0` + `pytest-django`, Pyrefly, Vitest 5.1.2 + React Testing Library + MSW 3 + jsdom 29, Playwright 1.66.0, ESLint 9, Prettier 3 |

## Local Setup (Windows PowerShell / CMD)

### 1. Clone and Synchronize

```powershell
git clone https://github.com/ibrahim-m-kamal/Serco-E-Commerce.git
cd Serco-E-Commerce
git pull origin main
```

### 2. Environment Variables

Copy `.env.example` to `.env` at the repository root (and `frontend/.env.example` to `frontend/.env` if overriding defaults) and fill in your local PostgreSQL credentials and development secrets. Never commit `.env`.

### 3. Backend Setup & Migrations

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements/dev.txt
.\.venv\Scripts\python.exe manage.py migrate --settings=config.settings.dev
.\.venv\Scripts\python.exe manage.py runserver 127.0.0.1:8000 --settings=config.settings.dev
```

### 4. Frontend Setup & Development Server

```powershell
cd frontend
npm ci
npm run dev
```

The Vite dev server runs on `http://localhost:5173` and proxies `/api/*` and `/media/*` to `http://127.0.0.1:8000` (configurable via `VITE_DEV_PROXY_TARGET`).

## Testing & Build Commands

### Backend Validation

```powershell
cd backend
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe manage.py check --settings=config.settings.dev
.\.venv\Scripts\python.exe manage.py makemigrations --check --dry-run --settings=config.settings.dev
.\.venv\Scripts\python.exe -m pytest -q
```

### Frontend Validation

```powershell
cd frontend
npm run lint
npm test
npm run build
npm run test:e2e
```

> **Production SSR:** Always start `react-router-serve ./build/server/index.js` with `NODE_ENV=production` (handled automatically in `frontend/playwright.config.js`).
> **Live Django E2E:** Run `E2E_LIVE_BACKEND=1 npm run test:e2e` with Django running on `127.0.0.1:8000` to execute `tests/e2e/django-auth-integration.spec.js`.

## Documentation Structure

```text
docs/
├── database/            # Data model, schema (rev 8) and data dictionary
├── api/                 # Approved API contract, data models, errors and traceability
├── architecture/        # Architecture package: overview, diagrams, modules, decisions
├── use-cases/           # Use cases, permission matrix and the decision register
├── ui-ux/               # User experience and interface design
├── testing/             # Test planning and results
└── project-management/  # Planning, technical spikes, and implementation plans
```

## Team Members

- Ibrahim Mohamed
- Ahmed Sabry
- Ahmed Salah
