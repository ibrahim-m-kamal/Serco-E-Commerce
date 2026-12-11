# Frontend Testing Guide

- **Unit & Integration (`npm run test`):** Vitest + React Testing Library + jsdom + MSW (`tests/unit/`, `tests/integration/`).
- **E2E (`npm run test:e2e`):** Playwright (`tests/e2e/foundation.spec.js`) against the production SSR server (`npm run start`).
- **Lint & A11y (`npm run lint`):** ESLint with `eslint-plugin-react`, `eslint-plugin-react-hooks`, and `eslint-plugin-jsx-a11y`.
- **Formatting (`npm run format:check`):** Prettier.
