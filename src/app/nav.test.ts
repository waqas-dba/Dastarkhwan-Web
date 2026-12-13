import { describe, expect, it } from "vitest";
import { meetsRequirement, mobileBarTabs, mobileMoreNav, requirementMet, routeRequirement, visibleNav } from "./nav";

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
    expect(visibleNav(() => true)).toHaveLength(21);
  });

  it("manager runs menu, orders, tables, team — not shop settings or plan", () => {
    expect(labels(MANAGER)).toEqual([
      "Home", "Orders", "New order", "Delivery", "Tables", "Menu builder", "All foods", "Import menu",
      "Customers", "Reports", "Branches", "Tables & QR", "Manage employees", "Settings", "Guide",
    ]);
  });

  it("waiter sees only orders and tables work", () => {
    expect(labels(WAITER)).toEqual(["Home", "Orders", "New order", "Delivery", "Tables", "All foods", "Branches", "Settings", "Guide"]);
  });

  it("kitchen sees only kitchen and orders", () => {
    expect(labels(KITCHEN)).toEqual(["Home", "Orders", "Kitchen", "Delivery", "Branches", "Settings", "Guide"]);
  });

  it("cashier rings up counter sales: new order, orders, customers, reports — no menu, tables or team", () => {
    expect(labels(CASHIER)).toEqual([
      "Home", "Orders", "New order", "Delivery", "All foods", "Customers", "Reports", "Branches", "Settings", "Guide",
    ]);
  });

  it("a person with no job yet sees only Home, Settings and Guide", () => {
    expect(labels([])).toEqual(["Home", "Settings", "Guide"]);
  });

  it("mobile bottom bar stays within what the role may open", () => {
    expect(mobileBarTabs(canFor(WAITER)).map((i) => i.label)).toEqual([
      "Home", "Orders", "Menu", "New order",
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
      "/app/reports", "/app/customers", "/app/menu/builder",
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
    expect(meetsRequirement(can, routeRequirement("/app/store") ?? undefined)).toBe(false);
    expect(meetsRequirement(can, routeRequirement("/app/subscription") ?? undefined)).toBe(false);
  });
});


describe("mobile More sheet (G1 — Plan & bills reachable on a phone)", () => {
  it("owner: bottom bar is four daily tabs, More carries Plan & bills and the rest", () => {
    const bar = mobileBarTabs(() => true);
    expect(bar.map((i) => i.label)).toEqual(["Home", "Orders", "Menu", "Team"]);
    const more = mobileMoreNav(() => true);
    const menu = more.map((i) => i.label);
    expect(menu).toContain("Plan & bills");
    expect(menu).toContain("Overview");
    expect(menu).toContain("Your online shop");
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
    expect(labels).not.toContain("Overview");
    expect(labels).not.toContain("Shop details");
    expect(labels).not.toContain("Menu builder");
    expect(labels).not.toContain("Plan & bills");
    expect(labels).not.toContain("Your online shop");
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
    expect(requirementMet(branchEffective, noTenant, routeRequirement("/app/customers"))).toBe(false);
    expect(requirementMet(branchEffective, noTenant, routeRequirement("/app/customers/abc"))).toBe(false);
    expect(requirementMet(branchEffective, noTenant, routeRequirement("/app/reports"))).toBe(true);
  });
});
