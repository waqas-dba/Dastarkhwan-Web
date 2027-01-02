import { expect, test, type Page } from "@playwright/test";
import * as fs from "fs";
import { b11World, mockApi, signIn } from "./mockApi";

/**
 * Contextual shortcuts (expert main-menu app prototype 2027-01-02,
 * mock API — not live evidence): one row outside the main menu,
 * max 4, urgent first; busy = real waiting count, quiet = daily
 * use. Dashboard exempt (Today Do-now + Frequent tools already
 * carry the set). No duplicate New order / Alerts.
 * SHOT_DIR captures desktop/tablet/phone for visual comparison.
 */
const OUT = process.env.SHOT_DIR || "";
const PERMS = [
  "orders.view", "orders.create", "catalog.view", "catalog.manage", "store.view",
  "store.manage", "billing.view", "tenants.members.read", "access.roles.read",
  "access.assignments.read", "payments.confirm", "tables.view", "tables.manage",
  "subscription.view", "kitchen.view",
];

async function shot(page: Page, name: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${name} horizontal overflow`).toBeLessThanOrEqual(0);
  if (!OUT) return;
  fs.mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${name}-${page.viewportSize()?.width}-mock.png` });
}

async function signInOwner(page: Page) {
  await page.goto("/login?returnTo=%2Fapp");
  await signIn(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/app");
}

test("quiet owner: DAILY USE row on Menu, absent on Dashboard, one New order + Alerts", async ({ page }) => {
  test.setTimeout(180_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [], isOwner: true, b11: b11World() });
  await signInOwner(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  // Dashboard carries Do-now/Frequent tools instead — no second row.
  await expect(page.locator("[data-contextual-shortcuts]")).toHaveCount(0);

  await page.goto("/app/menu/products");
  const bar = page.locator("[data-contextual-shortcuts]");
  await expect(bar).toBeVisible({ timeout: 20_000 });
  await expect(bar.getByText("DAILY USE")).toBeVisible();
  await expect(bar.locator("[data-shortcut]")).toHaveCount(4);
  for (const name of [/Find order/, /Share menu/, /Mark sold out/, /Pause orders/])
    await expect(bar.getByRole("link", { name })).toBeVisible();
  await expect(bar.getByText(/New order|Alerts/)).toHaveCount(0);
  // Exactly one visible New order and one Alerts in the shell.
  await expect(page.locator('a[href="/app/orders/new"]:visible')).toHaveCount(1);
  await expect(page.locator('a[href="/app/notifications"]:visible')).toHaveCount(1);
  await shot(page, "shortcuts-quiet-desktop");

  await page.setViewportSize({ width: 834, height: 1112 });
  await expect(bar).toBeVisible();
  await shot(page, "shortcuts-quiet-tablet");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(bar).toBeVisible();
  await expect(bar.locator("[data-shortcut]")).toHaveCount(4);
  await shot(page, "shortcuts-quiet-phone");

  await page.setViewportSize({ width: 320, height: 568 });
  await expect(bar).toBeVisible();
  await shot(page, "shortcuts-quiet-phone320");
});

test("busy owner: NEEDS YOU NOW with real waiting count first", async ({ page }) => {
  test.setTimeout(180_000);
  const waiting = [1, 2, 3].map((n) => ({
    id: `w${n}`,
    orderNumber: `DK-main-20${n}`,
    orderType: 0,
    status: 0,
    customerName: `Guest ${n}`,
    notes: null,
    createdAtUtc: new Date().toISOString(),
    items: [{ id: `wi${n}`, menuItemId: "item1", productName: "Zinger Burger", quantity: 1, unitPrice: 450, lineTotal: 450, modifiers: [] }],
  }));
  await mockApi(page, {
    permissions: PERMS,
    placedOrders: [],
    isOwner: true,
    b11: b11World({ kitchenOrders: waiting }),
  });
  await signInOwner(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/app/menu/products");
  const bar = page.locator("[data-contextual-shortcuts]");
  await expect(bar.getByText("NEEDS YOU NOW")).toBeVisible({ timeout: 20_000 });
  await expect(bar.getByRole("link", { name: /3 waiting/ })).toBeVisible();
  await expect(bar.locator("[data-shortcut]")).toHaveCount(4);
  await expect(bar.getByText(/Share menu/)).toHaveCount(0);
  await shot(page, "shortcuts-busy-desktop");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(bar.getByRole("link", { name: /3 waiting/ })).toBeVisible();
  await shot(page, "shortcuts-busy-phone");

  // On Orders itself the waiting chip drops (already there).
  await page.goto("/app/orders");
  await expect(bar).toBeVisible({ timeout: 20_000 });
  await expect(bar.locator('[data-shortcut="orders"]')).toHaveCount(0);
});
