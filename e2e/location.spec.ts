import { expect, test } from "@playwright/test";
import { mockApi, shopProfile, type MockState } from "./mockApi";

/**
 * §18 location popup journeys (mock API — layout/flow only).
 * Searchable city + branch, MANDATORY gate (owner 2026-12-16: no
 * close-to-browse, menu not rendered until Continue), remembered
 * location, no horizontal overflow.
 */

function state(): MockState {
  return { permissions: [], placedOrders: [] };
}

test("first visit: mandatory popup, no dismissal, menu absent until Continue", async ({ page }) => {
  await mockApi(page, state());
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/s/shop");
  await expect(page.getByRole("heading", { name: "Choose your location" })).toBeVisible();
  // Single branch preselects its real city + branch…
  await expect(page.getByRole("combobox", { name: "City" })).toHaveAttribute("value", "Mirpur");
  await expect(page.getByRole("combobox", { name: "Branch" })).toHaveAttribute("value", "Main");
  // …but preselect is not a bypass: no X, no Cancel, Escape and
  // backdrop click do nothing, and the menu is not in the DOM.
  await expect(page.getByRole("button", { name: "Close" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  await expect(page.getByText("Zinger Burger")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.mouse.click(8, 8);
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(page.getByText("Zinger Burger")).toHaveCount(0);
  // Continue is the only way in.
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
});

test("deep links cannot bypass: checkout and cart ask location first; stale branch re-asks", async ({ page }) => {
  await mockApi(page, state());
  await page.goto("/s/shop/checkout?branch=main&type=delivery");
  await expect(page.getByRole("heading", { name: "Choose your location" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Place order/ })).toHaveCount(0);
  await page.goto("/s/shop?cart=1");
  await expect(page.getByRole("heading", { name: "Choose your location" })).toBeVisible();
  await expect(page.getByText("Zinger Burger")).toHaveCount(0);
  // Stale stored branch: plain note, still gated.
  await page.evaluate(() =>
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "delivery", branchCode: "gone", city: null, area: null }),
    ),
  );
  await page.reload();
  await expect(page.getByText(/no longer available/)).toBeVisible();
  await expect(page.getByText("Zinger Burger")).toHaveCount(0);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
});

test("confirm delivery + branch enables ordering and is remembered", async ({ page }) => {
  await mockApi(page, state());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/s/shop");
  await expect(page.getByRole("heading", { name: "Choose your location" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Delivery · .*tap to change branch/ })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("searchable city filters branches; changing city clears branch", async ({ page }) => {
  await mockApi(page, state());
  const branch = (name: string, code: string, city: string, locality: string) => ({
    ...shopProfile.branches[0],
    name,
    code,
    isMain: code === "main",
    address: { locality, city },
  });
  const branches = [
    branch("Main", "main", "Mirpur", "Cantt"),
    branch("Sector F", "sector-f", "Mirpur", "Sector F"),
    branch("Gulberg", "gulberg", "Lahore", "Gulberg"),
  ];
  await page.route("**/s/shop", (route) =>
    route.request().resourceType() === "document"
      ? route.continue()
      : route.fulfill({
      status: 200,
      contentType: "application/json",
        body: JSON.stringify({ ...shopProfile, branches }),
      }),
  );
  await page.route("**/s/shop/branches", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(branches) }),
  );
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/s/shop");
  await expect(page.getByRole("heading", { name: "Choose your location" })).toBeVisible();
  // Branch disabled until city chosen; no arbitrary auto-select.
  await expect(page.getByRole("combobox", { name: "Branch" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
  const city = page.getByRole("combobox", { name: "City" });
  await city.click();
  await page.getByLabel("Search City").fill("zzz");
  // Empty text is also announced in an sr-only status; last = visible note.
  await expect(page.getByText("No city found.").last()).toBeVisible();
  await page.getByLabel("Search City").fill("mir");
  await page.getByRole("option", { name: /Mirpur/ }).click();
  const branchInput = page.getByRole("combobox", { name: "Branch" });
  await branchInput.click();
  await expect(page.getByRole("option", { name: /Sector F/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /Gulberg/ })).toHaveCount(0);
  await page.getByRole("option", { name: /Sector F/ }).click();
  await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
  // Changing city clears the branch.
  await city.click();
  await page.getByRole("option", { name: /Lahore/ }).click();
  await expect(branchInput).toHaveAttribute("value", "");
  await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
  await branchInput.click();
  await page.getByRole("option", { name: /Gulberg/ }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("no horizontal overflow at 360/375/390/430/768/1280", async ({ page }) => {
  await mockApi(page, state());
  for (const width of [360, 375, 390, 430, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/s/shop");
    await expect(page.getByRole("heading", { name: "Choose your location" })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `width ${width}`).toBeLessThanOrEqual(0);
    await page.evaluate(() => localStorage.clear());
  }
});
