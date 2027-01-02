import { expect, test, type Page } from "@playwright/test";
import { mockApi, signIn } from "./mockApi";
import * as fs from "fs";

/** Dashboard trimmed (review 2027-01-02, mock API): Do now queue
 *  max 3, Orders now pipeline, Income total/Cash/Bank/still due +
 *  top-food line, owner commission strip, Menu 3 figures, Shop &
 *  plan, frequent tools max 5 — no hourly graph/Top foods card,
 *  no horizontal overflow at 320/390/834/1280. Screenshots SHOT_DIR. */
const OUT = process.env.SHOT_DIR || "";
const PERMS = [
  "orders.view", "orders.create", "orders.update", "catalog.view", "catalog.manage",
  "store.view", "store.manage", "billing.view", "tenants.members.read",
  "subscription.view", "subscription.payments.submit", "kitchen.view",
  "payments.confirm", "access.assignments.read",
];

const order = (
  id: string, n: string, name: string, total: number, minsAgo: number,
  status = 0, orderType = 2,
) => ({
  id, orderNumber: n, branchId: "b1", channel: 0, orderType, status,
  paymentStatus: 0, fulfillmentStatus: 0, customerName: name, total,
  currency: "PKR", amountPaid: 0,
  createdAtUtc: new Date(Date.now() - minsAgo * 60_000).toISOString(),
  tableName: orderType === 3 ? "Table 4" : null,
});

const PENDING = [
  order("o1", "DK-1042", "Muhammad Ahmed Raza", 1250, 12),
  order("o2", "DK-1043", "Fatima Noor", 840, 6, 0, 0),
  order("o3", "DK-1044", "Walk-in", 2100, 3, 0, 3),
  order("o4", "DK-1045", "Bilal Khan", 450, 2),
  order("o5", "DK-1046", "Ayesha Malik", 1600, 1, 0, 0),
];
const ACTIVE: Record<string, unknown[]> = {
  "1": [order("o6", "DK-1041", "Ali", 1250, 9, 1)],
  "2": [order("o7", "DK-1039", "Guest", 2100, 14, 2, 3)],
  "3": [order("o8", "DK-1040", "Sara", 840, 5, 3, 0)],
};

