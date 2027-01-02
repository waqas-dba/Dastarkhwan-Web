import { expect, test, type Page } from "@playwright/test";
import * as fs from "fs";
import { mockApi } from "./mockApi";

/**
 * Clean customer addresses (mock API, not live evidence):
 * free /{slug} + /{slug}/menu|checkout|contact|order/{n};
 * own domain / + /menu|checkout|contact|order/{n} (slug never
 * repeated); old /s/{slug}/… and branch links redirect clean.
 * SHOT_DIR captures both bases for visual comparison.
 */
const OUT = process.env.SHOT_DIR || "";

async function shot(page: Page, name: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${name} horizontal overflow`).toBeLessThanOrEqual(0);
  if (!OUT) return;
  fs.mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${name}-${page.viewportSize()?.width}-mock.png` });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
  });
});

test("free address canonical routes + old links redirect (mock)", async ({ page }) => {
  await mockApi(page, { permissions: [], placedOrders: [] });
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto("/shop");
  await expect(page.getByText(/Zinger|Khan|Test Foods/).first()).toBeVisible({ timeout: 20_000 });
  await shot(page, "free-menu");

  await page.goto("/shop/menu");
  await expect(page).toHaveURL(/\/shop\/menu$/);
  await shot(page, "free-menu-page");

  await page.goto("/shop/contact");
  await expect(page.getByRole("heading", { name: /Contact/ }).first()).toBeVisible({ timeout: 20_000 });
  await shot(page, "free-contact");

  await page.goto("/shop/checkout?branch=main&type=pickup");
  await expect(page).toHaveURL(/\/shop\/checkout\?branch=main&type=pickup$/);
  await shot(page, "free-checkout");

  await page.goto("/shop/order/DK-main-1");
  await expect(page).toHaveURL(/\/shop\/order\/DK-main-1$/);
  await shot(page, "free-order");

  // Old addresses redirect to the clean same page, query kept.
  await page.goto("/s/shop/checkout?branch=main&type=pickup");
  await expect(page).toHaveURL(/\/shop\/checkout\?branch=main&type=pickup$/);
  await page.goto("/s/shop/order/DK-main-1");
  await expect(page).toHaveURL(/\/shop\/order\/DK-main-1$/);
  // Old branch links land on the tenant address (branch chosen inside).
  await page.goto("/s/shop/b/main");
  await expect(page).toHaveURL(/\/shop$/);
  await page.goto("/shop/b/main");
  await expect(page).toHaveURL(/\/shop$/);
  // Reserved names are never a shop.
  await page.goto("/pricing");
  await expect(page.getByText(/Pricing|plans/i).first()).toBeVisible({ timeout: 20_000 });
});

test("own domain canonical routes, slug never repeated (mock)", async ({ page }) => {
  await mockApi(page, { permissions: [], placedOrders: [], customDomainSlug: "shop" });
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto("/menu");
  await expect(page.getByText(/Zinger|Khan|Test Foods/).first()).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/menu$/);
  await shot(page, "custom-menu");

  // /contact, /privacy and / on the own domain are host-decided
  // (CustomDomainRoot); the e2e host is a platform dev host, so those
  // three are covered by customDomain unit tests, not here.

  await page.goto("/checkout?branch=main&type=pickup");
  await expect(page).toHaveURL(/\/checkout\?branch=main&type=pickup$/);
  await shot(page, "custom-checkout");

  await page.goto("/order/DK-main-1");
  await expect(page).toHaveURL(/\/order\/DK-main-1$/);
  await shot(page, "custom-order");

  // Internal links on the own domain never repeat the slug.
  await page.goto("/menu");
  await expect(page.getByText(/Zinger|Khan|Test Foods/).first()).toBeVisible({ timeout: 20_000 });
  const hrefs = await page.locator("a[href]").evaluateAll((els) =>
    els.map((e) => e.getAttribute("href") ?? ""),
  );
  expect(hrefs.filter((h) => h.startsWith("/shop"))).toEqual([]);
  expect(hrefs.filter((h) => h.startsWith("/s/"))).toEqual([]);
});
