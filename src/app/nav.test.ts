import { describe, expect, it } from "vitest";
import {
  activeNavGroup,
  breadcrumbFor,
  groupNavItems,
  isNavItemActive,
  meetsRequirement,
  mobileBarTabs,
  mobileMoreNav,
  NAV_GROUP_ICONS,
  parseCollapsedNavGroups,
  requirementMet,
  routeRequirement,
  searchNav,
  searchableNav,
  serializeCollapsedNavGroups,
  visibleNav,
} from "./nav";

const MANAGER = [
  "products.view", "products.manage", "orders.view", "orders.create", "orders.update",
  "orders.discount", "payments.confirm", "tables.view", "tables.manage", "discounts.approve",
  "store.view", "catalog.view", "catalog.manage", "tenants.members.read", "tenants.settings.read",
  "access.roles.read", "access.assignments.read", "access.assignments.manage",
];
const CASHIER = ["orders.create", "orders.view", "store.view", "catalog.view", "products.view", "billing.view", "payments.confirm"];
const WAITER = ["orders.view", "orders.create", "orders.update", "tables.view", "products.view", "store.view", "catalog.view", "payments.confirm"];
const KITCHEN = ["kitchen.view", "kitchen.update", "orders.view", "products.view", "store.view"];
const canFor = (permissions: string[]) => (permission: string) => permissions.includes(permission);
const labels = (permissions: string[]) => visibleNav(canFor(permissions)).map((item) => item.label);

