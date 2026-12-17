import { describe, expect, it } from "vitest";
import { branchSelectorRelevant, breadcrumbFor, isNavItemActive, meetsRequirement, mobileBarTabs, mobileMoreNav, mobileMorePinned, mobileMoreRest, requirementMet, routeRequirement, searchNav, searchableNav, visibleNav } from "./nav";

/**
 * Permission fixtures are the backend role templates verbatim
 * (Dastarkhwan.Web ServiceComposition, overhaul 2026-12-10). Owner passes
 * everything via isOwner in usePermissions().can(), modelled here as can=()=>true.
 */
const MANAGER = [
  "products.view", "products.manage",
  "orders.view", "orders.create", "orders.update", "orders.discount",
  "payments.confirm", "tables.view", "tables.manage", "discounts.approve",
  "store.view", "catalog.view", "catalog.manage",
  "tenants.members.read", "tenants.settings.read",
  "access.roles.read", "access.assignments.read", "access.assignments.manage",
];
const CASHIER = [
  "orders.create", "orders.view", "store.view", "catalog.view",
  "products.view", "billing.view", "payments.confirm",
];
const WAITER = [
  "orders.view", "orders.create", "orders.update", "tables.view", "products.view",
  "store.view", "catalog.view", "payments.confirm",
];
const KITCHEN = ["kitchen.view", "kitchen.update", "orders.view", "products.view", "store.view"];

const canFor = (perms: string[]) => (p: string) => perms.includes(p);
const labels = (perms: string[]) => visibleNav(canFor(perms)).map((i) => i.label);

describe("permission-true nav", () => {
  it("owner sees everything", () => {
    expect(visibleNav(() => true)).toHaveLength(23); // B2: 7 store routes -> Shop workspace tabs
  });

  it("manager runs menu, orders, tables, team — not shop settings or plan", () => {
    expect(labels(MANAGER)).toEqual([
      "Home", "Alerts", "Orders", "New order", "Delivery", "Tables", "Menu builder", "All foods", "Preview", "Add-on groups", "Deals", "Branch prices", "Import / Export",
      "Branches", "Tables & QR", "Customers", "Reports", "Manage employees", "Settings", "Guide",
    ]);
  });

  it("waiter sees only orders and tables work", () => {
    expect(labels(WAITER)).toEqual(["Home", "Alerts", "Orders", "New order", "Delivery", "Tables", "All foods", "Branches", "Settings", "Guide"]);
  });

  it("kitchen sees only kitchen and orders", () => {
    expect(labels(KITCHEN)).toEqual(["Home", "Alerts", "Orders", "Kitchen", "Delivery", "Branches", "Settings", "Guide"]);
  });

  it("cashier rings up counter sales: new order, orders, customers, reports — no menu, tables or team", () => {
    expect(labels(CASHIER)).toEqual([
      "Home", "Alerts", "Orders", "New order", "Delivery", "All foods", "Branches", "Customers", "Reports", "Settings", "Guide",
    ]);
  });

  it("a person with no job yet sees only Home, Settings and Guide", () => {
    expect(labels([])).toEqual(["Home", "Settings", "Guide"]);
  });

  it("mobile bottom bar stays within what the role may open", () => {
    expect(mobileBarTabs(canFor(WAITER)).map((i) => i.label)).toEqual([
      "Home", "Orders", "New order", "Menu",
    ]);
    expect(mobileBarTabs(canFor(KITCHEN)).map((i) => i.label)).toEqual([
      "Home", "Orders", "Kitchen", "Delivery",
    ]);
  });
});

