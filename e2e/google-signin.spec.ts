import { expect, test, type Page } from "@playwright/test";
import { mockApi, signIn, type MockState } from "./mockApi";

/**
 * Google sign-in journeys (mock API + mock OIDC redirect — browser
 * wiring only, never proof against real Google or the real backend).
 * The backend start endpoint is intercepted as a document navigation
 * and redirected to the frontend landing the real callback would use.
 * Screenshots land in test-results/google-signin/.
 */

const OWNER_PERMS = ["orders.view", "kitchen.view", "store.view", "subscription.view"];

function state(google: MockState["google"]): MockState {
  return { permissions: OWNER_PERMS, placedOrders: [], google };
}

async function shot(page: Page, name: string) {
  const width = page.viewportSize()?.width ?? 0;
  await page.screenshot({
    path: `test-results/google-signin/${name}-${width}.png`,
    fullPage: false,
  });
}

/** Stand in for backend start -> Google -> callback redirect. */
async function mockGoogleRedirect(page: Page, landing: string) {
  await page.route("**/identity/auth/google/start*", async (route) => {
    await route.fulfill({
      status: 302,
      headers: { location: landing },
      body: "",
    });
  });
}

test("button shows on login + register when configured; absent when not", async ({ page }) => {
  await mockApi(page, state({}));
  await page.goto("/login");
  await expect(page.getByRole("button", { name: /Continue with Google/ })).toBeVisible();
  await expect(page.getByText("or", { exact: true })).toBeVisible();
  await shot(page, "login-google");
  await page.goto("/register");
  await expect(page.getByRole("button", { name: /Continue with Google/ })).toBeVisible();
  await shot(page, "register-google");
});

test("no Google button when the server does not enable it", async ({ page }) => {
  await mockApi(page, { permissions: OWNER_PERMS, placedOrders: [] });
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Continue with Google/ })).toHaveCount(0);
});

test("new Google user: mobile completion lands in onboarding", async ({ page }) => {
  const s = state({});
  await mockApi(page, s);
  await mockGoogleRedirect(page, "/google/complete");
  await page.goto("/register");
  await page.getByRole("button", { name: /Continue with Google/ }).click();
  await expect(page.getByRole("heading", { name: "One more step" })).toBeVisible();
  await shot(page, "mobile-completion");
  await page.getByLabel(/Mobile number/).fill("0300 1234567");
  await page.getByRole("button", { name: /Finish creating/ }).click();
  await expect(page.getByLabel(/Your business name/)).toBeVisible();
  expect(s.google?.completeBodies).toEqual([{ mobile: "0300 1234567" }]);
});

test("cancelled Google sign-in returns with plain words", async ({ page }) => {
  await mockApi(page, state({}));
  await mockGoogleRedirect(page, "/login?google=cancelled");
  await page.goto("/login");
  await page.getByRole("button", { name: /Continue with Google/ }).click();
  await expect(page.getByText(/Google sign-in was cancelled/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
});

test("existing-email guidance: password sign-in lands in Settings to connect", async ({
  page,
}) => {
  await mockApi(page, state({ connected: false }));
  await page.goto("/login?google=link-needed");
  await expect(
    page.getByText(/An account with this email already exists/),
  ).toBeVisible();
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Google sign-in" })).toBeVisible();
  await expect(page.getByText(/Google not connected/)).toBeVisible();
  await shot(page, "settings-connect");
});

test("settings connect: password proof, Google round trip, connected note", async ({
  page,
}) => {
  const s = state({ connected: false });
  await mockApi(page, s);
  await page.route("**/identity/auth/google/start*", async (route) => {
    if (s.google) s.google.connected = true;
    // Real callback truth: a successful link revokes every session
    // (this device included) and lands on the sign-in page.
    s.cookieSession = false;
    await route.fulfill({
      status: 302,
      headers: { location: "/login?google=linked" },
      body: "",
    });
  });
  await page.goto(`/login?returnTo=${encodeURIComponent("/app/settings")}`);
  await signIn(page);
  await expect(page.getByText(/Google not connected/)).toBeVisible();
  await page.getByRole("button", { name: "Connect Google" }).click();
  await page.getByLabel("Your password").fill("correct-horse-10");
  await shot(page, "settings-connect-dialog");
  await page.getByRole("button", { name: "Continue to Google" }).click();
  await expect(
    page.getByText(/Google is connected. You can now sign in with Google/),
  ).toBeVisible();
  expect(s.google?.linkBodies).toEqual([{ password: "correct-horse-10" }]);
  // Sign in again: Settings now shows the connected account.
  await signIn(page);
  await page.goto("/app/settings");
  await expect(page.getByText(/Google connected/)).toBeVisible();
  await expect(page.getByText(/owner@gmail.com/)).toBeVisible();
});

test("settings disconnect with password re-entry", async ({ page }) => {
  const s = state({ connected: true });
  await mockApi(page, s);
  await page.goto(`/login?returnTo=${encodeURIComponent("/app/settings")}`);
  await signIn(page);
  await expect(page.getByText(/Google connected/)).toBeVisible();
  await page.getByRole("button", { name: "Disconnect Google" }).click();
  await page.getByLabel("Your password").fill("correct-horse-10");
  await page
    .getByRole("dialog", { name: /Disconnect Google/ })
    .getByRole("button", { name: "Disconnect Google" })
    .click();
  // Unlink revokes every session: lands on sign-in with the note,
  // not the generic "session ended" warning.
  await expect(page.getByText(/Google is disconnected/)).toBeVisible();
  await expect(page.getByText(/Your session ended/)).toHaveCount(0);
  await signIn(page);
  await page.goto("/app/settings");
  await expect(page.getByText(/Google not connected/)).toBeVisible();
});
