import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { b11World, mockApi, signIn, type MockState } from "./mockApi";

/**
 * Store customization Phase 0+1 (mock API): ready-made look packs,
 * real-data preview phone/computer, social links + customer message,
 * not-in-plan truth, Privacy & terms reachability. Screenshots land in
 * SCREENSHOT_DIR when set (evidence), else test-results.
 */

const SHOTS = process.env.SCREENSHOT_DIR || "test-results/store-customization";
test.beforeAll(() => mkdirSync(SHOTS, { recursive: true }));

const OWNER_PERMS = [
  "orders.view", "orders.create", "store.view", "store.manage",
  "catalog.view", "catalog.manage", "subscription.view",
];

const LOGO =
  "data:image/svg+xml," +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#145A46"/><text x="48" y="62" font-size="44" text-anchor="middle" fill="#fff" font-family="sans-serif">K</text></svg>');
const COVER =
  "data:image/svg+xml," +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="400"><rect width="1200" height="400" fill="#8C3A1B"/><circle cx="950" cy="120" r="150" fill="#D99A2B"/></svg>');

const publishedLook = {
  v: 1, template: "modern", primaryColor: "maroon", accentColor: "rust",
  showHours: true, showAbout: true, sectionOrder: ["menu", "about"],
};

function world(entitled: boolean) {
  return b11World({
    store: {
      id: "s1", name: "Khan Foods", slug: "shop",
      descriptionShort: "Biryani and BBQ", descriptionFull: "Family recipes since 1998.",
      logoUrl: LOGO, coverUrl: COVER, showCover: true,
      phone: "0300 1234567", whatsAppNumber: "0300 1234567",
      email: "hello@khan.example", websiteUrl: null,
      facebookUrl: "https://www.facebook.com/khanfoods", instagramUrl: null,
      tiktokUrl: null, youtubeUrl: null,
      announcementText: "Closed on Friday", announcementEnabled: true, announcementEndsAtUtc: null,
      isPublic: true, status: 1, defaultCurrency: "PKR", defaultLocale: "en-PK",
      businessType: null, taxRatePercent: 0, serviceChargeRatePercent: 0,
      latitude: 31.5, longitude: 74.3, concurrencyStamp: "stamp1",
    },
    subscription: {
      id: "sub1", planId: "plan1", planVersionId: "ver1", planName: "Starter",
      planVersion: 1, status: 2, billingCycle: 0, agreedPrice: 1500, currency: "PKR",
      startsAtUtc: new Date(Date.now() - 86400000).toISOString(),
      currentPeriodEndsAtUtc: new Date(Date.now() + 29 * 86400000).toISOString(),
      graceExtensionDays: 0,
      entitlements: [
        { featureKey: "store.max_branches", numericValue: 3 },
        ...(entitled
          ? [
              { featureKey: "storefront.customization", booleanValue: true },
              { featureKey: "store.custom_domain", booleanValue: true },
            ]
          : []),
      ],
    },
  });
}

function state(entitled = true): MockState {
  return {
    permissions: OWNER_PERMS,
    isOwner: true,
    placedOrders: [],
    b11: world(entitled),
    customization: {
      config: { draft: null, published: publishedLook, updatedAtUtc: null },
      profile: {
        name: "Khan Foods", descriptionShort: "Biryani and BBQ",
        logoUrl: LOGO, coverUrl: COVER, showCover: true, email: "hello@khan.example",
        facebookUrl: "https://www.facebook.com/khanfoods",
        announcementText: "Closed on Friday", announcementEnabled: true,
        theme: publishedLook,
      },
      calls: [],
    },
  };
}

