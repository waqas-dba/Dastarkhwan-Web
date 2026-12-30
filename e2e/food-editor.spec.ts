import { expect, test } from "@playwright/test";
import { mockApi, signIn, type MockState } from "./mockApi";

/** Food editor Concept A (mock API, real Chromium): one progressive
 *  editor — name/group/price, discount radio cards with genuine-saving
 *  equation, photo by image link (server copies it; mock returns the
 *  own-copy URL), sizes typed during Add, summary rows, sticky
 *  preview/checklist, sticky Cancel / Save and new / Save and close
 *  with the Live now vs For later choice. Screenshots are mock/
 *  synthetic evidence, labelled in
 *  their filenames; they prove browser wiring only. */

const SHOTS =
  "../../goals/dastarkhwan-master-ui-ux-redesign/files/food-editor-ux-review-2026-12-30/implementation-screenshots";
const OWNER = [
  "orders.view", "orders.update", "payments.confirm", "store.manage",
  "store.view", "catalog.manage", "catalog.view", "subscription.view",
];
// 1x1 transparent PNG for the copied photo preview.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

test("food editor Concept A: add, discount, photo link, sizes, save live and new (mock)", async ({ page }, testInfo) => {
  const label = testInfo.project.name.includes("mobile") ? "mobile-360" : "desktop-1280";
  const state: MockState = { permissions: OWNER, placedOrders: [] };
  await mockApi(page, state);
  const calls: string[] = [];
  let created = false;
  const menuDto = {
    id: "m1", name: "Menu", displayOrder: 0, isDefault: true, status: 0,
    isPublished: true, publishedVersion: 1, hasUnpublishedChanges: false,
    concurrencyStamp: "stamp",
  };
  await page.route("**/subscription/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/subscription/current")
      return json({
        status: "Active", startsAtUtc: "2026-01-01T00:00:00Z",
        entitlements: [{ featureKey: "store.digital_menu", booleanValue: true }],
      });
    return json({ items: [], totalCount: 0 });
  });
  await page.route("**/media/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    calls.push(`${req.method()} ${path}`);
    if (path === "/media/import-url")
      return route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ url: "/media/files/t1/copied-1.png", fileName: "copied-1.png" }),
      });
    if (path.startsWith("/media/files/"))
      return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    return route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ usedBytes: 0, quotaBytes: 524288000 }),
    });
  });
  await page.route("**/catalog/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    calls.push(`${req.method()} ${path}`);
    if (path === "/catalog/menus/default") return json(menuDto);
    if (path === "/catalog/menus/m1")
      return json({
        menu: menuDto,
        sections: [{ id: "s1", menuId: "m1", name: "Burgers", displayOrder: 0, isActive: true }],
        items: [], branchIds: [],
      });
    if (path === "/catalog/modifier-groups" && req.method() === "GET") return json([]);
    if (path === "/catalog/products" && req.method() === "POST") {
      const body = req.postDataJSON() as { imageUrl?: string };
      // The saved photo is the shop's own copy, never the pasted hotlink.
      expect(body.imageUrl).toBe("/media/files/t1/copied-1.png");
      created = true;
      return json({ id: "p9", name: "Zinger Burger", basePrice: 450, currency: "PKR", isActive: true, concurrencyStamp: "x" });
    }
    if (path === "/catalog/products/p9/variants" && req.method() === "POST")
      return json({ id: "v1", productId: "p9", name: "Large", price: 650, displayOrder: 0, isActive: true });
    if (path === "/catalog/products/p9/menus")
      return json([{ ...menuDto, hasUnpublishedChanges: created }]);
    if (path === "/catalog/menus/m1/publish") return json({ ...menuDto, warnings: [] });
    if (path === "/catalog/products/p9/detail")
      return json({
        product: { id: "p9", name: "Zinger Burger", description: null, imageUrl: "/media/files/t1/copied-1.png", basePrice: 450, currency: "PKR", isActive: true, prepNotes: null, concurrencyStamp: "x" },
        variants: [], modifierGroups: [],
      });
    return json({});
  });

  await page.goto("/login");
  await signIn(page);
  await page.goto("/app/menu/products/new?return=builder&group=s1");
  await expect(page.getByRole("heading", { name: "Add food" })).toBeVisible();
  await page.getByLabel(/Food name/).fill("Zinger Burger");
  await page.locator("#pprice").fill("450");
  await expect(page.locator("#pgroup")).toHaveValue("s1");

  // Discount: equal semantic radio cards + genuine-saving equation.
  await page.locator("label", { hasText: "Fixed amount" }).click();
  await page.locator("#p-discount-value").fill("100");
  await expect(page.getByText(/Save Rs\.?\s*100/).first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/mock-food-editor-discount-${label}.png`, fullPage: true });

  // Photo by image link: server copies it into the shop.
  await page.locator("label", { hasText: "Image link" }).click();
  await page.getByLabel(/Paste image link/).fill("https://example.com/burger.png");
  await page.getByRole("button", { name: "Use this image" }).click();
  await expect(page.getByText(/Photo ready/).first()).toBeVisible();
  expect(calls).toContain("POST /media/import-url");

  // Sizes typed during Add, behind their summary row.
  await page.locator("summary", { hasText: "Sizes" }).click();
  await page.getByRole("button", { name: "Add a size" }).click();
  await page.locator("#pending-size-name-0").fill("Large");
  await page.locator("#pending-size-price-0").fill("650");
  await expect(page.getByText(/550/).first()).toBeVisible(); // 650 - 100 discount
  await page.screenshot({ path: `${SHOTS}/mock-food-editor-sizes-photo-${label}.png`, fullPage: true });

  // No horizontal overflow; sticky actions reachable.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  // Sticky actions: Cancel + Save and new / Save and close, wording
  // following the Live now (default) vs For later choice.
  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect(page.getByRole("radio", { name: /Live now/ })).toBeChecked();
  await expect(page.getByRole("button", { name: "Save live and new" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save live and close" })).toBeVisible();
  // Bar shape (owner 2026-12-30): flush full-width surface, not a
  // floating card; three action buttons one equal height.
  const barGeometry = await page.evaluate(() => {
    const bar = document.querySelector("[data-sticky-action-bar]") as HTMLElement;
    const main = document.querySelector("main") as HTMLElement;
    const heights = ["Cancel", "Save live and new", "Save live and close"].map((name) => {
      const el = [...bar.querySelectorAll("button")].find((b) => b.textContent?.trim() === name) as HTMLElement;
      return Math.round(el.getBoundingClientRect().height);
    });
    return {
      barWidth: Math.round(bar.getBoundingClientRect().width),
      mainWidth: Math.round(main.getBoundingClientRect().width),
      radius: getComputedStyle(bar).borderTopLeftRadius,
      heights,
    };
  });
  expect(barGeometry.barWidth).toBeGreaterThanOrEqual(barGeometry.mainWidth - 1);
  expect(barGeometry.radius).toBe("0px");
  expect(new Set(barGeometry.heights).size).toBe(1);
  await page.screenshot({ path: `${SHOTS}/mock-food-editor-sticky-actions-${label}.png` });
  await page.locator("label", { hasText: "For later" }).click();
  await expect(page.getByRole("button", { name: "Save and new" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save and close" })).toBeVisible();
  await expect(page.getByText("Saved in its group, not live yet.")).toBeVisible();
  await page.locator("label", { hasText: "Live now" }).click();

  // Save live and new: create -> size -> publish, success note kept
  // above a blank next food in the same group.
  await page.getByRole("button", { name: "Save live and new" }).click();
  await expect(page.getByText(/Food saved and put on your menu in its group.*Customers see it now/)).toBeVisible();
  expect(calls).toContain("POST /catalog/products");
  expect(calls).toContain("POST /catalog/products/p9/variants");
  expect(calls).toContain("POST /catalog/menus/m1/publish");
  await expect(page.getByLabel(/Food name/)).toHaveValue("");
  await expect(page.locator("#pgroup")).toHaveValue("s1");
  await page.screenshot({ path: `${SHOTS}/mock-food-editor-live-success-${label}.png`, fullPage: true });

  // Cancel with unsaved typing warns before leaving.
  await page.getByLabel(/Food name/).fill("Unsaved Fries");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Leave without saving?")).toBeVisible();
  await page.getByRole("button", { name: "Go back" }).click();
  await expect(page.getByLabel(/Food name/)).toHaveValue("Unsaved Fries");
});

test("food editor at 320px: discount cards equal, no overflow (mock)", async ({ page }) => {
  const state: MockState = { permissions: OWNER, placedOrders: [] };
  await mockApi(page, state);
  const menuDto = {
    id: "m1", name: "Menu", displayOrder: 0, isDefault: true, status: 0,
    isPublished: true, publishedVersion: 1, hasUnpublishedChanges: false,
    concurrencyStamp: "stamp",
  };
  await page.route("**/subscription/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/subscription/current")
      return json({
        status: "Active", startsAtUtc: "2026-01-01T00:00:00Z",
        entitlements: [{ featureKey: "store.digital_menu", booleanValue: true }],
      });
    return json({ items: [], totalCount: 0 });
  });
  await page.route("**/catalog/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/catalog/menus/default") return json(menuDto);
    if (path === "/catalog/menus/m1")
      return json({
        menu: menuDto,
        sections: [{ id: "s1", menuId: "m1", name: "Burgers", displayOrder: 0, isActive: true }],
        items: [], branchIds: [],
      });
    if (path === "/catalog/modifier-groups") return json([]);
    return json({});
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/login");
  await signIn(page);
  await page.goto("/app/menu/products/new?group=s1");
  await expect(page.getByRole("heading", { name: "Add food" })).toBeVisible();
  await page.getByLabel(/Food name/).fill("Zinger Burger");
  await page.locator("#pprice").fill("450");
  const widths = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('input[name="p-discount-kind"]')]
      .map((el) => el.closest("label")?.getBoundingClientRect().width ?? 0);
    return cards;
  });
  expect(widths).toHaveLength(3);
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save live and new" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save live and close" })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/mock-food-editor-320.png`, fullPage: true });
});

