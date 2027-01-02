import { defineConfig } from "@playwright/test";

/**
 * Browser journeys (G-07/H-06): mock-API smoke tests in real Chromium at
 * desktop (1280) and mobile (360) widths, plus the density/ARIA spec
 * (UX-052) which sweeps 320/390/768/1024 itself in its own project so
 * the other journeys are not multiplied. The API is stubbed per test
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
    // CI-timeout fix (2027-01-02, FE d7d9df3 red): no actionTimeout was
    // set, so Playwright defaulted every click/fill wait to the whole
    // per-test timeout. Recent journey specs legitimately raise that
    // ceiling (test.setTimeout 120s–900s for multi-width sweeps), which
    // silently turned one stale selector into a 3–15 minute hang —
    // doubled by the CI retry, across both projects, against the
    // 30-minute job timeout. Bound each action/navigation instead:
    // a missing element now fails in 15s with a readable error, while
    // long journeys keep their total ceiling. expect() stays 10s
    // (some specs already raise individual expects to 20s).
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: "retain-on-failure",
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [
    {
      name: "desktop-1280",
      testIgnore: /density-aria\.spec\.ts/,
      use: { viewport: { width: 1280, height: 800 } },
    },
    {
      name: "mobile-360",
      testIgnore: /density-aria\.spec\.ts/,
      use: { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true },
    },
    {
      // UX-021/023/052: overflow + >=44px targets <=1023px, compact at
      // 1024, tab keyboard pattern, one axe pass per shell (mock API).
      name: "density-aria",
      testMatch: /density-aria\.spec\.ts/,
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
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
    // tsc + vite build measured >120s on a loaded sandbox (2026-12-17);
    // 240s keeps the harness from timing out before tests start.
    timeout: 240_000,
  },
});
