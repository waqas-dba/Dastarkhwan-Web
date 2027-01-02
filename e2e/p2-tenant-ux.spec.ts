import { expect, test, type Page } from "@playwright/test";
import { b11World, mockApi, signIn } from "./mockApi";
import * as fs from "fs";

/**
 * P2 tenant UX (mock API — not live evidence): Settings discoverable
 * contextual tabs (My account / Preferences always; Printing on this
 * device when flag+permission allow; Phone alerts absent while
 * born-dark/not-in-plan, attempt explains), Reports & customers
 * folder/app tabs Reports|Customers (Basic: quiet Detailed reports
 * button, attempt opens the Premium lock), Team final
 * tabs, mobile/a11y sweep 320/360/390/768/1280/1440 (overflow, 44px
 * targets below 1024, keyboard tabs, unsaved Back, reduced motion /
 * forced colours). SHOT_DIR captures labelled mock screenshots.
 */
const OUT = process.env.SHOT_DIR || "";
const PERMS = [
  "orders.view", "orders.create", "orders.update", "catalog.view", "catalog.manage",
  "store.view", "store.manage", "billing.view", "tenants.members.read",
  "access.roles.read", "access.assignments.read", "access.audit.read",
  "payments.confirm", "tables.view", "tables.manage", "subscription.view", "kitchen.view",
];

async function shot(page: Page, name: string) {
  if (!OUT) return;
  fs.mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({
    path: `${OUT}/p2-${name}-${page.viewportSize()?.width}-mock.png`,
  });
}