async function overrides(page: Page, empty = false) {
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/store")
      return json({ id: "s1", name: "Karahi House", slug: "karahi-house", isPublic: true, status: "Active", phone: "03001234567" });
    if (path === "/store/branches")
      return json({
        items: [{ id: "b1", name: "Gojra", code: "gojra", status: "Active", isMain: true, timezone: "Asia/Karachi", takeawayEnabled: true, dineInEnabled: true }],
        totalCount: 1, branchCount: 1, branchLimit: 5, isUnlimited: false, isOverLimit: false,
      });
    if (path === "/store/branches/b1/hours")
      return json({
        timezone: "Asia/Karachi", weekly: [], specialDates: [],
        status: {
          withinHours: true, planPaused: false, nextOpeningUtc: null,
          nextClosingUtc: new Date(Date.now() + 3 * 3600_000).toISOString(),
          evaluatedAtUtc: new Date().toISOString(),
        },
      });
    if (path === "/catalog/menus/default")
      return json({ id: "m1", name: "Main", isPublished: true, hasUnpublishedChanges: false, status: "Active" });
    if (path === "/catalog/menus/m1/publish-check")
      return json({ problems: [], warnings: [], sectionCount: 5, itemCount: 24, dealCount: 3, hasUnpublishedChanges: false, isPublished: true });
    if (path === "/catalog/menus/m1")
      return json({
        menu: { id: "m1", isPublished: true },
        sections: [{ id: "sec1", name: "Mains" }],
        items: [
          { id: "i1", productName: "Chicken Biryani", isAvailable: true },
          { id: "i2", productName: "Beef Burger", isAvailable: false },
          { id: "i3", productName: "Mint Margarita", isAvailable: false },
        ],
        branchIds: ["b1"],
      });
    if (path === "/catalog/activity/today")
      return json({
        items: [{
          id: "a1", branchName: "Gojra", actorName: "Ali", actorRole: "Manager",
          category: "prices", title: "Price changed — Chicken Karahi",
          oldValue: "Rs 800", newValue: "Rs 1,300", isLive: true, risk: true,
          occurredAtUtc: new Date().toISOString(),
        }],
        unseenCount: 6, checkCount: 1,
      });
    if (path === "/orders/counts")
      return json(empty ? { pendingConfirmation: 0, confirmed: 0, preparing: 0, ready: 0, completed: 0, rejected: 0, cancelled: 0, needsCheck: 0 } : { pendingConfirmation: 5, confirmed: 1, preparing: 1, ready: 1, completed: 18, rejected: 1, cancelled: 0, needsCheck: 0 });
    if (path === "/orders/summary")
      return json(empty ? { salesTotal: 0, totalOrders: 0, completedOrders: 0, collectedAmount: 0, outstandingAmount: 0 } : { salesTotal: 18450, totalOrders: 32, completedOrders: 26, collectedAmount: 17200, outstandingAmount: 1250 });
    if (path === "/orders/hourly-income")
      return json({
        date: url.searchParams.get("date"), branchId: url.searchParams.get("branchId"),
        timeZoneId: "Asia/Karachi", currency: "PKR",
        totalOrders: 32, completedOrders: 30, salesTotal: 18450,
        collectedAmount: 17200, outstandingAmount: 1250,
        hours: Array.from({ length: 24 }, (_, h) => {
          const sales: Record<number, number> = { 11: 700, 12: 1200, 13: 1600, 14: 1000, 15: 800, 16: 900, 17: 1300, 18: 1900, 19: 2500, 20: 2850, 21: 2300, 22: 1400 };
          return {
            hour: h, totalOrders: sales[h] ? 3 : 0, completedOrders: sales[h] ? 3 : 0,
            salesTotal: sales[h] ?? 0, collectedAmount: sales[h] ?? 0, outstandingAmount: 0,
          };
        }),
      });
    if (path === "/orders/reports/top-products")
      return json([
        { menuItemId: "i1", productName: "Chicken Biryani", quantitySold: 18, revenue: 6300, orderCount: 15 },
        { menuItemId: "i2", productName: "Beef Burger", quantitySold: 12, revenue: 4800, orderCount: 11 },
        { menuItemId: "i3", productName: "Mint Margarita", quantitySold: 10, revenue: 2000, orderCount: 9 },
      ]);
    if (path === "/orders/today-live-summary")
      return json({ deliveryToSend: 0, deliveryOnWay: 0, tablesEating: 0, tablesBillAsked: 0, cashCollected: 15900, bankCollected: 1300 });
    if (path === "/subscription/commission/summary")
      return json({
        enablementMode: "Live", hasCommissionHistory: false, openExceptionCount: 0,
        currency: "PKR", effectiveRatePercent: 2, consentRecorded: true,
        accruedUnbilled: 4280, outstandingCommission: 0, commissionCreditBalance: 0,
        nextStatementAtUtc: new Date(Date.now() + 20 * 86400000).toISOString(),
        currentPeriod: {
          periodStartUtc: new Date().toISOString(),
          periodEndUtc: new Date(Date.now() + 20 * 86400000).toISOString(),
          eligibleOrderTotal: 214000, orderCount: 312, accruedCommission: 4280,
        },
      });
    if (path === "/onboarding/status")
      return json({
        readiness: {
          scope: "tenant", tenantId: "t1", setupComplete: true, nextStep: null,
          requirements: [
            "business.created", "store.created", "store.contact", "plan.entitled",
            "branch.exists", "branch.address", "branch.pin", "branch.contact", "branch.hours",
            "branch.channel", "branch.delivery_coverage", "branch.payment_method",
            "menu.category", "menu.sellable_item", "menu.published", "store.active",
            "branch.active", "storefront.visible",
          ].map((key) => ({ key, state: "satisfied", label: key })),
        },
      });
    if (path === "/orders/notifications/unread-count") return json(3);
    if (path === "/subscription/alerts/unread-count") return json(0);
    if (path === "/subscription/current")
      return json({
        id: "sub1", planId: "plan1", planVersionId: "v1", planName: "Premium", planVersion: 1,
        status: "Active", effectiveStatus: "Active", billingCycle: "Monthly",
        agreedPrice: 2000, currency: "PKR", startsAtUtc: new Date().toISOString(),
        currentPeriodEndsAtUtc: new Date(Date.now() + 27 * 86400000).toISOString(),
        entitlements: [
          { featureKey: "reports.advanced", booleanValue: true },
          { featureKey: "store.digital_menu", booleanValue: true },
          { featureKey: "catalog.deals", booleanValue: true },
          { featureKey: "kitchen.display", booleanValue: true },
          { featureKey: "store.max_branches", numericValue: 5 },
          { featureKey: "store.max_employees_per_branch", numericValue: 5 },
        ],
      });
    if (path === "/subscription/invoices")
      return json([{
        id: "inv1", number: "INV-1", issuedAtUtc: new Date().toISOString(),
        dueAtUtc: new Date(Date.now() + 27 * 86400000).toISOString(),
        periodStartUtc: new Date().toISOString(), periodEndUtc: new Date().toISOString(),
        currency: "PKR", subtotal: 2000, total: 2000, paid: 0, outstanding: 2000,
        status: "Open", lines: [],
      }]);
    if (path === "/access/branches/b1/employee-usage")
      return json({ branchId: "b1", used: 4, limit: 5, isUnlimited: false, isConfigured: true, remaining: 1, isOverLimit: false });
    if (path === "/orders") {
      const status = url.searchParams.get("status") ?? "0";
      const items = empty ? [] : status === "0" ? PENDING : (ACTIVE[status] ?? []);
      return json({ items, totalCount: items.length, page: 1, pageSize: 30 });
    }
    const detail = [...PENDING, ...Object.values(ACTIVE).flat()].find(
      (o) => path === `/orders/${(o as { id: string }).id}`,
    ) as Record<string, unknown> | undefined;
    if (detail)
      return json({
        ...detail,
        items: [{ quantity: 2 }, { quantity: 1 }],
        concurrencyStamp: "stamp-1",
      });
    return route.fallback();
  });
}

