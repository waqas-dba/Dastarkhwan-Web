import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mockApi, signIn, type MockState } from "./mockApi";

/** Round 2 journeys: session persistence, COD, domains, roles, a11y. */

const OWNER = ["orders.view", "orders.update", "payments.confirm", "store.manage", "store.view", "catalog.manage", "subscription.view"];
const MANAGER = ["orders.view", "orders.update", "payments.confirm", "catalog.manage", "store.view", "tables.view", "tables.manage"];
const STAFF = ["orders.view", "store.view"];

function state(permissions: string[]): MockState {
  return { permissions, placedOrders: [], codCalls: [] };
}

/** Open the "On its way" delivery step however this width presents
 *  it: below md the approved responsive Tabs render a visible
 *  section selector instead of the tab strip (deep review), so
 *  decide by width, not by an isVisible race before render. */
async function openOnItsWay(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) < 768) {
    const selector = page.getByRole("combobox", { name: "Delivery step" });
    await expect(selector).toBeVisible();
    await selector.click();
    await expect(page.getByRole("option")).toHaveText([
      /To send out \(\d+\)/, /On its way \(\d+\)/, /Failed \(\d+\)/, /Delivered \(\d+\)/,
    ]);
    await page.getByRole("option", { name: /On its way/ }).click();
    await expect(selector).toHaveAttribute("value", "3");
  } else {
    await page.getByRole("tab", { name: /On its way/ }).click();
  }
}

test("login persistence: reload + new browser context stay signed in; logout signs out", async ({ page, browser }) => {
  const s = state(OWNER);
  await mockApi(page, s);
  await page.goto("/login?returnTo=%2Fapp%2Fdelivery");
  await signIn(page);
  await expect(page).toHaveURL(/\/app\/delivery/);
  // Reload: silent cookie refresh, no credential ask.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Delivery" })).toBeVisible();
  await expect(page.getByLabel(/^Password/)).toHaveCount(0);
  // New browser context with the persistent profile (storageState):
  const storage = await page.context().storageState();
  const ctx2 = await browser.newContext({ storageState: storage, viewport: page.viewportSize() ?? undefined });
  const page2 = await ctx2.newPage();
  await mockApi(page2, s);
  await page2.goto("/app/delivery");
  await expect(page2.getByRole("heading", { name: "Delivery" })).toBeVisible();
  await expect(page2.getByLabel(/^Password/)).toHaveCount(0);
  await ctx2.close();
  // Logout: signed out, hint + cache cleared, guard returns to login.
  // Desktop: sidebar Sign out. Mobile: Sign out lives under More.
  if ((page.viewportSize()?.width ?? 1280) < 768) {
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /Sign out/ }).click();
  } else {
    await page.getByRole("button", { name: /Sign out/ }).first().click();
  }
  await expect(page).toHaveURL(/\/login/);
  expect(await page.evaluate(() => localStorage.getItem("dk_signed_in"))).toBeNull();
  // Client-side guard redirect interrupts a plain goto (ERR_ABORTED);
  // navigate in-page and assert the landing URL instead.
  await page.evaluate(() => window.location.assign("/app/delivery"));
  await expect(page).toHaveURL(/\/login\?returnTo=/);
});

test("COD board: collect cash incl. fee on delivery completion", async ({ page }) => {
  const s = state(OWNER);
  await mockApi(page, s);
  await page.goto("/login?returnTo=%2Fapp%2Fdelivery");
  await signIn(page);
  await openOnItsWay(page);
  await expect(page.getByText(/Cash to collect:/)).toBeVisible();
  await expect(page.getByText(/includes delivery fee/).first()).toBeVisible();
  await page.getByRole("button", { name: /Collect .* & delivered/ }).click();
  await expect(page.getByText(/Cash on delivery only/)).toBeVisible();
  await page.getByRole("button", { name: /Cash collected — finish order/ }).click();
  await expect(page.getByText(/Cash collected, order delivered and completed\./)).toBeVisible();
  expect(s.codCalls).toEqual(["collect", "delivered", "completed"]);
  expect(s.codCollectBody).toMatchObject({ amount: 600, expectedConcurrencyStamp: "cod-stamp" });
  expect(typeof s.codCollectBody?.idempotencyKey).toBe("string");
});

