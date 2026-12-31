import { expect, test, type Page } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";
import * as fs from "fs";

/** Exact simple compact pattern (owner 2026-12-31, mock API):
 *  Row 1 title + chip + (i) + quiet + ONE primary, Row 2 tabs +
 *  picker/tools same row, no verbose stack, Back C only in Shop
 *  sections. SHOT_DIR captures labelled mock screenshots. */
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
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/compact-${name}-${page.viewportSize()?.width}-mock.png` });
}

test("compact header: menu, orders, shop back (mock)", async ({ page }) => {
  test.setTimeout(180_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [], b11: b11World(), isOwner: true });
  // Live main menu fixture (status 0 = active, published, no changes).
  const menuDto = {
    id: "menu1", name: "Menu", description: null, displayOrder: 0, isDefault: true,
    status: 0, isPublished: true, publishedVersion: 1, hasUnpublishedChanges: false,
  };
  await page.route("**/catalog/menus**", async (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (route.request().method() !== "GET") return route.fallback();
    if (url.pathname.endsWith("/catalog/menus/default")) return json(menuDto);
    if (url.pathname.endsWith("/catalog/menus/menu1")) {
      return json({
        menu: menuDto,
        sections: [{ id: "sec1", menuId: "menu1", name: "Burgers", displayOrder: 0, isActive: true }],
        items: [{
          id: "item1", menuId: "menu1", sectionId: "sec1", productId: "p1",
          productName: "Zinger Burger", productIsActive: true, displayOrder: 0,
          price: 450, resolvedPrice: 450, displayPrice: 450, currency: "PKR",
          isAvailable: true, dineIn: true, takeaway: true, whatsAppOrdering: true, delivery: true,
        }],
        branchIds: ["b1"],
      });
    }
    if (url.pathname.endsWith("/catalog/menus")) {
      return json({ items: [menuDto], totalCount: 1, page: 1, pageSize: 50 });
    }
    return route.fallback();
  });
  await page.goto("/login?returnTo=%2Fapp");
  await signIn(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/app");

  for (const width of [1440, 834, 390, 320]) {
    await page.setViewportSize({ width, height: width < 768 ? 740 : 900 });
    await page.goto("/app/menu/builder");
    const heading = page.getByRole("heading", { level: 1, name: "Your menu" });
    await expect(heading).toBeVisible();
    await expect(page.locator("[data-header-chip]")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add food" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add group" })).toBeVisible();
    // No verbose stack from the messy screenshot.
    await expect(page.getByText(/branch prices can differ/)).toHaveCount(0);
    await expect(page.getByText("Live for customers.")).toHaveCount(0);
    await expect(page.getByText(/Already added a food/)).toHaveCount(0);
    await expect(page.getByText("Which menu are you changing?")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add existing food" })).toHaveCount(0);
    // Logical tab sequence: Foods, Extras, Deals, Menu (Prices 2+ branches).
    const tabLabels = await page.getByLabel("Menu sections").getByRole("link").allInnerTexts();
    const cleaned = tabLabels.map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean);
    const order = ["Foods", "Extra choices", "Extras", "Deals", "Menu", "Prices"];
    const positions = cleaned.map((t) => order.indexOf(t)).filter((n) => n >= 0);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(cleaned[0]).toBe("Foods");
    // Row 1 above Row 2; header block is one compact row area.
    const hBox = await heading.boundingBox();
    const navBox = await page.getByLabel("Menu sections").boundingBox();
    expect(hBox && navBox && hBox.y < navBox.y).toBe(true);
    expect(navBox!.y - hBox!.y).toBeLessThan(width < 768 ? 170 : 90);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await shot(page, "menu");

    await page.goto("/app/orders");
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
    await expect(page.getByText(/New orders need Accept or Refuse/)).toHaveCount(0);
    await shot(page, "orders");

    for (const [path, name] of [
      ["/app/team", "team"],
      ["/app/settings", "settings"],
      ["/app/subscription", "plan"],
      ["/app/reports", "reports"],
      ["/app/menu/products", "foods"],
    ] as const) {
      await page.goto(path);
      await expect(page.locator("[data-compact-header]")).toBeVisible();
      await shot(page, name);
    }
  }

  // Back C only inside Shop sections, returns to Shop home.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/app/store?tab=details");
  const back = page.getByRole("link", { name: "Back to Shop" });
  await expect(back).toBeVisible();
  await shot(page, "shop-details");
  await back.click();
  await expect.poll(() => page.url()).toContain("tab=overview");
  await expect(page.getByRole("link", { name: "Back to Shop" })).toHaveCount(0);
  await shot(page, "shop-home");
});