describe("permission-true task navigation", () => {
  it("shows the owner a compact set of groups and self-explanatory destinations", () => {
    const owner = visibleNav(() => true);
    expect(owner).toHaveLength(22);
    expect(owner.map((item) => item.label)).toEqual([
      "Today", "Orders", "New order", "Kitchen", "Delivery board", "Tables now", "Alerts",
      "Menu builder", "Foods", "Extra choices", "Deals", "Branch prices", "Preview menu", "Import & export",
      "Reports", "Customers", "Shop overview", "Branches",
      "Team", "Business account", "Plan & bills", "Settings",
    ]);
    expect([...new Set(owner.map((item) => item.group))]).toEqual([
      undefined, "Daily work", "Menu", "Insights", "Shop", "Business",
    ]);
  });

  it("keeps labels and destinations within each job's permissions", () => {
    expect(labels(MANAGER)).not.toContain("Tables & QR codes"); // Wave 2: search/landing only
    expect(labels(MANAGER)).toContain("Team");
    expect(labels(WAITER)).toEqual([
      "Today", "Orders", "New order", "Delivery board", "Tables now", "Alerts", "Foods", "Branches", "Settings",
    ]);
    expect(labels(KITCHEN)).toEqual(["Today", "Orders", "Kitchen", "Delivery board", "Alerts", "Branches", "Settings"]);
    expect(labels(CASHIER)).toEqual([
      "Today", "Orders", "New order", "Delivery board", "Alerts", "Foods", "Reports", "Customers", "Branches", "Settings",
    ]);
    expect(labels([])).toEqual(["Today", "Settings"]);
  });

  it("uses the bottom bar for daily work and keeps the rest in More", () => {
    expect(mobileBarTabs(() => true).map((item) => item.label)).toEqual(["Today", "Orders", "New order", "Menu"]);
    expect(mobileBarTabs(canFor(KITCHEN)).map((item) => item.label)).toEqual([
      "Today", "Orders", "Kitchen", "Delivery board",
    ]);
    const bar = mobileBarTabs(() => true);
    const more = mobileMoreNav(() => true);
    expect(more.map((item) => item.label)).toContain("Plan & bills");
    expect(more.map((item) => item.label)).toContain("Shop overview");
    expect(more.map((item) => item.label)).toContain("Branches");
    expect(more.map((item) => item.label)).not.toContain("Tables & QR codes");
    expect(more.map((item) => item.label)).not.toContain("Shop link & sharing");
    expect(more.map((item) => item.to).filter((to) => bar.some((item) => item.to === to))).toEqual([]);
    expect([...bar.map((item) => item.to), ...more.map((item) => item.to)].sort()).toEqual(
      visibleNav(() => true).map((item) => item.to).sort(),
    );
    for (const role of [MANAGER, CASHIER, WAITER, KITCHEN, []])
      expect([...mobileBarTabs(canFor(role)), ...mobileMoreNav(canFor(role))].map((item) => item.label)).not.toContain("Plan & bills");
  });

  it("keeps tenant-only configuration out of branch-only navigation", () => {
    const branchCan = canFor([
      "store.view", "store.manage", "catalog.view", "catalog.manage", "subscription.view",
      "orders.view", "orders.create", "tables.view", "tables.manage", "kitchen.view",
      "access.assignments.read", "tenants.members.read",
    ]);
    const noTenant = canFor([]);
    const items = visibleNav(branchCan, noTenant);
    const names = items.map((item) => item.label);
    expect(names).toContain("Branches");
    expect(names).not.toContain("Tables & QR codes"); // reachable via search/deep link
    expect(names).not.toContain("Shop overview");
    expect(names).not.toContain("Business account");
    expect(names).not.toContain("Plan & bills");
    expect(requirementMet(branchCan, noTenant, routeRequirement("/app/store", "?tab=branches"))).toBe(true);
    expect(requirementMet(branchCan, noTenant, routeRequirement("/app/store", "?tab=details"))).toBe(false);
    expect(requirementMet(branchCan, noTenant, routeRequirement("/app/subscription"))).toBe(false);
  });

  it("guards direct URLs and aligns shop tab permissions with the menu", () => {
    const waiterCan = canFor(WAITER);
    for (const path of ["/app/reports", "/app/customers", "/app/menu/builder", "/app/store?tab=online", "/app/store?tab=tax", "/app/subscription"])
      expect(meetsRequirement(waiterCan, routeRequirement(path.split("?")[0]!, path.includes("?") ? `?${path.split("?")[1]}` : "") ?? undefined), path).toBe(false);
    for (const path of ["/app", "/app/orders", "/app/orders/new", "/app/tables", "/app/store?tab=branches", "/app/settings"])
      expect(meetsRequirement(waiterCan, routeRequirement(path.split("?")[0]!, path.includes("?") ? `?${path.split("?")[1]}` : "") ?? undefined), path).toBe(true);
    expect(meetsRequirement(canFor(["tables.manage"]), routeRequirement("/app/store", "?tab=tables-qr") ?? undefined)).toBe(true);
    expect(meetsRequirement(canFor(["orders.view"]), routeRequirement("/app/delivery") ?? undefined)).toBe(true);
  });

  it("searches plain words without duplicating configuration destinations", () => {
    const owner = searchableNav(() => true);
    expect(searchNav(owner, "tax").map((item) => item.label)).toEqual(["Tax & charges"]);
    expect(searchNav(owner, "riders").map((item) => item.label)).toEqual(["Delivery board"]);
    expect(searchNav(owner, "qr").map((item) => item.label)).toEqual(["Tables & QR codes"]);
    expect(searchNav(owner, "staff").map((item) => item.label)).toContain("Team");
    // Phase 0 vocabulary: owner words on screen, old words still find it.
    expect(searchNav(owner, "extra choices").map((item) => item.label)).toContain("Extra choices");
    expect(searchNav(owner, "add-ons").map((item) => item.label)).toContain("Extra choices");
    expect(searchNav(owner, "building area").map((item) => item.label)).toContain("Building area");
    expect(searchNav(searchableNav(canFor(WAITER)), "tax")).toEqual([]);
    // English-only interface (owner ruling 2026-12-29): label and
    // group words find the screen; no second-language synonyms.
    expect(searchNav(owner, "orders").map((i) => i.label)).toContain("Orders");
    expect(searchNav(owner, "daily work").map((i) => i.label)).toContain("Orders");
    // Printer words find the branch Printers tab (via Branches) and
    // device printing (via Settings); ticket/receipt words find the
    // screens that print them.
    expect(searchNav(owner, "printer").map((item) => item.label)).toEqual(
      expect.arrayContaining(["Branches", "Settings"]),
    );
    expect(searchNav(owner, "print receipt").map((item) => item.label)).toEqual(
      expect.arrayContaining(["Orders", "Branches"]),
    );
    expect(searchNav(owner, "kitchen ticket").map((item) => item.label)).toEqual(
      expect.arrayContaining(["Kitchen", "Branches"]),
    );
  });
});

