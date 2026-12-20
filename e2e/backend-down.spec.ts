import { expect, test } from "@playwright/test";

/**
 * B-01 (100-store assessment, P1): storefront backend-down must end
 * in a plain error + retry, never an indefinite "Loading… /
 * Please wait a moment." (no-fake-UI ruling 2026-12-18). Two ways
 * the backend can be down from the customer's seat:
 *  1. API unreachable, app script loads — profile query settles into
 *     the plain server-unreachable error. Exactly ONE retry CTA:
 *     the global banner's "Try again now" (which refetches the
 *     errored profile query); the page-level "Try again" is
 *     suppressed while the banner shows, plain error retained.
 *  2. Entry script never arrives — the static boot shell would sit
 *     forever; the boot watchdog turns it into a plain error +
 *     Reload after 12s. This is the exact assessment screenshot.
 * Abort harness only; no real backend is involved.
 */

test("storefront API down: plain server error + retry, bounded", async ({ page }) => {
  await page.route("**/*", (route) => {
    const type = route.request().resourceType();
    if (type === "fetch" || type === "xhr") return route.abort("connectionrefused");
    return route.continue();
  });
  await page.goto("/s/shop");
  await expect(page.getByRole("heading", { name: "We could not load this shop" })).toBeVisible();
  await expect(page.getByText(/could not reach the server/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again now" })).toBeVisible();
  await expect(page.getByRole("button", { name: /try again/i })).toHaveCount(1);
  await expect(page.getByText("Please wait a moment.")).toHaveCount(0);
});

test("entry script never arrives: boot shell becomes plain error + reload", async ({ page }) => {
  test.setTimeout(45_000);
  await page.route("**/*", (route) => {
    const request = route.request();
    if (request.resourceType() === "script" && request.url().includes("/assets/"))
      return route.abort("connectionrefused");
    return route.continue();
  });
  await page.goto("/s/shop");
  // Static shell first (paint-before-JS), then the watchdog bounds it.
  await expect(page.getByText("Please wait a moment.")).toBeVisible();
  await expect(page.getByText("We could not load this page")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/server is not answering/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Reload the page" })).toBeVisible();
});
