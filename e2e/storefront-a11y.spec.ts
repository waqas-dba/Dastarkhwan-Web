import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mockApi, shopMenu, type MockState } from "./mockApi";

/**
 * Q-13j (L9-26): axe serious+critical on every storefront route —
 * gate, menu, item popup, cart drawer, checkout, contact, branches,
 * order status, table — at phone (360) and tablet (768) widths, plus
 * a keyboard-only journey (skip link, gate comboboxes, popup Escape
 * focus return). Mock API: layout/flow only.
 */

function state(): MockState {
  return { permissions: [], placedOrders: [] };
}

const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

async function seedLocationAndCart(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
    sessionStorage.setItem(
      "dk.cart.shop.main",
      JSON.stringify([
        { key: "X||", orderCode: "1-0.0", name: "Zinger Burger", unitPrice: 450, quantity: 1, modifiers: [] },
      ]),
    );
  });
}

async function expectNoSeriousAxe(page: Page, label: string) {
  // Settle first: axe sampling a mid-fade/pulse frame reports
  // contrast the settled page does not have (CI flake on checkout).
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const results = await new AxeBuilder({ page }).analyze();
  const bad = results.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );
  expect(
    bad.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
    label,
  ).toEqual([]);
}

for (const width of [360, 768]) {
  test(`axe serious+critical: storefront routes at ${width}px`, async ({ page }) => {
    // Nine full axe scans in one journey: the 30s default is a
    // per-test budget for single-flow tests, not nine route scans.
    test.setTimeout(120_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width, height: 800 });
    await mockApi(page, state());

    // Mandatory location gate (first visit, no saved location).
    await page.goto("/s/shop");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectNoSeriousAxe(page, `gate ${width}`);

    await seedLocationAndCart(page);

    // Menu.
    await page.goto("/s/shop");
    await expect(page.getByText("Zinger Burger").first()).toBeVisible();
    await expectNoSeriousAxe(page, `menu ${width}`);

    // Item popup open.
    await page.getByRole("button", { name: "See Zinger Burger" }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectNoSeriousAxe(page, `item popup ${width}`);
    await page.keyboard.press("Escape");

    // Cart drawer open.
    await page.goto("/s/shop?cart=1");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectNoSeriousAxe(page, `cart drawer ${width}`);

    // Checkout.
    await page.goto("/s/shop/checkout?branch=main&type=delivery");
    await expect(page.getByRole("heading", { name: /Place your order/ })).toBeVisible();
    await expectNoSeriousAxe(page, `checkout ${width}`);

    // Info pages.
    await page.goto("/s/shop/contact");
    await expect(page.getByRole("heading", { name: "Contact us" })).toBeVisible();
    await expectNoSeriousAxe(page, `contact ${width}`);
    await page.goto("/s/shop/branches");
    await expect(page.getByRole("heading", { name: "Our branches" })).toBeVisible();
    await expectNoSeriousAxe(page, `branches ${width}`);

    // Order status (S-01 token link + verified phone stash).
    await page.route("**/s/shop/orders/*/status", (route) =>
      route.fulfill(
        json({
          orderNumber: "DK-main-1", status: "PendingConfirmation",
          fulfillmentStatus: "None", paymentStatus: "Unpaid", paymentIntent: 1,
          orderType: 2, total: 600, currency: "PKR", createdAtUtc: "2026-12-17T10:00:00Z",
        }),
      ),
    );
    await page.route("**/s/shop/orders/*/receipt", (route) =>
      route.fulfill(
        json({
          storeName: "Shop", branchName: "Main", branchCode: "main",
          orderNumber: "DK-main-1", orderType: 2, status: "PendingConfirmation",
          paymentStatus: "Unpaid", paymentIntent: 1, currency: "PKR",
          items: [{ name: "Zinger Burger", quantity: 1, unitPrice: 450, lineTotal: 450, modifiers: [] }],
          subtotal: 450, deliveryCharge: 150, total: 600,
          createdAtUtc: "2026-12-17T10:00:00Z",
        }),
      ),
    );
    const token = "A".repeat(43);
    await page.addInitScript(() => {
      sessionStorage.setItem("dk.orderPhone.shop.DK-main-1", "03001234567");
    });
    await page.goto(`/s/shop/order/DK-main-1#t=${token}`);
    await expect(page.getByText(/Waiting/).first()).toBeVisible();
    await expectNoSeriousAxe(page, `order status ${width}`);

    // Table page.
    await page.route("**/qr/table/validate", (route) =>
      route.fulfill(
        json({
          storeSlug: "shop", storeName: "Shop", branchName: "Main", branchCode: "main",
          tableName: "Table 4", sectionName: "Family hall", sessionStatus: "Open",
          hasOpenSession: true, taxRatePercent: 0, serviceChargeRatePercent: 0,
          verification: { policy: "qr_only" },
        }),
      ),
    );
    await page.route("**/qr/table/menu", (route) => route.fulfill(json(shopMenu)));
    await page.goto("/t/test-token");
    await expect(page.getByText(/Table 4/).first()).toBeVisible();
    await expectNoSeriousAxe(page, `table ${width}`);
  });
}

test("keyboard journey: skip link, gate comboboxes, popup focus return", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await mockApi(page, state());
  await page.goto("/s/shop");

  // Gate: city combobox by keyboard only (type + Enter picks).
  const city = page.getByLabel("City");
  await city.focus();
  await page.keyboard.type("Mir");
  await expect(page.getByRole("option", { name: /Mirpur/ })).toBeVisible();
  await page.keyboard.press("Enter");
  const branch = page.getByLabel("Branch");
  await branch.focus();
  await page.keyboard.type("Main");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /Continue|Open Store/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();

  // Skip link is the first tab stop and lands on main content. Reload
  // (location remembered) so sequential focus truly starts at the top —
  // blur+Tab would start after the gate's focus-return target.
  await page.reload();
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();

  // Popup: open from the food name, Escape returns focus to it.
  const see = page.getByRole("button", { name: "See Zinger Burger" }).first();
  await see.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(see).toBeFocused();
});
