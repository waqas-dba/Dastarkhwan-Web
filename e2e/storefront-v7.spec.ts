import { expect, test, type Page } from "@playwright/test";
import { mockApi, shopProfile, type MockState } from "./mockApi";

/** v7 storefront (owner-approved prototype 2027-01-01): many-groups
 *  carousel + icon More sheet, large-deal fit/View deal, compact
 *  maximum-visible choose popup, mobile-app bottom nav/sheets.
 *  Mock API: layout/flow only, sample data. */

const state = (): MockState => ({ permissions: [], placedOrders: [] });

const item = (name: string, orderCode: string, extra: Record<string, unknown> = {}) => ({
  name,
  description: `${name} description`,
  price: 500,
  displayPrice: 500,
  currency: "PKR",
  orderCode,
  variants: [],
  modifierGroups: [],
  isAvailable: true,
  ...extra,
});

const largeDeal = item("Grand Family Feast", "DEAL-BIG", {
  price: 6499,
  displayPrice: 6499,
  isDeal: true,
  savingsAmount: 1260,
  components: Array.from({ length: 15 }, (_, i) => ({
    name: `Deal item number ${i + 1}`,
    quantity: 2,
  })),
  modifierGroups: [
    {
      name: "Choose 2 mains",
      isRequired: true,
      minSelections: 2,
      maxSelections: 2,
      modifiers: ["Chicken Karahi", "Malai Boti", "Seekh Kebab", "Chicken Tikka", "Beef Bihari", "Fish Fry"].map(
        (name, i) => ({ name, priceDelta: i * 50, orderCode: `MAIN-${i}` }),
      ),
    },
    {
      name: "Add-ons (optional)",
      isRequired: false,
      minSelections: 0,
      maxSelections: 5,
      modifiers: ["Extra naan", "Extra cheese", "Extra kebab", "Mint margarita", "Kulfa"].map(
        (name, i) => ({ name, priceDelta: 100 + i * 40, orderCode: `ADD-${i}` }),
      ),
    },
  ],
});

const menu = {
  storeName: "Shop",
  branchCode: "main",
  branchName: "Main",
  sections: [
    { name: "Deals", items: [largeDeal] },
    ...Array.from({ length: 29 }, (_, i) => ({
      name: `Group ${i + 2}`,
      items: [item(`Food ${i + 2}`, `F-${i + 2}`)],
    })),
  ],
};

async function setup(page: Page, width: number, height = 844) {
  await page.setViewportSize({ width, height });
  await mockApi(page, state());
  await page.route("**/api/s/shop/**/menu*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(menu) }),
  );
  await page.route("**/s/shop/**/menu*", (route) => {
    if (route.request().resourceType() === "document") return route.continue();
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(menu) });
  });
  await page.addInitScript(() => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
  });
  await page.goto("/s/shop");
  await expect(page.getByText("Grand Family Feast").first()).toBeVisible();
}

async function shot(page: Page, name: string) {
  if (!process.env.V7_SHOTS) return;
  await page.screenshot({
    path: `../screenshots-storefront-v7-audit/${name}.png`,
    fullPage: false,
  });
}

test("v7 phone: bottom nav, groups carousel/More, View deal, compact popup", async ({ page }) => {
  await setup(page, 390);
  // Mobile-app bottom nav; header cart/top links hidden on phone.
  const nav = page.getByRole("navigation", { name: "Shop navigation" });
  await expect(nav).toBeVisible();
  for (const label of ["Menu", "Search", "Cart", "Track", "More"]) {
    await expect(nav.getByRole("button", { name: label })).toBeVisible();
  }
  await shot(page, "menu-phone");

  // Groups: start = right arrow only; More icon opens searchable sheet.
  await expect(page.getByRole("button", { name: "Next groups" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Previous groups" })).toHaveCount(0);
  await page.getByRole("button", { name: /More — all 30 menu groups/ }).click();
  await expect(page.getByRole("dialog", { name: "All menu groups" })).toBeVisible();
  await page.getByLabel("Find a group").fill("Group 30");
  await expect(page.getByRole("button", { name: /Group 30/ })).toBeVisible();
  await shot(page, "groups-sheet-phone");
  await page.keyboard.press("Escape");

  // Large deal: items fit then View deal; popup choices + progress.
  await expect(page.getByRole("button", { name: /View deal/ }).first()).toBeVisible();
  await page.getByRole("button", { name: /View deal/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "Grand Family Feast" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/0 of 1 choices done/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Choose 1 more/ })).toBeVisible();
  await shot(page, "deal-popup-phone");
  await dialog.getByLabel(/Chicken Karahi/).click();
  await dialog.getByLabel(/Malai Boti/).click();
  await expect(dialog.getByText(/All choices done/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Add ·/ })).toBeVisible();
  await page.keyboard.press("Escape");

  // More sheet carries shop pages + change branch.
  await nav.getByRole("button", { name: "More" }).click();
  await expect(page.getByRole("link", { name: "Find us" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Change branch/ })).toBeVisible();
  await shot(page, "more-sheet-phone");
});

test("v7 widths: no horizontal overflow at 1280/834/390/320", async ({ page }) => {
  for (const width of [1280, 834, 390, 320]) {
    await setup(page, width, width > 600 ? 900 : 740);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `width ${width}`).toBeLessThanOrEqual(1);
    await shot(page, `menu-${width}`);
    if (width >= 640) {
      await expect(page.getByRole("navigation", { name: "Shop navigation" })).toBeHidden();
    }
  }
});

