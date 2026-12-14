import { expect, test } from "@playwright/test";
import { mockApi, type MockState } from "./mockApi";

/**
 * Location selection journeys (mock API — layout/flow only).
 * First visit popup, close-to-browse gating, confirm enables ordering,
 * remembered location, no horizontal overflow at phone widths, and
 * screenshots for the deliverable set.
 */

function state(): MockState {
  return { permissions: [], placedOrders: [] };
}

const SHOTS = "../../goals/dastarkhwan-store-module-frontend-redesign/files/screenshots";

test("first visit: location popup, close to browse, ordering gated", async ({ page }) => {
  await mockApi(page, state());
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/s/shop");
  await expect(page.getByText("Where should we send your food?")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/location-popup-360.png` });
  await page.getByRole("button", { name: "Just see the menu" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Choose delivery or pickup/ })).toBeVisible();
});

test("confirm delivery + branch enables ordering and is remembered", async ({ page }) => {
  await mockApi(page, state());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/s/shop");
  await expect(page.getByText("Where should we send your food?")).toBeVisible();
  await page.getByLabel(/Main/).first().check();
  await page.getByRole("button", { name: /Order delivery from/ }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Ordering: Delivery/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Delivery — We bring it to your home" })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/storefront-confirmed-390.png` });
  await page.reload();
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("desktop storefront with confirmed location", async ({ page }) => {
  await mockApi(page, state());
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/s/shop");
  await page.getByLabel(/Main/).first().check();
  await page.getByRole("button", { name: /Order delivery from/ }).click();
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/storefront-desktop-1280.png` });
});

test("no horizontal overflow at 360/375/390/430/768/1280", async ({ page }) => {
  await mockApi(page, state());
  for (const width of [360, 375, 390, 430, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/s/shop");
    await expect(page.getByText("Where should we send your food?")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `width ${width}`).toBeLessThanOrEqual(0);
    await page.evaluate(() => localStorage.clear());
  }
});