async function overflow(page: Page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

/** App tabs top (owner 2026-12-30): the same tab at every width —
 *  icon + short word on phone, full word on desktop; the accessible
 *  name carries full + short words (label-in-name). No section selector any more. */
async function openSettingsSection(page: Page, _value: string, label: string) {
  const tab = page.getByRole("tab", { name: label });
  await expect(tab).toBeVisible();
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

test("P2 Settings tabs, Reports/Customers, Team (mock)", async ({ page }) => {
  test.setTimeout(300_000);
  await mockApi(page, { permissions: PERMS, placedOrders: [], b11: b11World(), isOwner: true });
  await page.goto("/login?returnTo=%2Fapp%2Fsettings");
  await signIn(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe("/app/settings");

  for (const width of [320, 360, 390, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 740 : 800 });
    await page.goto("/app/settings");
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
    // Discoverable without search; Phone alerts absent (not configured
    // / born-dark in this world), Printing present (flag on + perm).
    if (width < 768) {
      // App tabs: one row, all sections visible, no selector.
      await expect(page.getByRole("combobox", { name: "Settings sections" })).toHaveCount(0);
      for (const name of ["My account", "Look — Preferences", "Printing on this device"]) {
        const tab = page.getByRole("tab", { name });
        await expect(tab).toBeVisible();
        const box = await tab.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await expect(page.getByRole("tab", { name: "Phone alerts" })).toHaveCount(0);
    } else {
      await expect(page.getByRole("tab", { name: "My account" })).toBeVisible();
      await expect(page.getByRole("tab", { name: "Look — Preferences" })).toBeVisible();
      await expect(page.getByRole("tab", { name: "Printing on this device" })).toBeVisible();
      await expect(page.getByRole("tab", { name: "Phone alerts" })).toHaveCount(0);
    }
    await shot(page, "settings-account");
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    await openSettingsSection(page, "preferences", "Look — Preferences");
    await expect(page.getByRole("heading", { name: /New order sound/ })).toBeVisible();
    await shot(page, "settings-preferences");
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    await openSettingsSection(page, "printing", "Printing on this device");
    await expect(page.getByRole("heading", { name: /Printing on this device/ })).toBeVisible();
    await shot(page, "settings-printing");
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    // Reports & customers: one title, folder/app tabs Reports|Customers.
    // This world is Basic (no reports.advanced): the summary renders
    // and detailed reports stay a quiet button — no lock card, no old
    // "Advanced reports are not included" copy on the ordinary page.
    await page.goto("/app/reports");
    await expect(page.getByRole("heading", { name: "Reports & customers", exact: true })).toBeVisible();
    const reportsTabs = page.getByRole("tablist", { name: "Reports and customers" });
    await expect(reportsTabs.getByRole("tab")).toHaveCount(2);
    await expect(reportsTabs.getByRole("tab", { name: "Reports", exact: true }))
      .toHaveAttribute("aria-selected", "true");
    await expect(reportsTabs.getByRole("tab", { name: "Customers", exact: true }))
      .toHaveAttribute("aria-selected", "false");
    await expect(page.getByRole("heading", { name: /Sales — last 7 days/ })).toBeVisible();
    await expect(page.getByText(/8,200/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /Detailed reports/ })).toBeVisible();
    await expect(page.getByText(/Detailed reports are in the Premium plan/)).toHaveCount(0);
    await expect(page.getByText(/Advanced reports are not included/)).toHaveCount(0);
    await shot(page, "reports");
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    await page.goto("/app/customers");
    await expect(page.getByRole("heading", { name: "Reports & customers", exact: true })).toBeVisible();
    await expect(
      page.getByRole("tablist", { name: "Reports and customers" })
        .getByRole("tab", { name: "Customers", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    // Book-summary hero + the one book row with its order count.
    await expect(page.getByRole("heading", { name: "Your customers" })).toBeVisible();
    await expect(page.getByText(/Muhammad Abdullah Khan/)).toBeVisible();
    await expect(page.getByText("4 orders")).toBeVisible();
    await expect(page.getByText(/Showing 1–1 of 1 customers/)).toBeVisible();
    await shot(page, "customers");
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  }

  // Attempt explains phone alerts; no fake turn-on.
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/app/settings?section=phone-alerts");
  await expect(page.getByRole("heading", { name: /Alerts on this phone/ })).toBeVisible();
  await expect(page.getByText(/not switched on|does not include phone alerts/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Turn on alerts/ })).toHaveCount(0);
  await shot(page, "settings-phone-alerts-attempt");
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  // Attempt explains detailed reports (not in this Basic plan): the
  // Premium lock card opens, the Basic summary stays above it.
  await page.goto("/app/reports?advanced=1");
  await expect(
    page.getByRole("heading", { name: "Detailed reports are in the Premium plan" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: /See plans/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Sales — last 7 days/ })).toBeVisible();
  await expect(page.getByText(/Advanced reports are not included/)).toHaveCount(0);
  await shot(page, "reports-advanced-attempt");

  // Keyboard tabs (desktop): ArrowRight moves + activates.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/app/settings");
  await page.getByRole("tab", { name: "My account" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Look — Preferences" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: /New order sound/ })).toBeVisible();
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: "Printing on this device" })).toHaveAttribute("aria-selected", "true");

  // Device printing choice preserved across tabs.
  const widths = page.getByRole("group", { name: "Customer receipt paper" });
  await widths.getByRole("button", { name: "58mm paper" }).click();
  await openSettingsSection(page, "account", "My account");
  await openSettingsSection(page, "printing", "Printing on this device");
  await expect(widths.getByRole("button", { name: "58mm paper" })).toHaveAttribute("aria-pressed", "true");

  // Unsaved name: tab switch keeps typing, leaving prompts.
  await openSettingsSection(page, "account", "My account");
  await page.getByRole("button", { name: "Change name" }).click();
  await page.getByLabel("Your name").fill("Unsaved Owner Name");
  await openSettingsSection(page, "preferences", "Look — Preferences");
  await expect(page.getByRole("heading", { name: /New order sound/ })).toBeVisible();
  await page.goBack();
  await expect(page.getByLabel("Your name")).toHaveValue("Unsaved Owner Name");
  await page.getByRole("link", { name: "Dashboard" }).first().click();
  await expect(page.getByRole("heading", { name: "Leave without saving?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Your name")).toHaveValue("Unsaved Owner Name");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  // Team final tabs + More/sidebar homes unchanged.
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/app/team");
  await expect(page.getByRole("heading", { name: "Team", exact: true })).toBeVisible();
  // Team's three short labels stay a visible segmented tab row on
  // phones (responsive Tabs: selector only for long/many labels).
  for (const section of ["Staff — Employees", "Roles & access", "Activity"])
    await expect(page.getByRole("tab", { name: section })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Team sections" })).toHaveCount(0);
  await shot(page, "team");
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.goto("/app");
  await page.getByRole("button", { name: "More" }).click();
  const more = page.getByRole("dialog", { name: "More" });
  await expect(more.getByRole("link")).toHaveText([
    /Kitchen.*Cook only/,
    /Delivery.*Rider \+ cash/,
    /Tables.*Floor \+ bills/,
    /Shop.*Branches and setup/,
    /Reports & customers.*Sales and customer book/,
    /Team.*People and jobs/,
    /Plan & bills.*Pay and receipts/,
    /Settings.*My account and this app/,
  ]);
  await shot(page, "more");
  await page.keyboard.press("Escape");

  // Reduced motion + forced colours: page still readable/usable.
  await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "active" });
  await page.goto("/app/settings");
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  const transition = await page.evaluate(() => {
    const el = document.querySelector("button");
    return el ? getComputedStyle(el).transitionDuration : "";
  });
  expect(["0.01ms", "1e-05s", "0s"]).toContain(transition);
  await shot(page, "settings-forced-colours");
  await page.emulateMedia({ reducedMotion: null, forcedColors: null });
});
