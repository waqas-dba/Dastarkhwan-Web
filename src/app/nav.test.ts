import { describe, expect, it } from "vitest";
import {
  breadcrumbFor,
  homeActions,
  childNav,
  homeChildren,
  homeForPath,
  isNavItemActive,
  meetsRequirement,
  mobileBarTabs,
  mobileMoreNav,
  NAV,
  requirementMet,
  routeRequirement,
  searchNav,
  searchableNav,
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
  it("shows the owner exactly the 8 flat homes; all 22 destinations map into them", () => {
    const owner = visibleNav(() => true);
    expect(owner.map((item) => item.label)).toEqual([
      "Today", "Orders", "Menu", "Shop", "Reports & customers", "Team", "Plan & bills", "Settings",
    ]);
    // Capability matrix: every pre-P0 sidebar destination (22) plus the
    // inner Shop/Settings/Advanced destinations (13) has exactly one
    // home, and every home child is reachable in-home or by search.
    const children = childNav(() => true);
    expect(children).toHaveLength(34);
    const byHome = (home: string) => children.filter((i) => i.home === home).map((i) => i.label);
    expect(byHome("today")).toEqual(["Today"]);
    expect(byHome("orders")).toEqual(["Orders", "New order", "Kitchen", "Delivery", "Tables", "Alerts"]);
    expect(byHome("menu")).toEqual(["Foods", "Extra choices", "Deals", "Menu", "Prices", "Preview", "Import & export"]);
    // Final Shop order, frequent first, no Overview (owner 2026-12-31).
    expect(byHome("shop")).toEqual([
      "Branches", "Delivery settings", "Tables & QR codes", "Details",
      "Shop link & sharing", "Look & colours", "Policies", "Tax & charges",
      "Own web address", "Business account",
    ]);
    expect(byHome("reports")).toEqual(["Reports", "Advanced reports", "Customers"]);
    expect(byHome("team")).toEqual(["Team"]);
    expect(byHome("plan")).toEqual(["Plan & bills"]);
    expect(byHome("settings")).toEqual(["My account", "Preferences", "Printing on this device", "Phone alerts", "Settings"]);
    // P2: Reports & customers primary tabs are Reports/Customers only;
    // Advanced reports is secondary inside Reports, never a tab.
    expect(homeChildren(() => true, () => true, undefined, "reports").map((i) => i.label))
      .toEqual(["Reports", "Customers"]);
    expect(searchNav(attemptNav(() => true), "advanced reports").map((i) => i.label)).toContain("Advanced reports");
    expect(searchNav(searchableNav(() => true), "preferences").map((i) => i.label)).toContain("Preferences");
    expect(searchNav(searchableNav(() => true), "my account").map((i) => i.label)).toContain("My account");
    expect(NAV.every((i) => i.home)).toBe(true);
  });

  it("keeps homes within each job's permissions (role-aware subsets)", () => {
    expect(labels(MANAGER)).toEqual(["Today", "Orders", "Menu", "Shop", "Reports & customers", "Team", "Settings"]);
    expect(labels(WAITER)).toEqual(["Today", "Orders", "Menu", "Shop", "Settings"]);
    expect(labels(KITCHEN)).toEqual(["Today", "Orders", "Shop", "Settings"]);
    expect(labels(CASHIER)).toEqual(["Today", "Orders", "Menu", "Shop", "Reports & customers", "Settings"]);
    expect(labels([])).toEqual(["Today", "Settings"]);
    // Landing follows the job: waiter Menu opens Foods, kitchen Orders
    // opens Orders (orders.view), shop for branch staff opens Branches.
    const waiter = visibleNav(canFor(WAITER));
    expect(waiter.find((i) => i.label === "Menu")?.to).toBe("/app/menu/products");
    expect(waiter.find((i) => i.label === "Shop")?.to).toBe("/app/store?tab=branches");
    const kitchenOnly = visibleNav(canFor(["kitchen.view"]));
    expect(kitchenOnly.map((i) => i.label)).toEqual(["Today", "Orders", "Settings"]);
    expect(kitchenOnly.find((i) => i.label === "Orders")?.to).toBe("/app/kitchen");
    // In-home children stay permission-true.
    // P1 tabs: New order is a shell action, never an Orders tab.
    expect(homeChildren(canFor(WAITER), canFor(WAITER), undefined, "orders").map((i) => i.label))
      .toEqual(["Orders", "Delivery", "Tables"]);
    expect(homeChildren(canFor(KITCHEN), canFor(KITCHEN), undefined, "orders").map((i) => i.label))
      .toEqual(["Orders", "Kitchen", "Delivery"]);
  });

  it("Shop subset: branches.manage-only lands Shop on Delivery settings", () => {
    // No store.view/store.manage/tables.manage: Delivery settings is
    // the only Shop child this job may open, so the Shop home must
    // land there (not Branches/overview it cannot open), and the
    // direct URL must pass the route guard.
    const branchManager = canFor(["branches.manage", "orders.view"]);
    const noTenant = canFor([]);
    expect(homeChildren(branchManager, noTenant, undefined, "shop").map((i) => i.label))
      .toEqual(["Delivery settings"]);
    const items = visibleNav(branchManager, noTenant);
    expect(items.find((i) => i.label === "Shop")?.to).toBe("/app/store?tab=delivery");
    expect(requirementMet(branchManager, noTenant, routeRequirement("/app/store", "?tab=delivery"))).toBe(true);
    expect(requirementMet(branchManager, noTenant, routeRequirement("/app/store", "?tab=branches"))).toBe(false);
  });

  it("uses the bottom bar for daily work and flat homes in More", () => {
    expect(mobileBarTabs(() => true).map((item) => item.label)).toEqual(["Today", "Orders", "New order", "Menu"]);
    expect(mobileBarTabs(canFor(KITCHEN)).map((item) => item.label)).toEqual([
      "Today", "Orders", "Kitchen", "Delivery",
    ]);
    const more = mobileMoreNav(() => true);
    expect(more.map((item) => item.label)).toEqual([
      "Shop", "Reports & customers", "Team", "Plan & bills", "Settings",
    ]);
    for (const role of [MANAGER, CASHIER, WAITER, KITCHEN, []])
      expect(mobileMoreNav(canFor(role)).map((item) => item.label)).not.toContain("Plan & bills");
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
    // Branch-only job: Shop home present via Branches, landing there;
    // whole-business children and Plan & bills absent.
    expect(names).toContain("Shop");
    expect(items.find((i) => i.label === "Shop")?.to).toBe("/app/store?tab=branches");
    expect(names).not.toContain("Plan & bills");
    const shopChildren = homeChildren(branchCan, noTenant, undefined, "shop").map((i) => i.label);
    expect(shopChildren).toContain("Branches");
    expect(shopChildren).not.toContain("Shop overview");
    expect(shopChildren).not.toContain("Business account");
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
    // Prices easy (2027-01-02): catalog.view reaches Prices
    // view-only (cashier); kitchen without catalog permission is
    // refused by the guard, waiter gets the page's plain state.
    expect(meetsRequirement(canFor(CASHIER), routeRequirement("/app/menu/branch-prices") ?? undefined)).toBe(true);
    expect(meetsRequirement(canFor(KITCHEN), routeRequirement("/app/menu/branch-prices") ?? undefined)).toBe(false);
  });

  it("searches plain words without duplicating configuration destinations", () => {
    const owner = searchableNav(() => true);
    expect(searchNav(owner, "tax").map((item) => item.label)).toEqual(["Tax & charges"]);
    expect(searchNav(owner, "riders").map((item) => item.label)).toEqual(["Delivery"]);
    expect(searchNav(owner, "qr").map((item) => item.label)).toEqual(["Tables & QR codes"]);
    expect(searchNav(owner, "staff").map((item) => item.label)).toContain("Team");
    // Phase 0 vocabulary: owner words on screen, old words still find it.
    expect(searchNav(owner, "extra choices").map((item) => item.label)).toContain("Extra choices");
    expect(searchNav(owner, "add-ons").map((item) => item.label)).toContain("Extra choices");
    // Building area removed from normal UI (2027-01-02): no destination, no search hit.
    expect(searchNav(owner, "building area").map((item) => item.label)).not.toContain("Building area");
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
  it("builds clear breadcrumbs and lights the home for a shop tab", () => {
    expect(breadcrumbFor("/app")).toBeNull();
    expect(breadcrumbFor("/app/orders")).toBeNull(); // home repeats the title
    expect(breadcrumbFor("/app/kitchen")?.group).toBe("Orders");
    expect(breadcrumbFor("/app/customers")?.group).toBe("Reports & customers");
    expect(breadcrumbFor("/app/store/branches/x/hours")).toMatchObject({
      group: "Shop",
      parent: { to: "/app/store?tab=branches", label: "Branches" },
      current: "Branch",
    });
    const owner = visibleNav(() => true);
    const byLabel = (label: string) => owner.find((item) => item.label === label)!;
    for (const tab of ["details", "look", "domain", "online", "policies", "delivery", "tables-qr", "tax", "business", "branches"])
      expect(isNavItemActive(owner, byLabel("Shop"), "/app/store", `?tab=${tab}`), tab).toBe(true);
    expect(isNavItemActive(owner, byLabel("Shop"), "/app/store/branches/x/hours")).toBe(true);
    expect(isNavItemActive(owner, byLabel("Orders"), "/app/kitchen")).toBe(true);
    expect(isNavItemActive(owner, byLabel("Orders"), "/app/notifications")).toBe(true);
    expect(isNavItemActive(owner, byLabel("Today"), "/app/orders")).toBe(false);
    expect(homeForPath("/app/menu/products/abc")).toBe("menu");
    expect(homeForPath("/app/customers/abc")).toBe("reports");
    expect(homeForPath("/app/settings", "?section=printing")).toBe("settings");
    expect(homeForPath("/app/unknown")).toBeNull();
  });

  it("home icons are distinct", () => {
    const icons = visibleNav(() => true).map((i) => i.icon);
    expect(new Set(icons).size).toBe(icons.length);
  });
});

describe("P1 Menu/Orders tabs and actions", () => {
  it("Menu tabs are Foods/Extra choices/Deals/Prices (single menu, no Menu tab); Import is the only beside-tab action, Preview stays search/deep-link", () => {
    expect(homeChildren(() => true, () => true, undefined, "menu").map((i) => i.label))
      .toEqual(["Foods", "Extra choices", "Deals", "Prices"]);
    expect(homeActions(() => true, () => true, undefined, "menu").map((i) => i.label))
      .toEqual(["Import & export"]);
    expect(homeActions(() => true, () => true, undefined, "orders")).toEqual([]);
    expect(searchableNav(() => true).map((i) => i.label)).toContain("Preview");
  });
  it("Orders tabs are Orders/Kitchen/Delivery/Tables, contextual by plan and role", () => {
    expect(homeChildren(() => true, () => true, undefined, "orders").map((i) => i.label))
      .toEqual(["Orders", "Kitchen", "Delivery", "Tables"]);
    const basic = {
      entitlementsKnown: true,
      hasEntitlement: (k: string) => k === "ordering.delivery",
      kitchenBoardState: "not_included",
      branchCount: 1,
      hasGrandfathered: () => false as boolean | undefined,
    };
    // Basic: no Kitchen board, no Tables, no Deals, no Prices (1 branch).
    expect(homeChildren(() => true, () => true, basic, "orders").map((i) => i.label))
      .toEqual(["Orders", "Delivery"]);
    expect(homeChildren(() => true, () => true, basic, "menu").map((i) => i.label))
      .toEqual(["Foods"]);
    // Attempt by name still finds Deals/Kitchen and lands on the explain page.
    expect(searchNav(attemptNav(() => true), "deals").map((i) => i.label)).toContain("Deals");
    expect(searchNav(attemptNav(() => true), "kitchen").map((i) => i.label)).toContain("Kitchen");
    // Legacy words still search to the renamed tabs.
    expect(searchNav(searchableNav(() => true), "menu builder").map((i) => i.label)).toContain("Menu");
    expect(searchNav(searchableNav(() => true), "branch prices").map((i) => i.label)).toContain("Prices");
    expect(searchNav(searchableNav(() => true), "tables now").map((i) => i.label)).toContain("Tables");
  });
  it("Prices appears only with a real branch choice and menu permission", () => {
    const two = { branchCount: 2 };
    expect(homeChildren(() => true, () => true, two, "menu").map((i) => i.label)).toContain("Prices");
    expect(homeChildren(() => true, () => true, { branchCount: 1 }, "menu").map((i) => i.label)).not.toContain("Prices");
    expect(homeChildren(canFor(WAITER), canFor(WAITER), two, "menu").map((i) => i.label)).toEqual(["Foods"]);
    expect(homeActions(canFor(WAITER), canFor(WAITER), two, "menu")).toEqual([]);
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
    const labels = childNav(() => true, () => true, basicCtx).map((i) => i.label);
    expect(labels).not.toContain("Look & colours");
    expect(labels).not.toContain("Own web address");
    expect(labels).not.toContain("Prices");
    expect(labels).toContain("Deals");
    expect(labels).toContain("Delivery");
    expect(labels).toContain("Menu");
    // Homes themselves stay: each still has an included child.
    expect(visibleNav(() => true, () => true, basicCtx).map((i) => i.label)).toHaveLength(8);
  });
  it("attempt-by-name search still finds not-included; ordinary search does not list them", () => {
    expect(searchNav(attemptNav(() => true), "colours").map((i) => i.label)).toContain("Look & colours");
    expect(searchableWithCtx(() => true, () => true, basicCtx).map((i) => i.label)).not.toContain("Look & colours");
  });
  it("unknown verdict and grandfathered data keep the home", () => {
    const unknown = searchableWithCtx(() => true, () => true, { branchCount: null }).map((i) => i.label);
    expect(unknown).toContain("Look & colours");
    expect(unknown).toContain("Prices");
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
    const labels = childNav(() => true, () => true, ctx).map((i) => i.label);
    expect(labels).not.toContain("Delivery settings");
    expect(labels).not.toContain("Tables & QR codes");
    expect(labels).toContain("Preview");
    const noMenu = childNav(() => true, () => true, { ...basicCtx, hasEntitlement: () => false }).map((i) => i.label);
    expect(noMenu).not.toContain("Preview");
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
      expect(childNav(() => true, () => true, ctx).map((i) => i.label), String(state)).toContain("Kitchen");
      expect(barWithCtx(canFor(KITCHEN), canFor(KITCHEN), ctx).map((i) => i.label), String(state)).toContain("Kitchen");
    }
    const gated = { ...basicCtx, kitchenBoardState: "not_included" };
    expect(childNav(() => true, () => true, gated).map((i) => i.label)).not.toContain("Kitchen");
    // Orders home itself stays (Orders child included).
    expect(barWithCtx(canFor(KITCHEN), canFor(KITCHEN), gated).map((i) => i.label)).not.toContain("Kitchen");
    expect(mobileMoreNav(() => true, () => true, gated).map((i) => i.label)).not.toContain("Kitchen");
    expect(searchableWithCtx(() => true, () => true, gated).map((i) => i.label)).not.toContain("Kitchen");
    // Attempt by name still finds it (landing page explains + upgrade).
    expect(searchNav(attemptNav(() => true), "kitchen").map((i) => i.label)).toContain("Kitchen");
    // No permission hides absolutely, verdict or not.
    expect(childNav(canFor(CASHIER), canFor(CASHIER), { ...basicCtx, kitchenBoardState: "included" }).map((i) => i.label)).not.toContain("Kitchen");
    expect(searchNav(attemptNav(canFor(CASHIER)), "kitchen").map((i) => i.label)).not.toContain("Kitchen");
    // Generic entitlement absence must NOT hide Kitchen (legacy/paused safety):
    // basicCtx has no kitchen.display, yet with no verdict it stays.
    expect(childNav(() => true, () => true, basicCtx).map((i) => i.label)).toContain("Kitchen");
  });
  it("mobile bar refills from included jobs when delivery/tables not included", () => {
    const ctx = { ...basicCtx, hasEntitlement: () => false };
    const labels = barWithCtx(() => true, () => true, ctx).map((i) => i.label);
    expect(labels).not.toContain("Delivery");
    expect(labels.length).toBeGreaterThan(0);
  });
});

