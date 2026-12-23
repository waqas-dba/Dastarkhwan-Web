import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { mockApi } from "./mockApi";

/**
 * Auth UX redesign 2026-12-22 sweep (MOCK API — not live evidence):
 * login / register / verify-email / forgot-password / platform login
 * at 360/390/768/1024/1366/1920 — no horizontal overflow, ≥44px
 * targets ≤1023px, one axe pass per screen, phone+desktop screenshots
 * when AUTH_UX_SHOTS points at a directory.
 */
const WIDTHS = [360, 390, 768, 1024, 1366, 1920] as const;
const SHOTS = process.env.AUTH_UX_SHOTS;
// Before-capture mode (running this spec against the pre-redesign
// tree): record violations instead of failing, so every screen is
// still photographed.
const LENIENT = !!process.env.AUTH_UX_LENIENT;

async function authMocks(page: Page) {
  await mockApi(page, { permissions: [], placedOrders: [] });
  // Layered after mockApi (Playwright routes are LIFO): the auth
  // endpoints this sweep drives, in the backend's RFC 9457 shape.
  await page.route("**/identity/auth/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path.endsWith("/captcha-config"))
      return json({ enabled: false, mode: "off", provider: null, siteKey: null });
    if (path.endsWith("/verify-email"))
      return json(
        {
          type: "https://dastarkhwan.example/problems/auth.invalid_token",
          title: "auth.invalid_token",
          status: 400,
          detail: "Invalid token.",
        },
        400,
      );
    if (path.endsWith("/register")) return json({ message: "ok" });
    if (path.endsWith("/login"))
      return json(
        {
          type: "https://dastarkhwan.example/problems/auth.invalid_credentials",
          title: "auth.invalid_credentials",
          status: 401,
          detail: "Invalid credentials.",
        },
        401,
      );
    if (
      path.endsWith("/resend-verification") ||
      path.endsWith("/forgot-password")
    )
      return json({});
    if (path.endsWith("/refresh"))
      return json(
        {
          type: "https://dastarkhwan.example/problems/auth.invalid_refresh_token",
          title: "auth.invalid_refresh_token",
          status: 401,
          detail: "No session.",
        },
        401,
      );
    return route.fallback();
  });
  await page.route("**/platform/auth/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path.endsWith("/captcha-config"))
      return json({ enabled: false, mode: "off", provider: null, siteKey: null });
    if (path.endsWith("/mfa/setup-with-token"))
      return json({
        enrollmentUri:
          "otpauth://totp/Dastarkhwan:staff@example.com?secret=" + "JBSWY3DP" + "EHPK3PXP" + "&issuer=Dastarkhwan",
        manualEntryKey: "JBSWY3DP" + "EHPK3PXP",
      });
    if (path.endsWith("/refresh"))
      return json(
        {
          type: "https://dastarkhwan.example/problems/auth.invalid_refresh_token",
          title: "auth.invalid_refresh_token",
          status: 401,
          detail: "No session.",
        },
        401,
      );
    return route.fallback();
  });
}

async function overflowX(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const selector =
      'button, select, input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), a.flex, a.inline-flex';
    const bad: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      if (el.classList.contains("sr-only")) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      if (rect.height < 43.5) {
        const name =
          el.getAttribute("aria-label") || el.textContent?.trim().slice(0, 40) || el.tagName;
        bad.push(`${name} (${Math.round(rect.height)}px)`);
      }
    }
    return bad;
  });
}

async function sweep(page: Page, name: string, ready: () => Promise<void>) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 600 ? 740 : 900 });
    await ready();
    const overflow = await overflowX(page);
    const small = width < 1024 ? await smallTargets(page) : [];
    if (LENIENT) {
      if (overflow > 0) console.log(`[before] ${name} overflow ${overflow}px at ${width}`);
      if (small.length) console.log(`[before] ${name} small targets at ${width}: ${small.join(", ")}`);
    } else {
      expect(overflow, `${name} overflow at ${width}`).toBeLessThanOrEqual(0);
      expect(small, `${name} targets <44px at ${width}`).toEqual([]);
    }
    if (SHOTS && (width === 390 || width === 1366)) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({
        path: join(SHOTS, `${name}-${width === 390 ? "phone" : "desktop"}.png`),
        fullPage: true,
      });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await ready();
  const axe = await new AxeBuilder({ page }).analyze();
  const serious = axe.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );
  const summary = serious.map((v) => `${v.id}: ${v.nodes.length}`);
  if (LENIENT) {
    if (summary.length) console.log(`[before] ${name} axe: ${summary.join(", ")}`);
  } else {
    expect(summary, `${name} axe serious/critical`).toEqual([]);
  }
}

