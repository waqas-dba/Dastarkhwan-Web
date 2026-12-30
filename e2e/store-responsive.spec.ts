import { expect, test, type Page } from "@playwright/test";
import * as fs from "node:fs";
import { b11World, mockApi, signIn } from "./mockApi";

const widths = [320, 375, 430, 600, 768, 1024, 1280, 1440];
const permissions = [
  "orders.view", "orders.create", "catalog.view", "catalog.manage", "store.view",
  "store.manage", "billing.view", "tenants.members.read", "access.roles.read",
  "access.assignments.read", "payments.confirm", "tables.view", "tables.manage",
  "subscription.view", "kitchen.view", "branches.manage",
];

async function saveShot(page: Page, name: string) {
  const dir = process.env.SHOT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/${name}-${page.viewportSize()?.width}.png`, fullPage: true });
}

async function noPageOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `horizontal page overflow at ${page.viewportSize()?.width}px`).toBeLessThanOrEqual(0);
}

test("Shop branches and add-branch wizard fit all supported viewports", async ({ page }) => {
  test.setTimeout(180_000);
  await mockApi(page, { permissions, placedOrders: [], b11: b11World() });
  await page.goto("/login?returnTo=%2Fapp%2Fstore%3Ftab%3Dbranches");
  await signIn(page);
  await expect(page).toHaveURL(/\/app\/store\?tab=branches/);
  await expect(page.getByRole("heading", { name: "Branches", level: 1 })).toBeVisible();

  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    if (width === 320) {
      await page.getByRole("button", { name: "More" }).click();
      const more = page.getByRole("dialog", { name: "More" });
      await more.getByRole("searchbox", { name: "Find a screen" }).fill("branches");
      await more.getByRole("link", { name: "Branches", exact: true }).click();
    } else if (width === 768) {
      await page.getByRole("button", { name: "Open full menu" }).click();
      const drawer = page.getByRole("dialog", { name: "Main menu" });
      // Flat homes (P0): Shop home, then Branches on the Shop hub.
      await drawer.getByRole("link", { name: "Shop", exact: true }).click();
      await page.getByRole("link", { name: /Branches/ }).first().click();
    }
    await expect(page.getByRole("heading", { name: "Branches", level: 1 })).toBeVisible();
    await noPageOverflow(page);

    if ([320, 768, 1280].includes(width)) await saveShot(page, "shop-branches-mock-api");

    await page.getByRole("button", { name: "Add a branch" }).click();
    const dialog = page.getByRole("dialog", { name: "Add a branch" });
    await expect(dialog).toBeVisible();
    if ([320, 768, 1280].includes(width)) await saveShot(page, "add-branch-details-mock-api");
    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await noPageOverflow(page);

    await dialog.getByLabel("Branch name").fill(`Branch ${width}`);
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog.getByText(/Step 2 of 3/)).toBeVisible();
    await dialog.getByLabel("Province / Region").fill("Punjab");
    await dialog.getByLabel("District").fill("Lahore");
    await dialog.getByLabel("City").fill("Lahore");
    await dialog.getByLabel("Street").fill("Main Road");
    await dialog.getByRole("button", { name: "Choose map place" }).click();

    const mapDialog = page.getByRole("dialog", { name: /Where is/ });
    await expect(mapDialog).toBeVisible();
    await mapDialog.getByLabel("Latitude").fill("31.5204");
    await mapDialog.getByLabel("Longitude").fill("74.3587");
    await mapDialog.getByRole("button", { name: "Use these numbers" }).click();
    await mapDialog.getByRole("button", { name: "Use this place" }).click();
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog.getByText(/Step 3 of 3/)).toBeVisible();
    if ([320, 768, 1280].includes(width)) await saveShot(page, "add-branch-review-mock-api");

    // Sheet footer Close (the header X is also named Close, so take the footer one).
    await dialog.getByRole("button", { name: "Close" }).last().click();
    await expect(dialog).toHaveCount(0);
    // Closing keeps the typed branch on this device (resume banner);
    // discard it explicitly so the next width starts a fresh wizard.
    await page.getByRole("button", { name: "Discard it" }).click();
    await noPageOverflow(page);
  }
});
