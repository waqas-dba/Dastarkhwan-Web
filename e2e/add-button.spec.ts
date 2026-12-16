import { expect, test, type Page } from "@playwright/test";
import { mockApi, type MockState } from "./mockApi";

/** Regression (owner 2026-12-16): Add button on every product card in
 *  Compact (default) / List / Picture, at 360px and desktop (projects).
 *  Mock API — layout/flow only. Screenshots when SCREENSHOT_DIR is set. */

const SHOT_DIR = process.env.SCREENSHOT_DIR;

function state(): MockState {
  return { permissions: [], placedOrders: [] };
}

async function seedLocation(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
  });
}

for (const layout of ["Compact view", "List view", "Picture view"] as const) {
  test(`Add button visible and tap-add works — ${layout}`, async ({ page }, testInfo) => {
    await mockApi(page, state());
    await seedLocation(page);
    await page.goto("/s/shop");
    await expect(page.getByText("Zinger Burger").first()).toBeVisible();
    if (layout !== "Compact view") {
      await page.getByRole("button", { name: layout }).click();
    }
    const add = page.getByRole("button", { name: "Add Zinger Burger to cart" });
    await expect(add).toBeVisible();
    await expect(add).toBeEnabled();
    // Sold-out food: plain Finished, no Add.
    await expect(page.getByRole("button", { name: "Add Sold Out Karahi to cart" })).toHaveCount(0);
    if (SHOT_DIR) {
      await add.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `${SHOT_DIR}/${layout.split(" ")[0]!.toLowerCase()}-${testInfo.project.name}.png`,
      });
    }
    await add.click();
    await expect(add).toContainText("✓");
  });
}

test("no location yet: Add still on card, tap opens location popup", async ({ page }, testInfo) => {
  await mockApi(page, state());
  await page.goto("/s/shop");
  await expect(page.getByRole("heading", { name: "Open Store" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  const add = page.getByRole("button", {
    name: /Add Zinger Burger to cart — choose delivery or pickup first/,
  });
  await expect(add).toBeVisible();
  if (SHOT_DIR) {
    await add.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOT_DIR}/no-location-${testInfo.project.name}.png` });
  }
  await add.click();
  await expect(page.getByRole("heading", { name: "Open Store" })).toBeVisible();
});
