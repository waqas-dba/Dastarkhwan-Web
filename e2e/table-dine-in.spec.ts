import { expect, test, type Page } from "@playwright/test";
import * as fs from "fs";
import { mockApi, mockOrderingTerms, shopMenu, signIn, type MockState } from "./mockApi";

/**
 * Dine-in table QR + location verification journeys (mock API —
 * layout/flow only, no real device position or backend).
 * QR scan lands on the menu with "Dine-in · Table 4" identity;
 * location is explained and asked only at send, from the guest's
 * tap. Config lives on Tables & QR per branch.
 * Screenshots only when TABLE_SHOTS=1, into ../shots beside the repo.
 * Cart button name is label-in-name per width: phone bottom nav
 * shows badge + "Cart" ("1 Cart"), the sm+ header button is
 * aria-labelled "Cart 1 item" — specs accept either.
 */

async function shot(page: Page, name: string) {
  if (process.env.TABLE_SHOTS !== "1") return;
  fs.mkdirSync("../shots", { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `../shots/${name}-${test.info().project.name}.png`,
    fullPage: false,
  });
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
}

const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

test("table QR: menu header names the table, verification explained at send", async ({
  page,
}) => {
  await mockApi(page, { permissions: [], placedOrders: [] });
  await page.route("**/qr/table/validate", (route) =>
    route.fulfill(
      json({
        storeSlug: "shop",
        storeName: "Shop",
        branchName: "Main",
        branchCode: "main",
        tableName: "Table 4",
        sectionName: "Family hall",
        sessionStatus: "Open",
        hasOpenSession: true,
        taxRatePercent: 0,
        serviceChargeRatePercent: 0,
        verification: { policy: "check", areaMode: "radius", maxAccuracyMeters: 100 },
      }),
    ),
  );
  await page.route("**/qr/table/menu", (route) => route.fulfill(json(shopMenu)));

  await page.goto("/t/test-token");
  await expect(page.getByText("Dine-in · Table 4").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Shop", exact: true })).toBeVisible();
  // No location dialog (and no prompt) before the guest sends.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expectNoOverflow(page);
  await shot(page, "qr-menu-header");

  await page.getByRole("button", { name: "Add — Zinger Burger" }).click();
  await page.getByRole("button", { name: /^(1 Cart|Cart 1 item)/ }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText("Dine-in · Table 4")).toBeVisible();
  await drawer
    .getByRole("button", { name: "Send order", exact: true })
    .click();

  await expect(
    page.getByText(
      "Allow location access to verify that you are ordering from this restaurant.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Use my location" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Not now" })).toBeVisible();
  await expectNoOverflow(page);
  await shot(page, "verification-dialog");
});

const PERMS = [
  "orders.view", "orders.create", "catalog.view", "catalog.manage", "store.view",
  "store.manage", "billing.view", "tenants.members.read", "access.roles.read",
  "access.assignments.read", "payments.confirm", "tables.view", "tables.manage",
  "subscription.view", "kitchen.view",
];

test("config: Tables & QR cards print-same + pause, ordering toggle, no building area/shop QR", async ({
  page,
}) => {
  await mockApi(page, { permissions: PERMS, placedOrders: [] });
  const branch = {
    id: "b1",
    name: "Main",
    code: "main",
    isMain: true,
    phone: null,
    whatsAppNumber: null,
    address: { city: "Mirpur", locality: "Cantt" },
    latitude: 33.7,
    longitude: 73.0,
    timezone: "Asia/Karachi",
    dineInEnabled: true,
    takeawayEnabled: true,
    whatsAppOrderingEnabled: true,
    status: "Active",
    cashAtCounterEnabled: true,
    cashOnDeliveryEnabled: true,
    manualTransferEnabled: false,
    tableSessionLifetimeHours: 12,
  };
  await page.route("**/store", (route) =>
    route.request().resourceType() === "document"
      ? route.continue()
      : route.fulfill(
          json({
            id: "st1",
            name: "Shop",
            slug: "shop",
            isPublic: true,
            status: "Active",
            taxRatePercent: 0,
            serviceChargeRatePercent: 0,
          }),
        ),
  );
  await page.route("**/store/branches", (route) =>
    route.fulfill(json({ items: [branch], totalCount: 1, branchCount: 1 })),
  );
  await page.route("**/store/branches/b1/sections", (route) =>
    route.fulfill(
      json([{ id: "s1", branchId: "b1", name: "Family hall", displayOrder: 1, isActive: true }]),
    ),
  );
  await page.route("**/store/branches/b1/tables", (route) =>
    route.fulfill(
      json([
        {
          id: "t1",
          branchId: "b1",
          sectionId: "s1",
          sectionName: "Family hall",
          name: "Table 4",
          capacity: 4,
          notes: null,
          isActive: true,
          hasActiveQr: true,
          orderingPaused: false,
          qrVersion: 1,
          failedQrAttemptCount: 0,
        },
      ]),
    ),
  );
  const notFound = {
    type: "https://dastarkhwan.example/problems/store.not_found",
    title: "store.not_found",
    status: 404,
    detail: "No QR yet.",
  };
  await page.route("**/store/qr", (route) => route.fulfill(json(notFound, 404)));
  await page.route("**/store/branches/b1/qr", (route) =>
    route.fulfill(json(notFound, 404)),
  );
  await page.route("**/store/branches/b1/dine-in-verification", (route) =>
    route.fulfill(
      json({
        branchId: "b1",
        areaMode: "radius",
        policy: "check",
        centerLatitude: 33.7,
        centerLongitude: 73.0,
        radiusMeters: 150,
        polygon: null,
        maxAccuracyMeters: 100,
      }),
    ),
  );

  await page.goto("/login?returnTo=%2Fapp%2Fstore%2Ftables-qr");
  await signIn(page);
  // Admin IA: Tables & QR is its own Shop destination, one home.
  await expect(page.getByRole("heading", { name: "Tables & QR codes", exact: true })).toBeVisible();
  // App tabs top at every width (no section selector).
  await expect(page.getByRole("combobox", { name: "Tables & QR codes sections" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Tables & QR codes" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // Building area removed from normal UI; shop/branch QR not on this screen.
  await expect(page.getByRole("tab", { name: "Building area" })).toHaveCount(0);
  await expect(page.getByText(/Building area/)).toHaveCount(0);
  await expect(page.getByText(/Shop QR code|Branch QR code/)).toHaveCount(0);
  // Table card: Print same QR + Pause only.
  await expect(page.getByRole("button", { name: /Print same QR/ }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Pause$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /New QR|Clear failed/ })).toHaveCount(0);
  await expect(page.getByText("Guest sees")).toBeVisible();
  await expect(page.getByText("Print card")).toBeVisible();
  // Ordering toggle + advanced location check (off is normal).
  const section = page.getByRole("heading", { name: "Table ordering" });
  await section.scrollIntoViewIfNeeded();
  await expect(page.getByText("Guests order themselves")).toBeVisible();
  await expect(page.getByText(/Advanced — check guest phone location/)).toBeVisible();
  await expectNoOverflow(page);
  await shot(page, "config");
});

/**
 * Table/QR Ordering Terms consent (mock model in mockApi.ts:
 * validate flags + token policy + consent-enforcing table orders).
 * Published terms gate Send until the guest agrees and send the
 * agreed hash; unpublished sends false/null with no block; a
 * republish between tick and send answers 409 and the guest
 * re-agrees to the new version with the cart kept.
 */
async function toTableDrawer(page: Page, state: MockState) {
  await mockApi(page, state);
  await page.goto("/t/test-token");
  await expect(page.getByText("Dine-in · Table 4").first()).toBeVisible();
  await page.getByRole("button", { name: "Add — Zinger Burger" }).click();
  await page.getByRole("button", { name: /^(1 Cart|Cart 1 item)/ }).click();
  return page.getByRole("dialog");
}

test("table consent: published terms gate Send, tick sends the agreed hash", async ({ page }) => {
  const state: MockState = {
    permissions: [],
    placedOrders: [],
    customerPolicies: { privacyPublished: true, termsPublished: true },
  };
  const drawer = await toTableDrawer(page, state);
  await expect(
    drawer.getByText(/Read this shop’s Ordering Terms \(version 2\)/),
  ).toBeVisible();
  const agree = drawer.locator("#accept-table-ordering-terms");
  await expect(agree).not.toBeChecked();
  const send = drawer.getByRole("button", { name: "Send order", exact: true });
  await expect(send).toBeDisabled();
  await expect(
    drawer.getByText("Please agree to this shop’s Ordering Terms before sending your order."),
  ).toBeVisible();
  // Published Privacy Policy opens inline; opening it never ticks consent.
  await drawer.getByRole("button", { name: "Privacy Policy" }).click();
  await expect(
    drawer.getByText(/We use your phone number only to handle your order/),
  ).toBeVisible();
  await expect(agree).not.toBeChecked();
  await expectNoOverflow(page);
  await shot(page, "table-terms-consent");

  await agree.check();
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByText(/Sent! Your order number is DK-T-1/)).toBeVisible();
  expect(state.tableOrders).toHaveLength(1);
  expect(state.tableOrders?.[0]?.acceptOrderingTerms).toBe(true);
  expect(state.tableOrders?.[0]?.acceptedTermsContentSha256).toBe(
    mockOrderingTerms.contentSha256,
  );
});

test("table consent: unpublished terms, no block, sends false/null", async ({ page }) => {
  const state: MockState = { permissions: [], placedOrders: [] };
  const drawer = await toTableDrawer(page, state);
  await expect(drawer.locator("#accept-table-ordering-terms")).toHaveCount(0);
  await expect(drawer.getByText(/Ordering Terms/)).toHaveCount(0);
  const send = drawer.getByRole("button", { name: "Send order", exact: true });
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByText(/Sent! Your order number is DK-T-1/)).toBeVisible();
  expect(state.tableOrders).toHaveLength(1);
  expect(state.tableOrders?.[0]?.acceptOrderingTerms).toBe(false);
  expect(state.tableOrders?.[0]?.acceptedTermsContentSha256).toBeNull();
});

test("table consent: republish before send answers 409, guest re-agrees, cart kept", async ({ page }) => {
  const state: MockState = {
    permissions: [],
    placedOrders: [],
    customerPolicies: { termsPublished: true },
  };
  const drawer = await toTableDrawer(page, state);
  await expect(
    drawer.getByText("This shop has not published a Privacy Policy."),
  ).toBeVisible();
  const agree = drawer.locator("#accept-table-ordering-terms");
  await agree.check();
  // The shop republishes its terms between the tick and the send.
  state.customerPolicies!.termsVersion = 3;
  state.customerPolicies!.termsSha = "terms-sha-3";
  state.customerPolicies!.termsContent = "New terms: please pay at the counter.";
  const send = drawer.getByRole("button", { name: "Send order", exact: true });
  await send.click();

  await expect(
    drawer.getByText(/The shop updated its Ordering Terms\. Please read the new version/),
  ).toBeVisible();
  await expect(
    drawer.getByText(/Read this shop’s Ordering Terms \(version 3\)/),
  ).toBeVisible();
  await expect(agree).not.toBeChecked();
  await expect(send).toBeDisabled();
  await expect(drawer.getByText("Zinger Burger")).toBeVisible(); // cart kept
  expect(state.tableOrders ?? []).toHaveLength(0);
  expect(state.tableOrderAttempts?.[0]?.acceptedTermsContentSha256).toBe(
    mockOrderingTerms.contentSha256,
  );
  await shot(page, "table-terms-reconsent");

  await agree.check();
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByText(/Sent! Your order number is DK-T-1/)).toBeVisible();
  expect(state.tableOrders).toHaveLength(1);
  expect(state.tableOrders?.[0]?.acceptOrderingTerms).toBe(true);
  expect(state.tableOrders?.[0]?.acceptedTermsContentSha256).toBe("terms-sha-3");
});

test("guest paused table: menu + Ordering paused, ask waiter, cart kept", async ({ page }) => {
  await mockApi(page, { permissions: [], placedOrders: [], tableOrderingPaused: true });
  await page.goto("/t/test-token");
  await expect(page.getByText("Ordering paused, ask waiter").first()).toBeVisible();
  await page.getByRole("button", { name: "Add — Zinger Burger" }).click();
  await page.getByRole("button", { name: /^(1 Cart|Cart 1 item)/ }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText(/Ordering paused, ask waiter/)).toBeVisible();
  await expect(drawer.getByText("Zinger Burger")).toBeVisible();
  await expectNoOverflow(page);
});
