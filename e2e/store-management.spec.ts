import { expect, test, type Page } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";
import * as fs from "fs";
import * as path from "path";

/**
 * UX-SM-01 Wave 1 + Wave 2 store management (MOCK/synthetic API —
 * not live evidence): Shop landing task hub, branch-embedded
 * Delivery/Tables editors, Payment ways, sidebar Shop group shrunk
 * to Shop overview + Branches, owner Shop-open first use with saved
 * preference winning, typed search still finds every destination.
 * Screenshots are labelled mock and land in SHOT_DIR or
 * ../screenshots beside the FE tree.
 */
const OUT = process.env.SHOT_DIR || path.resolve(process.cwd(), "../screenshots");
const PERMS = [
  "orders.view", "orders.create", "catalog.view", "catalog.manage", "store.view",
  "store.manage", "billing.view", "tenants.members.read", "access.roles.read",
  "access.assignments.read", "payments.confirm", "tables.view", "tables.manage",
  "subscription.view", "kitchen.view", "branches.manage",
];

async function shot(page: Page, name: string) {
  fs.mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/${name}.png` });
}

async function signInOwner(page: Page) {
  const world = b11World();
  world.delivery = { ...world.delivery, enabled: true, deliveryFeeAmount: 150 };
  await mockApi(page, { permissions: PERMS, placedOrders: [], b11: world, isOwner: true });
  await page.goto("/login?returnTo=%2Fapp");
  await signIn(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/app");
}

test("desktop: Shop group two rows, landing hub, branch embeds (mock)", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInOwner(page);

  // N-5: owner first use — Shop group open without a tap.
  const shopGroup = page.getByRole("button", { name: "Shop group" });
  await expect(shopGroup).toHaveAttribute("aria-expanded", "true");
  const aside = page.locator("aside");
  await expect(aside.getByRole("link", { name: "Shop overview", exact: true })).toBeVisible();
  await expect(aside.getByRole("link", { name: "Branches", exact: true })).toBeVisible();
  for (const gone of ["Shop profile", "Look & colours", "Own web address", "Delivery settings", "Tables & QR codes", "Tax & charges", "Shop link & sharing"])
    await expect(aside.getByRole("link", { name: gone, exact: true })).toHaveCount(0);
  await shot(page, "wave2-after-nav-mock-1280");

  // Manual collapse is saved and wins on reload.
  await shopGroup.click();
  await expect(shopGroup).toHaveAttribute("aria-expanded", "false");
  await page.reload();
  await expect(page.getByRole("button", { name: "Shop group" })).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Shop group" }).click();

  // Typed search still finds removed-row destinations by old words.
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Find a screen" }).fill("privacy");
  await expect(page.getByRole("option", { name: /Customer policies/ })).toBeVisible();
  await page.getByRole("combobox", { name: "Find a screen" }).fill("online shop");
  await expect(page.getByRole("option", { name: /Shop link & sharing/ })).toBeVisible();
  await page.keyboard.press("Escape");

  // Landing task hub: four groups, every destination one tap away.
  await page.goto("/app/store");
  for (const group of ["Shop details", "Branches", "Selling online", "Delivery, tables and money"])
    await expect(page.getByRole("heading", { name: group })).toBeVisible();
  for (const row of ["Shop profile", "Business account", "Shop link & sharing", "Look & colours", "Own web address", "Customer policies", "Delivery settings", "Tables & QR codes", "Building area", "Tax & charges"])
    await expect(page.getByRole("link", { name: new RegExp(row.replace(/[&]/g, "\\&")) }).first()).toBeVisible();
  await shot(page, "wave1-landing-mock-1280");

  // Branches list with readiness word.
  await page.goto("/app/store?tab=branches");
  await expect(page.getByText(/Main Branch/).first()).toBeVisible();
  await shot(page, "wave1-branches-mock-1280");

  // Branch Delivery areas tab: editor embedded, branch fixed, no picker.
  await page.goto("/app/store/branches/b1/delivery");
  await expect(page.getByRole("heading", { name: /Delivery settings — Main Branch/ })).toBeVisible();
  await expect(page.getByLabel(/Delivery fee/i).first()).toBeVisible();
  await expect(page.getByLabel(/Editing branch/i)).toHaveCount(0);
  await shot(page, "wave1-branch-delivery-mock-1280");

  // Branch Tables & QR codes tab: editor embedded, branch fixed.
  await page.goto("/app/store/branches/b1/tables-qr");
  await expect(page.getByRole("heading", { name: /Tables & QR codes — Main Branch/ }).first()).toBeVisible();
  await shot(page, "wave1-branch-tables-mock-1280");

  // Payment ways tab (store.manage) with On/Off switches.
  await page.goto("/app/store/branches/b1/orders-payments");
  await expect(page.getByText(/Cash at the counter and cash on delivery, per branch/)).toBeVisible();
  await shot(page, "wave1-payment-ways-mock-1280");

  // Tax & charges: ErrorSummary with identical inline wording.
  await page.goto("/app/store?tab=tax");
  await page.getByLabel(/Tax percent/).fill("999");
  await page.getByRole("button", { name: "Save Tax & charges" }).click();
  await expect(page.getByText("There is a problem")).toBeVisible();
  await shot(page, "wave1-tax-error-mock-1280");
});

test("mobile: More sheet Shop group two rows, landing, tab cue (mock)", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 360, height: 740 });
  await signInOwner(page);
  await page.getByRole("button", { name: "More" }).click();
  const more = page.getByRole("dialog", { name: "More" });
  const shopGroup = more.getByRole("button", { name: "Shop group" });
  await expect(shopGroup).toHaveAttribute("aria-expanded", "true");
  await expect(more.getByRole("link", { name: "Shop overview", exact: true })).toBeVisible();
  await expect(more.getByRole("link", { name: "Branches", exact: true })).toBeVisible();
  for (const gone of ["Shop profile", "Look & colours", "Own web address", "Delivery settings", "Tables & QR codes"])
    await expect(more.getByRole("link", { name: gone, exact: true })).toHaveCount(0);
  await shot(page, "wave2-after-nav-mock-360");

  await page.goto("/app/store");
  await expect(page.getByRole("heading", { name: "Shop details" })).toBeVisible();
  await shot(page, "wave1-landing-mock-360");

  // 320px branch tab strip shows the More cue instead of hiding tabs.
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/app/store/branches/b1/basics");
  await expect(page.getByRole("tab", { name: /Basics/ })).toBeVisible();
  await shot(page, "wave1-branch-tabs-mock-320");
});
