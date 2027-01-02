import { expect, test, type Page } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";
import * as fs from "fs";

/**
 * P1 tenant UX + owner deep review (mock API — not live evidence):
 * Menu tabs Foods/Extra choices/Deals/Menu (+Deals/Prices only when
 * included/applicable), Import as the only beside-tab action (Preview search/deep-link only), Orders tabs with
 * exactly one visible New order, Today attention-first with real
 * sales. Visual levels: main icon+text, workspace underline tabs,
 * mobile section selector (never hidden sideways tabs), Orders
 * mobile search + status selector with reliable counts, More flat
 * with explanations, Roles & access label, Shop setup progress.
 * The b11 world is Basic-like: no catalog.deals, one branch, so
 * Deals and Prices are absent from tabs; deep links still explain.
 * SHOT_DIR captures labelled mock screenshots at every width.
 */
const OUT = process.env.SHOT_DIR || "";
const PERMS = [
  "orders.view", "orders.create", "orders.update", "catalog.view", "catalog.manage",
  "store.view", "store.manage", "billing.view", "tenants.members.read",
  "access.roles.read", "access.assignments.read", "payments.confirm",
  "tables.view", "tables.manage", "subscription.view", "kitchen.view",
];

async function shot(page: Page, name: string) {
  if (!OUT) return;
  fs.mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(600);
  await page.screenshot({
    path: `${OUT}/p1-${name}-${page.viewportSize()?.width}-mock.png`,
  });
}