describe("route guards", () => {
  it("waiter direct URLs to unassigned screens are refused", () => {
    const can = canFor(WAITER);
    for (const path of [
      "/app/reports", "/app/customers", "/app/menu/builder", "/app/menu/addons", "/app/menu/deals", "/app/menu/branch-prices", "/app/menu/preview", "/app/menu/import",
      "/app/store", "/app/store/domains",
      "/app/team", "/app/subscription", "/app/kitchen",
    ]) {
      const req = routeRequirement(path);
      expect(req, path).not.toBeNull();
      expect(meetsRequirement(can, req ?? undefined), path).toBe(false);
    }
    for (const path of ["/app", "/app/orders", "/app/orders/new", "/app/tables", "/app/tables/sessions/x", "/app/delivery", "/app/settings", "/app/menu/products", "/app/store/branches", "/app/store/branches/abc/people"]) {
      expect(meetsRequirement(can, routeRequirement(path) ?? undefined), path).toBe(true);
    }
  });

  it("kitchen cannot open new-order or tables by URL", () => {
    const can = canFor(KITCHEN);
    expect(meetsRequirement(can, routeRequirement("/app/orders/new") ?? undefined)).toBe(false);
    expect(meetsRequirement(can, routeRequirement("/app/tables") ?? undefined)).toBe(false);
    expect(meetsRequirement(can, routeRequirement("/app/kitchen") ?? undefined)).toBe(true);
    // Order detail under /app/orders stays open (orders.view), new does not.
    expect(meetsRequirement(can, routeRequirement("/app/orders/some-id") ?? undefined)).toBe(true);
  });

  it("delivery opens with orders.view OR store.manage, and for nobody else", () => {
    const req = routeRequirement("/app/delivery");
    expect(meetsRequirement(canFor(["orders.view"]), req ?? undefined)).toBe(true);
    expect(meetsRequirement(canFor(["store.manage"]), req ?? undefined)).toBe(true);
    expect(meetsRequirement(canFor(["kitchen.view"]), req ?? undefined)).toBe(false);
    expect(meetsRequirement(canFor([]), req ?? undefined)).toBe(false);
    expect(labels(["store.manage"])).toContain("Delivery");
    expect(labels([])).not.toContain("Delivery");
  });

  it("manager reaches Tables & QR setup (tables.manage) but not other shop settings", () => {
    const can = canFor(MANAGER);
    expect(labels(MANAGER)).toContain("Tables & QR");
    expect(meetsRequirement(can, routeRequirement("/app/store/tables-qr") ?? undefined)).toBe(true);
    expect(meetsRequirement(can, routeRequirement("/app/store/details") ?? undefined)).toBe(false);
    expect(meetsRequirement(can, routeRequirement("/app/store/orders-payments") ?? undefined)).toBe(false);
  });

  it("manager opens team and menu by URL, not shop settings or plan", () => {
    const can = canFor(MANAGER);
    expect(meetsRequirement(can, routeRequirement("/app/team") ?? undefined)).toBe(true);
    expect(meetsRequirement(can, routeRequirement("/app/menu/import") ?? undefined)).toBe(true);
    for (const path of ["/app/menu/addons", "/app/menu/deals", "/app/menu/branch-prices", "/app/menu/preview"])
      expect(meetsRequirement(can, routeRequirement(path) ?? undefined), path).toBe(true);
    // Bare /app/store lands a tables manager on their Tables & QR tab.
    expect(meetsRequirement(can, routeRequirement("/app/store") ?? undefined)).toBe(true);
    expect(meetsRequirement(can, routeRequirement("/app/store", "?tab=overview") ?? undefined)).toBe(false);
    expect(meetsRequirement(can, routeRequirement("/app/subscription") ?? undefined)).toBe(false);
  });
});


