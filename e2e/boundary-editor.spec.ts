import { expect, test } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";

/**
 * Building area removed from normal UI (owner prototype 2027-01-02):
 * it never controlled ordering. Backend data stays dormant; the old
 * ?tab=boundary deep link lands on Tables & QR and never crashes,
 * and no Building area entry exists in Shop tabs/More or branch
 * Address. Mock API only — not live evidence.
 */
const PERMS = [
  "orders.view", "orders.create", "catalog.view", "catalog.manage", "store.view",
  "store.manage", "billing.view", "tenants.members.read", "access.roles.read",
  "access.assignments.read", "payments.confirm", "tables.view", "tables.manage",
  "subscription.view", "kitchen.view", "branches.manage",
];

test("building area gone: deep link falls back to Tables & QR, no entry anywhere", async ({ page }) => {
  await mockApi(page, { permissions: PERMS, placedOrders: [], b11: b11World(), isOwner: true });
  await page.goto("/login?returnTo=%2Fapp%2Fstore%3Ftab%3Dboundary");
  await signIn(page);
  await expect(page).toHaveURL(/tab=tables-qr/);
  await expect(page.getByRole("heading", { name: "Tables & QR codes", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: /Building area/ })).toHaveCount(0);
  await expect(page.getByText(/where table ordering is allowed/i)).toHaveCount(0);

  await page.goto("/app/store/branches/b1/address");
  await expect(page.getByRole("link", { name: /Open building area/i })).toHaveCount(0);
  await expect(page.getByText("Building area (whole shop)")).toHaveCount(0);
});

test("shop tabs More: ellipsis plain tab, aligned, searchable sheet clean open/close", async ({ page }) => {
  test.setTimeout(180_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [], b11: b11World(), isOwner: true });
  await page.goto("/login?returnTo=%2Fapp%2Fstore");
  await signIn(page);
  for (const width of [1280, 834, 390, 320]) {
    await page.setViewportSize({ width, height: width > 600 ? 900 : 740 });
    await page.goto("/app/store?tab=delivery");
    const more = page.getByRole("button", { name: /More — All shop sections/ });
    await expect(more).toBeVisible();
    await expect(more).toHaveAttribute("aria-expanded", "false");
    const tab = page.getByRole("tab").first();
    const [mb, tb] = [await more.boundingBox(), await tab.boundingBox()];
    expect(mb && tb).toBeTruthy();
    expect(Math.abs(mb!.height - tb!.height), `height ${width}`).toBeLessThanOrEqual(2);
    expect(Math.abs(mb!.y - tb!.y), `top ${width}`).toBeLessThanOrEqual(2);
    if (process.env.V7_SHOTS) {
      const fs = await import("fs");
      fs.mkdirSync("../screenshots-storefront-v7-audit", { recursive: true });
      await page.screenshot({ path: `../screenshots-storefront-v7-audit/shop-tabs-more-${width}.png` });
    }
    await more.click();
    const sheet = page.getByRole("dialog", { name: "All shop sections" });
    await expect(sheet).toBeVisible();
    // Background is inert while the modal sheet is open, so read the
    // attribute from the DOM directly.
    expect(await page.evaluate(() =>
      document.querySelector('button[aria-label^="More — All shop sections"]')?.getAttribute("aria-expanded"),
    )).toBe("true");
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(more).toBeFocused();
  }
});
