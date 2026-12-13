import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
  use: {
    baseURL: process.env.E2E_BASE_URL || "http://127.0.0.1:3000",
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  ...(process.env.E2E_LIVE_BACKEND === "1"
    ? {}
    : {
        webServer: {
          command: "npm run start",
          env: {
            ...process.env,
            NODE_ENV: "production",
          },
          url: "http://127.0.0.1:3000/ar/",
          reuseExistingServer: false,
          timeout: 60000,
        },
      }),
});
