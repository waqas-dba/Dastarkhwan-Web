import { expect, test, type Page } from "@playwright/test";
import { mockApi, mockOrderingTerms, type MockState } from "./mockApi";

/**
 * Customer policies journeys (mock API): the shop's own published
 * Privacy Policy / Ordering Terms (checkpoint surface, hybrid ruling
 * 2026-12-21). Policy pages are readable before the mandatory
 * location pick; footer legal links appear only for published
 * policies; checkout requires agreeing to published Ordering Terms
 * and sends the consent snapshot (accept + content hash) with the
 * order. Unpublished = no checkbox, no links, order still places.
 */

function state(over: Partial<MockState> = {}): MockState {
  return { permissions: [], placedOrders: [], ...over };
}

async function seedLocation(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
  });
}

async function toCheckout(page: Page) {
  await page.goto("/s/shop");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await page.getByRole("button", { name: "Add to Cart — Zinger Burger" }).first().click();
  await page.getByRole("button", { name: /Cart/ }).first().click();
  await page.getByRole("dialog", { name: "Your order" }).getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("button", { name: /Place order/ })).toBeVisible();
  await page.locator("#co-name").fill("Guest One");
  await page.locator("#co-phone").fill("03217778888");
}

test("published terms: checkout consent gates the order and sends the snapshot", async ({ page }) => {
  const s = state({ customerPolicies: { privacyPublished: true, termsPublished: true } });
  await mockApi(page, s);
  await seedLocation(page);
  await toCheckout(page);

  const agree = page.locator("#accept-ordering-terms");
  await expect(agree).toBeVisible();
  await expect(agree).not.toBeChecked();
  // Published Privacy Policy is linked from the consent line.
  await expect(page.getByRole("link", { name: "Privacy Policy", exact: true })).toBeVisible();
  const place = page.getByRole("button", { name: /Place order/ });
  await expect(place).toBeDisabled();
  await expect(
    page.getByText("Please agree to this shop’s Ordering Terms before placing your order."),
  ).toBeVisible();

  await agree.check();
  await expect(place).toBeEnabled();
  await place.click();
  await expect(page.getByText(/Order placed|press Send/i).first()).toBeVisible();
  expect(s.placedOrders).toHaveLength(1);
  expect(s.placedOrders[0]?.acceptOrderingTerms).toBe(true);
  expect(s.placedOrders[0]?.acceptedTermsContentSha256).toBe(mockOrderingTerms.contentSha256);
});

test("unpublished policies: no consent checkbox, no legal links, order places", async ({ page }) => {
  const s = state();
  await mockApi(page, s);
  await seedLocation(page);
  await toCheckout(page);

  await expect(page.locator("#accept-ordering-terms")).toHaveCount(0);
  const footer = page.locator("footer");
  await expect(footer.getByRole("link", { name: "Privacy", exact: true })).toHaveCount(0);
  await expect(footer.getByRole("link", { name: "Ordering Terms", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: /Place order/ }).click();
  await expect(page.getByText(/Order placed|press Send/i).first()).toBeVisible();
  expect(s.placedOrders).toHaveLength(1);
  expect(s.placedOrders[0]?.acceptOrderingTerms).toBe(false);
  expect(s.placedOrders[0]?.acceptedTermsContentSha256).toBeNull();
});

test("published policies: footer legal links link the shop policy pages", async ({ page }) => {
  await mockApi(page, state({ customerPolicies: { privacyPublished: true, termsPublished: true } }));
  await seedLocation(page);
  await page.goto("/s/shop");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  const footer = page.locator("footer");
  await expect(footer.getByRole("link", { name: "Privacy", exact: true })).toHaveAttribute(
    "href",
    "/s/shop/privacy",
  );
  await expect(footer.getByRole("link", { name: "Ordering Terms", exact: true })).toHaveAttribute(
    "href",
    "/s/shop/ordering-terms",
  );
});

test("policy pages are readable before the location pick; unpublished is honest", async ({ page }) => {
  await mockApi(page, state({ customerPolicies: { termsPublished: true } }));
  // No seeded location: the mandatory gate must not block reading.
  await page.goto("/s/shop/ordering-terms");
  await expect(page.getByText(mockOrderingTerms.content)).toBeVisible();
  await expect(page.getByText(`Version ${mockOrderingTerms.version}`)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choose your location" })).toHaveCount(0);

  await page.goto("/s/shop/privacy");
  await expect(page.getByText(/Privacy Policy has not been published by Shop yet/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choose your location" })).toHaveCount(0);
});
