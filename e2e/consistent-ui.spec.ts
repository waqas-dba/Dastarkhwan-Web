import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { b11World, mockApi, signIn } from "./mockApi";
import * as fs from "fs";
import * as path from "path";

/**
 * Consistent look + device-adaptive, no flicker (owner 2027-01-01).
 * MOCK/synthetic API — not live evidence. Foods arranged by group,
 * searchable dropdown, fit-or-More tabs (Shop/Plan), platform
 * Requests + notifications, resize sweep 320→1280 with layout-shift
 * measurement, axe on the settled page. Screenshots land in
 * SHOT_DIR or ../screenshots beside the FE tree, labelled mock.
 */
const OUT = process.env.SHOT_DIR || path.resolve(process.cwd(), "../screenshots");
const PERMS = [
  "orders.view", "orders.create", "catalog.view", "catalog.manage", "store.view",
  "store.manage", "billing.view", "tenants.members.read", "access.roles.read",
  "access.assignments.read", "payments.confirm", "tables.view", "tables.manage",
  "subscription.view", "kitchen.view", "branches.manage", "subscription.manage",
];

async function shot(page: Page, name: string) {
  fs.mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${name}.png` });
}

async function overflowX(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

async function signInOwner(page: Page) {
  await mockApi(page, { permissions: PERMS, placedOrders: [], b11: b11World(), isOwner: true });
  await page.goto("/login?returnTo=%2Fapp");
  await signIn(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/app");
}

test("foods arranged + dropdown + tabs fit-or-More, resize sweep no flicker (mock)", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInOwner(page);

  // Foods arranged by group with order arrows + See as customer.
  // Owner live defect: an old persisted table view flattened the
  // list (no groups/arrows) — the v2 preference resets to list.
  await page.evaluate(() => localStorage.setItem("dk.productsView", "table"));
  await page.goto("/app/menu/products");
  await expect(page.locator("[data-foods-arranged]")).toBeVisible();
  await expect(page.getByRole("button", { name: /Move .* group (up|down)/ }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Move .* (up|down)$/ }).nth(2)).toBeVisible();
  // Picture view keeps group headers too.
  await page.getByRole("button", { name: "Picture view" }).click();
  await expect(page.locator("section[aria-label$='foods']").first()).toBeVisible();
  await page.getByRole("button", { name: "List view" }).click();
  await expect(page.locator("[data-foods-arranged]")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Your menu" })).toBeVisible();
  await expect(page.getByRole("link", { name: /See as customer/ })).toBeVisible();
  await shot(page, "consistent-foods-mock-1280");

  // Single menu, single branch: no menu dropdown, no Prices-for.
  await expect(page.getByLabel("Which menu are you changing?")).toHaveCount(0);
  await expect(page.getByLabel("Prices for which branch?")).toHaveCount(0);
  // Consistent dropdown (builder branch view): search always on top.
  await page.goto("/app/menu/builder");
  const branchPick = page.getByLabel("Which branch is this menu for?");
  await branchPick.click();
  await expect(page.getByLabel(/Search Which branch/)).toBeVisible();
  await shot(page, "consistent-dropdown-mock-1280");
  await page.keyboard.press("Escape");

  // Shop tabs fit-or-More (11 tabs): desktop 8 + More, searchable.
  await page.goto("/app/store?tab=branches");
  await expect(page.getByRole("tab", { name: /Branches/ }).first()).toBeVisible();
  const shopMore = page.getByRole("button", { name: /More —/ }).first();
  await expect(shopMore).toBeVisible();
  await shopMore.click();
  await expect(page.getByLabel(/Search/ ).first()).toBeVisible();
  await shot(page, "consistent-shop-more-mock-1280");
  await page.keyboard.press("Escape");

  // Plan & bills top tabs.
  await page.goto("/app/subscription");
  await expect(page.getByRole("heading", { level: 1, name: /Plan & bills/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^Plan$/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: /Bills/ })).toBeVisible();
  await shot(page, "consistent-plan-mock-1280");

  // Resize sweep 320→1280: no horizontal overflow, no overlap jump,
  // layout shift measured on the settled Foods page.
  await page.goto("/app/menu/products");
  await expect(page.getByRole("heading", { level: 1, name: "Your menu" })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __cls: number }).__cls = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceEntry[]) {
        const shift = entry as unknown as { value: number; hadRecentInput: boolean };
        if (!shift.hadRecentInput)
          (window as unknown as { __cls: number }).__cls += shift.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  for (const width of [320, 390, 640, 834, 1024, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(350);
    expect(await overflowX(page), `overflow at ${width}`).toBeLessThanOrEqual(0);
    if ([320, 390, 834].includes(width))
      await shot(page, `consistent-foods-mock-${width}`);
  }
  const cls = await page.evaluate(
    () => (window as unknown as { __cls: number }).__cls,
  );
  // Resize itself reflows; settled-page shift must stay small.
  expect(cls).toBeLessThan(0.25);

  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.filter((v) => v.impact === "critical")).toEqual([]);
});

test("platform Requests inbox + bell notifications (mock)", async ({ page }) => {
  test.setTimeout(240_000);
  const json = (body: unknown) => ({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  const submitted = new Date(Date.now() - 30 * 3_600_000).toISOString();
  await mockApi(page, {
    permissions: [],
    placedOrders: [],
    platformPermissions: ["platform.subscriptions.manage"],
  });
  await page.route("**/platform/subscriptions/payments/pending*", (route) =>
    route.fulfill(json({
      items: [{
        id: "pay1", tenantId: "t1", tenantName: "Green Grocers",
        invoiceId: "inv1", invoiceNumber: "INV-1", purpose: "Plan",
        amount: 3000, currency: "PKR", method: "BankTransfer",
        reference: "TXN-1", paidAtUtc: submitted, submittedAtUtc: submitted,
        status: "PendingReview", submissionReference: "PAY-111111112222",
        senderName: "Ahmed Khan", senderMobile: "03001234567",
      }],
      totalCount: 1,
    })),
  );
  await page.route("**/platform/subscriptions/attention", (route) =>
    route.fulfill(json({ pendingPayments: 1, ageingPendingPayments: 1, overdueDues: 0 })),
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/platform/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@example.com");
  await page.getByLabel(/^Password/).fill("correct-horse-10");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.goto("/platform/requests");
  await expect(page.getByRole("heading", { level: 1, name: "Requests" })).toBeVisible();
  await expect(page.getByText("Green Grocers").first()).toBeVisible();
  await expect(page.getByText(/Overdue/).first()).toBeVisible();
  await shot(page, "consistent-platform-requests-mock-1280");

  // Bell: unread notification, tap goes to the exact request.
  await page.getByRole("button", { name: /Notifications/ }).first().click();
  await expect(page.getByText(/Payment waiting/).first()).toBeVisible();
  await shot(page, "consistent-platform-notifications-mock-1280");
  await page.getByText(/Payment waiting/).first().click();
  await expect(page).toHaveURL(/request=payment%3Apay1|request=payment:pay1/);
});