describe("navigation state and active location", () => {
  it("builds clear breadcrumbs and lights one destination for a shop tab", () => {
    expect(breadcrumbFor("/app")).toBeNull();
    expect(breadcrumbFor("/app/orders")?.group).toBe("Daily work");
    expect(breadcrumbFor("/app/store/branches/x/hours")).toMatchObject({
      group: "Shop",
      parent: { to: "/app/store?tab=branches", label: "Branches" },
      current: "Branch",
    });
    const owner = visibleNav(() => true);
    const byLabel = (label: string) => owner.find((item) => item.label === label)!;
    // Wave 2: Shop-workspace tabs light Shop overview; branch detail
    // lights Branches; Business account lights itself.
    for (const tab of ["details", "look", "domain", "online", "policies", "delivery", "tables-qr", "boundary", "tax"])
      expect(isNavItemActive(owner, byLabel("Shop overview"), "/app/store", `?tab=${tab}`), tab).toBe(true);
    expect(isNavItemActive(owner, byLabel("Shop overview"), "/app/store", "?tab=business")).toBe(false);
    expect(isNavItemActive(owner, byLabel("Business account"), "/app/store", "?tab=business")).toBe(true);
    expect(isNavItemActive(owner, byLabel("Branches"), "/app/store/branches/x/hours")).toBe(true);
    expect(isNavItemActive(owner, byLabel("Shop overview"), "/app/store/branches/x/hours")).toBe(false);
    expect(activeNavGroup(owner, owner, "/app/orders/abc")).toBe("Daily work");
    expect(activeNavGroup(owner, owner, "/app/store", "?tab=tables-qr")).toBe("Shop");
  });

  it("uses distinct icons and tolerates saved collapse settings from older navigation", () => {
    const groups = ["Daily work", "Menu", "Insights", "Shop", "Business"].map((name) => NAV_GROUP_ICONS[name]!);
    expect(new Set(groups).size).toBe(groups.length);
    expect(groupNavItems(visibleNav(() => true)).map((segment) => segment.group)).toEqual([
      null, "Daily work", "Menu", "Insights", "Shop", "Business", null,
    ]);
    expect(visibleNav(() => true).find((item) => item.label === "Menu builder")?.icon)
      .not.toBe(NAV_GROUP_ICONS.Menu);
    expect(parseCollapsedNavGroups(null)).toEqual([
      "Daily work", "Menu", "Insights", "Shop", "Business",
    ]);
    // N-5: owner first use keeps Shop open; saved preference wins.
    expect(parseCollapsedNavGroups(null, { shopOpenByDefault: true })).toEqual([
      "Daily work", "Menu", "Insights", "Business",
    ]);
    expect(parseCollapsedNavGroups('["Shop"]', { shopOpenByDefault: true })).toEqual(["Shop"]);
    expect(parseCollapsedNavGroups("not json")).toEqual([]);
    expect(parseCollapsedNavGroups('["Menu","Shop","Gone"]')).toEqual(["Menu", "Shop"]);
    expect(parseCollapsedNavGroups(serializeCollapsedNavGroups(["Shop", "Gone"]))).toEqual(["Shop"]);
  });
});

import { attemptNav, mobileBarTabs as barWithCtx, searchableNav as searchableWithCtx } from "./nav";

