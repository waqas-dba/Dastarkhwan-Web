import { expect, test, type Page } from "@playwright/test";
import { mockApi, shopProfile, type MockState } from "./mockApi";

/**
 * Storefront deduplication journeys (mock API — layout/flow only, no
 * backend): one order-type control, footer without repeated facts,
 * plain category chips, and screenshots of the states Waqas reviews.
 * Screenshots land in SCREENSHOT_DIR (default test-results/screenshots).
 */

const SHOT_DIR = process.env.SCREENSHOT_DIR || "test-results/screenshots";

function state(): MockState {
  return { permissions: [], placedOrders: [] };
}

/** Override the shop profile after mockApi (later routes win). */
async function overrideProfile(page: Page, mutate: (profile: typeof shopProfile) => void) {
  const profile = structuredClone(shopProfile);
  mutate(profile);
  await page.route("**/s/shop", async (route) => {
    if (route.request().resourceType() === "document") return route.continue();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(profile),
    });
  });
}

test("order type lives once; footer repeats no address, hours or phone", async ({ page }) => {
  await mockApi(page, state());
  await page.goto("/s/shop");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  // One Delivery control (the sticky segmented switcher), no duplicate card.
  await expect(page.getByRole("button", { name: /^Delivery/ })).toHaveCount(1);
  await expect(page.getByText("Choose how you’d like it")).toHaveCount(0);
  const footer = page.locator("footer");
  await expect(footer).toContainText("Powered by Dastarkhwan");
  await expect(footer).not.toContainText("Cantt");
  await expect(footer).not.toContainText("923001234567");
  await expect(footer).not.toContainText("Today");
});

test("screenshot: modern 360px with sold-out row", async ({ page }) => {
  await mockApi(page, state());
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/s/shop");
  await expect(page.getByRole("button", { name: "Sold Out Karahi is finished" })).toBeDisabled();
  await page.screenshot({ path: `${SHOT_DIR}/modern-360.png`, fullPage: true });
});

test("screenshot: classic 360px, name under the cover", async ({ page }) => {
  await mockApi(page, state());
  await overrideProfile(page, (profile) => {
    (profile as { theme: unknown }).theme = {
      template: "classic",
      primaryColor: "green",
      accentColor: "saffron-dark",
      showCover: true,
      showHours: true,
      showAbout: true,
      showBranches: true,
      sectionOrder: ["menu", "about", "hours", "branches", "contact"],
    };
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/s/shop");
  await expect(page.locator(".sf-hero-masthead h1")).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/classic-360.png`, fullPage: true });
});

test("screenshot: closed shop 360px, menu browsable, Add disabled", async ({ page }) => {
  await mockApi(page, state());
  await overrideProfile(page, (profile) => {
    const branch = profile.branches[0]!;
    branch.availability = {
      isOpen: false,
      todayIntervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
      nextOpeningUtc: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
      nextClosingUtc: null,
    };
    branch.channels = { dineIn: false, takeaway: false, whatsAppOrdering: false, delivery: false };
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/s/shop");
  await expect(page.getByText(/Browse now and order when we open/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Zinger Burger" })).toBeDisabled();
  await page.screenshot({ path: `${SHOT_DIR}/closed-360.png`, fullPage: true });
});

test("screenshot: desktop cart rail beside the menu", async ({ page }) => {
  await mockApi(page, state());
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/s/shop");
  await page.getByRole("button", { name: "Delivery — We bring it to your home" }).click();
  await page.getByRole("button", { name: "Add Zinger Burger" }).click();
  await expect(page.getByLabel("Order summary").getByText("Total (estimate)")).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/desktop-cart-rail.png`, fullPage: true });
});
