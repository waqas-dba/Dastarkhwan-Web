import { expect, test, type Page } from "@playwright/test";
import { mockApi, shopProfile, type MockState } from "./mockApi";

/** Storefront truth journeys (mock API): focused menu, separate Hours page,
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
    // The Branches PAGE lives at the same path as the branches API:
    // never answer a document navigation with JSON.
    if (route.request().resourceType() === "document") return route.continue();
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

test("focused menu, no About in menu, Hours page, compact footer", async ({ page }) => {
  await mockApi(page, state());
  await seedLocation(page);
  await page.goto("/s/shop");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /AI chat/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Track/ })).toHaveCount(0);
  await expect(page.locator("h1")).toHaveCount(1);
  // v6: menu page is menu only — About is its own page, never a
  // menu section; hero has no opening-hours button.
  await expect(page.locator('[data-shop-section="about"]')).toHaveCount(0);
  await expect(page.getByText("Family recipes since 1998.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Opening hours" })).toHaveCount(0);
  await expect(page.locator('[data-shop-section="hours"]')).toHaveCount(0);
  await expect(page.locator('[data-shop-section="branches"]')).toHaveCount(0);
  await expect(page.locator('[data-shop-section="contact"]')).toHaveCount(0);
  await page.screenshot({ path: `${SHOT_DIR}/storefront-menu-${page.viewportSize()?.width}.png`, fullPage: true });
  // Hours is a separate page (footer/nav link), not a hero popup.
  // Phone (<640px) uses the mobile-app bottom nav: top links live
  // in the More sheet, so Open time is reached through More there.
  if ((page.viewportSize()?.width ?? 0) < 640) {
    await page
      .getByRole("navigation", { name: "Shop navigation" })
      .getByRole("button", { name: "More", exact: true })
      .click();
  }
  await page.getByRole("link", { name: "Open time", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Hours", exact: true })).toBeVisible();
  await expect(page.getByText(/Today \(/)).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}/hours-page-${page.viewportSize()?.width}.png` });
  await page.goto("/s/shop");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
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

test("menu and top nav adapt from small mobile through wide desktop", async ({ page }) => {
  await mockApi(page, state());
  await seedLocation(page);
  await page.goto("/s/shop");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();

  for (const width of [320, 375, 430, 600, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(pageWidth, `page overflow at ${width}px`).toBeLessThanOrEqual(width);
    // Approved top nav (2026-12-31) at >=640px: Food menu/Find us/
    // Contact us visible, plain branch (no Change word), Cart no
    // box. Phone (<640px, v7 mobile-app UI) hides the top link row
    // and header cart; the bottom nav owns Menu/Search/Cart/Track/
    // More, and the top links live in the More sheet. Exactly one
    // cart control is visible at every width — never both, never
    // none. Label-in-name: the accessible name is the visible
    // text — phone bottom nav "Cart", header ticket "Cart Empty".
    await expect(
      page
        .getByRole("button", { name: width < 640 ? "Cart" : "Cart Empty", exact: true })
        .filter({ visible: true }),
    ).toHaveCount(1);
    if (width < 640) {
      const bottomNav = page.getByRole("navigation", { name: "Shop navigation" });
      await expect(bottomNav).toBeVisible();
      for (const label of ["Menu", "Search", "Track", "More"]) {
        await expect(bottomNav.getByRole("button", { name: label, exact: true })).toBeVisible();
      }
      await expect(page.getByRole("link", { name: "Food menu" }).first()).toBeHidden();
    } else {
      await expect(page.getByRole("link", { name: "Food menu" }).first()).toBeVisible();
      await expect(page.getByRole("link", { name: "Find us" }).first()).toBeVisible();
      await expect(page.getByRole("link", { name: "Contact us" }).first()).toBeVisible();
    }
    await expect(page.getByText("Change", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Opening hours" })).toHaveCount(0);
    if ([320, 768, 1440].includes(width)) {
      await page.screenshot({ path: `${SHOT_DIR}/storefront-menu-${width}.png`, fullPage: true });
    }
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

test("branches facts before map; branch Hours link preselects that branch (mock)", async ({ page }) => {
  await mockApi(page, state());
  await seedLocation(page);
  await overrideProfile(page, (profile) => {
    const main = profile.branches[0]!;
    profile.branches.push({
      ...structuredClone(main),
      name: "West",
      code: "west",
      isMain: false,
      address: { locality: "Hall Road", city: "Dadyal" },
      latitude: 33.6,
      longitude: 73.6,
    });
  });
  await page.goto("/s/shop/branches");
  await expect(page.getByRole("heading", { name: "Our branches" })).toBeVisible();
  const list = page.getByRole("list", { name: "Branches" });
  const map = page.getByRole("region", { name: "Map of branches" });
  await expect(list).toBeVisible();
  await expect(map).toBeVisible();
  const listBox = await list.boundingBox();
  const mapBox = await map.boundingBox();
  expect(listBox).not.toBeNull();
  expect(mapBox).not.toBeNull();
  const width = page.viewportSize()?.width ?? 0;
  if (width < 1024) {
    // Phones: search + branch cards first, map below the list.
    expect(listBox!.y).toBeLessThan(mapBox!.y);
  } else {
    // Desktop: list left column, sticky map right.
    expect(listBox!.x).toBeLessThan(mapBox!.x);
  }
  await page.screenshot({
    path: `${SHOT_DIR}/branches-list-before-map-${width}.png`,
    fullPage: true,
  });
  // The West row's Hours link carries its branch; Hours opens on West
  // even though the saved branch is Main.
  const westHours = page.getByRole("link", { name: /Hours: West/ });
  await expect(westHours).toHaveAttribute("href", "/s/shop/hours?branch=west");
  await westHours.click();
  await expect(page.getByRole("heading", { name: "Hours", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /West · Hall Road, Dadyal/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("button", { name: /Main · Cantt, Mirpur/ })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});
