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
  // The page reads branches from the dedicated branches endpoint (the
  // profile copy is only a fallback), so an override must serve both —
  // profile-only left the branch open and the closed scenario never
  // actually closed.
  await page.route("**/s/shop/branches", async (route) => {
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(profile.branches),
    });
  });
  await page.route("**/s/shop", async (route) => {
    if (route.request().resourceType() === "document") return route.continue();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(profile),
    });
  });
}

test("one header with working controls only; facts in sections, footer is identity", async ({ page }) => {
  await mockApi(page, state());
  await seedLocation(page);
  await page.goto("/s/shop");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /AI chat/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Track/ })).toHaveCount(0);
  await expect(page.locator("h1")).toHaveCount(1);
  // Branch facts live in their sections, once each: about, hours with
  // the open state, the branch list, and the find-us address.
  const about = page.locator('[data-shop-section="about"]');
  await expect(about).toContainText("Family recipes since 1998.");
  const hours = page.locator('[data-shop-section="hours"]');
  await expect(hours).toContainText("Opening hours");
  await expect(hours).toContainText("Open now");
  const branches = page.locator('[data-shop-section="branches"]');
  await expect(branches).toContainText("Main · Cantt, Mirpur");
  const contact = page.locator('[data-shop-section="contact"]');
  await expect(contact).toContainText("Find us");
  await expect(contact).toContainText("Cantt, Mirpur");
  // E-12 footer: identity + selected-branch address/status + powered-by,
  // exactly one footer (facts configured-only, never invented).
  const footer = page.locator("footer");
  await expect(footer).toHaveCount(1);
  await expect(footer).toContainText("Shop");
  await expect(footer).toContainText("Main · Cantt, Mirpur");
  await expect(footer).toContainText("Open now");
  await expect(footer).toContainText("Powered by Dastarkhwan");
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
    // Owner hid the hours section/hero status: closed must still be
    // plainly visible — shop-look toggles never hide the closed state.
    (profile as { theme: unknown }).theme = { showHours: false };
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/s/shop");
  await expect(page.getByRole("status").filter({ hasText: /Closed now/ }).first()).toBeVisible();
  await expect(page.locator('[data-shop-section="hours"]')).toHaveCount(0);
  // Menu stays browsable, ordering is gated: no add buttons at all.
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Add to Cart —/ })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Closed now — Zinger Burger" }),
  ).toBeDisabled();
  await page.screenshot({ path: `${SHOT_DIR}/closed-360.png`, fullPage: true });
});
