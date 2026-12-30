import { expect, test, type Page } from "@playwright/test";
import { mockApi, signIn } from "./mockApi";
import * as fs from "fs";

/** Today home layout (mock API): working-order tiles must keep clear
 *  space inside their card boundaries at phone and desktop widths,
 *  with no horizontal overflow. Screenshots land in SHOT_DIR. */
const OUT = process.env.SHOT_DIR || "";
const PERMS = [
  "orders.view", "orders.create", "orders.update", "catalog.view", "catalog.manage",
  "store.view", "store.manage", "billing.view", "tenants.members.read",
  "subscription.view", "kitchen.view",
];

const order = (id: string, n: string, name: string, total: number, minsAgo: number) => ({
  id, orderNumber: n, branchId: "b1", channel: 0, orderType: 0, status: 0,
  paymentStatus: 0, fulfillmentStatus: 0, customerName: name, total,
  currency: "PKR", amountPaid: 0,
  createdAtUtc: new Date(Date.now() - minsAgo * 60_000).toISOString(),
  tableName: null,
});

async function overrides(page: Page) {
  await page.route("**/*", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/store") return json({ id: "s1", name: "Karahi House", slug: "karahi-house" });
    if (path === "/store/branches")
      return json({ items: [{ id: "b1", name: "Gojra", code: "gojra", status: "Active", isMain: true, timezone: "Asia/Karachi" }], totalCount: 1 });
    if (path === "/catalog/menus/default") return json({ id: "m1", isPublished: true });
    if (path === "/orders/counts")
      return json({ pendingConfirmation: 2, confirmed: 4, preparing: 7, ready: 2, completed: 18, rejected: 1, cancelled: 0 });
    if (path === "/orders/summary")
      return json({ salesTotal: 48250, totalOrders: 31, collectedAmount: 39100, outstandingAmount: 9150 });
    if (path === "/orders/notifications/unread-count") return json(3);
    if (path === "/subscription/alerts/unread-count") return json(0);
    if (path === "/orders")
      return json({
        items: [
          order("o1", "DK-1042", "Muhammad Ahmed Raza", 2450, 6),
          order("o2", "DK-1043", "Fatima Noor", 1180, 2),
        ],
        totalCount: 2,
      });
    if (path === "/orders/o1" || path === "/orders/o2")
      return json({
        ...order(path.slice(8), path.endsWith("o1") ? "DK-1042" : "DK-1043", "Guest", 2450, 6),
        items: [{ quantity: 2 }, { quantity: 1 }],
        concurrencyStamp: "stamp-1",
      });
    return route.fallback();
  });
}

test("today home: compact, no boundary crowding, no overflow", async ({ page }) => {
  test.setTimeout(120_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [] });
  await overrides(page);
  await page.goto("/login?returnTo=%2Fapp");
  await signIn(page);

  for (const width of [320, 360, 768, 1280]) {
    await page.setViewportSize({ width, height: width < 768 ? 740 : 800 });
    await page.goto("/app");
    await expect(page.getByRole("heading", { name: "Working orders" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Preparing: 7 orders/ })).toBeVisible();
    await page.waitForTimeout(600);

    if (OUT && (width === 360 || width === 1280)) {
      fs.mkdirSync(OUT, { recursive: true });
      await page.screenshot({ path: `${OUT}/today-home-${width}.png`, fullPage: true });
    }

    // Exactly one clearly visible New order action at every width:
    // centre bottom bar on phones, shell header from md up (owner
    // report 2026-12-17: none seen on small screens after dedupe).
    const newOrderLinks = page.locator('a[href="/app/orders/new"]:visible');
    if (width < 768) {
      await expect(newOrderLinks, `visible New order actions at ${width}px`).toHaveCount(1);
      const nb = await newOrderLinks.first().boundingBox();
      expect(nb && nb.y).toBeGreaterThanOrEqual(0);
      expect(nb && nb.y + nb.height).toBeLessThanOrEqual(740);
      await expect(newOrderLinks.first()).toContainText("New order");
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(0);

    // Every working-order tile keeps clear space between its label and
    // the card boundary (owner report 2026-12-17: labels touched it).
    for (const label of ["Accepted", "Preparing", "Ready"]) {
      const tile = page.getByRole("link", { name: new RegExp(`${label}:`) });
      const box = await tile.boundingBox();
      const labelBox = await tile.locator("span").last().boundingBox();
      expect(box && labelBox).toBeTruthy();
      const leftGap = labelBox!.x - box!.x;
      const rightGap = box!.x + box!.width - (labelBox!.x + labelBox!.width);
      expect(leftGap, `${label} left gap at ${width}px`).toBeGreaterThanOrEqual(8);
      expect(rightGap, `${label} right gap at ${width}px`).toBeGreaterThanOrEqual(8);
    }
  }
});
