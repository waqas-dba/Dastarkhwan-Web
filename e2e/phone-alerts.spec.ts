import { expect, test, type Page } from "@playwright/test";
import { mockApi, signIn } from "./mockApi";

/**
 * "Alerts on this phone" settings journeys (mock API — browser wiring
 * and state copy only, never proof a real push arrived; FCM delivery
 * needs the owner's Firebase project and a real device).
 * States: provider off, not in plan, on, permission denied, iOS
 * Home Screen guidance. Screenshots land in test-results/phone-alerts/.
 */

const OWNER_PERMS = ["orders.view", "kitchen.view", "store.view", "subscription.view"];

const firebase = {
  apiKey: "mock-key", authDomain: "mock.firebaseapp.com", projectId: "mock",
  messagingSenderId: "1", appId: "mock-app", vapidKey: "mock-vapid",
};

function pushStatus(over: Record<string, unknown> = {}) {
  return {
    configured: true, flagEnabled: true, entitled: true,
    thisDeviceRegistered: false, deviceCount: 0,
    preferences: [
      { category: "orders", enabled: true, mandatory: false },
      { category: "billing", enabled: true, mandatory: false },
      { category: "security", enabled: true, mandatory: true },
    ],
    eligibleCategories: ["orders", "billing", "security"],
    firebase,
    ...over,
  };
}

async function openSettings(page: Page) {
  await page.goto(`/login?returnTo=${encodeURIComponent("/app/settings")}`);
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  // P2: Phone alerts is a Settings tab (selector on phone widths).
  // Decide by width, not by an isVisible race before Settings renders.
  if ((page.viewportSize()?.width ?? 0) < 768) {
    await page
      .getByRole("combobox", { name: "Settings sections" })
      .selectOption("phone-alerts");
  } else {
    await page.getByRole("tab", { name: "Phone alerts" }).click();
  }
  await expect(page.getByRole("heading", { name: /Alerts on this phone/ })).toBeVisible();
}

async function shot(page: Page, name: string) {
  await page.getByRole("heading", { name: /Alerts on this phone/ }).scrollIntoViewIfNeeded();
  const width = page.viewportSize()?.width ?? 0;
  await page.screenshot({
    path: `test-results/phone-alerts/${name}-${width}.png`,
    fullPage: false,
  });
}

test("provider not configured: absent ordinary, attempt explains, no fake switch", async ({ page }) => {
  await mockApi(page, {
    permissions: OWNER_PERMS, placedOrders: [],
    // Entitled but provider/flag off: isolates the provider-off copy.
    pushStatus: pushStatus({ configured: false, flagEnabled: false, firebase: null }),
  });
  // Contextual visibility (owner 2026-12-28): not configured / flag off
  // means the section is absent from ordinary Settings entirely.
  await page.goto(`/login?returnTo=${encodeURIComponent("/app/settings")}`);
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Alerts on this phone/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Turn on alerts/ })).toHaveCount(0);
  // The attempt (deep link / typed search) lands and explains instead.
  await page.goto("/app/settings?section=phone-alerts");
  await expect(page.getByRole("heading", { name: /Alerts on this phone/ })).toBeVisible();
  await expect(page.getByText(/Phone alerts are not switched on for businesses yet/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Turn on alerts/ })).toHaveCount(0);
  await shot(page, "configured-off");
});

test("not in plan: plan copy, device set up, test honestly unavailable", async ({ page }) => {
  await mockApi(page, {
    permissions: OWNER_PERMS, placedOrders: [],
    pushStatus: pushStatus({ entitled: false, thisDeviceRegistered: true, deviceCount: 1 }),
  });
  await openSettings(page);
  await expect(page.getByText(/Your plan does not include phone alerts/)).toBeVisible();
  await expect(page.getByText(/alerts inside Dastarkhwan still work/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Send a test alert/ })).toBeDisabled();
  await shot(page, "not-in-plan");
});

test("on this phone: count, toggles, security always-on, test alert", async ({ page }) => {
  await mockApi(page, {
    permissions: OWNER_PERMS, placedOrders: [],
    pushStatus: pushStatus({ thisDeviceRegistered: true, deviceCount: 2 }),
  });
  await page.addInitScript(() => {
    localStorage.setItem("dk.push.identifier", "mock-token");
    // Headless Chromium reports notifications as denied by default;
    // a registered phone with permission granted is this journey.
    Object.defineProperty(window.Notification, "permission", { get: () => "granted" });
  });
  await openSettings(page);
  await expect(page.getByText(/Alerts are on for this phone/)).toBeVisible();
  await expect(page.getByText(/You have 2 phones set up/)).toBeVisible();
  await expect(page.getByRole("switch", { name: /Orders alerts/ })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText(/Safety alerts cannot be turned off/)).toBeVisible();
  await page.getByRole("button", { name: /Send a test alert/ }).click();
  await expect(page.getByText(/Test alert sent to this phone/)).toBeVisible();
  await shot(page, "on");
});

test("permission denied: browser-settings guidance", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window.Notification, "permission", { get: () => "denied" });
  });
  await mockApi(page, {
    permissions: OWNER_PERMS, placedOrders: [],
    pushStatus: pushStatus(),
  });
  await openSettings(page);
  await expect(page.getByText(/blocking alerts for Dastarkhwan/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Check again/ })).toBeVisible();
  await shot(page, "denied");
});

test("iPhone browser tab: Add to Home Screen guidance", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", {
      get: () =>
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    });
  });
  await mockApi(page, {
    permissions: OWNER_PERMS, placedOrders: [],
    pushStatus: pushStatus(),
  });
  await openSettings(page);
  await expect(page.getByText(/Add to Home Screen/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Turn on alerts/ })).toHaveCount(0);
  await shot(page, "ios-guidance");
});

test("permission denied but registered: honest blocked state, not on", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window.Notification, "permission", { get: () => "denied" });
    localStorage.setItem("dk.push.identifier", "mock-token");
  });
  await mockApi(page, {
    permissions: OWNER_PERMS, placedOrders: [],
    pushStatus: pushStatus({ thisDeviceRegistered: true, deviceCount: 1 }),
  });
  await openSettings(page);
  await expect(page.getByText(/set up for this phone, but this phone is blocking them/)).toBeVisible();
  await expect(page.getByText(/nothing will buzz here/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Send a test alert/ })).toBeDisabled();
  await shot(page, "denied-registered");
});
