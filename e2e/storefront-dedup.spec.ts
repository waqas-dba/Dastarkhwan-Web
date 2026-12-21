import { expect, test, type Page } from "@playwright/test";
import { mockApi, shopProfile, type MockState } from "./mockApi";

/** Storefront truth journeys (mock API): focused menu, hero hours dialog,
 *  location selection, closed-shop honesty, screenshots. */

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
  // Keep the obsolete endpoint response aligned in case another route
  // uses it; storefront and checkout read branches from the profile.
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

test("focused menu, hero hours popup, and compact footer", async ({ page }) => {
  await mockApi(page, state());
  await seedLocation(page);
  await page.goto("/s/shop");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /AI chat/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Track/ })).toHaveCount(0);
  await expect(page.locator("h1")).toHaveCount(1);
  // Menu content contains food and optional About only. Location choice
  // remains in the header; hours are a hero action, with no duplicate card.
  const about = page.locator('[data-shop-section="about"]');
  await expect(about).toContainText("Family recipes since 1998.");
  await expect(page.locator('[data-shop-section="hours"]')).toHaveCount(0);
  await expect(page.locator('[data-shop-section="branches"]')).toHaveCount(0);
  await expect(page.locator('[data-shop-section="contact"]')).toHaveCount(0);
  await page.screenshot({ path: `${SHOT_DIR}/storefront-menu-${page.viewportSize()?.width}.png`, fullPage: true });
  const hoursButton = page.getByRole("button", { name: "Opening hours" });
  await expect(hoursButton).toBeVisible();
  await hoursButton.click();
  await expect(page.getByRole("dialog", { name: "Opening Hours" })).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("Open now");
  await page.screenshot({ path: `${SHOT_DIR}/opening-hours-${page.viewportSize()?.width}.png` });
  await page.getByRole("button", { name: "Close" }).click();
  // Exactly one compact footer (hybrid footer, owner ruling
  // 2026-12-21): identity + the customer's saved-branch facts
  // ("Your branch", area, open status) + Contact/Branches links.
  // Legal links are this shop's own published policies only — the
  // mock shop has published none, so neither link may appear.
  const footer = page.locator("footer");
  await expect(footer).toHaveCount(1);
  await expect(footer).toContainText("Shop");
  await expect(footer).toContainText("Your branch: Main");
  await expect(footer).toContainText("Cantt, Mirpur");
  await expect(footer).toContainText("Open now");
  await expect(footer.getByRole("link", { name: "Contact", exact: true })).toBeVisible();
  await expect(footer.getByRole("link", { name: "Branches", exact: true })).toBeVisible();
  await expect(footer.getByRole("link", { name: "Privacy", exact: true })).toHaveCount(0);
  await expect(footer.getByRole("link", { name: "Ordering Terms", exact: true })).toHaveCount(0);
  await expect(footer).toContainText("Powered by Dastarkhwan");
});

test("menu and Opening Hours dialog adapt from small mobile through wide desktop", async ({ page }) => {
  await mockApi(page, state());
  await seedLocation(page);
  await page.goto("/s/shop");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();

  for (const width of [320, 375, 430, 600, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(pageWidth, `page overflow at ${width}px`).toBeLessThanOrEqual(width);
    const hoursButton = page.getByRole("button", { name: "Opening hours" });
    await expect(hoursButton).toBeVisible();

    if ([320, 768, 1440].includes(width)) {
      await page.screenshot({ path: `${SHOT_DIR}/storefront-menu-${width}.png`, fullPage: true });
    }

    await hoursButton.click();
    const dialog = page.getByRole("dialog", { name: "Opening Hours" });
    await expect(dialog).toBeVisible();
    const bounds = await dialog.boundingBox();
    expect(bounds, `dialog missing at ${width}px`).not.toBeNull();
    expect(bounds!.x, `dialog left clipped at ${width}px`).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width, `dialog right clipped at ${width}px`).toBeLessThanOrEqual(width);
    if ([320, 768, 1440].includes(width)) {
      await page.screenshot({ path: `${SHOT_DIR}/opening-hours-${width}.png` });
    }
    await page.getByRole("button", { name: "Close" }).click();
  }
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