describe("mobile More sheet (G1 — Plan & bills reachable on a phone)", () => {
  it("owner: bottom bar is Home/Orders/New order/Menu, More carries Plan & bills and the rest", () => {
    const bar = mobileBarTabs(() => true);
    expect(bar.map((i) => i.label)).toEqual(["Home", "Orders", "New order", "Menu"]);
    const more = mobileMoreNav(() => true);
    const menu = more.map((i) => i.label);
    expect(menu).toContain("Plan & bills");
    expect(menu).toContain("Shop");
    expect(menu).toContain("Preview");
    expect(menu).not.toContain("Online shop"); // tab inside Shop
    expect(menu).not.toContain("Shop look & colours"); // tab inside Shop
    expect(menu).not.toContain("Own web address"); // tab inside Shop
    expect(menu).toContain("Alerts");
    expect(menu).toContain("Manage employees");
    // No destination is in both, and together they cover the whole nav
    // (bar tabs clone nav items, two with short bar labels).
    const barTos = bar.map((i) => i.to);
    expect(more.filter((i) => barTos.includes(i.to))).toEqual([]);
    expect([...barTos, ...more.map((i) => i.to)].sort()).toEqual(
      visibleNav(() => true).map((i) => i.to).sort(),
    );
  });

  it("subscription.view alone is enough to reach Plan & bills on mobile", () => {
    const can = canFor(["subscription.view"]);
    expect(mobileMoreNav(can).map((i) => i.label)).toContain("Plan & bills");
  });

  it("staff without subscription.view never see Plan & bills anywhere on mobile", () => {
    for (const perms of [MANAGER, CASHIER, WAITER, KITCHEN, []]) {
      const labels = [...mobileBarTabs(canFor(perms)), ...mobileMoreNav(canFor(perms))].map((i) => i.label);
      expect(labels).not.toContain("Plan & bills");
    }
  });
});

describe("redesign IA groups and new nav entries", () => {
  it("owner groups run Overview / Operations / Menu / Store / Customers / Business / Team / Settings in order", () => {
    const groups = visibleNav(() => true).map((i) => i.group);
    expect([...new Set(groups)]).toEqual([
      "Overview", "Operations", "Menu", "Store", "Customers", "Business", "Team", "Settings",
    ]);
  });

  it("Alerts needs orders.view; Shop look and Own web address need whole-business store.manage", () => {
    expect(labels(["orders.view"])).toContain("Alerts");
    expect(labels([])).not.toContain("Alerts");
    // B2: look/domain/online are tabs inside the one Shop entry.
    expect(labels(["store.manage"])).toContain("Shop");
    expect(labels(["store.manage"])).not.toContain("Online shop");
    // Nav gate and route guard agree for the new entries.
    for (const path of ["/app/store/storefront", "/app/store/domains"]) {
      expect(meetsRequirement(canFor(["store.manage"]), routeRequirement(path) ?? undefined)).toBe(true);
      expect(meetsRequirement(canFor(["store.view"]), routeRequirement(path) ?? undefined)).toBe(false);
    }
    expect(meetsRequirement(canFor(["orders.view"]), routeRequirement("/app/notifications") ?? undefined)).toBe(true);
    expect(meetsRequirement(canFor([]), routeRequirement("/app/notifications") ?? undefined)).toBe(false);
  });
});

