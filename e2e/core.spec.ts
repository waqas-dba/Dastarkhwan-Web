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

test("marketing honesty: no free-start or choose-your-plan promise; plan is set up for you", async ({ page }) => {
  await mockApi(page, state());
  await page.goto("/");
  // Redesign home CTA: setup + plans are named, no free-start promise.
  await expect(page.getByRole("button", { name: /See plans and prices/ })).toBeVisible();
  await expect(page.getByText(/Start free/)).toHaveCount(0);
  await expect(page.getByText(/Choose this plan|Choose your plan/)).toHaveCount(0);
  await page.goto("/how-it-works");
  await expect(page.getByRole("heading", { name: "We set up your plan" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Set up your restaurant/ }).first()).toBeVisible();
  await expect(page.getByText(/Choose your plan|free trial/)).toHaveCount(0);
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
  await expect(page.getByLabel(/Shop name/)).toBeVisible();
});

test("storefront + checkout smoke: location popup, add, place pickup order", async ({ page }) => {
  const s = state([]);
  await mockApi(page, s);
  await page.goto("/s/shop");
  // Mandatory location first (owner 2026-12-16): popup, pick Pickup
  // (single branch preselected), Continue — menu only after that.
  await expect(page.getByRole("heading", { name: "Choose your location" })).toBeVisible();
  await expect(page.getByText("Zinger Burger")).toHaveCount(0);
  await page.getByRole("button", { name: "Pickup", exact: true }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Pickup · Main.*tap to change branch/i })).toBeVisible();
  await page.getByRole("button", { name: "Add to Cart — Zinger Burger" }).first().click();
  // Navbar Cart opens the order drawer at every width (no sticky
  // cart bar since owner ruling 2026-12-16).
  await page.getByRole("button", { name: /Cart/ }).first().click();
  await page.getByRole("dialog", { name: "Your order" }).getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("button", { name: /Place order/ })).toBeVisible();
  await page.locator("#co-name").fill("Guest One");
  await page.locator("#co-phone").fill("03217778888");
  await page.getByRole("button", { name: /Place order/ }).click();
  await expect(page.getByText(/Order placed|press Send/i).first()).toBeVisible();
  expect(s.placedOrders).toHaveLength(1);
});
