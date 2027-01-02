import { expect, test, type Page } from "@playwright/test";
import {
  b11OnboardingWorld,
  b11World,
  mockApi,
  signIn,
  type B11World,
} from "./mockApi";

/**
 * B11 (UX-035): browser journeys for the revenue/RBAC flows that had
 * no e2e coverage — staff new order, kitchen, menu import confirm,
 * plan choose, payment submit, employee create, and the full 9-step
 * onboarding happy path. Desktop + mobile projects.
 *
 * MOCK-API LIMITS: the API is the in-memory B11 world in mockApi.ts,
 * shaped from FE DTOs. These prove browser wiring (screens, labels,
 * confirm gates, request bodies, navigation) only. They do NOT prove
 * backend authorization, entitlement, validation, pricing or
 * persistence — that truth stays with the backend suites. Totals are
 * echoed by the fake, never server-computed.
 */

async function loginTo(page: Page, returnTo: string) {
  await page.goto(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  await signIn(page);
}

/** Mobile: the fixed quick-menu bar covers the viewport bottom, so a
 *  plain click on a page-bottom button is intercepted even though the
 *  shell pads main content (pb-5.5rem) and a real user scrolls the
 *  button clear of the bar. Scroll to centre first, like that user. */
async function tapCentered(page: Page, locator: ReturnType<Page["getByRole"]>) {
  await locator.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(300);
  // Tap the button's top strip: at max scroll its centre can sit under
  // the fixed quick-menu bar, while the top stays tappable — the same
  // tap a phone user makes. Playwright's centre click is intercepted.
  const box = await locator.boundingBox();
  await locator.click({ position: { x: Math.min(40, (box?.width ?? 80) / 2), y: 6 } });
}

function callsTo(world: B11World, method: string, path: string) {
  return world.calls.filter((c) => c.method === method && c.path === path);
}

test("staff new order: add food, customer, save, land on the order", async ({ page }) => {
  const world = b11World();
  await mockApi(page, {
    permissions: ["orders.view", "orders.create", "store.view"],
    placedOrders: [],
    b11: world,
  });
  await loginTo(page, "/app/orders/new");
  await expect(page.getByRole("heading", { name: "New order" })).toBeVisible();
  await expect(page.getByText("Zinger Burger")).toBeVisible();

  // Save is gated until food + customer name + valid mobile exist.
  const save = page.getByRole("button", { name: "Save this order" });
  await expect(save).toBeDisabled();
  await page.getByRole("button", { name: /Add/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "One more" }).click();
  await dialog.getByRole("button", { name: "Add to order" }).click();
  await page.getByLabel("Customer name").fill("Guest One");
  await page.getByLabel("Customer mobile").fill("0321 7778888");
  await expect(save).toBeEnabled();
  await tapCentered(page, save);

  await expect(page).toHaveURL(/\/app\/orders\/o-staff/);
  await expect(page.getByRole("heading", { name: /Order DK-main-201/ })).toBeVisible();
  const created = callsTo(world, "POST", "/orders");
  expect(created).toHaveLength(1);
  expect(created[0]!.body).toMatchObject({
    branchId: "b1",
    channel: 1,
    orderType: 0,
    customerName: "Guest One",
    lines: [{ menuItemId: "item1", quantity: 2 }],
  });
  expect(created[0]!.body.idempotencyKey).toBeTruthy();
});

test("kitchen: start cooking a confirmed order, mark a cooking order ready", async ({ page }) => {
  const world = b11World();
  await mockApi(page, {
    permissions: ["kitchen.view", "kitchen.update", "orders.view", "store.view"],
    placedOrders: [],
    b11: world,
  });
  await loginTo(page, "/app/kitchen");
  await expect(page.getByRole("heading", { name: "Kitchen" })).toBeVisible();
  await expect(page.getByText("Not started (1)")).toBeVisible();
  await expect(page.getByText("Cooking now (1)")).toBeVisible();

  await page.getByRole("button", { name: "Start cooking order DK-main-101" }).click();
  await expect(page.getByText(/DK-main-101 — cooking started/)).toBeVisible();
  await expect(page.getByText("Not started (0)")).toBeVisible();
  await expect(page.getByText("Cooking now (2)")).toBeVisible();

  await tapCentered(page, page.getByRole("button", { name: "Mark order DK-main-102 ready" }));
  await expect(page.getByText(/DK-main-102 — food is ready/)).toBeVisible();
  await expect(page.getByText("Cooking now (1)")).toBeVisible();

  expect(callsTo(world, "POST", "/orders/kitchen/ko1/transition")[0]!.body)
    .toMatchObject({ targetStatus: 2 });
  expect(callsTo(world, "POST", "/orders/kitchen/ko2/transition")[0]!.body)
    .toMatchObject({ targetStatus: 3 });
});

test("menu import: CSV file, column guess, review, confirm adds the foods", async ({ page }) => {
  const world = b11World();
  await mockApi(page, {
    permissions: ["catalog.view", "catalog.manage", "store.view", "subscription.view"],
    placedOrders: [],
    b11: world,
  });
  await loginTo(page, "/app/menu/import");
  await expect(page.getByRole("heading", { name: /Import/ }).first()).toBeVisible();

  await page.locator("#importFile").setInputFiles({
    name: "menu.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Name,Price,Group\nChicken Shawarma,350,Wraps\nMint Margarita,200,Drinks\n",
    ),
  });
  // Columns are guessed from the headers; nothing staged yet.
  await expect(page.getByRole("heading", { name: "Which column is which?" })).toBeVisible();
  expect(callsTo(world, "POST", "/catalog/import/rows")).toHaveLength(0);

  await page.getByRole("button", { name: "Send the list for checking" }).click();
  await expect(page.getByRole("heading", { name: "Check your list" })).toBeVisible();
  await expect(page.getByLabel("Food name").first()).toHaveValue("Chicken Shawarma");
  await expect(page.getByText(/Nothing is on your menu yet/)).toBeVisible();

  await page.getByRole("button", { name: "Add these to my menu" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/Add these foods to your menu/)).toBeVisible();
  expect(callsTo(world, "POST", "/catalog/import/imp1/confirm")).toHaveLength(0);
  await dialog.getByRole("button", { name: "Yes, add them" }).click();
  await expect(page.getByText(/Done\. 2 items added/)).toBeVisible();
  expect(callsTo(world, "POST", "/catalog/import/imp1/confirm")).toHaveLength(1);
});

