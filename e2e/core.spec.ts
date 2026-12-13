import { expect, test } from "@playwright/test";
import { mockApi, signIn, type MockState } from "./mockApi";

/** Core browser journeys (G-07/H-06), mock API, desktop + mobile projects. */

function state(permissions: string[] = ["orders.view"]): MockState {
  return { permissions, placedOrders: [] };
}

test("login guard: deep link signed out lands on sign-in with returnTo", async ({ page }) => {
  await mockApi(page, state());
  await page.goto("/app/orders");
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fapp%2Forders/);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

test("marketing honesty: no free-start promise, plan step is named", async ({ page }) => {
  await mockApi(page, state());
  await page.goto("/");
  // Redesign home CTA: setup + plans are named, no free-start promise.
  await expect(page.getByRole("button", { name: /See plans and prices/ })).toBeVisible();
  await expect(page.getByText(/Start free/)).toHaveCount(0);
  await page.goto("/how-it-works");
  await expect(page.getByRole("heading", { name: "Choose your plan" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Choose your plan and start/ })).toBeVisible();
  await expect(page.getByText(/Some plans start with a free trial/)).toBeVisible();
});

test("permission guard: unassigned screen is refused, nav hides it", async ({ page }) => {
  await mockApi(page, state(["orders.view"]));
  await page.goto("/login?returnTo=%2Fapp%2Fteam");
  await signIn(page);
  await expect(page.getByRole("heading", { name: "You don't have access to this" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Your team" })).toHaveCount(0);
});

test("onboarding smoke: signed-in new owner reaches step 1", async ({ page }) => {
  await mockApi(page, state([]));
  await page.goto("/login?returnTo=%2Fonboarding");
  await signIn(page);
  await expect(page.getByLabel(/Your business name/)).toBeVisible();
});

test("storefront + checkout smoke: browse-first menu, add, place pickup order", async ({ page }) => {
  const s = state([]);
  await mockApi(page, s);
  await page.goto("/s/shop");
  // Browse-first (GloriaFood): menu first, no auto-opening order-type sheet.
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Pickup — You come and take it" }).click();
  // Tapping Pickup completes the choice immediately — no Continue step (auth mission).
  await expect(page.getByRole("group", { name: "Order type" }).getByRole("button", { name: /Pickup/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Add Zinger Burger" }).click();
  const width = page.viewportSize()?.width ?? 0;
  if (width >= 1024) {
    // Desktop: persistent cart rail, no drawer needed.
    await page.getByRole("button", { name: /Continue to checkout/ }).click();
  } else {
    await page.getByRole("button", { name: /View order/ }).first().click();
    await page.getByRole("dialog", { name: "Your order" }).getByRole("button", { name: "Continue to checkout" }).click();
  }
  await expect(page.getByRole("button", { name: /Place order/ })).toBeVisible();
  await page.locator("#co-name").fill("Guest One");
  await page.locator("#co-phone").fill("03217778888");
  await page.getByRole("button", { name: /Place order/ }).click();
  await expect(page.getByText(/Order placed|press Send/i).first()).toBeVisible();
  expect(s.placedOrders).toHaveLength(1);
});