test("today dashboard: prototype cards, no overflow at 320/390/834/1280", async ({ page }) => {
  test.setTimeout(120_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [], isOwner: true });
  await overrides(page);
  await page.goto("/login?returnTo=%2Fapp");
  await signIn(page);

  for (const width of [320, 390, 834, 1280]) {
    await page.setViewportSize({ width, height: width < 768 ? 740 : 900 });
    await page.goto("/app");
    await expect(page.getByRole("heading", { name: "Do now" })).toBeVisible();
    await expect(page.getByText("5 waiting")).toBeVisible();
    await expect(page.getByText(/\+2 more · See all/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Income today" })).toBeVisible();
    await expect(page.getByText("26 finished of 32 orders")).toBeVisible();
    await expect(page.getByText(/Peak/)).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Orders now" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Top foods today" })).toHaveCount(0);
    await expect(page.getByText(/Top food today/)).toBeVisible();
    await expect(page.getByText(/Chicken Biryani · 18 sold/)).toBeVisible();
    const strip = page.getByRole("link", { name: "Open commission billing" });
    await expect(strip).toBeVisible();
    await expect(strip).toContainText("4,280");
    await expect(page.getByRole("heading", { name: "Shop & plan" })).toBeVisible();
    await expect(page.getByText(/Premium · active/)).toBeVisible();
    await expect(page.getByRole("link", { name: /Pay bill/ })).toBeVisible();
    const tools = page.getByLabel("Frequent tools");
    await expect(tools.getByText("New order")).toHaveCount(0); // shell header/centre owns the one New order
    await expect(page.locator('a[href="/app/orders/new"]:visible')).toHaveCount(1);
    await expect(tools.getByText("Kitchen ready")).toBeVisible();
    await expect(tools.getByText("Collect cash")).toBeVisible();
    // Max 5 frequent tools incl. Pause: Share menu is the one dropped here.
    expect(await tools.locator("a, button").count()).toBeLessThanOrEqual(4);
    await page.waitForTimeout(600);

    if (OUT) {
      fs.mkdirSync(OUT, { recursive: true });
      await page.screenshot({ path: `${OUT}/today-${width}.png`, fullPage: true });
    }

    // Masonry: Menu and Shop & plan pack into columns by height —
    // equal column widths at desktop, no fixed row order.
    const shop = await page.getByLabel("Shop and plan").boundingBox();
    const menuCard = await page.getByRole("region", { name: "Menu", exact: true }).boundingBox();
    expect(shop && menuCard).toBeTruthy();
    if (width >= 1024) {
      expect(menuCard!.width).toBeGreaterThanOrEqual(shop!.width - 1);
    }
    await expect(page.getByLabel("Shop setup")).toHaveCount(0);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(0);
  }
});

test("today empty: All clear, compact balanced cards, no setup duplicates", async ({ page }) => {
  test.setTimeout(120_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [], isOwner: true });
  await overrides(page, true);
  await page.goto("/login?returnTo=%2Fapp");
  await signIn(page);
  for (const width of [1280, 834, 390, 320]) {
    await page.setViewportSize({ width, height: width < 768 ? 740 : 900 });
    await page.goto("/app");
    await expect(page.getByRole("heading", { name: "Do now" })).toBeVisible();
    await expect(page.getByText("All clear")).toBeVisible();
    await expect(page.getByText("No new orders right now")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Income today" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Orders now" })).toBeVisible();
    await expect(page.getByLabel("Shop setup")).toHaveCount(0);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `empty overflow ${width}`).toBeLessThanOrEqual(0);
    if (OUT) {
      fs.mkdirSync(OUT, { recursive: true });
      await page.screenshot({ path: `${OUT}/today-empty-${width}.png`, fullPage: true });
    }
  }
});