describe("branch-only access (2026-12-12)", () => {
  // Branch manager: effective set comes from the branch; whole-business set
  // is empty. Even branch-held store.manage/catalog.manage/subscription.view
  // must not open shop settings, menu building or plan & bills.
  const branchEffective = canFor([
    "store.view", "store.manage", "catalog.view", "catalog.manage", "subscription.view",
    "orders.view", "orders.create", "orders.update", "tables.view", "tables.manage",
    "kitchen.view", "access.assignments.read", "access.assignments.manage",
    "tenants.members.read",
  ]);
  const noTenant = canFor([]);
  it("sees branch work, branches and team — not shop settings or plan", () => {
    const labels = visibleNav(branchEffective, noTenant).map((i) => i.label);
    expect(labels).toContain("Branches");
    expect(labels).toContain("Manage employees");
    expect(labels).toContain("All foods");
    expect(labels).not.toContain("Shop");
    expect(labels).not.toContain("Menu builder");
    expect(labels).not.toContain("Add-on groups");
    expect(labels).not.toContain("Deals");
    expect(labels).not.toContain("Branch prices");
    expect(labels).not.toContain("Import / Export");
    expect(labels).not.toContain("Plan & bills");
    expect(labels).toContain("Tables & QR"); // tables.manage tab stays reachable
    expect(labels).toContain("Alerts");
    // R-03: branch tenants.members.read opens branch Reports, never the
    // whole-business Customers book.
    expect(labels).toContain("Reports");
    expect(labels).not.toContain("Customers");
  });
  it("direct URLs follow the same rule", () => {
    expect(requirementMet(branchEffective, noTenant, routeRequirement("/app/store/branches/x/people"))).toBe(true);
    expect(requirementMet(branchEffective, noTenant, routeRequirement("/app/team"))).toBe(true);
    expect(requirementMet(branchEffective, noTenant, routeRequirement("/app/store/details"))).toBe(false);
    expect(requirementMet(branchEffective, noTenant, routeRequirement("/app/subscription"))).toBe(false);
    expect(requirementMet(branchEffective, noTenant, routeRequirement("/app/menu/builder"))).toBe(false);
    for (const path of ["/app/menu/addons", "/app/menu/deals", "/app/menu/branch-prices", "/app/menu/preview", "/app/menu/import"])
      expect(requirementMet(branchEffective, noTenant, routeRequirement(path)), path).toBe(false);
    expect(requirementMet(branchEffective, noTenant, routeRequirement("/app/customers"))).toBe(false);
    expect(requirementMet(branchEffective, noTenant, routeRequirement("/app/customers/abc"))).toBe(false);
    expect(requirementMet(branchEffective, noTenant, routeRequirement("/app/reports"))).toBe(true);
  });
});


