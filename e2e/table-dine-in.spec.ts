import { expect, test, type Page } from "@playwright/test";
import * as fs from "fs";
import { mockApi, shopMenu, signIn } from "./mockApi";

/**
 * Dine-in table QR + location verification journeys (mock API —
 * layout/flow only, no real device position or backend).
 * QR scan lands on the menu with "Dine-in · Table 4" identity;
 * location is explained and asked only at send, from the guest's
 * tap. Config lives on Tables & QR per branch.
 * Screenshots only when TABLE_SHOTS=1, into ../shots beside the repo.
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
  await page.getByRole("button", { name: /Cart 1 item/ }).click();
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

test("config: dine-in location check on Tables & QR, three places kept apart", async ({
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
  await expect(page.getByRole("heading", { name: "Tables & QR", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Tables & QR" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const section = page.getByRole("heading", { name: "Table ordering" });
  await section.scrollIntoViewIfNeeded();
  // Three places kept apart, each pointing at its own home.
  await expect(page.getByText(/The pin that shows where this branch is/)).toBeVisible();
  await expect(page.getByText("Building boundary (whole shop)")).toBeVisible();
  await expect(page.getByText("Delivery areas", { exact: true })).toBeVisible();
  await expect(page.getByLabel(/When a guest sends/)).toHaveValue("check");
  await expect(page.getByLabel("Verification area")).toHaveValue("radius");
  await expectNoOverflow(page);
  await shot(page, "config");
});
