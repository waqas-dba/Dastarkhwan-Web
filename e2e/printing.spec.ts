import { expect, test, type Page } from "@playwright/test";
import { b11World, mockApi, signIn, type B11World } from "./mockApi";

/**
 * Printing module journeys (D-173) (mock API — browser wiring only, never proof
 * paper came out of a real printer): print actions on a finished
 * order, branch policy hiding actions end-to-end, device paper
 * width + test print. The browser print window is stubbed by
 * recording the hidden print iframe (its srcdoc + print-requested
 * marker) instead of opening a real dialog.
 */

const OWNER_PERMS = [
  "orders.view", "orders.create", "orders.update", "kitchen.view",
  "kitchen.update", "store.view", "store.manage", "catalog.view",
  "payments.confirm",
];

async function stubPrintWindow(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __printFrames: string[];
      __printSandboxes: (string | null)[];
    };
    w.__printFrames = [];
    w.__printSandboxes = [];
    const seen = new WeakSet<Element>();
    window.setInterval(() => {
      document
        .querySelectorAll("iframe[data-print-frame]")
        .forEach((frame) => {
          const el = frame as HTMLIFrameElement;
          if (el.dataset.printRequested === "true" && !seen.has(el)) {
            seen.add(el);
            w.__printFrames.push(el.srcdoc);
            w.__printSandboxes.push(el.getAttribute("sandbox"));
          }
        });
    }, 25);
  });
}

async function printFrames(page: Page): Promise<string[]> {
  return page.evaluate(
    () => (window as unknown as { __printFrames: string[] }).__printFrames,
  );
}

async function loginTo(page: Page, returnTo: string) {
  await page.goto(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  await signIn(page);
}

function finishedOrderWorld(): B11World {
  return b11World({
    staffOrder: {
      id: "o-done", orderNumber: "DK-main-301", branchId: "b1",
      tenantId: "t1", storeId: "s1", channel: 1, orderType: 0,
      status: 4, paymentStatus: 2, fulfillmentStatus: 1,
      customerName: "Guest One", customerPhone: "03215551234",
      deliveryAddress: null, notes: null, branchName: "Main Branch",
      subtotal: 900, deliveryCharge: 0, discountType: 0, discountValue: 0,
      discountAmount: 0, discountReason: "SECRET REASON",
      taxRatePercent: 0, taxAmount: 0, serviceChargeRatePercent: 0,
      serviceChargeAmount: 0, total: 900, amountPaid: 900,
      amountRefunded: 0, currency: "PKR", concurrencyStamp: "stamp1",
      createdAtUtc: new Date().toISOString(), paymentIntent: 0,
      items: [{
        id: "oi1", menuItemId: "item1", productName: "Zinger Burger",
        quantity: 2, unitPrice: 450, lineTotal: 900, notes: null,
        prepNotes: "SECRET PREP", modifiers: [],
      }],
      history: [], payments: [],
    },
  });
}

test("finished order: print receipt + kitchen ticket from the header, no mutation", async ({ page }) => {
  const world = finishedOrderWorld();
  await stubPrintWindow(page);
  await mockApi(page, { permissions: OWNER_PERMS, placedOrders: [], b11: world });
  await loginTo(page, "/app/orders/o-done");

  // Reprint stays reachable on a terminal order.
  const printReceipt = page.getByRole("button", { name: "Print receipt", exact: true });
  const printKitchen = page.getByRole("button", { name: "Print kitchen ticket", exact: true });
  await expect(printReceipt).toBeVisible();
  await expect(printKitchen).toBeVisible();

  await printReceipt.click();
  await expect.poll(async () => (await printFrames(page)).length).toBe(1);
  const receiptDoc = (await printFrames(page))[0]!;
  expect(receiptDoc).toContain("DK-main-301");
  expect(receiptDoc).toContain("Pickup");
  expect(receiptDoc).toContain("Zinger Burger");
  expect(receiptDoc).toContain("@page { size: 80mm");
  expect(receiptDoc).not.toContain("SECRET REASON");
  expect(receiptDoc).not.toContain("SECRET PREP");
  // Sandboxed ticket frame (F-2): scripts cannot run in it, yet the
  // print request still went through in this real Chromium.
  const sandboxes = await page.evaluate(
    () =>
      (window as unknown as { __printSandboxes: (string | null)[] })
        .__printSandboxes,
  );
  expect(sandboxes[0]).toBe("allow-modals allow-same-origin");

  await printKitchen.click();
  await expect.poll(async () => (await printFrames(page)).length).toBe(2);
  const kitchenDoc = (await printFrames(page))[1]!;
  expect(kitchenDoc).toContain("KITCHEN");
  expect(kitchenDoc).toContain("SECRET PREP");
  expect(kitchenDoc).not.toContain("03215551234");

  // Printing never changes the order: no transition/create calls.
  const mutations = world.calls.filter(
    (c) => c.method !== "GET" && c.path.startsWith("/orders"),
  );
  expect(mutations).toEqual([]);
});

test("branch Printers tab: turning kitchen printing off hides the board action", async ({ page }) => {
  const world = b11World();
  await stubPrintWindow(page);
  await mockApi(page, { permissions: OWNER_PERMS, placedOrders: [], b11: world });
  await loginTo(page, "/app/kitchen");

  // Board card print action present while policy allows it.
  await expect(
    page.getByRole("button", { name: /Print kitchen ticket for order DK-main-101/ }),
  ).toBeVisible();
  // Main cooking action is unshrunk beside it (44px touch target at
  // phone/tablet widths, compact 38px at desktop by design).
  const start = page.getByRole("button", { name: /Start cooking order DK-main-101/ });
  await expect(start).toBeVisible();
  const minHeight = (page.viewportSize()?.width ?? 1280) <= 1023 ? 44 : 38;
  expect((await start.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(minHeight);

  await page.goto("/app/store/branches/b1/printers");
  const kitchenSwitch = page.getByRole("switch", { name: /Print kitchen tickets/ });
  await expect(kitchenSwitch).toBeVisible();
  await kitchenSwitch.click();
  await page.getByLabel(/Words at the bottom/).fill("Shukriya!");
  await page.getByRole("button", { name: /Save printer settings/ }).click();
  await expect(page.getByText(/Printer settings saved/)).toBeVisible();
  const puts = world.calls.filter(
    (c) => c.method === "PUT" && c.path === "/printing/branches/b1/settings",
  );
  expect(puts).toHaveLength(1);
  expect(puts[0]!.body).toMatchObject({
    kitchenPrintingEnabled: false,
    receiptFooterText: "Shukriya!",
  });

  // The toggle is proven at the consuming surface, not just saved.
  await page.goto("/app/kitchen");
  await expect(page.getByText("DK-main-101")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Print kitchen ticket/ }),
  ).toHaveCount(0);
});

test("device settings: 58mm choice persists and test print uses it", async ({ page }) => {
  const world = b11World();
  await stubPrintWindow(page);
  await mockApi(page, { permissions: OWNER_PERMS, placedOrders: [], b11: world });
  await loginTo(page, "/app/settings");

  // P2: Printing is a Settings tab (selector on phone widths).
  // Decide by width, not by an isVisible race before Settings renders.
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  if ((page.viewportSize()?.width ?? 1280) < 768) {
    const selector = page.getByRole("combobox", { name: "Settings sections" });
    await expect(selector).toBeVisible();
    await selector.selectOption("printing");
    await expect(selector).toHaveValue("printing");
  } else {
    await page.getByRole("tab", { name: "Printing on this device" }).click();
  }
  await expect(
    page.getByRole("heading", { name: /Printing on this device/ }),
  ).toBeVisible();
  const receiptWidths = page.getByRole("group", { name: "Customer receipt paper" });
  await receiptWidths.getByRole("button", { name: "58mm paper" }).click();
  await expect(
    receiptWidths.getByRole("button", { name: "58mm paper" }),
  ).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: /Test receipt/ }).click();
  await expect.poll(async () => (await printFrames(page)).length).toBe(1);
  const doc = (await printFrames(page))[0]!;
  expect(doc).toContain("TEST PRINT — not a real order");
  expect(doc).toContain("@page { size: 58mm");
  expect(doc).toContain(".ticket { width: 48mm; }");
  await expect(page.getByText(/paper coming out is the real check/)).toBeVisible();

  const stored = await page.evaluate(() => localStorage.getItem("dk.printerPrefs.v1"));
  expect(JSON.parse(stored ?? "{}")).toMatchObject({ receiptWidthMm: 58 });
});

