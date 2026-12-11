# Frontend Environment Variables

| Variable | Scope | Example | Purpose |
|---|---|---|---|
| `PUBLIC_API_BASE_URL` | Public | `/api/v1` | Same-origin browser API prefix |
| `INTERNAL_API_BASE_URL` | **Server-only** | `http://127.0.0.1:8000/api/v1` | Internal Django URL for SSR public loaders (never exposed to browser) |
| `VITE_DEV_PROXY_TARGET` | Dev server only | `http://127.0.0.1:8000` | Vite dev proxy target for `/api` and `/media` |

Never commit `.env` files or secrets. Only `.env.example` with safe placeholders is tracked.
