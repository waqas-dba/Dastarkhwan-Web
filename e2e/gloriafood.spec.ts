import { expect, test, type Page } from "@playwright/test";
import { mockApi, type MockState } from "./mockApi";

/**
 * Public store journeys (mock API — layout/flow only).
 * Location-first ordering (2026-12-14 directive supersedes browse-first
 * no-popup): popup on first visit, close-to-browse gates ordering,
 * confirm enables it. Sold-out, guest details, overflow checks.
 */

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

test("confirmed location: sticky Delivery|Pickup + branch visible", async ({ page }) => {
  await mockApi(page, state());
  await seedLocation(page);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/s/shop");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delivery — We bring it to your home" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pickup — You come and take it" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Branch Main/ })).toBeVisible();
});

test("sold-out item is shown and cannot be added", async ({ page }) => {
  await mockApi(page, state());
  await seedLocation(page);
  await page.goto("/s/shop");
  await expect(page.getByText("Sold Out Karahi").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Sold Out Karahi to cart" })).toHaveCount(0);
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
  const remember = page.getByRole("checkbox", { name: /Save my name and phone on this phone/ });
  await expect(remember).toBeChecked();
  await page.getByRole("button", { name: "Clear saved details" }).click();
  await expect(remember).not.toBeChecked();
  await expect(page.locator("#co-name")).toHaveValue("");
});

test("no horizontal overflow at 320/360/390/414/768/1024/1440", async ({ page }) => {
  await mockApi(page, state());
  await seedLocation(page);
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