const fewMenu = {
  storeName: "Shop", branchCode: "main", branchName: "Main",
  sections: [
    { name: "Burgers", items: [item("Zinger Burger", "F-1")] },
    { name: "Drinks", items: [item("Mint Margarita", "F-2")] },
  ],
};

async function setupMenu(page: Page, width: number, body: unknown, saved = true) {
  await page.setViewportSize({ width, height: width > 600 ? 900 : 740 });
  await mockApi(page, state());
  await page.route("**/s/shop/**/menu*", (route) =>
    route.request().resourceType() === "document"
      ? route.continue()
      : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) }),
  );
  if (saved) {
    await page.addInitScript(() => {
      localStorage.setItem("dk.location.shop",
        JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" }));
    });
  }
}

test("audit screenshots: gate fresh, menu, groups sheet, deal popup, info, checkout, QR", async ({ page }) => {
  test.setTimeout(240_000);
  for (const width of [1280, 834, 390, 320]) {
    // Gate fresh storage: city dropdown first, zero branches before city.
    await setupMenu(page, width, menu, false);
    await page.goto("/s/shop/contact").catch(() => undefined);
    await page.evaluate(() => localStorage.removeItem("dk.location.shop")).catch(() => undefined);
    // Many branches/cities: city first, zero branches before city.
    const branch = shopProfile.branches[0]!;
    await page.route("**/s/shop", (route) =>
      route.request().resourceType() === "document"
        ? route.continue()
        : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
            ...shopProfile,
            branches: [
              branch,
              { ...branch, name: "City Centre", code: "centre", isMain: false },
              { ...branch, name: "Lahore Main", code: "lahore", isMain: false,
                address: { locality: "DHA", city: "Lahore" } },
            ],
          }) }),
    );
    await page.goto("/s/shop");
    await expect(page.getByRole("dialog", { name: "Choose your location" })).toBeVisible();
    await expect(page.getByLabel("City")).toBeVisible();
    await expect(page.getByLabel("Branch")).toBeDisabled();
    await shot(page, `gate-fresh-${width}`);
    // Menu with saved location.
    await page.evaluate(() => localStorage.setItem("dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" })));
    await page.goto("/s/shop");
    await expect(page.getByText("Grand Family Feast").first()).toBeVisible();
    await shot(page, `menu-${width}`);
    await page.getByRole("button", { name: /More — all 30 menu groups/ }).click();
    await expect(page.getByRole("dialog", { name: "All menu groups" })).toBeVisible();
    await shot(page, `groups-sheet-${width}`);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /View deal/ }).first().click();
    await expect(page.getByRole("dialog", { name: "Grand Family Feast" })).toBeVisible();
    await shot(page, `deal-popup-${width}`);
    await page.keyboard.press("Escape");
    // Info page bottom nav (phone) / header (desktop).
    await page.goto("/s/shop/contact");
    await expect(page.getByRole("heading", { name: /Contact/ }).first()).toBeVisible();
    if (width < 640) await expect(page.getByRole("navigation", { name: "Shop navigation" })).toBeVisible();
    await shot(page, `info-bottomnav-${width}`);
    // Checkout dock above bottom nav.
    await page.goto("/s/shop/checkout?branch=main&type=delivery");
    await expect(page.getByRole("heading", { name: "Place your order" })).toBeVisible();
    await shot(page, `checkout-${width}`);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `checkout width ${width}`).toBeLessThanOrEqual(1);
  }
});

test("groups More ellipsis: overflow only, chip-aligned; all-fit has no More", async ({ page }) => {
  test.setTimeout(180_000);
  for (const width of [1280, 390]) {
    await setup(page, width);
    const more = page.getByRole("button", { name: /More — all 30 menu groups/ });
    await expect(more).toBeVisible();
    const chip = page.getByRole("button", { name: "Deals" }).first();
    const [mb, cb] = [await more.boundingBox(), await chip.boundingBox()];
    expect(mb && cb).toBeTruthy();
    expect(Math.abs(mb!.height - cb!.height), `height ${width}`).toBeLessThanOrEqual(2);
    expect(Math.abs(mb!.y + mb!.height / 2 - (cb!.y + cb!.height / 2)), `centre ${width}`).toBeLessThanOrEqual(2);
    await shot(page, `groups-overflow-${width}`);
  }
  for (const width of [1280, 390]) {
    await setupMenu(page, width, fewMenu);
    await page.goto("/s/shop");
    await expect(page.getByText("Zinger Burger").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /More — all/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Next groups" })).toHaveCount(0);
    await shot(page, `groups-allfit-${width}`);
  }
});

test("QR menu phone+desktop: table context, bottom nav phone, no gate", async ({ page }) => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: width > 600 ? 900 : 844 });
    await mockApi(page, state());
    await page.goto("/t/test-token");
    await expect(page.getByText(/Table 4/).first()).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Choose your location" })).toHaveCount(0);
    if (width < 640) {
      const nav = page.getByRole("navigation", { name: "Table navigation" });
      await expect(nav).toBeVisible();
      for (const label of ["Menu", "Search", "Cart", "Bill", "More"])
        await expect(nav.getByRole("button", { name: label })).toBeVisible();
    }
    await shot(page, `qr-menu-${width}`);
  }
});
