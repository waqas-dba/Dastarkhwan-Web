import { expect, test } from "@playwright/test";
import { mockApi, type MockState } from "./mockApi";

/**
 * GloriaFood UI journeys (mock API — no backend; layout/flow only).
 * Browse-first ordering, sold-out, desktop cart rail, remembered guest
 * details, and mobile-width overflow checks.
 */

function state(): MockState {
  return { permissions: [], placedOrders: [] };
}

test("browse without sheet; See menu & order CTA above the fold at 360x640", async ({ page }) => {
  await mockApi(page, state());
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/s/shop");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("How do you want your food?")).toHaveCount(0);
  const cta = page.getByRole("link", { name: /See menu & order/ }).first();
  await expect(cta).toBeVisible();
  const box = await cta.boundingBox();
  expect(box).not.toBeNull();
  expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThanOrEqual(640);
  // Segmented order-type control at the menu top, both eligible channels.
  await expect(page.getByRole("button", { name: "Delivery — We bring it to your home" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pickup — You come and take it" })).toBeVisible();
  // Plain-language captions wrap, never truncate, at 360px.
  for (const caption of ["We bring it to your home", "You come and take it"]) {
    const el = page.getByText(caption, { exact: true }).first();
    const clipped = await el.evaluate((node) => node.scrollWidth > node.clientWidth + 1);
    expect(clipped, caption).toBe(false);
  }
});

test("sold-out item is greyed, says Finished once, and cannot be added", async ({ page }) => {
  await mockApi(page, state());
  await page.goto("/s/shop");
  await expect(page.getByText("Sold Out Karahi").first()).toBeVisible();
  await expect(page.getByText("Finished", { exact: true })).toHaveCount(1);
  const soldOut = page.getByRole("button", { name: "Sold Out Karahi is finished" });
  await expect(soldOut).toBeDisabled();
  await expect(page.getByRole("button", { name: "Add Sold Out Karahi" })).toHaveCount(0);
});

test("weekly opening hours table renders Monday-first with Sunday closed", async ({ page }) => {
  await mockApi(page, state());
  await page.goto("/s/shop");
  const hours = page.locator('[data-section="hours"]');
  await expect(hours.getByRole("heading", { name: "Opening hours" })).toBeVisible();
  const rows = hours.locator("tbody tr");
  await expect(rows).toHaveCount(7);
  await expect(rows.first()).toContainText("Monday");
  await expect(rows.first()).toContainText("9:00 am – 11:00 pm");
  await expect(rows.last()).toContainText("Sunday");
  await expect(rows.last()).toContainText("Closed");
  // Timezone is never shown as jargon to customers.
  await expect(hours).not.toContainText("Asia/Karachi");
});

test("desktop cart rail persists beside the menu with estimate totals", async ({ page }) => {
  await mockApi(page, state());
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/s/shop");
  await expect(page.getByText("Your order is empty.")).toBeVisible();
  await page.getByRole("button", { name: "Delivery — We bring it to your home" }).click();
  await page.getByRole("button", { name: "Add Zinger Burger" }).click();
  const rail = page.getByLabel("Order summary");
  await expect(rail.getByText("Zinger Burger")).toBeVisible();
  await expect(rail.getByText("Total (estimate)")).toBeVisible();
  await expect(rail.getByText(/Cash on delivery/)).toBeVisible();
  await expect(rail.getByRole("button", { name: /Continue to checkout/ })).toBeVisible();
});

test("remembered guest details prefill checkout and clear in one tap", async ({ page }) => {
  await mockApi(page, state());
  await page.goto("/s/shop");
  await page.evaluate(() => {
    localStorage.setItem(
      "dk.guest.shop",
      JSON.stringify({ name: "Guest One", phone: "03217778888", address: "House 1, Cantt" }),
    );
    sessionStorage.setItem(
      "dk.cart.shop.main",
      JSON.stringify([
        { key: "X||", orderCode: "1-0.0", name: "Zinger Burger", unitPrice: 450, quantity: 1, modifiers: [] },
      ]),
    );
  });
  await page.goto("/s/shop/checkout?branch=main&type=delivery");
  await expect(page.locator("#co-name")).toHaveValue("Guest One");
  await expect(page.locator("#co-phone")).toHaveValue("03217778888");
  await expect(page.locator("#co-address")).toHaveValue("House 1, Cantt");
  await expect(page.getByText(/Saved on this phone/)).toBeVisible();
  // Saved details show the opt-in ticked; clearing unticks it.
  const remember = page.getByRole("checkbox", { name: /Save my name and phone on this phone/ });
  await expect(remember).toBeChecked();
  await page.getByRole("button", { name: "Clear saved details" }).click();
  await expect(remember).not.toBeChecked();
  await expect(page.locator("#co-name")).toHaveValue("");
  await expect(page.getByText(/Saved on this phone/)).toHaveCount(0);
});

test("no horizontal overflow at 320/360/390/414/768/1024/1440", async ({ page }) => {
  await mockApi(page, state());
  for (const width of [320, 360, 390, 414, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/s/shop");
    await expect(page.getByText("Zinger Burger").first()).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `width ${width}`).toBeLessThanOrEqual(0);
  }
});