async function loginTo(page: Page, returnTo: string) {
  await page.goto(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  await signIn(page);
}

test("look pack tap + real preview phone/computer + publish sends v1 config", async ({ page }, testInfo) => {
  const s = state(true);
  await mockApi(page, s);
  await loginTo(page, "/app/store?tab=look");
  await expect(page.getByRole("heading", { name: "Pick a ready-made look" })).toBeVisible();
  await page.getByRole("radio", { name: /Blue and clean/ }).click();
  // Real preview: real menu food, announcement, no invented surfaces.
  await expect(page.getByText("Zinger Burger").first()).toBeVisible();
  await expect(page.getByText(/Closed on Friday/).first()).toBeVisible();
  await expect(page.getByText(/Open now|Sample food|View order/)).toHaveCount(0);
  await page.getByRole("button", { name: /Computer/ }).click();
  await expect(page.locator('[data-preview-device="desktop"]')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/look-pack-preview-${testInfo.project.name}.png`, fullPage: true });
  await page.getByRole("button", { name: /Publish — make it live/ }).click();
  await page.getByRole("button", { name: "Yes, put it live" }).click();
  await expect(page.getByText(/Published! Customers now see the new look/)).toBeVisible();
  const draft = s.customization!.calls!.find((c) => c.path.endsWith("/draft"));
  const config = (draft!.body as { config: Record<string, unknown> }).config;
  expect(config.v).toBe(1);
  expect(config.primaryColor).toBe("navy");
  expect(config).not.toHaveProperty("showBranches");
  expect(config.sectionOrder).toEqual(["menu", "about"]);
});

test("social links + message save from profile; public page shows them", async ({ page }, testInfo) => {
  const s = state(true);
  await mockApi(page, s);
  await loginTo(page, "/app/store?tab=details");
  await page.getByRole("button", { name: /Email, website & social/ }).click();
  await page.getByLabel(/Your Instagram link/).fill("https://instagram.com.evil.example/khan");
  await page.getByRole("button", { name: "Save details" }).click();
  // SM-08: summary item + inline field error, identical words.
  await expect(page.getByText(/not an Instagram link/)).toHaveCount(2);
  await expect(page.getByText(/not an Instagram link/).first()).toBeVisible();
  await page.getByLabel(/Your Instagram link/).fill("https://www.instagram.com/khanfoods");
  await page.getByRole("button", { name: /Message to customers/ }).click();
  await page.getByLabel(/^Message/).fill("Eid hours: open after Maghrib");
  await page.getByRole("button", { name: "Save details" }).click();
  await expect(page.getByText("Details saved.")).toBeVisible();
  const profileCall = s.b11!.calls.find((c) => c.path === "/store/profile");
  expect(profileCall!.body.instagramUrl).toBe("https://www.instagram.com/khanfoods");
  expect(profileCall!.body.announcementText).toBe("Eid hours: open after Maghrib");
  expect(profileCall!.body.announcementEnabled).toBe(true);

  await page.addInitScript(() => {
    localStorage.setItem(
      "dk.location.shop",
      JSON.stringify({ method: "pickup", branchCode: "main", city: "Mirpur", area: "Cantt" }),
    );
  });
  await page.goto("/shop");
  await expect(page.locator("[data-shop-announcement]")).toContainText("Closed on Friday");
  const footer = page.locator("footer");
  await expect(footer.getByRole("link", { name: "Facebook" })).toBeVisible();
  await expect(footer.getByRole("link", { name: "Email" })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/social-announcement-${testInfo.project.name}.png`, fullPage: true });
});

test("not in plan: published look stays live and is still viewable, controls locked", async ({ page }, testInfo) => {
  const s = state(false);
  await mockApi(page, s);
  await loginTo(page, "/app/store?tab=look");
  await expect(page.getByText(/published stays live for customers/)).toBeVisible();
  await expect(page.getByText(/does not go back to the standard look/)).toBeVisible();
  await expect(page.locator("[data-preview-root]")).toBeVisible();
  await expect(page.getByRole("radio", { name: /Red BBQ/ })).toBeDisabled();
  await page.screenshot({ path: `${SHOTS}/not-in-plan-${testInfo.project.name}.png`, fullPage: true });
});

test("Policies reachable from Online storefront sub-tabs; tablet width", async ({ page }, testInfo) => {
  const s = state(true);
  await mockApi(page, s);
  await page.setViewportSize({ width: 768, height: 1024 });
  await loginTo(page, "/app/store?tab=online");
  // One clean free address is the share address; an own domain is
  // shown on the Domain page only (owner ruling 2027-01-02).
  await expect(page.getByText(/Your shop has one web address/)).toBeVisible();
  await expect(page.getByText(/\/shop$/).first()).toBeVisible();
  await expect(page.getByText("https://www.myrestaurant.pk")).toHaveCount(0);
  await page.getByRole("tab", { name: /Policies/ }).click();
  await expect(page.getByText(/Privacy Policy/).first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/policies-tablet-${testInfo.project.name}.png`, fullPage: true });
});
