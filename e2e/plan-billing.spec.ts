import { expect, test, type Page } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";

/**
 * Plan & billing one-page journey (Phases 1-2, mock API): status ->
 * amount -> where to pay -> I've paid -> waiting for confirmation,
 * on desktop + mobile projects. Screenshots are written only when
 * PLAN_BILLING_SHOTS=1 (labelled evidence, outside the repo).
 */
async function shot(page: Page, name: string) {
  if (process.env.PLAN_BILLING_SHOTS !== "1") return;
  const width = page.viewportSize()?.width ?? 0;
  const kind = width <= 480 ? "mobile" : "desktop";
  await page.screenshot({
    path: `../../plan-billing/screenshots/${kind}-${name}.png`,
    fullPage: true,
  });
}

test("plan & billing: one page from amount due to waiting for confirmation", async ({ page }) => {
  const world = b11World();
  world.subscription = { ...world.subscription!, status: 0 };
  await mockApi(page, {
    permissions: ["subscription.view", "subscription.manage", "subscription.payments.submit"],
    placedOrders: [],
    b11: world,
  });
  await page.goto(`/login?returnTo=${encodeURIComponent("/app/subscription?tab=pay")}`);
  await signIn(page);

  await expect(page.getByText(/Your payment is due/)).toBeVisible();
  await expect(page.getByText(/Pay exactly/)).toBeVisible();
  await expect(page.getByLabel("Which bill?")).toHaveAttribute("value", "inv1");
  await shot(page, "plan-billing-due");

  await page.getByLabel("Transaction ID").fill("REF-E2E-1");
  await page.getByLabel("Sender name").fill("Ahmed Khan");
  await page.getByLabel("Sender mobile number").fill("0300 1234567");
  await expect(page.getByText(/Check:/)).toBeVisible();
  await page.getByRole("button", { name: /Submit details/ }).click();
  await expect(page.getByText(/Payment details submitted/)).toBeVisible();
  await expect(page.getByText(/PAY-111111112222/).first()).toBeVisible();
  await expect(page.getByText(/Under review/).first()).toBeVisible();
  await expect(page.getByText(/not confirmed yet/).first()).toBeVisible();
  await expect(page.getByRole("tab", { name: /^Details/ })).toBeVisible();
  await shot(page, "plan-billing-sent-not-confirmed");
});