test("already-added food put on this menu + per-menu wording (mock)", async ({ page }, testInfo) => {
  const label = testInfo.project.name.includes("mobile") ? "mobile-360" : "desktop-1280";
  const state: MockState = { permissions: OWNER, placedOrders: [] };
  await mockApi(page, state);
  const calls: string[] = [];
  const menuDto = {
    id: "m1", name: "Menu", displayOrder: 0, isDefault: true, status: 0,
    isPublished: true, publishedVersion: 1, hasUnpublishedChanges: false,
    concurrencyStamp: "stamp",
  };
  const item = {
    id: "i1", menuId: "m1", sectionId: "s1", productId: "p1", productName: "Burger",
    productIsActive: true, displayOrder: 0, price: null, description: "Old wording",
    currency: "PKR", isAvailable: true, dineIn: true, takeaway: true,
    whatsAppOrdering: true, delivery: true, concurrencyStamp: "x",
  };
  await page.route("**/subscription/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/subscription/current")
      return json({
        status: "Active", startsAtUtc: "2026-01-01T00:00:00Z",
        entitlements: [{ featureKey: "store.digital_menu", booleanValue: true }],
      });
    return json({ items: [], totalCount: 0 });
  });
  await page.route("**/catalog/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    calls.push(`${req.method()} ${path}`);
    if (path === "/catalog/menus/default") return json(menuDto);
    if (path === "/catalog/menus") return json({ items: [menuDto], totalCount: 1 });
    if (path === "/catalog/menus/m1")
      return json({
        menu: menuDto,
        sections: [{ id: "s1", menuId: "m1", name: "Burgers", displayOrder: 0, isActive: true }],
        items: [item], branchIds: [],
      });
    if (path === "/catalog/products")
      return json({
        items: [
          { id: "p1", name: "Burger", basePrice: 450, currency: "PKR", isActive: true, isDeal: false },
          { id: "p7", name: "Fries", basePrice: 200, currency: "PKR", isActive: true, isDeal: false },
        ],
        totalCount: 2,
      });
    if (path === "/catalog/menus/m1/items" && req.method() === "POST") {
      const body = req.postDataJSON() as { productId?: string; sectionId?: string };
      expect(body.productId).toBe("p7");
      expect(body.sectionId).toBe("s1");
      return json({ ...item, id: "i7", productId: "p7", productName: "Fries" });
    }
    if (path === "/catalog/menus/m1/publish") return json({ ...menuDto, warnings: [] });
    if (path === "/catalog/products/p1/detail")
      return json({
        product: { id: "p1", name: "Burger", description: "Usual", imageUrl: null, basePrice: 450, currency: "PKR", isActive: true, isDeal: false, dealComponents: [], prepNotes: null, concurrencyStamp: "x" },
        variants: [], modifierGroups: [],
      });
    if (path === "/catalog/products/p1/menus") return json([menuDto]);
    if (path === "/catalog/products" && req.method() === "GET")
      return json({ items: [{ id: "p1", name: "Burger", basePrice: 450, currency: "PKR", isActive: true, isDeal: false }], totalCount: 1 });
    if (path === "/catalog/menus/m1/items/i1" && req.method() === "PUT") {
      const body = req.postDataJSON() as { description?: string };
      expect(body.description).toBe("Breakfast wording");
      return json({ ...item, description: body.description });
    }
    if (path.includes("branch-overrides")) return json([]);
    if (path === "/catalog/modifier-groups") return json([]);
    return json({});
  });

  await page.goto("/login");
  await signIn(page);
  await page.goto("/app/menu/builder");
  await page.getByText("Already added a food? Put it on this menu").click();
  await page.getByRole("button", { name: "Add Fries to Burgers" }).click();
  await expect.poll(() => calls).toContain("POST /catalog/menus/m1/items");
  await page.screenshot({ path: `${SHOTS}/mock-already-added-${label}.png`, fullPage: true });

  await page.goto("/app/menu/products/p1");
  await expect(page.getByRole("heading", { name: "Edit food" })).toBeVisible();
  await page.locator("summary", { hasText: "Where sold" }).click();
  const wording = page.getByLabel(/Wording on Menu only/);
  await expect(wording).toHaveValue("Old wording");
  await wording.fill("Breakfast wording");
  await page.getByRole("button", { name: "Save wording for Menu" }).click();
  await expect.poll(() => calls).toContain("PUT /catalog/menus/m1/items/i1");
  await page.screenshot({ path: `${SHOTS}/mock-per-menu-wording-${label}.png`, fullPage: true });
});

