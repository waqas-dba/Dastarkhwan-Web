import { defineConfig } from "@playwright/test";

/**
 * Browser journeys (G-07/H-06): mock-API smoke tests in real Chromium at
 * desktop (1280) and mobile (360) widths. The API is stubbed per test
 * (e2e/mockApi.ts) so no backend or database is needed; contract truth
 * stays with the vitest contract tests and the backend suites.
 *
 * PW_CHROMIUM_EXECUTABLE_PATH may point at a pre-installed Chromium when
 * the Playwright browser download is unavailable (offline sandbox/CI
 * cache); normally `npx playwright install chromium` provides it.
 */
const executablePath = process.env.PW_CHROMIUM_EXECUTABLE_PATH || undefined;

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://127.0.0.1:5173",
    trace: "retain-on-failure",
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [
    { name: "desktop-1280", use: { viewport: { width: 1280, height: 800 } } },
    { name: "mobile-360", use: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true } },
  ],
  webServer: {
    // Production build + preview, not the dev server: journeys then
    // run against what ships, and first-hit route compilation under
    // parallel workers no longer eats the per-test timeout
    // (REV-E-01: most baseline failures were dev-compile timeouts).
    command:
      "npm run build && npm run preview -- --host 127.0.0.1 --port 5173 --strictPort",
    url: "http://127.0.0.1:5173",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
