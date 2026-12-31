import { expect, test } from "@playwright/test";
import { mockApi, signIn, type MockState } from "./mockApi";

/** Food editor Concept A (mock API, real Chromium): one progressive
 *  editor — name/group/price, discount radio cards with genuine-saving
 *  equation, photo by image link (server copies it; mock returns the
 *  own-copy URL), sizes typed during Add, summary rows, sticky
 *  preview/checklist, sticky Cancel / Save & new / Save & close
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
        body: JSON.stringify({ url: "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.png", fileName: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.png", contentType: "image/png", sizeBytes: 1234, usageBytes: 1234, quotaBytes: 524288000 }),
      });
    if (path.startsWith("/media/files/"))
      return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    return route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ usageBytes: 0, quotaBytes: 524288000 }),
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
      expect(body.imageUrl).toBe("/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.png");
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
        product: { id: "p9", name: "Zinger Burger", description: null, imageUrl: "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.png", basePrice: 450, currency: "PKR", isActive: true, prepNotes: null, concurrencyStamp: "x" },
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

  // No horizontal overflow; static action bar reachable by scroll.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  // Sticky actions: Cancel + Save & new / Save & close, wording
  // following the Live now (default) vs For later choice.
  await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect(page.getByRole("radio", { name: /Live now/ })).toBeChecked();
  await expect(page.getByRole("button", { name: "Save live & new" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save live & close" })).toBeVisible();
  // Owner FINAL static action bar geometry (2026-12-30 correction:
  // NO sticky/fixed bar — normal flow at the form end; layout from
  // prototype sticky-b-vstack): bar = form container width (not
  // full viewport); Live/For later + action row = form left part
  // only; label own row above equal cards; Cancel soft-red at the
  // left edge (word large, ✕ small); saves at the right edge of
  // the left part; all buttons one equal height.
  const g = await page.evaluate(() => {
    const bar = document.querySelector("[data-sticky-action-bar]") as HTMLElement;
    const grid = document.querySelector("[data-food-editor-grid]") as HTMLElement;
    const labelEl = bar.querySelector("[data-when-you-save-label]") as HTMLElement;
    const actions = bar.querySelector("[data-food-save-actions]") as HTMLElement;
    const cards = [...bar.querySelectorAll('input[name="food-publish-choice"]')].map(
      (i) => (i.closest("label") as HTMLElement).getBoundingClientRect(),
    );
    const btn = (name: string) =>
      [...bar.querySelectorAll("button")].find(
        (b) => b.getAttribute("aria-label") === name || b.textContent?.trim() === name,
      ) as HTMLElement;
    const cancel = btn("Cancel");
    const saveNew = btn("Save live & new");
    const saveClose = btn("Save live & close");
    const r = (el: HTMLElement) => el.getBoundingClientRect();
    const word = [...cancel.querySelectorAll("span")].find((x) => x.textContent === "Cancel") as HTMLElement;
    const icon = [...cancel.querySelectorAll("span")].find((x) => x.textContent === "✕") as HTMLElement;
    return {
      bar: { left: Math.round(r(bar).left), width: Math.round(r(bar).width), top: Math.round(r(bar).top + window.scrollY) },
      grid: { left: Math.round(r(grid).left), width: Math.round(r(grid).width), bottom: Math.round(r(grid).bottom + window.scrollY) },
      position: getComputedStyle(bar).position,
      actionBarKind: bar.getAttribute("data-action-bar"),
      radius: getComputedStyle(bar).borderTopLeftRadius,
      labelBottom: Math.round(r(labelEl).bottom),
      labelLeft: Math.round(r(labelEl).left),
      cardsTop: Math.round(Math.min(...cards.map((c) => c.top))),
      cardsLeft: Math.round(Math.min(...cards.map((c) => c.left))),
      cardsRight: Math.round(Math.max(...cards.map((c) => c.right))),
      cardWidths: cards.map((c) => Math.round(c.width)),
      cardHeights: cards.map((c) => Math.round(c.height)),
      actionsLeft: Math.round(r(actions).left),
      actionsRight: Math.round(r(actions).right),
      cancelLeft: Math.round(r(cancel).left),
      cancelBg: getComputedStyle(cancel).backgroundColor,
      cancelWordDisplay: getComputedStyle(word).display,
      cancelIconDisplay: getComputedStyle(icon).display,
      saveCloseRight: Math.round(r(saveClose).right),
      heights: [cancel, saveNew, saveClose].map((b) => Math.round(r(b).height)),
      viewport: window.innerWidth,
    };
  });
  expect(g.position).toBe("static");
  expect(g.actionBarKind).toBe("static");
  // At the form end, after the last field: no overlap with the form.
  expect(g.bar.top).toBeGreaterThanOrEqual(g.grid.bottom);
  expect(Math.abs(g.bar.left - g.grid.left)).toBeLessThanOrEqual(1);
  expect(Math.abs(g.bar.width - g.grid.width)).toBeLessThanOrEqual(1);
  expect(g.radius).not.toBe("0px");
  expect(g.labelBottom).toBeLessThanOrEqual(g.cardsTop + 1);
  expect(Math.abs(g.labelLeft - g.cardsLeft)).toBeLessThanOrEqual(1);
  expect(Math.abs(g.cardWidths[0] - g.cardWidths[1])).toBeLessThanOrEqual(1);
  expect(new Set(g.cardHeights).size).toBe(1);
  // Action row spans exactly the Live/For later width (left part).
  expect(Math.abs(g.actionsLeft - g.cardsLeft)).toBeLessThanOrEqual(1);
  expect(Math.abs(g.actionsRight - g.cardsRight)).toBeLessThanOrEqual(1);
  expect(Math.abs(g.cancelLeft - g.actionsLeft)).toBeLessThanOrEqual(1);
  expect(Math.abs(g.saveCloseRight - g.actionsRight)).toBeLessThanOrEqual(1);
  expect(g.cancelBg).toBe("rgb(253, 240, 238)"); // soft-red #fdf0ee
  expect(new Set(g.heights).size).toBe(1);
  if (g.viewport < 640) {
    expect(g.cancelWordDisplay).toBe("none");
    expect(g.cancelIconDisplay).not.toBe("none");
  } else {
    expect(g.cancelWordDisplay).not.toBe("none");
    expect(g.cancelIconDisplay).toBe("none");
  }
  await page.locator("[data-sticky-action-bar]").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/mock-food-editor-sticky-actions-${label}.png` });
  await page.locator("label", { hasText: "For later" }).click();
  await expect(page.getByRole("button", { name: "Save & new" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save & close" })).toBeVisible();
  await expect(page.getByText("Saved in its group, not live yet.")).toBeVisible();
  await page.locator("label", { hasText: "Live now" }).click();

  // Save live & new: create -> size -> publish, success note kept
  // above a blank next food in the same group.
  await page.getByRole("button", { name: "Save live & new" }).click();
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
  await expect(page.getByRole("button", { name: "Save live & new" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save live & close" })).toBeVisible();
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
  let imageUrl = "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/dddddddddddddddddddddddddddddddd.png";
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
        body: JSON.stringify({ url: "/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/cccccccccccccccccccccccccccccccc.png", fileName: "cccccccccccccccccccccccccccccccc.png", contentType: "image/png", sizeBytes: 1234, usageBytes: 1234, quotaBytes: 524288000 }),
      });
    if (path.startsWith("/media/files/"))
      return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    return route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ usageBytes: 0, quotaBytes: 524288000 }),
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
      expect(body.imageUrl).toBe("/media/files/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/cccccccccccccccccccccccccccccccc.png");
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
  await expect(page.locator('img[src*="dddddddddddddddddddddddddddddddd.png"]').first()).toBeVisible();

  // Paste a link but save without using it: blocked, nothing saved.
  await page.locator("label", { hasText: "Image link" }).click();
  await page.getByLabel(/Paste image link/).fill("https://example.com/new-burger.png");
  await page.getByRole("button", { name: "Save live & close" }).click();
  await expect(page.getByText(/have not used it yet/)).toBeVisible();
  expect(calls).not.toContain("PUT /catalog/products/p1");

  // Use the image, then save: payload carries the shop copy, the
  // clean live menu is republished, preview shows the new photo.
  await page.getByRole("button", { name: "Use this image" }).click();
  await expect(page.getByText(/Photo ready/).first()).toBeVisible();
  await page.getByRole("button", { name: "Save live & close" }).click();
  // Save live & close lands on All foods with the success note.
  await expect(page).toHaveURL(/\/app\/menu\/products$/);
  await expect(page.getByText(/Food saved\. Customers see it now\./)).toBeVisible();
  expect(calls).toContain("PUT /catalog/products/p1");
  expect(calls).toContain("POST /catalog/menus/m1/publish");
});

test("final static action bar geometry + screenshots at 320/390/1280 (mock)", async ({ page }) => {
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
  await page.goto("/login");
  await signIn(page);
  await page.goto("/app/menu/products/new?group=s1");
  await expect(page.getByRole("heading", { name: "Add food" })).toBeVisible();
  await page.getByLabel(/Food name/).fill("Zinger Burger");
  await page.locator("#pprice").fill("450");

  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: width < 640 ? 740 : 900 });
    // Static at the form end: scroll to it like a person would.
    await page.locator("[data-sticky-action-bar]").scrollIntoViewIfNeeded();
    await expect(page.getByRole("button", { name: "Save live & close" })).toBeVisible();
    const g = await page.evaluate(() => {
      const bar = document.querySelector("[data-sticky-action-bar]") as HTMLElement;
      const grid = document.querySelector("[data-food-editor-grid]") as HTMLElement;
      const actions = bar.querySelector("[data-food-save-actions]") as HTMLElement;
      const cards = [...bar.querySelectorAll('input[name="food-publish-choice"]')].map(
        (i) => (i.closest("label") as HTMLElement).getBoundingClientRect(),
      );
      const overflow =
        document.documentElement.scrollWidth - document.documentElement.clientWidth;
      return {
        position: getComputedStyle(bar).position,
        barTop: Math.round(bar.getBoundingClientRect().top + window.scrollY),
        gridBottom: Math.round(grid.getBoundingClientRect().bottom + window.scrollY),
        barLeft: Math.round(bar.getBoundingClientRect().left),
        barWidth: Math.round(bar.getBoundingClientRect().width),
        gridLeft: Math.round(grid.getBoundingClientRect().left),
        gridWidth: Math.round(grid.getBoundingClientRect().width),
        actionsWidth: Math.round(actions.getBoundingClientRect().width),
        cardsWidth: Math.round(Math.max(...cards.map((c) => c.right)) - Math.min(...cards.map((c) => c.left))),
        cardWidths: cards.map((c) => Math.round(c.width)),
        cardHeights: cards.map((c) => Math.round(c.height)),
        overflow,
      };
    });
    expect(g.position, `static at ${width}`).toBe("static");
    expect(g.barTop, `form end, no overlap at ${width}`).toBeGreaterThanOrEqual(g.gridBottom);
    // Bar = form width/alignment; inner rows = left part only
    // (full width on phones, narrower than the bar at 1280).
    expect(Math.abs(g.barLeft - g.gridLeft), `bar left at ${width}`).toBeLessThanOrEqual(1);
    expect(Math.abs(g.barWidth - g.gridWidth), `bar width at ${width}`).toBeLessThanOrEqual(1);
    expect(Math.abs(g.actionsWidth - g.cardsWidth), `left-part width at ${width}`).toBeLessThanOrEqual(1);
    if (width >= 1024) expect(g.actionsWidth).toBeLessThan(g.barWidth - 100);
    expect(Math.abs(g.cardWidths[0] - g.cardWidths[1])).toBeLessThanOrEqual(1);
    expect(new Set(g.cardHeights).size).toBe(1);
    expect(g.overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SHOTS}/mock-food-editor-static-action-bar-${width}.png` });
  }
});
