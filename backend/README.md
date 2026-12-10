# ToolHub Backend (Django + DRF + PostgreSQL 16)

Phase 1 Foundation of the **ToolHub** Modular Monolith backend.

## Current Phase 1 Scope

Implemented in this phase:
- Django project scaffolding (`config/`, `common/`, `requirements/`)
- PostgreSQL 16-only database configuration (SQLite is prohibited per `AD-03`)
- `apps.localization` (`language` table + seed migration for `ar` default and `en`)
- `apps.accounts` (custom User model `accounts.Account` in first migration `AD-04`, plus `customer_profile`, `address`, `session`, `refresh_token`, `audit_log`, `admin_permission`, `account_token`)
- `apps.store_settings` (`store_setting` singleton table + seed migration + atomic default-language sync)
- DRF configuration, canonical error envelope (`AD-18`), pagination (`AD-19`), and liveness probe `GET /api/v1/health/` (`API-084`)

Not yet implemented (later phases):
- `products`, `inventory`, `cart`, `orders`, `quotations`, `billing`
- Authentication/profile/admin API endpoints beyond `API-084`
- Frontend (`frontend/`)

## Prerequisites

- Python 3.12+ (tested on Python 3.15)
- PostgreSQL 16 running locally

## Setup & PostgreSQL Configuration

1. Create the PostgreSQL 16 database and user:
   ```sql
   CREATE USER toolhub_user WITH PASSWORD 'replace-with-a-local-database-password';
   CREATE DATABASE toolhub_db OWNER toolhub_user;
   ```
2. Copy `.env.example` from the repository root to `.env` and fill in local values.
3. Create a virtual environment and install dependencies:
   ```powershell
   cd backend
   py -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements/dev.txt
   ```
4. Run Django system checks:
   ```powershell
   python manage.py check
   ```
5. Apply migrations (creates `account` in the first migration and seeds `language` and `store_setting`):
   ```powershell
   python manage.py migrate
   ```
6. Create a development Super Admin:
   ```powershell
   python manage.py createsuperuser
   ```
7. Run tests (uses PostgreSQL 16 via `config.settings.test`):
   ```powershell
   pytest
   ```
8. Start the development server:
   ```powershell
   python manage.py runserver
   ```