describe("J-06 entitlement-true ordinary nav (five states)", () => {
  const basicCtx = {
    entitlementsKnown: true,
    hasEntitlement: (k: string) =>
      ["ordering.delivery", "ordering.dine_in", "store.digital_menu", "catalog.deals"].includes(k),
    branchCount: 1,
    hasGrandfathered: () => false as boolean | undefined,
  };
  it("not-included absent from ordinary nav, included present, branch-prices hidden at 1", () => {
    const labels = visibleNav(() => true, () => true, basicCtx).map((i) => i.label);
    expect(labels).not.toContain("Look & colours");
    expect(labels).not.toContain("Own web address");
    expect(labels).not.toContain("Branch prices");
    expect(labels).toContain("Deals");
    expect(labels).toContain("Delivery board");
    expect(labels).toContain("Menu builder");
  });
  it("attempt-by-name search still finds not-included; ordinary search does not list them", () => {
    expect(searchNav(attemptNav(() => true), "colours").map((i) => i.label)).toContain("Look & colours");
    expect(searchableWithCtx(() => true, () => true, basicCtx).map((i) => i.label)).not.toContain("Look & colours");
  });
  it("unknown verdict and grandfathered data keep the home", () => {
    const unknown = searchableWithCtx(() => true, () => true, { branchCount: null }).map((i) => i.label);
    expect(unknown).toContain("Look & colours");
    expect(unknown).toContain("Branch prices");
    const grandfathered = searchableWithCtx(() => true, () => true, {
      ...basicCtx,
      hasGrandfathered: () => true,
    }).map((i) => i.label);
    expect(grandfathered).toContain("Own web address");
    const unchecked = searchableWithCtx(() => true, () => true, {
      ...basicCtx,
      hasGrandfathered: () => undefined,
    }).map((i) => i.label);
    expect(unchecked).toContain("Own web address");
  });
  it("delivery settings, tables & QR and preview menu follow the plan; attempt search finds them", () => {
    const ctx = { ...basicCtx, hasEntitlement: (k: string) => k === "store.digital_menu" };
    const labels = visibleNav(() => true, () => true, ctx).map((i) => i.label);
    expect(labels).not.toContain("Delivery settings");
    expect(labels).not.toContain("Tables & QR codes");
    expect(labels).toContain("Preview menu");
    const noMenu = visibleNav(() => true, () => true, { ...basicCtx, hasEntitlement: () => false }).map((i) => i.label);
    expect(noMenu).not.toContain("Preview menu");
    expect(searchNav(attemptNav(() => true), "delivery settings").map((i) => i.label)).toContain("Delivery settings");
    expect(searchNav(attemptNav(() => true), "tables").map((i) => i.label)).toContain("Tables & QR codes");
    expect(searchNav(attemptNav(() => true), "advanced reports").map((i) => i.label)).toContain("Advanced reports");
    expect(searchNav(attemptNav(() => true), "phone alerts").map((i) => i.label)).toContain("Phone alerts");
    expect(searchNav(attemptNav(() => true), "printing").map((i) => i.label)).toContain("Printing on this device");
  });
  it("born-dark flags hide ordinary search rows; unknown flags keep them", () => {
    const off = searchableWithCtx(() => true, () => true, { flagsKnown: true, isFlagOn: () => false }).map((i) => i.label);
    expect(off).not.toContain("Printing on this device");
    expect(off).not.toContain("Phone alerts");
    const unknown = searchableWithCtx(() => true, () => true, {}).map((i) => i.label);
    expect(unknown).toContain("Printing on this device");
  });
  it("Kitchen board verdict matrix: only not_included hides ordinary nav; attempt search still finds it", () => {
    for (const state of ["included", "paused", "legacy_included", undefined]) {
      const ctx = { ...basicCtx, kitchenBoardState: state };
      expect(visibleNav(() => true, () => true, ctx).map((i) => i.label), String(state)).toContain("Kitchen");
      expect(barWithCtx(canFor(KITCHEN), canFor(KITCHEN), ctx).map((i) => i.label), String(state)).toContain("Kitchen");
    }
    const gated = { ...basicCtx, kitchenBoardState: "not_included" };
    expect(visibleNav(() => true, () => true, gated).map((i) => i.label)).not.toContain("Kitchen");
    expect(barWithCtx(canFor(KITCHEN), canFor(KITCHEN), gated).map((i) => i.label)).not.toContain("Kitchen");
    expect(mobileMoreNav(() => true, () => true, gated).map((i) => i.label)).not.toContain("Kitchen");
    expect(searchableWithCtx(() => true, () => true, gated).map((i) => i.label)).not.toContain("Kitchen");
    // Attempt by name still finds it (landing page explains + upgrade).
    expect(searchNav(attemptNav(() => true), "kitchen").map((i) => i.label)).toContain("Kitchen");
    // No permission hides absolutely, verdict or not.
    expect(visibleNav(canFor(CASHIER), canFor(CASHIER), { ...basicCtx, kitchenBoardState: "included" }).map((i) => i.label)).not.toContain("Kitchen");
    expect(searchNav(attemptNav(canFor(CASHIER)), "kitchen").map((i) => i.label)).not.toContain("Kitchen");
    // Generic entitlement absence must NOT hide Kitchen (legacy/paused safety):
    // basicCtx has no kitchen.display, yet with no verdict it stays.
    expect(visibleNav(() => true, () => true, basicCtx).map((i) => i.label)).toContain("Kitchen");
  });
  it("mobile bar refills from included jobs when delivery/tables not included", () => {
    const ctx = { ...basicCtx, hasEntitlement: () => false };
    const labels = barWithCtx(() => true, () => true, ctx).map((i) => i.label);
    expect(labels).not.toContain("Delivery board");
    expect(labels.length).toBeGreaterThan(0);
  });
});
