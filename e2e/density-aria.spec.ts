import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mockApi, signIn } from "./mockApi";

/**
 * Density breakpoint + ARIA patterns (UX-021/023/052), mock API —
 * not live evidence. Owner default: touch breakpoint unified at lg,
 * so primary targets are >=44px at <=1023px (phone AND touch tablet)
 * and compact again at 1024. Sweeps 320/390/768/1024 for horizontal
 * overflow + target height on the tenant and platform shells, drives
 * the Orders/Delivery/Audit tab keyboard pattern, and runs one axe
 * pass per shell (tenant, platform, auth).
 */
const WIDTHS = [320, 390, 768, 1024] as const;
const PERMS = [
  "orders.view", "orders.create", "catalog.view", "catalog.manage", "store.view",
  "store.manage", "billing.view", "tenants.members.read", "access.roles.read",
  "access.assignments.read", "payments.confirm", "tables.view", "tables.manage",
  "subscription.view", "kitchen.view",
];

async function overflowX(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

/** Visible primary controls shorter than the 44px touch floor. */
async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const selector =
      'button, select, input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="color"]):not([type="range"]):not([type="file"]), a.flex, a.inline-flex, [role="tab"], [role="option"]';
    const bad: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      if (el.closest(".leaflet-container")) continue;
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

async function sweepWidths(page: Page, ready: () => Promise<void>) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 600 ? 740 : 900 });
    await ready();
    expect(await overflowX(page), `overflow at ${width}`).toBeLessThanOrEqual(0);
    if (width < 1024) {
      expect(await smallTargets(page), `targets <44px at ${width}`).toEqual([]);
    }
  }
}

test("tenant shell: 44px targets <=1023, compact at 1024, no overflow (mock)", async ({ page }) => {
  test.setTimeout(180_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [] });
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto("/login?returnTo=%2Fapp%2Forders");
  await signIn(page);
  await expect(page.getByRole("tab", { name: /^New — accept/ })).toBeVisible();
  await sweepWidths(page, async () => {
    // Phone: work-queue select; tablet/desktop: queue tabs.
    const w = page.viewportSize()?.width ?? 0;
    if (w < 768) await expect(page.getByRole("combobox", { name: "Work queue" })).toBeVisible();
    else await expect(page.getByRole("tab", { name: /^New — accept/ })).toBeVisible();
  });
  // At 1024 (lg) compact density returns: tab + search shrink below 44.
  const tabBox = await page.getByRole("tab", { name: /^New — accept/ }).boundingBox();
  expect(tabBox?.height).toBeLessThanOrEqual(40);
  const searchBox = await page
    .getByLabel(/Search by order number/)
    .boundingBox();
  expect(searchBox?.height).toBeLessThanOrEqual(40);
  // And at 768 the same controls are full touch height.
  await page.setViewportSize({ width: 768, height: 900 });
  const tab768 = await page.getByRole("tab", { name: /^New — accept/ }).boundingBox();
  expect(tab768?.height).toBeGreaterThanOrEqual(44);
});

test("Orders + Delivery tabs: arrow/Home/End keyboard pattern (mock)", async ({ page }) => {
  test.setTimeout(180_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [] });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/login?returnTo=%2Fapp%2Forders");
  await signIn(page);
  // One-page stages: All first, then New — accept, Cooking … Done.
  const all = page.getByRole("tab", { name: /^All/ });
  await expect(all).toBeVisible();
  const newTab = page.getByRole("tab", { name: /^New — accept/ });
  await newTab.focus();
  await page.keyboard.press("ArrowRight");
  const cookingTab = page.getByRole("tab", { name: /^Cooking/ });
  await expect(cookingTab).toBeFocused();
  await expect(cookingTab).toHaveAttribute("aria-selected", "true");
  const panel = page.getByRole("tabpanel");
  await expect(panel).toHaveAttribute("aria-labelledby", "orders-tab-cooking");
  await expect(cookingTab).toHaveAttribute("aria-controls", "orders-panel-cooking");
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: /^Done/ })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(all).toBeFocused();
  await expect(all).toHaveAttribute("aria-selected", "true");

  await page.goto("/app/delivery");
  const ready = page.getByRole("tab", { name: /To send/ });
  await expect(ready).toBeVisible();
  await ready.focus();
  await page.keyboard.press("ArrowRight");
  const onItsWay = page.getByRole("tab", { name: /On its way/ });
  await expect(onItsWay).toBeFocused();
  await expect(onItsWay).toHaveAttribute("aria-selected", "true");
  // Delivery settings moved out of this tablist (admin IA: branch-only
  // picker); End/Home still drive the delivery tablist itself.
  await page.keyboard.press("End");
  const delivered = page.getByRole("tab", { name: /Done/ });
  await expect(delivered).toBeFocused();
  await expect(delivered).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Home");
  await expect(ready).toBeFocused();
  await expect(ready).toHaveAttribute("aria-selected", "true");
});

test("platform shell + Audit tabs: sweep, keyboard, axe per shell (mock)", async ({ page }) => {
  test.setTimeout(180_000);
  await mockApi(page, {
    permissions: [],
    placedOrders: [],
    platformPermissions: [
      "platform.subscriptions.audit",
      "access.audit.read",
      "identity.users.read",
    ],
  });
  // Auth shell axe pass (tenant login).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  expect(await overflowX(page)).toBeLessThanOrEqual(0);
  expect(await smallTargets(page)).toEqual([]);
  const authAxe = await new AxeBuilder({ page }).analyze();
  expect(authAxe.violations.map((v) => v.id)).toEqual([]);

  await page.goto("/platform/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@example.com");
  await page.getByLabel(/^Password/).fill("correct-horse-10");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
  await page.goto("/platform/audit");
  const subs = page.getByRole("tab", { name: "Plans — Subscription audit" });
  await expect(subs).toBeVisible();
  await sweepWidths(page, async () => {
    await expect(subs).toBeVisible();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await subs.focus();
  await page.keyboard.press("ArrowRight");
  const access = page.getByRole("tab", { name: "Access audit" });
  await expect(access).toBeFocused();
  await expect(access).toHaveAttribute("aria-selected", "true");
  // Audit tabs nest inside the platform section panel — scope by name.
  await expect(page.getByRole("tabpanel", { name: "Access audit" })).toHaveAttribute(
    "aria-labelledby",
    "audit-tab-access",
  );
  const platformAxe = await new AxeBuilder({ page }).analyze();
  expect(platformAxe.violations.map((v) => v.id)).toEqual([]);
});

test("tenant shell axe pass on Orders (mock)", async ({ page }) => {
  test.setTimeout(180_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login?returnTo=%2Fapp%2Forders");
  await signIn(page);
  await expect(page.getByRole("combobox", { name: "Work queue" })).toBeVisible();
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
});
