import { expect, test } from "@playwright/test";
import { mockApi, signIn, type MockState } from "./mockApi";

/** Variants/add-ons journeys (mock API, real Chromium, mobile 360):
 *  storefront card chips + choices sheet with prices/live total, and
 *  Menu Builder Edit panel Sizes/variants + Add-ons editors.
 *  Screenshots are mock-data evidence, labelled as such. */

const SHOTS = "../../goals/dastarkhwan-store-module-frontend-redesign/files/screenshots";
const OWNER = ["orders.view", "orders.update", "payments.confirm", "store.manage", "store.view", "catalog.manage", "catalog.view", "subscription.view"];

const sizedMenu = {
  storeName: "Shop",
  branchCode: "main",
  sections: [{
    name: "Burgers",
    items: [{
      name: "Zinger Burger", description: "Crispy chicken", imageUrl: null,
      price: null, displayPrice: 350, currency: "PKR", orderCode: "1-0.0", isAvailable: true,
      variants: [
        { name: "Small", price: 350, orderCode: "1-0.0.v0" },
        { name: "Large", price: 550, orderCode: "1-0.0.v1" },
      ],
      modifierGroups: [
        { name: "Extras", isRequired: false, minSelections: 0, maxSelections: 2,
          modifiers: [{ name: "Extra cheese", priceDelta: 50, orderCode: "1-0.0.m0" }] },
        { name: "Sauce", isRequired: true, minSelections: 1, maxSelections: 1,
          modifiers: [
            { name: "Garlic sauce", priceDelta: 0, orderCode: "1-0.0.m1" },
            { name: "Spicy sauce", priceDelta: 30, orderCode: "1-0.0.m2" },
          ] },
      ],
    }],
  }],
};

