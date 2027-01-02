import { expect, test, type Page } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";
import * as fs from "fs";
import * as path from "path";

/**
 * Store management (MOCK/synthetic API — not live evidence): Shop
 * landing task hub inside the flat Shop home (P0), branch section
 * embeds (Delivery/Tables/Payment ways in Ordering), typed search
 * still finds every destination.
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

test("desktop: flat Shop home, landing hub, branch section embeds (mock)", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInOwner(page);

  // Flat sidebar: Shop is one home row; shop children are not
  // sidebar rows — they live on the Shop hub. Kitchen/Delivery/
  // Tables are their own run-today homes (nav.test.ts).
  const aside = page.locator("aside");
  await expect(aside.getByRole("link", { name: "Shop", exact: true })).toBeVisible();
  await expect(aside.locator("nav a")).toHaveCount(11);
  for (const home of ["Dashboard", "Orders", "Kitchen", "Delivery", "Tables", "Menu", "Shop", "Reports & customers", "Team", "Plan & bills", "Settings"])
    // Kitchen carries an unread count in its accessible name.
    await expect(aside.getByRole("link", { name: new RegExp(`^${home.replace("&", "\\&")}(,|$)`) })).toBeVisible();
  for (const gone of ["Shop overview", "Branches", "Details", "Look & colours", "Own web address", "Delivery settings", "Tables & QR codes", "Tax & charges", "Shop link & sharing"])
    await expect(aside.getByRole("link", { name: gone, exact: true })).toHaveCount(0);
  await shot(page, "p0-nav-mock-1280");

  // Typed search still finds removed-row destinations by old words.
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Find a screen" }).fill("privacy");
  await expect(page.getByRole("option", { name: /Policies/ })).toBeVisible();
  await page.getByRole("combobox", { name: "Find a screen" }).fill("online shop");
  await expect(page.getByRole("option", { name: /Shop link & sharing/ })).toBeVisible();
  await page.keyboard.press("Escape");

  // No Overview: Shop opens on Branches, frequent-first folder tabs,
  // heading + Editing branch chip like every other Shop section.
  await page.goto("/app/store");
  await expect(page.getByRole("heading", { name: "Branches", level: 1 })).toBeVisible();
  await expect(page.getByText(/Editing branch:/)).toBeVisible();
  const shopTabs = page.getByRole("tablist", { name: "Shop sections" });
  // Fit-or-More (owner 2027-01-01): desktop shows first 8 folder
  // tabs + More; the rest are in the searchable More sheet, in the
  // same final order, never overlapping or scrolling sideways.
  await expect(shopTabs.getByRole("tab")).toHaveText([
    /Branch/, /Delivery/, /Tables/, /Details/, /Online/, /Look/,
    /Policy/, /Tax/,
  ]);
  await expect(shopTabs.getByRole("tab", { name: /Overview/ })).toHaveCount(0);
  await page.getByRole("button", { name: /More — All shop sections/ }).click();
  const shopMore = page.getByRole("dialog", { name: "All shop sections" });
  await expect(shopMore.getByRole("option", { name: /Building area/ })).toHaveCount(0);
  await expect(shopMore.getByRole("option", { name: /Own web address|Domain/ })).toBeVisible();
  await expect(shopMore.getByRole("option", { name: /Business/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(shopMore).toBeHidden();
  await shot(page, "wave1-landing-mock-1280");

  // Branches list with readiness word.
  await page.goto("/app/store?tab=branches");
  await expect(page.getByText(/Main Branch/).first()).toBeVisible();
  await shot(page, "wave1-branches-mock-1280");

  // Old branch tab URL lands in Ordering, delivery editor embedded,
  // branch fixed, no picker.
  await page.goto("/app/store/branches/b1/delivery");
  await expect(page).toHaveURL(/\/app\/store\/branches\/b1\/ordering/);
  await expect(page.getByRole("heading", { name: /^Delivery areas/ })).toBeVisible();
  await expect(page.getByLabel(/Delivery fee/i).first()).toBeVisible();
  await expect(page.getByLabel(/Editing branch/i)).toHaveCount(0);
  await shot(page, "wave1-branch-delivery-mock-1280");

  // Branch Tables & QR codes part: editor embedded, branch fixed.
  await page.goto("/app/store/branches/b1/tables-qr");
  await expect(page).toHaveURL(/\/app\/store\/branches\/b1\/ordering/);
  await expect(page.getByRole("heading", { name: /^Tables & QR codes/ }).first()).toBeVisible();
  await shot(page, "wave1-branch-tables-mock-1280");

  // Payment ways part (store.manage): "How do they pay?" card with
  // cash rows for the ways that are on (branch expert prototype).
  await page.goto("/app/store/branches/b1/orders-payments");
  await expect(page.getByRole("heading", { name: /How do they pay/ })).toBeVisible();
  await expect(page.getByRole("switch", { name: /Cash at the counter/ })).toBeVisible();
  await shot(page, "wave1-payment-ways-mock-1280");

  // Tax & charges: ErrorSummary with identical inline wording.
  await page.goto("/app/store?tab=tax");
  await page.getByLabel(/Tax percent/).fill("999");
  await page.getByRole("button", { name: "Save Tax & charges" }).click();
  await expect(page.getByText("There is a problem")).toBeVisible();
  await shot(page, "wave1-tax-error-mock-1280");
});

test("mobile: flat More homes, landing, branch sections (mock)", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 360, height: 740 });
  await signInOwner(page);
  await page.getByRole("button", { name: "More" }).click();
  const more = page.getByRole("dialog", { name: "More" });
  await expect(more.getByRole("link", { name: "Shop", exact: true })).toBeVisible();
  await expect(more.getByRole("button", { name: /group/ })).toHaveCount(0);
  for (const gone of ["Shop overview", "Branches", "Details", "Look & colours", "Own web address", "Delivery settings", "Tables & QR codes"])
    await expect(more.getByRole("link", { name: gone, exact: true })).toHaveCount(0);
  await shot(page, "p0-nav-mock-360");

  await page.goto("/app/store");
  await expect(page.getByRole("heading", { name: "Branches", level: 1 })).toBeVisible();
  await expect(page.getByText(/Editing branch:/)).toBeVisible();
  // Phone: frequent four + labelled More, no tab scroll.
  await expect(page.getByRole("button", { name: /More — All shop sections/ })).toBeVisible();
  await shot(page, "wave1-landing-mock-360");

  // 320px branch: exactly three sections, all reachable as app
  // tabs top (owner 2026-12-30) — one row, no selector, nothing
  // hidden in a sideways scroll.
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/app/store/branches/b1/basics");
  await expect(page).toHaveURL(/\/app\/store\/branches\/b1\/details/);
  await expect(page.getByRole("combobox", { name: "Branch settings" })).toHaveCount(0);
  for (const name of ["Details", "Ordering", "Team & equipment"])
    await expect(page.getByRole("tab", { name })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true");
  // Every section reachable from the tabs, and back.
  await page.getByRole("tab", { name: "Ordering" }).click();
  await expect(page).toHaveURL(/\/app\/store\/branches\/b1\/ordering/);
  await page.getByRole("tab", { name: "Details" }).click();
  await expect(page).toHaveURL(/\/app\/store\/branches\/b1\/details/);
  await shot(page, "p0-branch-sections-mock-320");
});
