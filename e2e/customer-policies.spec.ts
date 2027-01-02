import { expect, test, type Page } from "@playwright/test";
import * as fs from "fs";
import { b11World, mockApi, mockOrderingTerms, signIn, type MockState } from "./mockApi";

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
  await page.goto("/shop");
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
  await page.goto("/shop");
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  const footer = page.locator("footer");
  await expect(footer.getByRole("link", { name: "Privacy", exact: true })).toHaveAttribute(
    "href",
    "/shop/privacy",
  );
  await expect(footer.getByRole("link", { name: "Ordering Terms", exact: true })).toHaveAttribute(
    "href",
    "/shop/ordering-terms",
  );
});

test("policy pages are readable before the location pick; unpublished is honest", async ({ page }) => {
  await mockApi(page, state({ customerPolicies: { termsPublished: true } }));
  // No seeded location: the mandatory gate must not block reading.
  await page.goto("/shop/ordering-terms");
  await expect(page.getByText(mockOrderingTerms.content)).toBeVisible();
  await expect(page.getByText(`Version ${mockOrderingTerms.version}`)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choose your location" })).toHaveCount(0);

  await page.goto("/shop/privacy");
  await expect(page.getByText(/Privacy Policy has not been published by Shop yet/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choose your location" })).toHaveCount(0);
});

/** Editor + evidence journeys (mock API). Screenshots only when
 *  POLICIES_SHOTS=1, into ../shots (labelled mock evidence). */
async function shot(page: Page, name: string) {
  if (process.env.POLICIES_SHOTS !== "1") return;
  fs.mkdirSync("../shots", { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `../shots/${name}-${test.info().project.name}.png`,
    fullPage: false,
  });
}

const OWNER_PERMS = [
  "orders.view", "orders.create", "orders.update", "store.view",
  "store.manage", "catalog.view", "payments.confirm",
];

async function loginTo(page: Page, returnTo: string) {
  await page.goto(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  await signIn(page);
}

test("privacy-only shop: checkout shows privacy, no consent checkbox, order places", async ({ page }) => {
  const s = state({ customerPolicies: { privacyPublished: true, termsPublished: false } });
  await mockApi(page, s);
  await seedLocation(page);
  await toCheckout(page);
  await expect(page.getByText(/Read this shop’s Privacy Policy \(version 1\)/)).toBeVisible();
  await expect(page.locator("#accept-ordering-terms")).toHaveCount(0);
  await page.getByRole("button", { name: /Place order/ }).click();
  await expect(page.getByText(/Order placed|press Send/i).first()).toBeVisible();
  expect(s.placedOrders).toHaveLength(1);
  expect(s.placedOrders[0]?.acceptOrderingTerms).toBe(false);
  expect(s.placedOrders[0]?.acceptedTermsContentSha256).toBeNull();
});

test("terms republished mid-checkout: place attempt re-reads and re-asks consent", async ({ page }) => {
  const s = state({ customerPolicies: { privacyPublished: true, termsPublished: true } });
  await mockApi(page, s);
  await seedLocation(page);
  await toCheckout(page);
  const agree = page.locator("#accept-ordering-terms");
  await agree.check();
  // The shop republishes while the customer is at checkout.
  s.customerPolicies!.termsVersion = 3;
  s.customerPolicies!.termsSha = "terms-sha-3";
  s.customerPolicies!.termsContent = "New terms, version three.";
  await page.getByRole("button", { name: /Place order/ }).click();
  await expect(
    page.getByText(/updated its Ordering Terms while you were checking out/),
  ).toBeVisible();
  await expect(agree).not.toBeChecked();
  expect(s.placedOrders).toHaveLength(0);
  await expect(page.getByText(/Read this shop’s Ordering Terms \(version 3\)/)).toBeVisible();
  await agree.check();
  await page.getByRole("button", { name: /Place order/ }).click();
  await expect(page.getByText(/Order placed|press Send/i).first()).toBeVisible();
  expect(s.placedOrders).toHaveLength(1);
  expect(s.placedOrders[0]?.acceptedTermsContentSha256).toBe("terms-sha-3");
});

test("editor: history, view old version, unpublish, restore (mock management)", async ({ page }) => {
  test.setTimeout(90_000);
  const s = state({
    permissions: OWNER_PERMS,
    customerPolicies: { management: true, privacyPublished: true, calls: [] },
  });
  await mockApi(page, s);
  await loginTo(page, "/app/store?tab=policies");

  await expect(page.getByText(/Live now — version 2\. Customers see this Privacy Policy\./)).toBeVisible();
  // Status banner + preview note both carry this sentence.
  await expect(page.getByText(/Customers still see published version 2/).first()).toBeVisible();
  await expect(page.getByText(/Current — customers see this/)).toBeVisible();
  await page.getByText(/Live now — version 2\. Customers see this Privacy Policy\./).scrollIntoViewIfNeeded();
  await shot(page, "policies-editor");

  await page.getByRole("button", { name: "View version 1" }).click();
  await expect(page.getByText("Published privacy words version one.")).toBeVisible();
  await page.getByText(/Old versions/).scrollIntoViewIfNeeded();
  await shot(page, "policies-history");

  // Unpublish: plain confirm, then the public page is honestly gone.
  await page.getByRole("button", { name: "Take offline" }).click();
  const dialog = page.getByRole("dialog", { name: "Take the Privacy Policy offline?" });
  await expect(dialog.getByText(/footer link will disappear/)).toBeVisible();
  await expect(dialog.getByText(/History is kept/)).toBeVisible();
  await dialog.getByRole("button", { name: "Take offline" }).click();
  await expect(page.getByText(/Not live — customers cannot see it/)).toBeVisible();
  await page.goto("/shop/privacy");
  await expect(page.getByText(/has not been published by Shop yet/)).toBeVisible();

  // Restore version 1 from history; it is live again.
  await page.goto("/app/store?tab=policies");
  await page.getByRole("button", { name: "Restore version 1" }).click();
  await page
    .getByRole("dialog", { name: "Restore version 1?" })
    .getByRole("button", { name: "Restore version 1" })
    .click();
  await expect(page.getByText(/Live now — version 1\. Customers see this Privacy Policy\./)).toBeVisible();
  await page.goto("/shop/privacy");
  await expect(page.getByText("Published privacy words version one.")).toBeVisible();
  expect(s.customerPolicies?.calls).toContain(
    "POST /store/customer-policies/PrivacyPolicy/unpublish",
  );
  expect(s.customerPolicies?.calls).toContain(
    "POST /store/customer-policies/PrivacyPolicy/restore",
  );
});

test("editor: a 409 conflict keeps the typed text and offers the latest draft", async ({ page }) => {
  const s = state({
    permissions: OWNER_PERMS,
    customerPolicies: { management: true, privacyPublished: true, conflictOnce: true },
  });
  await mockApi(page, s);
  await loginTo(page, "/app/store?tab=policies");
  await expect(page.getByText(/Live now — version 2/)).toBeVisible();
  await page.getByLabel(/Policy text/).fill("My competing edit.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(
    page.getByText(/Someone else changed this Privacy Policy while you were editing/),
  ).toBeVisible();
  await expect(page.getByLabel(/Policy text/)).toHaveValue("My competing edit.");
  await page.getByRole("button", { name: "Load latest draft" }).first().click();
  await page
    .getByRole("dialog", { name: "Load the latest draft?" })
    .getByRole("button", { name: "Load latest draft" })
    .click();
  await expect(page.getByLabel(/Policy text/)).toHaveValue(
    "Draft privacy words not yet live.",
  );
});

test("staff order detail shows the accepted-terms evidence (mock)", async ({ page }) => {
  const world = b11World({
    staffOrder: {
      id: "o-terms", orderNumber: "DK-main-302", branchId: "b1",
      tenantId: "t1", storeId: "s1", channel: 1, orderType: 0,
      status: 4, paymentStatus: 2, fulfillmentStatus: 1,
      customerName: "Guest One", customerPhone: "03215551234",
      deliveryAddress: null, notes: null, branchName: "Main Branch",
      subtotal: 450, deliveryCharge: 0, discountType: 0, discountValue: 0,
      discountAmount: 0, taxRatePercent: 0, taxAmount: 0,
      serviceChargeRatePercent: 0, serviceChargeAmount: 0, total: 450,
      amountPaid: 450, amountRefunded: 0, currency: "PKR",
      concurrencyStamp: "stamp1", createdAtUtc: new Date().toISOString(),
      paymentIntent: 0,
      acceptedOrderingTerms: {
        version: 2,
        contentSha256: "terms-sha-2".padEnd(64, "d"),
        acceptedAtUtc: "2026-12-21T10:30:00Z",
        content: "Please check your order when it arrives. Cash on delivery.",
      },
      items: [{
        id: "oi1", menuItemId: "item1", productName: "Zinger Burger",
        quantity: 1, unitPrice: 450, lineTotal: 450, notes: null,
        prepNotes: null, modifiers: [],
      }],
      history: [], payments: [],
    },
  });
  await mockApi(page, { permissions: OWNER_PERMS, placedOrders: [], b11: world });
  await loginTo(page, "/app/orders/o-terms");
  await expect(page.getByText(/agreed to Ordering Terms version 2 when/)).toBeVisible();
  await page.getByText("View the accepted terms (version 2)").click();
  await expect(
    page.getByText("Please check your order when it arrives. Cash on delivery."),
  ).toBeVisible();
  await page.getByText(/Accepted Ordering Terms/).first().scrollIntoViewIfNeeded();
  await shot(page, "policies-evidence");
});
