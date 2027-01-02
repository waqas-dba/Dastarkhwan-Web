import { expect, test, type Page } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";
import * as fs from "fs";

/**
 * Prices easy (owner approved prototype 2027-01-02) — mock API,
 * not live evidence. Owner with 3 branches: guide, tools, filters,
 * smart tools, legend, branch summary, group cards, save → toast
 * Undo, compare counts, bulk preview/apply/Undo via the batch
 * contract. SHOT_DIR captures 1280/834/390/320 mock screenshots.
 */
const OUT = process.env.SHOT_DIR || "";
const PERMS = [
  "orders.view", "orders.create", "orders.update", "catalog.view", "catalog.manage",
  "store.view", "store.manage", "billing.view", "tenants.members.read",
  "access.roles.read", "access.assignments.read", "payments.confirm",
  "tables.view", "tables.manage", "subscription.view", "kitchen.view",
];

const branch = (id: string, name: string, isMain = false) => ({
  id, name, code: id, isMain,
  phone: "0300 1234567", whatsAppNumber: "0300 1234567", email: null,
  address: {
    country: "PK", province: "Punjab", district: "Lahore", city: "Lahore",
    locality: null, street: "Main Road", building: null, landmark: null, postalCode: null,
  },
  latitude: 31.5, longitude: 74.3, timezone: "Asia/Karachi",
  dineInEnabled: true, takeawayEnabled: true, whatsAppOrderingEnabled: true,
  cashAtCounterEnabled: true, cashOnDeliveryEnabled: true,
  status: 1,
});
const item = (
  id: string, sectionId: string, productId: string, productName: string,
  price: number | null, extra: Record<string, unknown> = {},
) => ({
  id, menuId: "menu1", sectionId, productId, productName, productIsActive: true,
  displayOrder: 0, price, resolvedPrice: price, displayPrice: price, currency: "PKR",
  isAvailable: true, dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true,
  ...extra,
});

function pricesWorld() {
  return b11World({
    branches: [branch("b1", "Thori branch", true), branch("b2", "City branch"), branch("b3", "Mall branch")],
    menu: {
      isPublished: true,
      sections: [
        { id: "s1", menuId: "menu1", name: "Karahi & BBQ", displayOrder: 0, isActive: true },
        { id: "s2", menuId: "menu1", name: "Pizza & Burgers", displayOrder: 1, isActive: true },
        { id: "s3", menuId: "menu1", name: "Drinks & Dessert", displayOrder: 2, isActive: true },
      ],
      items: [
        item("i1", "s1", "p1", "Chicken Karahi", 800),
        item("i2", "s1", "p2", "Seekh Kebab", 450),
        item("i3", "s1", "p3", "Malai Boti", 650),
        item("i4", "s2", "p4", "Chicken Tikka Pizza", null, {
          hasVariants: true, variantFromPrice: 600, displayPrice: 600,
        }),
        item("i5", "s3", "p5", "Mint Margarita", 250),
      ],
    },
    products: [
      { id: "p1", name: "Chicken Karahi", basePrice: 800, isActive: true, currency: "PKR" },
      { id: "p2", name: "Seekh Kebab", basePrice: 450, isActive: true, currency: "PKR" },
      { id: "p3", name: "Malai Boti", basePrice: 650, isActive: true, currency: "PKR" },
      { id: "p4", name: "Chicken Tikka Pizza", basePrice: null, isActive: true, currency: "PKR", variantCount: 3, variantFromPrice: 600 },
      { id: "p5", name: "Mint Margarita", basePrice: 250, isActive: true, currency: "PKR" },
    ],
    branchOverrides: [
      { id: "o1", menuItemId: "i1", branchId: "b1", price: 850, isAvailable: true, concurrencyStamp: "c1" },
      { id: "o2", menuItemId: "i3", branchId: "b1", price: null, isAvailable: false },
      { id: "o3", menuItemId: "i3", branchId: "b2", price: 700, isAvailable: true },
    ],
    modifierGroups: [{
      id: "g1", productId: null, name: "Pizza extra choices", isRequired: false,
      minSelections: 0, maxSelections: 3, displayOrder: 0, isActive: true, concurrencyStamp: "g",
      modifiers: [{ id: "m1", groupId: "g1", name: "Extra cheese", priceDelta: 150, displayOrder: 0, isActive: true }],
      assignedProducts: [{ productId: "p4", productName: "Chicken Tikka Pizza" }],
    }],
    branchModifierOverrides: [{ modifierId: "m1", branchId: "b1", priceDelta: 180 }],
    branchVariantOverrides: [{ variantId: "v1", productId: "p4", branchId: "b1", price: 650 }],
    productVariants: {
      p4: [
        { id: "v1", productId: "p4", name: "Small", price: 600, displayOrder: 0, isActive: true },
        { id: "v2", productId: "p4", name: "Medium", price: 950, displayOrder: 1, isActive: true },
        { id: "v3", productId: "p4", name: "Large", price: 1350, displayOrder: 2, isActive: true },
      ],
    },
  });
}