test("existing food photo update: unapplied link blocked, save republishes clean live menu (mock)", async ({ page }) => {
  // Owner report 2026-12-30: updated product image not showing on the
  // frontend. Two traps pinned here: (1) a pasted link saved without
  // "Use this image" kept the old photo while looking successful;
  // (2) a live menu with no unpublished-changes flag was never
  // republished, so the snapshot customers see kept the old photo
  // while the save claimed "Customers see it now".
  const state: MockState = { permissions: OWNER, placedOrders: [] };
  await mockApi(page, state);
  const calls: string[] = [];
  let imageUrl = "/media/files/t1/old-1.png";
  const menuDto = {
    id: "m1", name: "Menu", displayOrder: 0, isDefault: true, status: 0,
    isPublished: true, publishedVersion: 1, hasUnpublishedChanges: false,
    concurrencyStamp: "stamp",
  };
  const item = {
    id: "i1", menuId: "m1", sectionId: "s1", productId: "p1", productName: "Burger",
    productIsActive: true, displayOrder: 0, price: null, description: null,
    currency: "PKR", isAvailable: true, dineIn: true, takeaway: true,
    whatsAppOrdering: true, delivery: true, concurrencyStamp: "x",
  };
  await page.route("**/subscription/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/subscription/current")
      return json({
        status: "Active", startsAtUtc: "2026-01-01T00:00:00Z",
        entitlements: [{ featureKey: "store.digital_menu", booleanValue: true }],
      });
    return json({ items: [], totalCount: 0 });
  });
  await page.route("**/media/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    calls.push(`${req.method()} ${path}`);
    if (path === "/media/import-url")
      return route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ url: "/media/files/t1/copied-2.png", fileName: "copied-2.png" }),
      });
    if (path.startsWith("/media/files/"))
      return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    return route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ usedBytes: 0, quotaBytes: 524288000 }),
    });
  });
  await page.route("**/catalog/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    calls.push(`${req.method()} ${path}`);
    if (path === "/catalog/menus/default") return json(menuDto);
    if (path === "/catalog/menus") return json({ items: [menuDto], totalCount: 1 });
    if (path === "/catalog/menus/m1")
      return json({
        menu: menuDto,
        sections: [{ id: "s1", menuId: "m1", name: "Burgers", displayOrder: 0, isActive: true }],
        items: [item], branchIds: [],
      });
    if (path === "/catalog/products/p1/detail")
      return json({
        product: { id: "p1", name: "Burger", description: "Usual", imageUrl, basePrice: 450, currency: "PKR", isActive: true, isDeal: false, dealComponents: [], prepNotes: null, concurrencyStamp: "x" },
        variants: [], modifierGroups: [],
      });
    // Live menu, flag stays false even after the product update.
    if (path === "/catalog/products/p1/menus") return json([menuDto]);
    if (path === "/catalog/products/p1" && req.method() === "PUT") {
      const body = req.postDataJSON() as { imageUrl?: string };
      expect(body.imageUrl).toBe("/media/files/t1/copied-2.png");
      imageUrl = body.imageUrl as string;
      return json({ id: "p1", name: "Burger", imageUrl, basePrice: 450, currency: "PKR", isActive: true, concurrencyStamp: "y" });
    }
    if (path === "/catalog/menus/m1/publish") return json({ ...menuDto, warnings: [] });
    if (path.includes("branch-overrides")) return json([]);
    if (path === "/catalog/modifier-groups") return json([]);
    return json({});
  });

  await page.goto("/login");
  await signIn(page);
  await page.goto("/app/menu/products/p1");
  await expect(page.getByRole("heading", { name: "Edit food" })).toBeVisible();
  await expect(page.locator('img[src*="old-1.png"]').first()).toBeVisible();

  // Paste a link but save without using it: blocked, nothing saved.
  await page.locator("label", { hasText: "Image link" }).click();
  await page.getByLabel(/Paste image link/).fill("https://example.com/new-burger.png");
  await page.getByRole("button", { name: "Save live and close" }).click();
  await expect(page.getByText(/have not used it yet/)).toBeVisible();
  expect(calls).not.toContain("PUT /catalog/products/p1");

  // Use the image, then save: payload carries the shop copy, the
  // clean live menu is republished, preview shows the new photo.
  await page.getByRole("button", { name: "Use this image" }).click();
  await expect(page.getByText(/Photo ready/).first()).toBeVisible();
  await page.getByRole("button", { name: "Save live and close" }).click();
  // Save live and close lands on All foods with the success note.
  await expect(page).toHaveURL(/\/app\/menu\/products$/);
  await expect(page.getByText(/Food saved\. Customers see it now\./)).toBeVisible();
  expect(calls).toContain("PUT /catalog/products/p1");
  expect(calls).toContain("POST /catalog/menus/m1/publish");
});