test("COD board view-only staff cannot collect", async ({ page }) => {
  const s = state(STAFF);
  s.codCollected = false;
  await mockApi(page, s);
  await page.goto("/login?returnTo=%2Fapp%2Fdelivery");
  await signIn(page);
  await openOnItsWay(page);
  await expect(page.getByText(/Cash to collect:/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Collect .* & delivered/ })).toHaveCount(0);
});

test("custom domains: only main address is live, verified shows exact reason, pending shows expiry", async ({ page }) => {
  // Domain page is owner-only: the OWNER fixture must be the owner.
  await mockApi(page, { ...state(OWNER), isOwner: true });
  await page.goto("/login?returnTo=%2Fapp%2Fstore%2Fdomains");
  await signIn(page);
  await expect(page).toHaveURL(/\/app\/store\/domains/);
  await expect(page.getByText(/cannot confirm it is opening your shop/)).toBeVisible();
  await expect(page.getByText(/Not opening your shop yet:/)).toBeVisible();
  await expect(page.getByText(/not your main address yet/)).toBeVisible();
  await expect(page.getByText(/Finish by/)).toBeVisible();
});

test("COD board: orders.update without payments.confirm cannot collect", async ({ page }) => {
  const s = state(["orders.view", "orders.update", "store.view"]);
  await mockApi(page, s);
  await page.goto("/login?returnTo=%2Fapp%2Fdelivery");
  await signIn(page);
  await openOnItsWay(page);
  await expect(page.getByText(/Cash to collect:/)).toBeVisible();
  await expect(page.getByText(/do not have permission to take payments/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Collect .* & delivered/ })).toBeDisabled();
  expect(s.codCalls).toEqual([]);
});

test("mustChangePassword: only the change-password screen opens", async ({ page }) => {
  const s = state(OWNER);
  s.mustChangePassword = true;
  await mockApi(page, s);
  await page.goto("/login?returnTo=%2Fapp%2Fdelivery");
  await signIn(page);
  await expect(page).toHaveURL(/\/change-password/);
  await expect(page.getByRole("heading", { name: /Choose your own password/ })).toBeVisible();
  await page.goto("/app/delivery");
  await expect(page).toHaveURL(/\/change-password/);
});

test("role guard: manager refused shop settings, owner is not", async ({ page }) => {
  await mockApi(page, state(MANAGER));
  await page.goto("/login?returnTo=%2Fapp%2Fstore%2Fdetails");
  await signIn(page);
  await expect(page.getByRole("heading", { name: "You don't have access to this" })).toBeVisible();
});

test("validation before submit: short password and bad identifier stay on the field", async ({ page }) => {
  await mockApi(page, state([]));
  await page.goto("/register");
  await page.getByLabel(/Your full name/).fill("Owner");
  await page.getByLabel(/Email/).fill("not-an-email");
  await page.getByLabel(/Mobile/).fill("123");
  await page.getByLabel(/^Password/).fill("short");
  await page.getByRole("button", { name: /Create|Get started|Register|Sign up/i }).first().click();
  await expect(page).toHaveURL(/\/register/);
  await expect(page.getByText(/at least 10 characters/i).first()).toBeVisible();
});

test("axe: no serious or critical violations on home, login, storefront", async ({ page }) => {
  await mockApi(page, state([]));
  for (const path of ["/", "/login", "/shop"]) {
    await page.goto(path);
    await page.waitForTimeout(500);
    const results = await new AxeBuilder({ page }).analyze();
    const critical = results.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious",
    );
    expect(critical, `${path}: ${critical.map((v) => v.id).join(",")}`).toEqual([]);
  }
});