async function shot(page: Page, name: string) {
  if (!OUT) return;
  fs.mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/prices-${name}-${page.viewportSize()?.width}-mock.png` });
}
async function overflow(page: Page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

test("Prices easy owner journey (mock)", async ({ page }) => {
  test.setTimeout(300_000);
  const world = pricesWorld();
  await mockApi(page, { permissions: PERMS, placedOrders: [], b11: world, isOwner: true });
  await page.goto("/login?returnTo=%2Fapp%2Fmenu%2Fbranch-prices");
  await signIn(page);
  await page.goto("/app/menu/branch-prices");

  await expect(page.getByRole("heading", { name: "Your menu" })).toBeVisible();
  await expect(page.getByText(/Changing: Thori branch only/)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Prices for branch" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Different · 2/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Not sold · 1/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Bulk price change/ })).toBeVisible();
  await expect(page.getByText(/Sold 4 of 5/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Karahi & BBQ" })).toBeVisible();
  await expect(page.getByLabel("Price of Chicken Karahi at Thori branch (Rs)", { exact: true })).toHaveValue("850");

  for (const width of [1280, 834, 390, 320]) {
    await page.setViewportSize({ width, height: width < 768 ? 740 : 900 });
    await page.waitForTimeout(300);
    expect(await overflow(page), `overflow at ${width}`).toBeLessThanOrEqual(0);
    await shot(page, "list");
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // Save a same-price food different → toast + Changed now + Undo.
  const kebab = page.getByLabel("Price of Seekh Kebab at Thori branch (Rs)", { exact: true });
  await kebab.fill("500");
  await page.getByRole("button", { name: "Save Price of Seekh Kebab at Thori branch (Rs)" }).click();
  await expect(page.getByText(/Customers see it now/)).toBeVisible();
  await expect(page.getByText("Changed now").last()).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(kebab).toHaveValue("450");
  await expect(page.getByText("Changed now")).toHaveCount(1); // legend only

  // Compare branches counts, tap price back to focused list.
  await page.getByRole("button", { name: "Compare branches" }).click();
  await expect(page.getByText("Other 2 branches")).toBeVisible();
  await expect(page.getByText(/◆ different at 1/)).toBeVisible();
  await shot(page, "compare");
  await page.getByRole("button", { name: /Chicken Karahi at Thori branch:.*Change it/ }).click();
  await expect(page.getByLabel("Find a food")).toHaveValue("Chicken Karahi");
  await page.getByLabel("Find a food").fill("");

  // Bulk preview → apply (batch operation 1) → Undo (Restore).
  await page.getByRole("button", { name: /Bulk price change/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await shot(page, "bulk");
  await expect(dialog.getByText(/Chicken Karahi: Rs\s*850\s*→\s*Rs\s*940/)).toBeVisible();
  await dialog.getByRole("button", { name: "Apply to Thori branch" }).click();
  await expect(page.getByText(/Bulk change done at Thori branch/).last()).toBeVisible();
  const batchCalls = world.calls.filter((c) => c.path.includes("branch-differences/batch"));
  expect(batchCalls).toHaveLength(1);
  expect(batchCalls[0].body).toMatchObject({ targetBranchId: "b1", operation: 1, bulkKind: 0, bulkValue: 10 });
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByLabel("Price of Chicken Karahi at Thori branch (Rs)", { exact: true })).toHaveValue("850");
  const afterUndo = world.calls.filter((c) => c.path.includes("branch-differences/batch"));
  expect(afterUndo).toHaveLength(2);
  expect(afterUndo[1].body).toMatchObject({ operation: 3 });
  expect((afterUndo[1].body as { idempotencyKey: string }).idempotencyKey)
    .not.toBe((afterUndo[0].body as { idempotencyKey: string }).idempotencyKey);
});
