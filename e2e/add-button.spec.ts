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
    const add = page.getByRole("button", { name: "Add to Cart — Zinger Burger" });
    await expect(add).toBeVisible();
    await expect(add).toBeEnabled();
    // Sold-out food: plain Finished, no Add.
    await expect(page.getByRole("button", { name: "Add to Cart — Sold Out Karahi" })).toHaveCount(0);
    if (SHOT_DIR) {
      await add.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `${SHOT_DIR}/${layout.split(" ")[0]!.toLowerCase()}-${testInfo.project.name}.png`,
      });
    }
    await add.click();
    // Feedback flips the accessible name to "Added ✓ — …" (1.6s), so
    // assert by the new name — the old-name locator can never see ✓.
    await expect(
      page.getByRole("button", { name: "Added ✓ — Zinger Burger" }),
    ).toBeVisible();
  });
}

test("no location yet: mandatory gate first, Add appears after Continue", async ({ page }, testInfo) => {
  await mockApi(page, state());
  await page.goto("/s/shop");
  await expect(page.getByRole("heading", { name: "Choose your location" })).toBeVisible();
  // Menu (and its Add buttons) are not rendered behind the gate.
  await expect(page.getByText("Zinger Burger")).toHaveCount(0);
  if (SHOT_DIR) {
    await page.screenshot({ path: `${SHOT_DIR}/no-location-${testInfo.project.name}.png` });
  }
  await page.getByRole("button", { name: "Continue" }).click();
  const add = page.getByRole("button", { name: "Add to Cart — Zinger Burger" });
  await expect(add).toBeVisible();
  await expect(add).toBeEnabled();
});
