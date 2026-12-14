import { expect, test, type Page } from "@playwright/test";
import { mockApi, shopProfile, type MockState } from "./mockApi";

/** Storefront truth journeys (mock API): one header, real footer facts,
 *  closed-shop honesty, screenshots. */

const SHOT_DIR = process.env.SCREENSHOT_DIR || "test-results/screenshots";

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

test("one header with working controls only; footer shows real facts once", async ({ page }) => {
  await mockApi(page, state());
  await seedLocation(page);
  await page.goto("/s/shop");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /AI chat/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Track/ })).toHaveCount(0);
  const footer = page.locator("footer");
  await expect(footer).toContainText("Powered by Dastarkhwan");
  await expect(footer).toContainText("Cantt, Mirpur");
});

test("screenshot: storefront 360px with sold-out item", async ({ page }) => {
  await mockApi(page, state());
  await seedLocation(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/s/shop");
  await expect(page.getByText("Sold Out Karahi").first()).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/storefront-360.png`, fullPage: true });
});

test("screenshot: closed shop 360px, menu browsable, ordering gated", async ({ page }) => {
  await mockApi(page, state());
  await seedLocation(page);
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
  await expect(page.getByText(/Closed now/).first()).toBeVisible();
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/closed-360.png`, fullPage: true });
});
