import { expect, test } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";

/** English-only interface (owner ruling 2026-12-29, mock API — not
 *  live evidence): no language selector anywhere in the tenant
 *  shell, html stays lang="en" dir="ltr" even with a stale stored
 *  language preference from an older build, and English nav shows. */
const PERMS = [
  "orders.view", "orders.create", "catalog.view", "catalog.manage", "store.view",
  "store.manage", "billing.view", "tenants.members.read", "access.roles.read",
  "access.assignments.read", "payments.confirm", "tables.view", "tables.manage",
  "subscription.view", "kitchen.view",
];

test("english-only: no language selector, stale preference cleared", async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("dk.language", "ur");
    } catch {
      /* storage blocked */
    }
  });
  await mockApi(page, { permissions: PERMS, placedOrders: [], b11: b11World() });
  await page.goto("/login?returnTo=%2Fapp");
  // Auth shell: no selector either.
  await expect(page.getByRole("group", { name: "Language" })).toHaveCount(0);
  await signIn(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/app");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole("link", { name: "Dashboard" }).first()).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.getByRole("group", { name: "Language" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "English", exact: true })).toHaveCount(0);
  // Stale per-device language preference is cleared on load.
  await expect
    .poll(() => page.evaluate(() => window.localStorage.getItem("dk.language")))
    .toBeNull();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
