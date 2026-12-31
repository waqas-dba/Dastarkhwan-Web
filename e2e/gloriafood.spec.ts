import { expect, test, type Page } from "@playwright/test";
import { mockApi, type MockState } from "./mockApi";

/**
 * Public store journeys (mock API — layout/flow only).
 * Mandatory location gate (owner 2026-12-16): popup on first visit,
 * no dismissal, menu only after Continue. Sold-out, guest details,
 * overflow checks.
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

test("confirmed location: header location button, no Delivery|Pickup strip", async ({ page }) => {
  // Q-13j (L9-26): rewritten — the sticky Delivery|Pickup strip was
  // removed on the owner's order (2026-12-15); method/branch live in
  // the header location button + location popup. The old spec still
  // expected the strip and could never pass.
  await mockApi(page, state());
  await seedLocation(page);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/s/shop");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Delivery — We bring it to your home" }),
  ).toHaveCount(0);
  const location = page
    .getByRole("button", { name: /Delivery · Main.*tap to change branch/ })
    .first();
  await expect(location).toBeVisible();
  const box = await location.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  // Changing method happens in the popup, same branch.
  await location.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: /Pickup/ }).click();
  await page.getByRole("button", { name: /Open Store|Continue/ }).click();
  await expect(
    page.getByRole("button", { name: /Pickup · Main.*tap to change branch/ }).first(),
  ).toBeVisible();
});

test("sold-out item is shown and cannot be added", async ({ page }) => {
  await mockApi(page, state());
  await seedLocation(page);
  await page.goto("/s/shop");
  await expect(page.getByText("Sold Out Karahi").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Add to Cart — Sold Out Karahi" })).toHaveCount(0);
});

test("remembered guest details prefill checkout and clear in one tap", async ({ page }) => {
  await mockApi(page, state());
  await seedLocation(page);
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
