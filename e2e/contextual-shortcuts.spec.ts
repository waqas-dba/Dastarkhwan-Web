import { expect, test, type Page } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";

/**
 * Owner ruling 2027-01-02: the DAILY USE / NEEDS YOU NOW
 * contextual shortcuts row is removed — it must not show on any
 * page. Dashboard keeps its own Do-now + Frequent tools; the
 * header keeps exactly one New order and one Alerts.
 */
const PERMS = [
  "orders.view", "orders.create", "catalog.view", "catalog.manage", "store.view",
  "store.manage", "billing.view", "tenants.members.read", "access.roles.read",
  "access.assignments.read", "payments.confirm", "tables.view", "tables.manage",
  "subscription.view", "kitchen.view",
];

async function signInOwner(page: Page) {
  await page.goto("/login?returnTo=%2Fapp");
  await signIn(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/app");
}

test("no shortcuts row on Dashboard, Menu or Orders; one New order + Alerts", async ({ page }) => {
  test.setTimeout(180_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [], isOwner: true, b11: b11World() });
  await signInOwner(page);
  await page.setViewportSize({ width: 1280, height: 800 });

  for (const path of ["/app", "/app/menu/products", "/app/orders"]) {
    await page.goto(path);
    await expect(page.locator("[data-contextual-shortcuts]")).toHaveCount(0);
    await expect(page.getByText("DAILY USE")).toHaveCount(0);
    await expect(page.getByText("NEEDS YOU NOW")).toHaveCount(0);
  }

  await page.goto("/app/menu/products");
  await expect(page.locator('a[href="/app/orders/new"]:visible')).toHaveCount(1);
  await expect(page.locator('a[href="/app/notifications"]:visible')).toHaveCount(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("[data-contextual-shortcuts]")).toHaveCount(0);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, "phone horizontal overflow").toBeLessThanOrEqual(0);
});
