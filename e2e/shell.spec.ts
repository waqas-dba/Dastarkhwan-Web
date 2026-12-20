import { expect, test, type Page } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";
import * as fs from "fs";

/**
 * Complete Management shell smoke (mock API — not live evidence):
 * hierarchy nav, Ctrl+K synonym search, collapsible rail, tablet
 * rail+drawer, phone More with pinned Plan & bills, overflow.
 * Screenshots land in SHOT_DIR when set.
 */
const OUT = process.env.SHOT_DIR || "";
const PERMS = [
  "orders.view", "orders.create", "catalog.view", "catalog.manage", "store.view",
  "store.manage", "billing.view", "tenants.members.read", "access.roles.read",
  "access.assignments.read", "payments.confirm", "tables.view", "tables.manage",
  "subscription.view", "kitchen.view",
];

async function shot(page: Page, name: string) {
  if (!OUT) return;
  fs.mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${name}-${page.viewportSize()?.width}.png` });
}

async function overflowX(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

test("management shell: hierarchy, search, rail, tablet drawer, mobile More", async ({ page }) => {
  test.setTimeout(180_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [], b11: b11World() });
  await page.goto("/login?returnTo=%2Fapp");
  await signIn(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/app");
  await page.setViewportSize({ width: 1280, height: 800 });
  // Task groups in sidebar; groups start collapsed on first use, so
  // expand Menu + Shop to reach Preview menu + Shop overview.
  for (const group of ["Today", "Daily work", "Menu", "Insights", "Shop", "Business", "Settings"])
    await expect(page.getByText(group, { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Menu group" }).click();
  await expect(page.getByRole("link", { name: "Preview menu" })).toBeVisible();
  await page.getByRole("button", { name: "Shop group" }).click();
  await expect(page.getByRole("link", { name: "Shop overview", exact: true })).toBeVisible();
  // Desktop density (F-5): nav rows compact 36px at lg, not 44px touch.
  const homeRow = await page.locator("aside nav a").first().boundingBox();
  expect(homeRow?.height).toBeLessThanOrEqual(38);
  await shot(page, "dashboard");
  expect(await overflowX(page)).toBeLessThanOrEqual(0);

  // Ctrl+K synonym search: tax -> Tax & charges (Shop).
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Find a screen" }).fill("tax");
  await expect(page.getByRole("option", { name: /Tax & charges/ })).toBeVisible();
  await shot(page, "search");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/app\/store\?tab=tax/);

  // Orders + menu representative screens (Daily work starts collapsed).
  await page.getByRole("button", { name: "Daily work group" }).click();
  await page.getByRole("link", { name: "Orders", exact: true }).first().click();
  await shot(page, "orders");
  expect(await overflowX(page)).toBeLessThanOrEqual(0);
  await page.getByRole("link", { name: "Menu builder", exact: true }).click();
  await shot(page, "menu");
  expect(await overflowX(page)).toBeLessThanOrEqual(0);

  // Desktop collapse to rail stays stable while navigating.
  await page.getByRole("button", { name: "Collapse menu" }).click();
  await expect(page.getByRole("button", { name: "Expand menu" })).toBeVisible();
  await shot(page, "rail-collapsed");
  // Rail flyout (UX-022): hovering a group icon opens its labelled
  // flyout, portal/fixed outside the 72px rail — not clipped by the
  // nav scroll container.
  await page.getByRole("button", { name: "Daily work", exact: true }).click();
  const flyout = page.locator("[data-nav-flyout]");
  await expect(flyout).toBeVisible();
  await expect(flyout.getByRole("link", { name: "Kitchen" })).toBeVisible();
  const flyoutBox = await flyout.boundingBox();
  expect(flyoutBox?.x).toBeGreaterThan(60);
  expect((flyoutBox?.x ?? 0) + (flyoutBox?.width ?? 0)).toBeGreaterThan(100);
  await shot(page, "rail-flyout");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Expand menu" }).click();

  // Tablet 768: icon rail + drawer opens with full labels, closes on navigate.
  await page.setViewportSize({ width: 768, height: 900 });
  await shot(page, "orders-tablet");
  expect(await overflowX(page)).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Open full menu" }).click();
  const drawer = page.getByRole("dialog", { name: "Main menu" });
  // Business + Daily work groups may be collapsed in the drawer.
  const business = drawer.getByRole("button", { name: "Business group" });
  if ((await business.getAttribute("aria-expanded")) !== "true") await business.click();
  await expect(drawer.getByRole("link", { name: "Plan & bills" })).toBeVisible();
  await shot(page, "tablet-drawer");
  const daily = drawer.getByRole("button", { name: "Daily work group" });
  if ((await daily.getAttribute("aria-expanded")) !== "true") await daily.click();
  await drawer.getByRole("link", { name: "Kitchen" }).click();
  await expect(page).toHaveURL(/\/app\/kitchen/);
  await expect(page.getByRole("dialog", { name: "Main menu" })).toHaveCount(0);

  // Phone 360: bottom bar max 5, More pins Plan & bills at top (2 taps).
  await page.setViewportSize({ width: 360, height: 740 });
  await shot(page, "orders-mobile");
  expect(await overflowX(page)).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "More" }).click();
  const more = page.getByRole("dialog", { name: "More" });
  // F-1: opening More focuses the sheet, not search — no phone
  // keyboard over the pinned Plan & bills. Search focuses on tap.
  await expect(more).toBeFocused();
  await expect(more.getByRole("searchbox", { name: "Find a screen" })).not.toBeFocused();
  await expect(more.getByText("Pinned")).toBeVisible();
  await expect(more.getByRole("link", { name: "Plan & bills" })).toBeVisible();
  await shot(page, "more-mobile");
  // Workflow tap checks: employee + settings reachable from More search.
  await more.getByRole("searchbox", { name: "Find a screen" }).fill("staff");
  await page.getByRole("dialog", { name: "More" }).getByRole("link", { name: "Team", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/team/);
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Find a screen" }).fill("settings");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/app\/settings/);
});