test("storefront: sizes/add-ons visible, sheet prices and live total", async ({ page }) => {
  const state: MockState = { permissions: [], placedOrders: [] };
  await mockApi(page, state);
  await page.route("**/s/shop/**/menu*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(sizedMenu) }));
  await page.addInitScript(() =>
    localStorage.setItem("dk.location.shop", JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" })));
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/s/shop");
  await expect(page.getByText("2 sizes")).toBeVisible();
  await expect(page.getByText("Extra choices")).toBeVisible();
  await expect(page.getByText(/Starting/)).toBeVisible();
  await page.getByRole("button", { name: /Add to Cart — choose options for Zinger Burger/ }).click();
  await expect(page.getByText(/Large/)).toBeVisible();
  await expect(page.getByText(/Extra cheese/).first()).toBeVisible();
  await expect(page.getByText(/Must pick/).first()).toBeVisible();
  await page.locator("label", { hasText: "Large" }).first().click();
  await page.locator("label", { hasText: "Extra cheese" }).first().click();
  await page.locator("label", { hasText: "Spicy sauce" }).first().click();
  await expect(page.getByText(/630/).first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/storefront-variants-addons-360.png` });
});

const menuDto = { id: "m1", name: "Menu", displayOrder: 0, isDefault: true, status: 0, isPublished: true, publishedVersion: 1, hasUnpublishedChanges: false, concurrencyStamp: "stamp" };
const menuDetail = {
  menu: menuDto, sections: [], branchIds: [],
  items: [{ id: "i1", menuId: "m1", sectionId: null, productId: "p1", productName: "Zinger Burger", productIsActive: true, displayOrder: 0, price: null, resolvedPrice: null, displayPrice: 350, hasVariants: true, variantFromPrice: 350, currency: "PKR", isAvailable: true, dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true, concurrencyStamp: "s1" }],
};
const productDetail = {
  product: { id: "p1", name: "Zinger Burger", description: "Crispy chicken", imageUrl: null, basePrice: null, currency: "PKR", isActive: true, prepNotes: null, concurrencyStamp: "x", variantCount: 2, variantFromPrice: 350, modifierGroupCount: 1 },
  variants: [
    { id: "v0", productId: "p1", name: "Small", price: 350, displayOrder: 0, isActive: true, concurrencyStamp: "a" },
    { id: "v1", productId: "p1", name: "Large", price: 550, displayOrder: 1, isActive: true, concurrencyStamp: "b" },
  ],
  modifierGroups: [{ id: "g1", productId: "p1", name: "Extras", isRequired: false, minSelections: 0, maxSelections: 2, displayOrder: 0, isActive: true, concurrencyStamp: "c",
    modifiers: [{ id: "mod1", groupId: "g1", name: "Extra cheese", priceDelta: 50, displayOrder: 0, isActive: true, concurrencyStamp: "d" }] }],
};

test("menu builder Edit opens the one editor: Sizes and Extra choices with prices", async ({ page }) => {
  const state: MockState = { permissions: OWNER, placedOrders: [] };
  await mockApi(page, state);
  await page.route("**/subscription/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/subscription/current") return json({ status: "Active", startsAtUtc: "2026-01-01T00:00:00Z", entitlements: [{ featureKey: "store.digital_menu", booleanValue: true }] });
    return json({ items: [], totalCount: 0 });
  });
  await page.route("**/catalog/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/catalog/menus") return json({ items: [menuDto], totalCount: 1, page: 1, pageSize: 50 });
    if (path === "/catalog/menus/default") return json(menuDto);
    if (path === "/catalog/menus/m1") return json(menuDetail);
    if (path === "/catalog/products") return json({ items: [productDetail.product], totalCount: 1, page: 1, pageSize: 50 });
    if (path === "/catalog/products/p1/detail") return json(productDetail);
    if (path === "/catalog/products/p1/menus") return json([menuDto]);
    if (path.endsWith("/branch-overrides")) return json([]);
    // Phase 2: builder reads the store-level extra-choices list (array
    // contract) to name each food's choices; {} here crashed the page.
    if (path === "/catalog/modifier-groups")
      return json([{ ...productDetail.modifierGroups[0], assignedProducts: [{ productId: "p1", productName: "Zinger Burger" }] }]);
    return json({});
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/login");
  await signIn(page);
  await page.goto("/app/menu/builder");
  await page.getByRole("button", { name: /Edit/ }).first().click();
  await expect(page.getByRole("heading", { name: "Edit food" })).toBeVisible();
  await page.locator("summary", { hasText: "Sizes" }).click();
  await page.locator("summary", { hasText: "Extra choices" }).click();
  // Both size rows with their own prices, and the add-on choice.
  await expect(page.getByText(/Small — .*350/).first()).toBeVisible();
  await expect(page.getByText(/Large — .*550/).first()).toBeVisible();
  await expect(page.getByText(/Extra cheese/).first()).toBeVisible();
  await page.locator("summary", { hasText: "Sizes" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/builder-variants-addons-360.png` });
});

test("new food: extra choices built before first save attach after create", async ({ page }) => {
  const state: MockState = { permissions: OWNER, placedOrders: [] };
  await mockApi(page, state);
  const calls: string[] = [];
  const groupDto = {
    id: "g9", productId: null, name: "Drink choice", isRequired: true,
    minSelections: 1, maxSelections: 1, displayOrder: 0, isActive: true,
    concurrencyStamp: "g", assignedProducts: [],
    modifiers: [{ id: "mod9", groupId: "g9", name: "Coke", priceDelta: 100, displayOrder: 0, isActive: true }],
  };
  await page.route("**/subscription/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/subscription/current") return json({ status: "Active", startsAtUtc: "2026-01-01T00:00:00Z", entitlements: [{ featureKey: "store.digital_menu", booleanValue: true }] });
    return json({ items: [], totalCount: 0 });
  });
  await page.route("**/catalog/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    calls.push(`${req.method()} ${path}`);
    if (path === "/catalog/menus/default") return json(menuDto);
    if (path === "/catalog/menus/m1")
      return json({ menu: menuDto, sections: [{ id: "s1", menuId: "m1", name: "Karahi", displayOrder: 0, isActive: true }], items: [], branchIds: [] });
    if (path === "/catalog/modifier-groups" && req.method() === "GET") return json([]);
    if (path === "/catalog/modifier-groups" && req.method() === "POST") return json(groupDto);
    if (path === "/catalog/products" && req.method() === "POST")
      return json({ id: "p9", name: "Chicken Karahi", basePrice: 1650, currency: "PKR", isActive: true, concurrencyStamp: "x" });
    if (path === "/catalog/products/p9/modifier-groups" && req.method() === "PUT") return json({});
    if (path === "/catalog/products/p9/detail")
      return json({
        product: { id: "p9", name: "Chicken Karahi", description: null, imageUrl: null, basePrice: 1650, currency: "PKR", isActive: true, prepNotes: null, concurrencyStamp: "x" },
        variants: [],
        modifierGroups: [{ ...groupDto, assignedProducts: [{ productId: "p9", productName: "Chicken Karahi" }] }],
      });
    if (path === "/catalog/products/p9/menus") return json([menuDto]);
    return json({});
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/login");
  await signIn(page);
  await page.goto("/app/menu/products/new");
  await page.getByLabel(/Food name/).fill("Chicken Karahi");
  await page.locator("#pprice").fill("1650");
  await page.locator("#pgroup").click();
  await page.getByRole("option", { name: /Karahi/ }).click();
  // Extra choices are buildable before the food's first save, behind
  // their summary row.
  await page.locator("summary", { hasText: "Extra choices" }).click();
  await page.getByLabel(/Extra choices name/).fill("Drink choice");
  await page.getByLabel(/Must pick one/).click();
  await page.getByLabel("Choice 1 name").fill("Coke");
  await page.getByLabel(/Extra price for choice 1/).fill("100");
  await page.getByRole("button", { name: "Save these extra choices" }).click();
  await expect(page.getByText(/will go on this food when you save/)).toBeVisible();
  // Parent values survived the inline expansion; food not created yet.
  await expect(page.getByLabel(/Food name/)).toHaveValue("Chicken Karahi");
  expect(calls).not.toContain("POST /catalog/products");
  await page.locator("label", { hasText: "For later" }).click();
  await page.getByRole("button", { name: "Save & new" }).click();
  await expect(page.getByText(/with extra choices “Drink choice” on it/)).toBeVisible();
  await expect(page.getByText(/Drink choice/).first()).toBeVisible();
  // Order: group+choices one call, then food create, then attach.
  expect(calls.indexOf("POST /catalog/modifier-groups")).toBeLessThan(calls.indexOf("POST /catalog/products"));
  expect(calls.indexOf("POST /catalog/products")).toBeLessThan(
    calls.indexOf("PUT /catalog/products/p9/modifier-groups"),
  );
});
