# Frontend Development Setup

## Prerequisites
- **Node.js:** `>= 20.19.0` (verified on Node `v24.19.0`, npm `11.17.0`).
- **Backend:** Django 5.2 + PostgreSQL 16 running on `http://127.0.0.1:8000` (for live API calls).

## Commands (from `frontend/`)
```bash
npm install          # Install dependencies
npm run dev          # Start Vite + React Router dev server on http://localhost:5173
npm run build        # Production client + SSR server build
npm run start        # Start production SSR server (react-router-serve)
npm run lint         # ESLint (including jsx-a11y)
npm run format:check # Prettier check
npm run test         # Vitest unit & integration tests
npm run test:e2e     # Playwright E2E tests
```