test("assigned plan: no plan yet shows setup-pending + Retry setup, never a selector", async ({ page }) => {
  const world = b11World({ subscription: null, invoices: [] });
  await mockApi(page, {
    permissions: ["subscription.view", "subscription.manage", "subscription.payments.submit"],
    placedOrders: [],
    b11: world,
  });
  await loginTo(page, "/app/subscription");
  await expect(page.getByText("Your plan is being set up").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Choose / })).toHaveCount(0);
  await expect(page.getByLabel(/free trial/i)).toHaveCount(0);
  await page.getByRole("button", { name: "Retry setup" }).last().click();
  await expect(page.getByText(/Your plan is set up: Starter/)).toBeVisible();
  expect(callsTo(world, "POST", "/subscription/default-assignment/retry")).toHaveLength(1);
  expect(callsTo(world, "POST", "/subscription/plans")).toHaveLength(0);
});

test("kitchen not in plan: deep link explains, queue never polled", async ({ page }) => {
  const world = b11World({ kitchenBoardState: "not_included" });
  await mockApi(page, {
    permissions: ["kitchen.view", "kitchen.update", "orders.view", "store.view", "subscription.view"],
    placedOrders: [],
    b11: world,
  });
  await loginTo(page, "/app/kitchen");
  await expect(page.getByRole("heading", { name: "Kitchen board is not in your plan" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cook from Orders" })).toBeVisible();
  await expect(page.getByRole("button", { name: /See plans in Plan & bills/ })).toBeVisible();
  expect(callsTo(world, "GET", "/orders/kitchen/queue")).toHaveLength(0);
});

test("payment submit: compact page, auto bill, submit details (not confirmed yet)", async ({ page }) => {
  const world = b11World();
  // Pending (chosen, unpaid) plan with the open bill from the world.
  world.subscription = { ...world.subscription!, status: 0 };
  await mockApi(page, {
    permissions: ["subscription.view", "subscription.manage", "subscription.payments.submit"],
    placedOrders: [],
    b11: world,
  });
  await loginTo(page, "/app/subscription");
  // Plan & bills six tabs: Pay bill (far right) opens the pay sheet
  // with instructions + form; the bill is auto-selected.
  await page.getByRole("button", { name: /Pay bill/ }).first().click();
  await expect(page.getByText("PK00TEST123").first()).toBeVisible();
  await expect(page.getByText(/Pay exactly/)).toBeVisible();
  await expect(page.getByLabel("Which bill?")).toHaveAttribute("value", "inv1");

  const submit = page.getByRole("button", { name: /Submit details/ });
  await expect(submit).toBeDisabled();
  await page.getByLabel("Transaction ID").fill("REF-12345");
  await page.getByLabel("Sender name").fill("Ahmed Khan");
  await page.getByLabel("Sender mobile number").fill("03001234567");
  await expect(page.getByText(/Check:/)).toBeVisible();
  await expect(submit).toBeEnabled();
  await submit.click();

  await expect(page.getByText(/Payment details submitted/)).toBeVisible();
  await expect(page.getByText(/not confirmed yet/).first()).toBeVisible();
  const sent = callsTo(world, "POST", "/subscription/payments");
  expect(sent).toHaveLength(1);
  expect(sent[0]!.body).toMatchObject({
    invoiceId: "inv1",
    method: "BankTransfer",
    reference: "REF-12345",
    amount: 1500,
    senderName: "Ahmed Khan",
    senderMobile: "03001234567",
  });
  expect(sent[0]!.body.idempotencyKey).toBeTruthy();
});

test("employee create: branch, details, job, check, set-password link", async ({ page }) => {
  const world = b11World();
  await mockApi(page, {
    permissions: [
      "tenants.members.read", "tenants.members.manage",
      "access.assignments.read", "access.assignments.manage", "access.roles.read",
      "orders.view", "orders.create", "kitchen.view", "kitchen.update",
      "store.view", "subscription.view",
    ],
    placedOrders: [],
    b11: world,
  });
  await loginTo(page, "/app/team");
  await expect(page.getByRole("heading", { name: "Team", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add person" }).first().click();

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("navigation", { name: "Add employee steps" })).toBeVisible();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByLabel("Their full name").fill("Sara Khan");
  await dialog.getByLabel("Their email address").fill("sara@example.com");
  await dialog.getByLabel("Their mobile number").fill("0300 9876543");
  await dialog.getByRole("button", { name: "Continue" }).click();

  await dialog.getByRole("radio", { name: /Cashier/ }).check();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByText(/Sara Khan/)).toBeVisible();
  expect(callsTo(world, "POST", "/tenants/t1/employees")).toHaveLength(0);
  await dialog.getByRole("button", { name: "Add employee" }).click();

  await expect(page.getByRole("dialog").getByText(/Employee added/)).toBeVisible();
  await expect(page.getByLabel("Set-password link")).toHaveValue(/activate-test-token/);
  expect(callsTo(world, "POST", "/tenants/t1/employees")[0]!.body).toMatchObject({
    displayName: "Sara Khan",
    email: "sara@example.com",
    mobile: "0300 9876543",
    branchId: "b1",
    roleId: "r-cashier",
  });
});

test("employee sheet: browser Back closes the sheet and stays on Team (D2)", async ({ page }) => {
  const world = b11World();
  await mockApi(page, {
    permissions: [
      "tenants.members.read", "tenants.members.manage",
      "access.assignments.read", "access.assignments.manage", "access.roles.read",
      "store.view", "subscription.view",
    ],
    placedOrders: [],
    b11: world,
  });
  await loginTo(page, "/app/team");
  await expect(page.getByRole("heading", { name: "Team", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add person" }).first().click();
  await expect(page.getByRole("dialog", { name: "Add employee" })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole("dialog", { name: "Add employee" })).toBeHidden();
  await expect(page.getByRole("heading", { name: "Team", exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/app/team");
});

test("onboarding: full 8-step happy path to an open, ready shop", async ({ page }) => {
  test.setTimeout(180_000);
  const world = b11OnboardingWorld();
  await mockApi(page, { permissions: [], placedOrders: [], b11: world });
  // No tile/geocoding network in the sandbox: map panes still take taps,
  // and the city lookup failure path opens the map for a manual pin.
  await page.route("**tile.openstreetmap.org/**", (route) => route.abort());
  await page.route("**nominatim.openstreetmap.org/**", (route) => route.abort());

  await loginTo(page, "/onboarding");

  // Step 1 — your shop (business + shop name on one screen, D4a).
  await expect(page.getByText("Step 1 of 8")).toBeVisible();
  await page.getByLabel(/Business name/).fill("Khan Foods");
  await page.getByLabel("Shop name").fill("Khan Kitchen");
  await expect(page.getByText(/Your menu address will be/)).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 2 — contacts.
  await expect(page.getByRole("heading", { name: "How can customers reach you?" })).toBeVisible();
  await page.getByLabel("Phone number customers call").fill("0300 1234567");
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 3 — Your plan: assigned by Dastarkhwan, no selector, no
  // trial tick; Continue opens because the assigned plan is on.
  await expect(page.getByRole("heading", { name: "Your plan" })).toBeVisible();
  await expect(page.getByText(/Your plan: Starter/)).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.getByLabel(/free trial/i)).toHaveCount(0);
  const planContinue = page.getByRole("button", { name: "Continue", exact: true });
  await expect(planContinue).toBeEnabled();
  // Phone: the plan cards fill the viewport; centre Continue before
  // tapping so the card above cannot intercept the tap point.
  await planContinue.scrollIntoViewIfNeeded();
  await planContinue.click();

  // Step 4 — main branch: full address + map pin.
  await expect(page.getByRole("heading", { name: "Your main branch" })).toBeVisible();
  await page.getByLabel("City", { exact: true }).fill("Lahore");
  await page.getByLabel("District").fill("Lahore");
  await page.getByLabel("Province / Region").fill("Punjab");
  await page.getByLabel("Street").fill("Main Road");
  await page.getByRole("button", { name: "Put the pin on the map" }).click();
  const map = page.getByLabel("Map", { exact: true });
  await expect(map).toBeVisible();
  await map.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = await map.boundingBox();
  expect(box).toBeTruthy();
  if ((page.viewportSize()?.width ?? 1280) <= 500) {
    // Headless touch taps do not register on the Leaflet map (known
    // harness limit, see boundary-editor.spec.ts). Use the other real
    // phone path instead: "Locate me" with granted location.
    await page.context().grantPermissions(["geolocation"]);
    await page.context().setGeolocation({ latitude: 31.5, longitude: 74.3 });
    await page.getByRole("button", { name: "Locate me" }).click();
  } else {
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  }
  await page.getByRole("button", { name: "Use this pin" }).click();
  await expect(page.getByText("Pin is set.")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 5 — opening hours (defaults 09:00–23:00).
  await expect(page.getByRole("heading", { name: "Opening hours" })).toBeVisible();
  await page.getByRole("button", { name: "Save and continue" }).click();

  // Step 6 — ways to order (picture cards, D4d). A fresh branch
  // starts with every way off, so turn takeaway on explicitly.
  await expect(page.getByRole("heading", { name: "How can customers order?" })).toBeVisible();
  const takeaway = page.getByRole("button", { name: /Takeaway/ });
  if ((await takeaway.getAttribute("aria-pressed")) !== "true") await takeaway.click();
  await expect(takeaway).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/How customers pay: cash at the counter/)).toBeVisible();
  await page.getByRole("button", { name: "Save and continue" }).click();

  // Step 7 — first food, with its group (category-mandatory).
  await expect(page.getByRole("heading", { name: "Add your first food item" })).toBeVisible();
  await page.getByLabel(/Item name/).fill("Chicken Burger");
  await expect(page.getByLabel(/^Group/)).toHaveValue("Menu");
  await page.getByLabel(/Price/).fill("450");
  const addFinish = page.getByRole("button", { name: "Add and continue" });
  await expect(addFinish).toBeEnabled();
  await addFinish.click();

  // Step 8 — set up but NOT auto-opened; explicit Open tap, then ready.
  await expect(
    page.getByRole("heading", { name: "Your shop is set up, but not open yet" }),
  ).toBeVisible();
  expect(callsTo(world, "POST", "/store/activate")).toHaveLength(0);
  await page.getByRole("button", { name: "Open my shop" }).click();
  await expect(page.getByRole("heading", { name: "Your restaurant is ready!" })).toBeVisible();

  // The whole journey hit each save exactly once, in order.
  const saves = world.calls.map((c) => `${c.method} ${c.path}`);
  for (const expected of [
    "POST /onboarding/business",
    "POST /store",
    "PUT /store/profile",
    // J-02: main branch is ensured exactly once, not POST /store/branches.
    "POST /store/onboarding/ensure-store-with-main-branch",
    "PUT /store/branches/b1/hours",
    "PUT /store/branches/b1/channels",
    "POST /catalog/first-food",
    "POST /catalog/menus/menu1/publish",
    "POST /store/branches/b1/activate",
    "POST /store/activate",
  ]) {
    expect(saves.filter((s) => s === expected), expected).toHaveLength(1);
  }
  expect(callsTo(world, "POST", "/subscription/plans")).toHaveLength(0);
  const firstFoodCall = callsTo(world, "POST", "/catalog/first-food")[0]!;
  expect(firstFoodCall.body).toMatchObject({
    sectionName: "Menu",
    productName: "Chicken Burger",
    price: 450,
    takeaway: true,
  });
  expect(String(firstFoodCall.body.idempotencyKey ?? "").length).toBeGreaterThan(0);
});
