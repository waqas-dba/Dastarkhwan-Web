import { expect, test, type Page } from "@playwright/test";
import { mockApi, signIn, type MockState } from "./mockApi";

/** Platform auth journeys (REV-B-08/E-03/E-04, REV-C-06): remembered
 *  login survives reload + browser restart (persistent cookie),
 *  remember-me-off does not survive a restart (session cookie),
 *  a 409 concurrent rotation on reload still signs in, and a
 *  one-time password routes to the tenant change-password flow. */

function state(): MockState {
  return { permissions: [], placedOrders: [] };
}

async function platformSignIn(page: Page, rememberMe: boolean): Promise<void> {
  await page.goto("/platform/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@example.com");
  await page.getByLabel(/^Password/).fill("correct-horse-10");
  const remember = page.getByLabel(/Remember me on this device/);
  if ((await remember.isChecked()) !== rememberMe) await remember.click();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/platform$/);
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
}

test("platform login persistence: reload + restart stay signed in; 409 concurrent recovers", async ({
  page,
  browser,
}) => {
  const s = state();
  await mockApi(page, s);
  await platformSignIn(page, true);
  expect(await page.evaluate(() => localStorage.getItem("dk_platform_signed_in"))).toBe("1");
  // Reload: silent cookie refresh, no credential ask.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
  await expect(page.getByLabel(/^Password/)).toHaveCount(0);
  // Concurrent rotation on the next reload: 409 once, retry succeeds.
  s.platformRefreshConcurrentOnce = true;
  await page.reload();
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
  // Browser restart with the persistent profile (storageState carries
  // the persistent 14-day cookie + hint).
  const storage = await page.context().storageState();
  const cookie = storage.cookies.find((c) => c.name === "dk_platform_refresh");
  expect(cookie).toBeTruthy();
  expect(cookie!.expires).toBeGreaterThan(Date.now() / 1000 + 13 * 24 * 60 * 60);
  expect(cookie!.expires).toBeLessThan(Date.now() / 1000 + 15 * 24 * 60 * 60);
  const ctx2 = await browser.newContext({
    storageState: storage,
    viewport: page.viewportSize() ?? undefined,
  });
  const page2 = await ctx2.newPage();
  await mockApi(page2, s);
  await page2.goto("/platform");
  await expect(page2.getByRole("heading", { name: "Platform overview" })).toBeVisible();
  await expect(page2.getByLabel(/^Password/)).toHaveCount(0);
  await ctx2.close();
});

test("platform remember-me off: restart does not resurrect the session", async ({
  page,
  browser,
}) => {
  const s = state();
  await mockApi(page, s);
  await platformSignIn(page, false);
  // Session-only hint: never in localStorage.
  expect(await page.evaluate(() => localStorage.getItem("dk_platform_signed_in"))).toBeNull();
  // Reload within the browser session still works (session cookie).
  await page.reload();
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
  // Simulate a browser restart: only persistent cookies + local
  // storage survive; the session cookie and session hint are gone.
  const storage = await page.context().storageState();
  const restarted = {
    cookies: storage.cookies.filter((c) => c.expires > Date.now() / 1000),
    origins: storage.origins,
  };
  expect(restarted.cookies.some((c) => c.name === "dk_platform_refresh")).toBe(false);
  const ctx2 = await browser.newContext({
    storageState: restarted,
    viewport: page.viewportSize() ?? undefined,
  });
  const page2 = await ctx2.newPage();
  await mockApi(page2, s);
  await page2.goto("/platform");
  await expect(page2).toHaveURL(/\/platform\/login/);
  await expect(page2.getByLabel(/^Password/)).toBeVisible();
  await ctx2.close();
});

test("platform must-change refresh routes to tenant change-password only when a cookie is presented", async ({
  page,
}) => {
  const s = state();
  s.platformMustChangePassword = true;
  s.platformCookieSession = true;
  s.platformCookieValue = "platform-refresh-1";
  await mockApi(page, s);
  // A presented refresh cookie means this browser signed in before, so
  // the signed-in hint a real sign-in leaves is present too (P2-1:
  // /platform/login probes only with the hint; anonymous no-hint
  // visits make zero auth calls).
  await page.addInitScript(() => localStorage.setItem("dk_platform_signed_in", "1"));
  await page.context().addCookies([
    {
      name: "dk_platform_refresh",
      value: "platform-refresh-1",
      domain: "127.0.0.1",
      path: "/platform/auth",
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  // Boot probe presents the cookie and answers
  // auth.must_change_password: routed to the tenant change-password
  // flow first, never stranded on the platform form or in the shell.
  await page.goto("/platform/login");
  await expect(page).toHaveURL(/\/login\?mustChange=1/);
  await expect(page.getByText(/choose your own password/i).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

test("N-01 platform-first recovery: change password, then platform sign-in with no loop", async ({
  page,
}) => {
  const s = state();
  // One account on a one-time password, seen from both logins.
  s.platformMustChangePassword = true;
  s.mustChangePassword = true;
  await mockApi(page, s);
  // No platform cookie yet: the boot refresh answers
  // auth.invalid_refresh_token and must NOT route to change-password;
  // the platform form stays.
  await page.goto("/platform/login");
  await expect(page).toHaveURL(/\/platform\/login/);
  await page.getByLabel("Email", { exact: true }).fill("admin@example.com");
  await page.getByLabel(/^Password/).fill("correct-horse-10");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  // Platform login refuses the one-time password and routes to the
  // tenant flow first.
  await expect(page).toHaveURL(/\/login\?mustChange=1/);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  // Tenant sign-in with the same one-time password goes straight to
  // choosing a new one.
  await signIn(page);
  await expect(page).toHaveURL(/\/change-password/);
  await expect(page.getByRole("heading", { name: /Choose your own password/ })).toBeVisible();
  await page.getByLabel("Password you were given").fill("correct-horse-10");
  await page.getByLabel("Your new password", { exact: true }).fill("brand-new-password-10");
  await page.getByLabel("Write the new password again").fill("brand-new-password-10");
  await page.getByRole("button", { name: "Change my password" }).click();
  await expect(page).toHaveURL(/\/login\?changed=1/);
  // Back to the platform login: the must-change flag cleared on the
  // successful change, so this page must stay (no loop back to
  // /login?mustChange=1) and sign-in with the new password succeeds.
  await page.goto("/platform/login");
  await expect(page).toHaveURL(/\/platform\/login/);
  await page.getByLabel("Email", { exact: true }).fill("admin@example.com");
  await page.getByLabel(/^Password/).fill("brand-new-password-10");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/platform$/);
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
});
