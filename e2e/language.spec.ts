import { expect, test } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";

/** Interface language EN/Urdu (Program B, mock API — not live
 *  evidence): switching to Urdu flips html lang/dir, translates the
 *  shell nav in place (same route), keeps layout without horizontal
 *  overflow, persists across reload, and switches back. */
const PERMS = [
  "orders.view", "orders.create", "catalog.view", "catalog.manage", "store.view",
  "store.manage", "billing.view", "tenants.members.read", "access.roles.read",
  "access.assignments.read", "payments.confirm", "tables.view", "tables.manage",
  "subscription.view", "kitchen.view",
];

test("language: English -> Urdu RTL in place, persists, back to English", async ({ page }) => {
  test.setTimeout(180_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [], b11: b11World() });
  await page.goto("/login?returnTo=%2Fapp");
  await signIn(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/app");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole("link", { name: "Today" }).first()).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

  await page.getByRole("button", { name: "اردو" }).first().click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ur-PK");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  // Same route, Urdu nav.
  await expect.poll(() => new URL(page.url()).pathname).toBe("/app");
  await expect(page.getByRole("link", { name: "آج" }).first()).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  // Persists across reload (per-device preference).
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("link", { name: "آج" }).first()).toBeVisible();

  await page.getByRole("button", { name: "English" }).first().click();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.getByRole("link", { name: "Today" }).first()).toBeVisible();
});
