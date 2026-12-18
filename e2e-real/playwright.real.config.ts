import { defineConfig } from "@playwright/test";

/**
 * CTO-07: REAL-backend journeys. Unlike e2e/ (mock API, runs anywhere),
 * this suite talks to a live Dastarkhwan API + database and a served SPA
 * build. It is opt-in and never part of `npm run test:e2e`:
 *
 *   DK_E2E_BASE_URL=http://127.0.0.1:8080 npx playwright test -c e2e-real/playwright.real.config.ts
 *
 * DK_E2E_BASE_URL must serve BOTH the SPA and the API same-origin (the
 * production Caddy topology, or the API host with wwwroot = dist), which
 * is exactly the shape whose contract drift mock tests cannot see.
 * Point it only at a throwaway/staging database: journeys register real
 * accounts. See e2e-real/README.md.
 */
const baseURL = process.env.DK_E2E_BASE_URL;
if (!baseURL) throw new Error("DK_E2E_BASE_URL is required (real stack origin); see e2e-real/README.md");

export default defineConfig({
  testDir: ".",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  use: { baseURL, trace: "retain-on-failure", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
});
