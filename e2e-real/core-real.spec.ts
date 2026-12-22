import { expect, test } from "@playwright/test";

/**
 * CTO-07 core journeys against the real API+DB (no route stubbing —
 * any page.route here defeats the purpose). Coverage is deliberately
 * the contract spine mock tests cannot prove: health/readiness,
 * registration persistence, duplicate anti-enumeration, wrong-password refusal,
 * and the signed-out guard. Deeper journeys (onboarding -> publish ->
 * order) need a seeded entitled tenant + verified email; that seed is
 * the documented next step in README.md, not faked here.
 */
const stamp = Date.now().toString(36);
const email = `e2e-${stamp}@example.com`;
const mobile = `03${String(Date.now()).slice(-9)}`;
const password = "E2e-Real-Stack-2026";

test("real stack is live and ready (DB reachable)", async ({ request }) => {
  const live = await request.get("/health/live");
  expect(live.status()).toBe(200);
  const ready = await request.get("/health/ready");
  expect(ready.status(), "ready must be 200: a 503 here means the DB leg is down").toBe(200);
});

test("register persists, duplicate gets the same generic accepted answer", async ({ page }) => {
  const registerResponse = () =>
    page.waitForResponse(
      (res) =>
        res.url().includes("/identity/auth/register") &&
        res.request().method() === "POST",
    );
  await page.goto("/register");
  await page.getByLabel(/Your full name/).fill("E2E Owner");
  await page.getByLabel(/Email address/).fill(email);
  await page.getByLabel(/Mobile number/).fill(mobile);
  await page.getByLabel(/^Password/).fill(password);
  const first = registerResponse();
  await page.getByRole("button", { name: "Create my account" }).click();
  // Generic 202 contract (RegistrationAcceptedResponse): the answer
  // never confirms whether the identity was new.
  expect((await first).status()).toBe(202);
  await expect(page.getByRole("heading", { name: "Please check your email" })).toBeVisible();

  // Same identity again: anti-enumeration (D-054) — the backend
  // deliberately returns the identical generic 202 and the identical
  // "check your email" page, with no alert revealing the account
  // exists, and creates no second account (the no-second-account leg
  // is pinned backend-side in PhoneIdentityTests; a page cannot see
  // it). Expecting a plain refusal here was the stale expectation.
  await page.goto("/register");
  await page.getByLabel(/Your full name/).fill("E2E Owner");
  await page.getByLabel(/Email address/).fill(email);
  await page.getByLabel(/Mobile number/).fill(mobile);
  await page.getByLabel(/^Password/).fill(password);
  const duplicate = registerResponse();
  await page.getByRole("button", { name: "Create my account" }).click();
  expect((await duplicate).status()).toBe(202);
  await expect(page.getByRole("heading", { name: "Please check your email" })).toBeVisible();
  await expect(page.locator('[role="alert"]')).toHaveCount(0);
});

test("wrong password is refused; signed-out deep link guards to login", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel(/Email|Mobile|identifier/i).first().fill(email);
  await page.getByLabel(/^Password/).fill("Wrong-Password-2026");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/app/orders");
  await expect(page).toHaveURL(/\/login\?returnTo=/);
});
