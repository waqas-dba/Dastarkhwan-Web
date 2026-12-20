import { expect, test, type Page } from "@playwright/test";
import { mockApi, type MockState } from "./mockApi";

/** MVP-05 platform overview (mock API, labelled): business stock
 * counts + invoiced/collected/outstanding separated by currency, the
 * two suspended definitions labelled apart, and the MVP-01 release
 * line naming the app/server pair. Runs at desktop + mobile widths
 * via the two projects; no horizontal overflow at either. */

async function stubOverview(page: Page) {
  const json = (body: unknown) => ({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  await page.route("**/platform/subscriptions/overview*", (route) =>
    route.fulfill(json({
      activeSubscriptions: 12, payingSubscriptions: 10, trialSubscriptions: 3,
      pastDueSubscriptions: 2, suspendedSubscriptions: 1, pendingSubscriptions: 4,
      periodDays: 30, generatedAtUtc: new Date().toISOString(),
      invoicedByCurrency: [
        { currency: "PKR", amount: 150000 },
        { currency: "USD", amount: 50 },
      ],
      collectedByCurrency: [{ currency: "PKR", amount: 120000 }],
      outstandingByCurrency: [
        { currency: "PKR", amount: 30000 },
        { currency: "USD", amount: 50 },
      ],
    })),
  );
  await page.route("**/platform/subscriptions/attention", (route) =>
    route.fulfill(json({
      pendingPayments: 0, ageingPendingPayments: 0, overdueDues: 0,
      trialOrGraceEndingSoon: 0, activeRenewalsDueSoon: 0, suspended: 1,
    })),
  );
  await page.route("**/version", (route) =>
    route.fulfill(json({ service: "dastarkhwan-web", version: "1.0.0", commit: "32d6ecb", builtAtUtc: null })),
  );
  await page.route("**/platform/operations/health", (route) =>
    route.fulfill(json({
      outboxes: [],
      subscriptionLifecycle: { lastSweepSucceeded: true },
      build: { service: "dastarkhwan-web", version: "1.0.0", commit: "32d6ecb", builtAtUtc: null },
    })),
  );
  await page.route("**/platform/subscriptions/launch-readiness", (route) =>
    route.fulfill(json({ ready: true, checks: [], checkedAtUtc: new Date().toISOString() })),
  );
  await page.route("**/platform/subscriptions/payments/pending*", (route) =>
    route.fulfill(json({ items: [], totalCount: 0 })),
  );
  await page.route("**/platform/subscriptions/payments/due*", (route) =>
    route.fulfill(json({ items: [], totalCount: 0 })),
  );
  await page.route("**/platform/tenants*", (route) => {
    const url = route.request().url();
    const suspended = url.includes("status=Suspended");
    return route.fulfill(json({ items: [], totalCount: suspended ? 2 : 20 }));
  });
  await page.route("**/platform/domains*", (route) =>
    route.fulfill(json({ items: [], totalCount: 0 })),
  );
}

test("overview shows stock counts, currency-separated money and the release line", async ({ page }) => {
  const s: MockState = {
    permissions: [],
    placedOrders: [],
    platformPermissions: [
      "platform.subscriptions.manage",
      "platform.support.read",
      "tenants.platform",
    ],
  };
  await mockApi(page, s);
  await stubOverview(page);
  await page.goto("/platform/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@example.com");
  await page.getByLabel(/^Password/).fill("correct-horse-10");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();

  await expect(page.getByText("Business totals")).toBeVisible();
  await expect(page.getByText("Active plans")).toBeVisible();
  await expect(page.getByText("Paying", { exact: true })).toBeVisible();
  await expect(page.getByText("On trial")).toBeVisible();
  await expect(page.getByText("Suspended subscriptions", { exact: true })).toBeVisible();
  // Currencies side by side, never summed into one figure.
  await expect(page.getByText(/Invoiced \(last 30 days\):/)).toBeVisible();
  await expect(page.locator("strong", { hasText: "150,000" })).toContainText("US$50");
  await expect(page.getByText(/Collected \(last 30 days\):/)).toBeVisible();
  await expect(page.getByText(/Still outstanding:/)).toBeVisible();
  // The two suspended definitions are labelled apart.
  await expect(page.getByText(/suspended business accounts are counted/)).toBeVisible();
  // MVP-01 release line names the pair (server sha from ops health).
  await expect(page.getByText(/Release: app [0-9a-f]{7,40}|Release: app unknown/)).toBeVisible();
  await expect(page.getByText(/server 32d6ecb/)).toBeVisible();

  if (process.env.DK_SCREENSHOT === "1") {
    const width = page.viewportSize()?.width ?? 0;
    await page.screenshot({ path: `test-results/overview-${width}.png`, fullPage: true });
  }
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
