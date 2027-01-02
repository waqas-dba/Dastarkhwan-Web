import { expect, test, type Page } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";
import * as fs from "fs";

/** ORD-UX-01..06 + NAV/VIS (mock API — labelled mock evidence, never
 *  live proof). SHOT_DIR/SHOT_PREFIX capture before/after screenshots;
 *  ORD_ASSERT=1 enables after-state assertions so the same spec
 *  measures the before tree. VIS measurements are printed as
 *  VIS-MEASURE JSON lines (clientWidth/innerWidth/scrollbar/container/
 *  tab rects/font/counts/heights per breakpoint). */
const OUT = process.env.SHOT_DIR || "";
const PREFIX = process.env.SHOT_PREFIX || "after";
const ASSERT = process.env.ORD_ASSERT === "1";
const PERMS = [
  "orders.view", "orders.create", "orders.update", "kitchen.view", "kitchen.update",
  "catalog.view", "store.view", "store.manage", "billing.view", "payments.confirm",
  "tables.view", "tables.manage", "subscription.view",
];
const now = Date.now();
const iso = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();
const item = (id: string, name: string, qty: number, price: number) => ({
  id, menuItemId: "item1", productName: name, quantity: qty,
  unitPrice: price, lineTotal: qty * price, modifiers: [],
});
const ORDERS = [
  { id: "o-new", orderNumber: "DK-201", orderType: 0, status: 0, customerName: "Ayesha Khan", notes: null, createdAtUtc: iso(25), items: [item("i1", "Zinger Burger", 2, 450)] },
  { id: "o-acc", orderNumber: "DK-202", orderType: 2, status: 1, customerName: "Bilal Ahmed", notes: null, createdAtUtc: iso(18), items: [item("i2", "Chicken Karahi", 1, 1200)] },
  { id: "o-prep", orderNumber: "DK-203", orderType: 3, status: 2, customerName: "Table guest", tableName: "Table 4", notes: "Less spicy", createdAtUtc: iso(12), items: [item("i3", "Seekh Kebab", 4, 300)] },
  { id: "o-ready", orderNumber: "DK-204", orderType: 0, status: 3, customerName: "Fatima Noor", notes: null, createdAtUtc: iso(8), items: [item("i4", "Mint Margarita", 2, 250)] },
  { id: "o-done", orderNumber: "DK-205", orderType: 1, status: 4, customerName: "Walk-in guest", notes: null, createdAtUtc: iso(90), items: [item("i5", "Fries", 1, 200)] },
  { id: "o-ref", orderNumber: "DK-206", orderType: 0, status: 5, customerName: "Refused guest", notes: null, createdAtUtc: iso(120), items: [item("i6", "Fries", 1, 200)] },
  { id: "o-can", orderNumber: "DK-207", orderType: 2, status: 6, customerName: "Cancelled guest", notes: null, createdAtUtc: iso(150), items: [item("i7", "Fries", 1, 200)] },
];
const STAFF_ORDER = {
  id: "o-new", orderNumber: "DK-201", branchId: "b1", branchName: "Main Branch",
  tenantId: "t1", storeId: "s1", channel: 0, orderType: 0, status: 0,
  paymentStatus: 0, fulfillmentStatus: 0, customerName: "Ayesha Khan",
  customerPhone: "03001234567", deliveryAddress: null, notes: null,
  subtotal: 900, deliveryCharge: 0, discountType: 0, discountValue: 0,
  discountAmount: 0, taxRatePercent: 0, taxAmount: 0, serviceChargeRatePercent: 0,
  serviceChargeAmount: 0, total: 900, amountPaid: 0, amountRefunded: 0,
  currency: "PKR", concurrencyStamp: "stamp1", createdAtUtc: iso(25),
  items: ORDERS[0]!.items, history: [], payments: [],
};