test("auth screens sweep (mock)", async ({ page }) => {
  test.setTimeout(300_000);
  await authMocks(page);

  await page.goto("/login");
  await sweep(page, "login", async () => {
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  });

  await page.goto("/register");
  await sweep(page, "register", async () => {
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  });
  // Register-done: read-only destination + resend (after state).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("Your full name").fill("Ahmed Khan");
  await page.getByLabel("Email address").fill("owner@shop.example");
  await page.getByLabel(/Mobile number/).fill("0300 1234567");
  await page.getByLabel("Password", { exact: true }).fill("correct-horse-10");
  await page.getByRole("button", { name: "Create my account" }).click();
  await expect(page.getByRole("heading", { name: "Please check your email" })).toBeVisible();
  await sweep(page, "register-check-email", async () => {
    await expect(page.getByRole("heading", { name: "Please check your email" })).toBeVisible();
  });

  await page.goto("/verify-email?token=<redacted>");
  await sweep(page, "verify-email", async () => {
    await expect(page.getByRole("heading", { name: "This link did not work" })).toBeVisible();
  });

  await page.goto("/forgot-password");
  await sweep(page, "forgot-password", async () => {
    await expect(page.getByRole("heading", { name: "Forgot your password?" })).toBeVisible();
  });

  await page.goto("/platform/login");
  await sweep(page, "platform-login", async () => {
    await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
  });
  // Platform confirm: identity echo + hidden key (after state).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "I have an enrollment token" }).click();
  await page.getByLabel("Email", { exact: true }).fill("staff@example.com");
  await page.getByLabel(/^Password/).fill("correct-horse-10");
  await page.getByLabel(/Enrollment token/).fill("token-123");
  await page.getByRole("button", { name: "Start authenticator setup" }).click();
  await expect(page.getByText(/Set up your authenticator app/)).toBeVisible();
  await sweep(page, "platform-confirm", async () => {
    await expect(page.getByText(/Set up your authenticator app/)).toBeVisible();
  });
});

test("login failure message + register check-email (mock, phone + desktop)", async ({ page }) => {
  await authMocks(page);
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    // Wrong password: the failure must be VISIBLE (P1-1 regression).
    await page.goto("/login");
    await page.getByLabel(/Email or mobile number/).fill("owner@shop.example");
    await page.getByLabel("Password", { exact: true }).fill("wrong-password-1");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "not correct" }),
    ).toBeVisible();
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({
        path: join(SHOTS, `login-failure-${width < 600 ? "phone" : "desktop"}.png`),
        fullPage: true,
      });
    }
    // Register -> check-email echoes the submitted address read-only.
    await page.goto("/register");
    await page.getByLabel("Your full name").fill("Ahmed Khan");
    await page.getByLabel("Email address").fill("owner@shop.example");
    await page.getByLabel(/Mobile number/).fill("0300 1234567");
    await page.getByLabel("Password", { exact: true }).fill("correct-horse-10");
    await page.getByRole("button", { name: "Create my account" }).click();
    await expect(
      page.getByRole("heading", { name: "Please check your email" }),
    ).toBeVisible();
    await expect(page.getByText("owner@shop.example")).toBeVisible();
    // B6/B7: generic, enumeration-safe — never an unconditional
    // "We sent you an email" claim. Google stays born-dark/invisible.
    await expect(page.getByText(/If your account needs confirming/)).toBeVisible();
    await expect(page.getByText(/We sent you an email/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Continue with Google/ })).toHaveCount(0);
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
  }
});