test("policy off + no permission: print actions stay hidden", async ({ page }) => {
  const world = finishedOrderWorld();
  world.printSettings = {
    branchId: "b1", receiptPrintingEnabled: false,
    kitchenPrintingEnabled: false, showLogoOnReceipt: true,
    receiptFooterText: null,
  };
  await stubPrintWindow(page);
  await mockApi(page, { permissions: OWNER_PERMS, placedOrders: [], b11: world });
  await loginTo(page, "/app/orders/o-done");
  await expect(page.getByRole("heading", { name: /Order DK-main-301/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Print receipt", exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Print kitchen ticket", exact: true }),
  ).toHaveCount(0);
});

test("printing flag off: actions disabled with reason, settings readable, test print works", async ({ page }) => {
  const world = finishedOrderWorld();
  world.printingEnabled = false;
  await stubPrintWindow(page);
  await mockApi(page, { permissions: OWNER_PERMS, placedOrders: [], b11: world });
  await loginTo(page, "/app/orders/o-done");

  // Order untouched; print actions present but disabled, reason named.
  await expect(page.getByRole("heading", { name: /Order DK-main-301/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Print receipt", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Print kitchen ticket", exact: true })).toBeDisabled();
  await expect(page.getByText("Printing is turned off for this business.")).toBeVisible();
  expect((await printFrames(page)).length).toBe(0);

  // Branch settings still load and read; saving is disabled.
  await page.goto("/app/store/branches/b1/printers");
  const kitchenSwitch = page.getByRole("switch", { name: /Print kitchen tickets/ });
  await expect(kitchenSwitch).toBeVisible();
  await expect(kitchenSwitch).toBeDisabled();
  await expect(page.getByRole("button", { name: /Save printer settings/ })).toBeDisabled();
  await expect(
    page.getByText(/Printing is turned off for this business\. These settings can be read but not changed/),
  ).toBeVisible();

  // Local test print stays available and labelled.
  await page.getByRole("button", { name: /Test receipt/ }).click();
  await expect.poll(async () => (await printFrames(page)).length).toBe(1);
  expect((await printFrames(page))[0]!).toContain("TEST PRINT");
});
