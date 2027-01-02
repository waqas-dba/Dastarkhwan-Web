import { expect, test, type Page } from "@playwright/test";
import * as fs from "fs";
import { b11World, mockApi, signIn } from "./mockApi";

/**
 * Dashboard / Delivery / Tables / Branches / Policies / Details
 * prototype journeys (mock API, not live evidence). SHOT_DIR captures
 * 1280/834/390/320 mock screenshots for visual comparison.
 */
const OUT = process.env.SHOT_DIR || "";
const PERMS = [
  "orders.view", "orders.create", "orders.update", "catalog.view", "catalog.manage",
  "store.view", "store.manage", "branches.manage", "billing.view", "tenants.members.read",
  "access.roles.read", "access.assignments.read", "payments.confirm",
  "tables.view", "tables.manage", "subscription.view", "kitchen.view", "tenants.read", "tenants.update",
];

const branch = (id: string, name: string, city: string, isMain = false) => ({
  id, name, code: id, isMain,
  phone: "0300 1234567", whatsAppNumber: "0300 1234567", email: null,
  address: {
    country: "PK", province: "Punjab", district: city, city,
    locality: null, street: "Main Road", building: null, landmark: null, postalCode: null,
  },
  latitude: 31.5, longitude: 74.3, timezone: "Asia/Karachi",
  dineInEnabled: true, takeawayEnabled: true, whatsAppOrderingEnabled: true,
  cashAtCounterEnabled: true, cashOnDeliveryEnabled: true,
  deliveryPaused: false, status: 1,
});

async function shot(page: Page, name: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (overflow > 0) {
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll("*")]
        .filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
        .slice(0, 8)
        .map((e) => `${e.tagName}.${(e as HTMLElement).className} right=${Math.round(e.getBoundingClientRect().right)} text=${(e.textContent ?? "").slice(0, 40)}`),
    );
    console.log("WIDE", name, page.viewportSize()?.width, wide);
  }
  expect(overflow, `${name} horizontal overflow at ${page.viewportSize()?.width}`).toBeLessThanOrEqual(0);
  if (!OUT) return;
  fs.mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/${name}-${page.viewportSize()?.width}-mock.png` });
}

test("shop prototypes owner journey (mock)", async ({ page }) => {
  // 8 pages × 4 widths + 4 short flows: 180s is generous on CI now
  // that playwright.config.ts bounds each action to 15s. The old
  // 900s let one stale selector hang a quarter of the 30-min job
  // (×2 with the CI retry, ×2 projects) — see config note.
  test.setTimeout(180_000);
  const world = b11World({
    branches: [
      branch("b1", "Thori branch", "Lahore", true),
      branch("b2", "City branch", "Lahore"),
      branch("b3", "Mall branch", "Karachi"),
    ],
    store: {
      id: "s1", name: "Khan Foods", slug: "shop",
      descriptionShort: "Biryani and BBQ", descriptionFull: "Family recipes since 1998.",
      logoUrl: null, coverUrl: null, showCover: true,
      phone: "0300 1234567", whatsAppNumber: "0300 1234567",
      email: "hello@khan.example", websiteUrl: null,
      facebookUrl: "https://www.facebook.com/khanfoods", instagramUrl: null,
      tiktokUrl: null, youtubeUrl: null,
      announcementText: "Closed on Friday", announcementEnabled: true, announcementEndsAtUtc: null,
      isPublic: true, status: 1, defaultCurrency: "PKR", defaultLocale: "en-PK",
      businessType: null, taxRatePercent: 0, serviceChargeRatePercent: 0,
      latitude: 31.5, longitude: 74.3, concurrencyStamp: "stamp1",
    },
  });
  await mockApi(page, {
    permissions: PERMS,
    placedOrders: [],
    b11: world,
    isOwner: true,
    customerPolicies: { management: true, privacyPublished: true, calls: [] },
  });
  await page.goto(`/login?returnTo=${encodeURIComponent("/app/store?tab=branches")}`);
  await signIn(page);

  const pages: { name: string; url: string; text: RegExp }[] = [
    { name: "today", url: "/app", text: /Today|Do now|Orders now/ },
    { name: "branches", url: "/app/store?tab=branches", text: /Thori branch/ },
    { name: "delivery", url: "/app/store?tab=delivery", text: /Delivery/ },
    { name: "tables", url: "/app/tables", text: /Tables|table/ },
    { name: "details", url: "/app/store?tab=details", text: /Shop info/ },
    { name: "policies", url: "/app/store?tab=policies", text: /Before you publish/ },
    { name: "business", url: "/app/store?tab=business", text: /Name for bills/ },
    { name: "domain", url: "/app/store?tab=domain", text: /One address for the whole business/ },
  ];
  for (const p of pages) {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.goto(p.url, { waitUntil: "domcontentloaded" });
    await expect(page.getByText(p.text).first()).toBeVisible({ timeout: 20_000 });
    for (const width of [1280, 834, 390, 320]) {
      await page.setViewportSize({ width, height: width >= 834 ? 1000 : 844 });
      await shot(page, p.name);
    }
  }

  // Details: optional empty stays fine, filled-invalid errors.
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto("/app/store?tab=details", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Customer sees").first()).toBeVisible();
  await page.getByRole("button", { name: /Email, website & social/ }).click();
  await page.getByLabel(/Your Instagram link/).fill("https://instagram.com.evil.example/khan");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText(/not an Instagram link/).first()).toBeVisible();
  await page.getByLabel(/Your Instagram link/).fill("");
  // Back to the saved value = not dirty: the save bar (Discard
  // included) leaves by itself.
  await expect(page.getByRole("button", { name: "Discard" })).toHaveCount(0);

  // Policies: checklist + blocked publish dialog.
  await page.goto("/app/store?tab=policies", { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/Live now — version 2/)).toBeVisible();
  await page.getByLabel(/Policy text/).fill("Welcome to [your shop name].");
  await page.getByRole("button", { name: /Publish — 1 to fix/ }).click();
  await expect(page.getByRole("dialog", { name: "Publish needs 1 fix" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();

  // Business: same-name default + unified activity pagination.
  await page.goto("/app/store?tab=business", { waitUntil: "domcontentloaded" });
  await expect(page.getByText(/All saved — bills use the shop name/)).toBeVisible();
  await expect(page.getByText(/Last 1 month only/)).toBeVisible();

  // Branches: search + More menu with copy settings.
  await page.goto("/app/store?tab=branches", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Thori branch").first()).toBeVisible();
  await page.getByRole("button", { name: "More actions for Thori branch" }).click();
  await expect(page.getByRole("menuitem", { name: /Copy settings to new branch/ })).toBeVisible();
});