describe("role x subscription contextual absence (owner 2027-01-01 matrix)", () => {
  // Basic (J-01): deals + phone alerts included, NO Kitchen board,
  // no advanced reports, 1 branch. Premium: everything, 3 branches.
  // No-plan: entitlements unknown to nav (data stays viewable);
  // write/New-order absence is the plan gate's job (gate.test).
  const basic = {
    entitlementsKnown: true,
    hasEntitlement: (k: string) =>
      ["store.digital_menu", "catalog.deals", "notifications.push_alerts", "ordering.delivery", "ordering.dine_in"].includes(k),
    flagsKnown: true,
    isFlagOn: (k: string) => k === "notifications.push_delivery",
    kitchenBoardState: "not_included",
    branchCount: 1,
    hasGrandfathered: () => false as boolean | undefined,
  };
  const premium = {
    entitlementsKnown: true,
    hasEntitlement: () => true,
    flagsKnown: true,
    isFlagOn: () => true,
    kitchenBoardState: "included",
    branchCount: 3,
    hasGrandfathered: () => false as boolean | undefined,
  };
  const menuTabs = (perms: string[] | null, ctx: object, tenant?: string[]) =>
    homeChildren(
      perms ? canFor(perms) : () => true,
      tenant ? canFor(tenant) : perms ? canFor(perms) : () => true,
      ctx,
      "menu",
    ).map((i) => i.label);

  it("owner Basic: Foods/Extra/Deals, no Prices (1 branch), no Kitchen/Advanced, Phone alerts present", () => {
    expect(menuTabs(null, basic)).toEqual(["Foods", "Extra choices", "Deals"]);
    const all = childNav(() => true, () => true, basic).map((i) => i.label);
    expect(all).not.toContain("Kitchen");
    expect(all).not.toContain("Advanced reports");
    expect(all).toContain("Phone alerts");
    // Born-dark push flag off hides Phone alerts even though Basic includes it.
    const dark = childNav(() => true, () => true, { ...basic, isFlagOn: () => false }).map((i) => i.label);
    expect(dark).not.toContain("Phone alerts");
  });
  it("owner Premium multi-branch: Prices + Kitchen + Advanced + Phone all present, still no Menu tab", () => {
    expect(menuTabs(null, premium)).toEqual(["Foods", "Extra choices", "Deals", "Prices"]);
    const all = childNav(() => true, () => true, premium).map((i) => i.label);
    for (const label of ["Kitchen", "Advanced reports", "Phone alerts"]) expect(all).toContain(label);
  });
  it("manager assigned 1 branch: no Prices tab; assigned 2+: Prices; never Extra/Deals/Import (tenant-only)", () => {
    // Branch-scoped manager: can() sees branch catalog.manage, canTenant does not.
    expect(menuTabs(MANAGER, { ...premium, branchCount: 1 }, [])).toEqual(["Foods"]);
    expect(menuTabs(MANAGER, { ...premium, branchCount: 2 }, [])).toEqual(["Foods", "Prices"]);
    expect(homeActions(canFor(MANAGER), canFor([]), premium, "menu")).toEqual([]);
  });
  it("cashier/waiter: Foods only in Menu, no Prices/Extra/Deals/Import at any plan", () => {
    for (const role of [CASHIER, WAITER]) {
      expect(menuTabs(role, premium)).toEqual(["Foods"]);
      expect(menuTabs(role, basic)).toEqual(["Foods"]);
      expect(homeActions(canFor(role), canFor(role), premium, "menu")).toEqual([]);
    }
  });
  it("kitchen role: no Menu home foods tab (no catalog permission), Kitchen only when plan includes it", () => {
    expect(menuTabs(KITCHEN, premium)).toEqual([]);
    expect(homeChildren(canFor(KITCHEN), canFor(KITCHEN), premium, "orders").map((i) => i.label)).toContain("Kitchen");
    expect(homeChildren(canFor(KITCHEN), canFor(KITCHEN), basic, "orders").map((i) => i.label)).not.toContain("Kitchen");
  });
  it("no-plan/unknown verdicts never false-hide nav (writes pause instead)", () => {
    expect(menuTabs(null, { branchCount: 3 })).toEqual(["Foods", "Extra choices", "Deals", "Prices"]);
    expect(childNav(() => true, () => true, {}).map((i) => i.label)).toContain("Kitchen");
  });
});