describe("management shell program", () => {
  it("Preview is a first-class Menu nav entry with the route gate", () => {
    const preview = visibleNav(() => true).find((i) => i.to === "/app/menu/preview");
    expect(preview?.label).toBe("Preview");
    expect(preview?.group).toBe("Menu");
    expect(labels(WAITER)).not.toContain("Preview");
    expect(mobileMoreNav(() => true).map((i) => i.label)).toContain("Preview");
  });

  it("Plan & bills is pinned first in More for subscription.view, absent otherwise", () => {
    expect(mobileMorePinned(() => true).map((i) => i.label)).toEqual(["Plan & bills"]);
    expect(mobileMoreRest(() => true).map((i) => i.label)).not.toContain("Plan & bills");
    expect(mobileMorePinned(canFor(["subscription.view"])).map((i) => i.label)).toEqual(["Plan & bills"]);
    for (const perms of [MANAGER, CASHIER, WAITER, KITCHEN, []])
      expect(mobileMorePinned(canFor(perms))).toEqual([]);
  });

  it("nav search finds plain synonyms and never leaks unassigned screens", () => {
    const owner = visibleNav(() => true);
    expect(searchNav(searchableNav(() => true), "tax").map((i) => i.label)).toEqual(["Orders & payments"]);
    expect(searchNav(owner, "riders").map((i) => i.label)).toEqual(["Delivery"]);
    expect(searchNav(searchableNav(() => true), "colours").map((i) => i.label)).toContain("Look & colours");
    expect(searchNav(owner, "staff").map((i) => i.label)).toContain("Manage employees");
    expect(searchNav(owner, "bills").map((i) => i.label)).toContain("Plan & bills");
    // Waiter: tax/plan screens are not assigned — search must not surface them.
    const waiter = visibleNav(canFor(WAITER));
    expect(searchNav(waiter, "tax")).toEqual([]);
    expect(searchNav(waiter, "bills")).toEqual([]);
    expect(searchNav(waiter, "")).toEqual(waiter);
  });

  it("breadcrumb: group only top-level, parent link on detail, receipt nests", () => {
    expect(breadcrumbFor("/app/orders")).toEqual({ group: "Operations", ancestors: [], parent: null, current: null });
    expect(breadcrumbFor("/app")).toEqual({ group: "Overview", ancestors: [], parent: null, current: null });
    expect(breadcrumbFor("/app/orders/abc")).toEqual({
      group: "Operations",
      ancestors: [{ to: "/app/orders", label: "Orders" }],
      parent: { to: "/app/orders", label: "Orders" },
      current: "Order",
    });
    // Receipt nests under its own order, not just the orders list.
    expect(breadcrumbFor("/app/orders/abc/receipt")).toEqual({
      group: "Operations",
      ancestors: [
        { to: "/app/orders", label: "Orders" },
        { to: "/app/orders/abc", label: "Order" },
      ],
      parent: { to: "/app/orders/abc", label: "Order" },
      current: "Receipt",
    });
    expect(breadcrumbFor("/app/store/branches/x/hours")).toEqual({
      group: "Store",
      ancestors: [{ to: "/app/store/branches", label: "Branches" }],
      parent: { to: "/app/store/branches", label: "Branches" },
      current: "Branch",
    });
    expect(breadcrumbFor("/app/menu/preview")?.group).toBe("Menu");
    expect(breadcrumbFor("/app/subscription")?.group).toBe("Business");
    expect(breadcrumbFor("/app/unknown-thing")).toBeNull();
  });

  it("breadcrumb: group never duplicates the H1 (Customers/Settings, F-6)", () => {
    // Group == page title: no breadcrumb at all on the top-level screen.
    expect(breadcrumbFor("/app/customers")).toBeNull();
    expect(breadcrumbFor("/app/settings")).toBeNull();
    // Detail keeps the parent link without repeating it as the group.
    expect(breadcrumbFor("/app/customers/abc")).toEqual({
      group: null,
      ancestors: [{ to: "/app/customers", label: "Customers" }],
      parent: { to: "/app/customers", label: "Customers" },
      current: "Customer",
    });
    // Guide sits in the Settings group but its title differs: group stays.
    expect(breadcrumbFor("/app/guide")?.group).toBe("Settings");
  });

  it("active item is longest match only (no Orders + New order double-light)", () => {
    const owner = visibleNav(() => true);
    const byLabel = (l: string) => owner.find((i) => i.label === l)!;
    expect(isNavItemActive(owner, byLabel("New order"), "/app/orders/new")).toBe(true);
    expect(isNavItemActive(owner, byLabel("Orders"), "/app/orders/new")).toBe(false);
    expect(isNavItemActive(owner, byLabel("Orders"), "/app/orders/abc")).toBe(true);
    // Shop workspace: Shop lights on its tabs, Tables & QR only on its tab.
    expect(isNavItemActive(owner, byLabel("Shop"), "/app/store", "?tab=details")).toBe(true);
    expect(isNavItemActive(owner, byLabel("Tables & QR"), "/app/store", "?tab=details")).toBe(false);
    expect(isNavItemActive(owner, byLabel("Tables & QR"), "/app/store", "?tab=tables-qr")).toBe(true);
    expect(isNavItemActive(owner, byLabel("Shop"), "/app/store", "?tab=tables-qr")).toBe(false);
    expect(isNavItemActive(owner, byLabel("Branches"), "/app/store/branches")).toBe(true);
    expect(isNavItemActive(owner, byLabel("Home"), "/app/orders")).toBe(false);
  });

  it("branch selector only where branch context changes the screen", () => {
    for (const p of ["/app", "/app/orders", "/app/orders/abc", "/app/kitchen", "/app/delivery", "/app/reports", "/app/menu/branch-prices"])
      expect(branchSelectorRelevant(p), p).toBe(true);
    for (const p of ["/app/menu/builder", "/app/store/details", "/app/subscription", "/app/settings", "/app/team", "/app/customers"])
      expect(branchSelectorRelevant(p), p).toBe(false);
  });
});
