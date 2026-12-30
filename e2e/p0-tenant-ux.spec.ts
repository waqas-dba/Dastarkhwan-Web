import { expect, test, type Page } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";
import * as fs from "fs";

/**
 * P0 tenant UX (owner approved 2026-12-30, mock API — not live
 * evidence): flat one-level sidebar with exactly 8 destinations,
 * mobile 4 bottom + flat More, branch workspace in 3 sections.
 * SHOT_DIR + SHOT_PREFIX (before/after) capture labelled mock
 * screenshots; P0_ASSERT=1 turns on the after-state assertions so
 * the same spec can capture the before state on the old tree.
 */
const OUT = process.env.SHOT_DIR || "";
const PREFIX = process.env.SHOT_PREFIX || "after";
const ASSERT = process.env.P0_ASSERT === "1";
const PERMS = [
  "orders.view", "orders.create", "catalog.view", "catalog.manage", "store.view",
  "store.manage", "billing.view", "tenants.members.read", "access.roles.read",
  "access.assignments.read", "payments.confirm", "tables.view", "tables.manage",
  "subscription.view", "kitchen.view",
];

async function shot(page: Page, name: string) {
  if (!OUT) return;
  fs.mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(600);
  await page.screenshot({
    path: `${OUT}/${PREFIX}-${name}-${page.viewportSize()?.width}-mock.png`,
  });
}

test("P0 flat sidebar, mobile More, branch sections (mock)", async ({ page }) => {
  test.setTimeout(180_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [], b11: b11World() });
  await page.goto("/login?returnTo=%2Fapp");
  await signIn(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/app");

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(800);
  await shot(page, "sidebar");
  if (ASSERT) {
    const links = page.locator("aside nav a");
    await expect(links).toHaveCount(8);
    await expect(links).toHaveText([
      /Today/, /Orders/, /Menu/, /Shop/, /Reports & customers/, /Team/, /Plan & bills/, /Settings/,
    ]);
    // No expandable groups / flyouts in the sidebar.
    await expect(page.locator("aside nav button")).toHaveCount(0);
    // Orders home: children visible in-page, not search-only.
    await page.getByRole("link", { name: "Orders", exact: true }).first().click();
    await expect(page).toHaveURL(/\/app\/orders$/);
    for (const child of ["New order", "Kitchen", "Delivery board", "Tables now"])
      await expect(page.getByRole("link", { name: child, exact: true }).first()).toBeVisible();
    await shot(page, "orders-home");
  }

  // Branch workspace.
  await page.goto("/app/store/branches/b1");
  await page.waitForTimeout(800);
  await shot(page, "branch");
  if (ASSERT) {
    for (const section of ["Details", "Ordering", "Team & equipment"])
      await expect(page.getByRole("tab", { name: section })).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(3);
    // Old tab deep link maps into its section and scrolls to the
    // part once the branch query lands (cold deep link).
    await page.goto("/app/store/branches/b1/hours");
    await expect(page).toHaveURL(/\/app\/store\/branches\/b1\/details/);
    await expect
      .poll(async () => {
        const box = await page.locator("#part-hours").boundingBox();
        return box ? Math.round(box.y) : -1;
      }, { timeout: 10_000 })
      .toBeLessThan(300);
    await page.goto("/app/store/branches/b1/people");
    await expect(page).toHaveURL(/\/app\/store\/branches\/b1\/team-equipment/);
    await page.getByRole("tab", { name: "Ordering" }).click();
    await expect(page).toHaveURL(/\/ordering/);
    await shot(page, "branch-ordering");
  }

  // Tablet 768: labelled mock screenshots + no sideways overflow.
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/app");
  await page.waitForTimeout(800);
  await shot(page, "tablet-home");
  await page.goto("/app/store/branches/b1/ordering#part-delivery");
  // Wait for the branch query + delivery editor, not the skeleton,
  // so the tablet screenshot shows the real section.
  await expect(page.getByLabel(/Delivery fee/i).first()).toBeVisible();
  await shot(page, "tablet-branch-ordering");
  if (ASSERT) {
    for (const section of ["Details", "Ordering", "Team & equipment"])
      await expect(page.getByRole("tab", { name: section })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }

  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/app");
  await page.waitForTimeout(800);
  await shot(page, "mobile");
  await page.getByRole("button", { name: "More" }).click();
  await page.waitForTimeout(500);
  await shot(page, "mobile-more");
  await page.keyboard.press("Escape");
  await page.goto("/app/store/branches/b1");
  await page.waitForTimeout(800);
  await shot(page, "branch-mobile");
  if (ASSERT) {
    await page.goto("/app");
    await page.getByRole("button", { name: "More" }).click();
    const more = page.getByRole("dialog", { name: "More" });
    for (const home of ["Shop", "Reports & customers", "Team", "Plan & bills", "Settings"])
      await expect(more.getByRole("link", { name: home, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto("/app/store/branches/b1");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }
});