async function overflow(page: Page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

test("P1 Menu/Orders/Today + deep-review visuals (mock)", async ({ page }) => {
  test.setTimeout(300_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [], b11: b11World(), isOwner: true });
  await page.goto("/login?returnTo=%2Fapp");
  await signIn(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/app");

  for (const width of [320, 360, 390, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 740 : 800 });
    const mobile = width < 768;

    await page.goto("/app");
    await expect(page.getByRole("heading", { name: "Do now" })).toBeVisible();
    // Do-now queue owns waiting orders (approved Today prototype;
    // no duplicated attention row).
    await expect(page.getByLabel("Do now")).toContainText(/waiting|All clear/);
    await expect(page.getByRole("heading", { name: "Income today" })).toBeVisible();
    await expect(page.getByText(/8,200/)).toBeVisible();
    await expect(page.getByLabel("Setup checklist")).toHaveCount(0);
    await shot(page, "today");
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    await page.goto("/app/orders");
    if (mobile) {
      const ordersNav = page.getByLabel("Orders sections");
      await expect(ordersNav.getByRole("link")).toHaveCount(4);
      await expect(ordersNav.getByRole("link", { name: "Kitchen" })).toBeVisible();
      await expect(page.getByLabel("Orders section", { exact: true })).toHaveCount(0);
      const status = page.getByRole("combobox", { name: "Work queue" });
      await expect(status).toBeVisible();
      await status.click();
      await expect(page.getByRole("option")).toHaveText([
        /New \(0\)/, /Preparing \(2\)/, /Ready \(0\)/, /History \(0\)/,
      ]);
      await page.getByRole("option", { name: "Preparing (2)" }).click();
      await expect(page.getByRole("button", { name: "Needs check (0)" })).toBeVisible();
      await expect(page.getByRole("button", { name: /Filters/ })).toBeVisible();
      await expect(page.getByLabel("Search by order number, phone, customer name or table")).toBeVisible();
    } else {
      const ordersNav = page.getByLabel("Orders sections");
      await expect(ordersNav.getByRole("link")).toHaveCount(4);
      await page.getByRole("tab", { name: "Preparing (2)" }).click();
      await expect(page.getByRole("combobox", { name: "Work queue" })).toBeHidden();
    }
    await expect(page.locator('a[href="/app/orders/new"]:visible')).toHaveCount(1);
    // Counts scope is named, and the list shows the counted orders.
    await expect(page.getByText(/Counts cover every order/)).toBeVisible();
    await expect(page.getByText("Order DK-main-101")).toBeVisible();
    await expect(page.getByText("Order DK-main-102")).toBeVisible();
    await shot(page, "orders");
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    await page.goto("/app/menu/builder");
    if (mobile) {
      // App tabs: icon+word one row — no selector, no hidden scroll.
      const menuNav = page.getByLabel("Menu sections");
      await expect(menuNav.getByRole("link")).toHaveCount(2); // Foods/Extras: Prices single-branch absent, Deals not in plan
      await expect(menuNav.getByRole("link", { name: "Extras — Extra choices" })).toBeVisible();
      await expect(menuNav.getByText("Extras")).toBeVisible();
    } else {
      const menuNav = page.getByLabel("Menu sections");
      await expect(menuNav.getByRole("link")).toHaveCount(2); // Foods/Extras (single branch, no Deals)
    }
    // Deals not included: no banner, no Deals filter chip ordinarily.
    await expect(page.getByText(/Your plan does not include deals/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Deals", exact: true })).toHaveCount(0);
    const actions = page.getByLabel("Menu actions");
    // Necessary-text: no permanent workflow sentence under tabs.
    await expect(page.getByLabel("How your menu is built")).toHaveCount(0);
    await expect(actions.getByRole("link")).toHaveCount(1);
    await expect(actions.getByRole("link", { name: "Import & export" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Preview", exact: true })).toHaveCount(0);
    await shot(page, "menu");
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  }

  // More: flat, sidebar order, plain explanations (360).
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/app");
  await page.getByRole("button", { name: "More" }).click();
  const more = page.getByRole("dialog", { name: "More" });
  await expect(more.getByRole("link")).toHaveText([
    /Shop.*Branches, delivery, tables and shop setup/,
    /Reports & customers.*Sales reports and your customer book/,
    /Team.*Employees, roles and who may do what/,
    /Plan & bills.*Your plan, bills and payments/,
    /Settings.*Your account, alerts and printing/,
  ]);
  await shot(page, "more");
  await page.keyboard.press("Escape");

  // Branch workspace: mobile app tabs.
  await page.goto("/app/store/branches/b1/details");
  await expect(page.getByRole("tab", { name: "Details" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Ordering" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Team & equipment" })).toBeVisible();
  await shot(page, "branch");
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  // Shop opens on Branches (no Overview); finished setup = no strip.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/app/store");
  await expect(page.getByRole("heading", { name: "Branches", level: 1 })).toBeVisible();
  await expect(page.getByLabel("Shop setup")).toHaveCount(0);
  await shot(page, "shop");
  await page.goto("/app/team?tab=jobs");
  await expect(page.getByRole("heading", { name: /Jobs in this business/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Roles & access" })).toBeVisible();
  await shot(page, "team");

  // Food entry one journey: name/price/group/extras/selling.
  await page.goto("/app/menu/products/new");
  await expect(page.getByRole("heading", { name: "Add food" })).toBeVisible();
  await expect(page.getByLabel(/Food name/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: /Price \(Rs\.\)/ })).toBeVisible();
  await expect(page.getByRole("combobox", { name: /Group/ })).toBeVisible();
  await page.locator("summary", { hasText: "Where sold" }).click();
  await expect(page.getByRole("radio", { name: /Available/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save live & close" })).toBeVisible();
  await shot(page, "food-entry");

  // Legacy deep links preserved; attempt explains.
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/app/menu/deals");
  await expect(page.getByText(/not included in your plan|does not include deals/i).first()).toBeVisible();
  // Absent-tab deep link: no section claims to be current
  // (segmented row here; the selector form is unit-tested).
  const menuNav = page.getByLabel("Menu sections");
  await expect(menuNav.locator('a[aria-current="page"]')).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/app/menu/branch-prices");
  // Prices easy: head is Your menu (menu home), single branch
  // explains no Prices tab is needed.
  await expect(page.getByRole("heading", { name: "Your menu" })).toBeVisible();
  await expect(page.getByText(/One branch — no Prices tab needed/)).toBeVisible();
  await page.goto("/app/menu/preview?menuId=no-such-menu");
  await expect(page.getByRole("heading", { name: /Preview/ })).toBeVisible();
  await expect(page.getByText(/That menu link was not recognised/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to Menu" })).toHaveCount(0);
  await page.goto("/app/menu/import");
  await expect(page.getByRole("heading", { name: "Import & export" })).toBeVisible();
  await page.goto("/app/kitchen");
  await expect(page.getByRole("heading", { name: "Kitchen" })).toBeVisible();
  await page.goto("/app/delivery");
  await expect(page.getByRole("heading", { name: "Delivery", exact: true })).toBeVisible();
  await page.goto("/app/tables");
  await expect(page.getByRole("heading", { name: "Tables", exact: true })).toBeVisible();
});

test("P1 roles, long names, error honesty (mock)", async ({ page }) => {
  test.setTimeout(180_000);
  const world = b11World();
  world.businessName = "Khan Foods And Family Restaurant Gulberg Lahore";
  world.menu.items[0]!.productName =
    "Zinger Burger With Extra Cheese And Crispy Chicken Fillet Special";
  world.products[0]!.name = world.menu.items[0]!.productName;
  await mockApi(page, {
    permissions: ["kitchen.view", "kitchen.update", "orders.view", "catalog.view", "store.view"],
    placedOrders: [],
    b11: world,
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/login?returnTo=%2Fapp");
  await signIn(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/app");
  await expect(page.locator('a[href="/app/orders/new"]:visible')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Kitchen" }).first()).toBeVisible();
  await page.goto("/app/menu/products");
  await expect(page.getByText(/Zinger Burger With Extra Cheese/).first()).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await shot(page, "kitchen-role-foods");
  await page.goto("/app");
  await expect(page.getByText(/Today so far: Rs 0/)).toHaveCount(0);
});