async function shot(page: Page, name: string) {
  if (!OUT) return;
  fs.mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${PREFIX}-${name}-${page.viewportSize()?.width}-mock.png` });
}

async function measure(page: Page, label: string) {
  const m = await page.evaluate(() => {
    const de = document.documentElement;
    const tabs = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].map((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        text: el.textContent?.trim(), x: Math.round(r.x), w: Math.round(r.width),
        h: Math.round(r.height), weight: cs.fontWeight, font: cs.fontFamily.split(",")[0],
      };
    });
    const main = document.querySelector("main");
    return {
      innerWidth: window.innerWidth, clientWidth: de.clientWidth,
      scrollbar: window.innerWidth - de.clientWidth,
      gutter: getComputedStyle(de).scrollbarGutter,
      scrollH: de.scrollHeight, innerH: window.innerHeight,
      containerW: main ? Math.round(main.getBoundingClientRect().width) : null,
      overflowX: de.scrollWidth - de.clientWidth, tabs,
    };
  });
  console.log(`VIS-MEASURE ${label} ${JSON.stringify(m)}`);
  return m;
}

test("ORD-UX work queue, detail, alerts, kitchen, back (mock)", async ({ page }) => {
  test.setTimeout(240_000);
  await mockApi(page, {
    permissions: PERMS, placedOrders: [],
    b11: b11World({ kitchenOrders: ORDERS, staffOrder: STAFF_ORDER }),
  });
  await page.goto("/login?returnTo=%2Fapp%2Forders");
  await signIn(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/app/orders");

  // VIS geometry is only meaningful once the queue has settled:
  // tabs rendered WITH their counts (the reserved count area filled)
  // on wide screens, the queue select on phones. Fixed sleeps
  // measured mid-load geometry and flaked tab widths.
  const waitForQueue = async (w: number) => {
    if (w >= 768) {
      await expect(page.getByRole("tab")).toHaveCount(7);
      await expect(page.getByRole("tab", { name: /New — accept \(\d+\)/ })).toBeVisible();
      await expect(page.getByText(/Counts cover/)).toBeVisible();
    } else {
      await expect(page.locator("#ordersStatusSelect")).toBeVisible();
    }
    await expect(page.getByText("DK-201")).toBeVisible();
  };

  // VIS: tab geometry before/after selection at each breakpoint.
  for (const w of [1440, 1280, 1024, 768, 390, 360, 320]) {
    await page.setViewportSize({ width: w, height: 900 });
    await waitForQueue(w);
    const before = await measure(page, `${PREFIX}-orders-${w}-before-select`);
    const tab = page.getByRole("tab").nth(2);
    if (await tab.isVisible().catch(() => false)) {
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(page.getByText("DK-202")).toBeVisible();
      const after = await measure(page, `${PREFIX}-orders-${w}-after-select`);
      if (ASSERT) {
        expect(after.overflowX).toBeLessThanOrEqual(0);
        // Stable tab weight: selecting must not widen tabs (flicker).
        const bw = before.tabs.map((t) => t.w);
        const aw = after.tabs.map((t) => t.w);
        expect(aw).toEqual(bw);
      }
      await page.getByRole("tab").first().click();
      await expect(page.getByRole("tab").first()).toHaveAttribute("aria-selected", "true");
      await expect(page.getByText("DK-201")).toBeVisible();
    }
    await shot(page, `orders-queue`);
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/app/orders");
  await page.waitForTimeout(800);
  if (ASSERT) {
    // One-page job-owner stages (owner 2027-01-02), not status tabs.
    const tabs = page.getByRole("tab");
    await expect(tabs).toHaveCount(7);
    await expect(tabs).toHaveText([/All/, /New — accept/, /Cooking/, /Ready — give out/, /Assign rider/, /Cash/, /Done/]);
    await expect(page.getByText(/Counts cover/)).toBeVisible();
    // Default queue is New (action-first): the overdue new order shows.
    await expect(page.getByText("DK-201")).toBeVisible();
    await expect(page.getByText(/Waiting too long/)).toBeVisible();
    await expect(page.getByText("DK-205")).toHaveCount(0);
    await expect(page.getByText("DK-207")).toHaveCount(0);
    // Preparing merges Accepted + Preparing.
    await page.getByRole("tab", { name: /Cooking/ }).click();
    await expect(page.getByText("DK-202")).toBeVisible();
    await expect(page.getByText("DK-203")).toBeVisible();
    await page.getByRole("tab", { name: /Done/ }).click();
    await expect(page.getByText("DK-205")).toBeVisible();
    await expect(page.getByText("DK-207")).toBeVisible();
    // Search finds across groups.
    await page.goto("/app/orders");
    await page.waitForTimeout(600);
    await page.getByLabel(/Search by order number/).fill("DK-205");
    await page.keyboard.press("Enter");
    await expect(page.getByText("DK-205")).toBeVisible();
  }
  await shot(page, "orders-desktop");

  // Detail from list with filters: Back returns to the same queue view.
  await page.goto("/app/orders?group=preparing");
  await page.waitForTimeout(700);
  await shot(page, "orders-preparing");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/orders");
  await page.waitForTimeout(700);
  await shot(page, "orders-mobile");
  if (ASSERT) {
    // One page: tapping a card opens its journey here, same page.
    await page.getByText("DK-201").first().click();
    await expect(page).toHaveURL(/\/app\/orders(\?|$)/);
    await expect(page.getByLabel("Order journey")).toBeVisible();
    await expect(page.getByText(/you are here/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Accept order/ })).toBeVisible();
    await shot(page, "order-detail-mobile");
    // Full order (refuse/cancel/refund/print) via More; receipt Back
    // returns to the order, order Back to the queue.
    await page.getByRole("link", { name: /More — refuse/ }).click();
    await expect(page).toHaveURL(/\/app\/orders\/o-new/);
    await page.getByRole("link", { name: /Bill \/ receipt/ }).click();
    await expect(page).toHaveURL(/receipt/);
    await shot(page, "receipt-mobile");
    await page.getByRole("link", { name: /Back to order/ }).click();
    await expect(page).toHaveURL(/\/app\/orders\/o-new$/);
    await page.getByRole("link", { name: /Back to Orders/ }).click();
    await expect(page).toHaveURL(/\/app\/orders(\?|$)/);
    // Direct entry fallback (no origin): Back still lands on Orders.
    await page.goto("/app/orders/o-new");
    await page.waitForTimeout(600);
    await page.getByRole("link", { name: /Back to Orders/ }).click();
    await expect(page).toHaveURL(/\/app\/orders$/);
  }

  // Alerts + Kitchen + Delivery surfaces.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/notifications");
  await page.waitForTimeout(700);
  await shot(page, "alerts-mobile");
  await page.goto("/app/kitchen");
  await page.waitForTimeout(800);
  await shot(page, "kitchen-mobile");
  if (ASSERT) {
    await expect(page.getByText("DK-203")).toBeVisible();
    // Kitchen never shows payment/address.
    await expect(page.getByText(/Rs\.|0300/)).toHaveCount(0);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/app/kitchen");
  await page.waitForTimeout(800);
  await shot(page, "kitchen-desktop");
  await page.goto("/app/delivery");
  await page.waitForTimeout(800);
  await shot(page, "delivery-desktop");
  await page.goto("/app/tables");
  await page.waitForTimeout(800);
  await shot(page, "tables-desktop");
});
