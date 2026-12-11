import { describe, expect, it } from "vitest";
import { meetsRequirement, mobileMenuNav, mobileNav, routeRequirement, visibleNav } from "./nav";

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
    expect(visibleNav(() => true)).toHaveLength(16);
  });

  it("manager runs menu, orders, tables, team — not shop settings or plan", () => {
    expect(labels(MANAGER)).toEqual([
      "Home", "Orders", "New order", "Tables", "Menu items", "Menu builder",
      "Customers", "Reports", "Your team", "Settings",
    ]);
  });

  it("waiter sees only orders and tables work", () => {
    expect(labels(WAITER)).toEqual(["Home", "Orders", "New order", "Tables", "Settings"]);
  });

  it("kitchen sees only kitchen and orders", () => {
    expect(labels(KITCHEN)).toEqual(["Home", "Orders", "Kitchen", "Settings"]);
  });

  it("cashier rings up counter sales: new order, orders, customers, reports — no menu, tables or team", () => {
    expect(labels(CASHIER)).toEqual([
      "Home", "Orders", "New order", "Customers", "Reports", "Settings",
    ]);
  });

  it("a person with no job yet sees only Home and Settings", () => {
    expect(labels([])).toEqual(["Home", "Settings"]);
  });

  it("mobile quick menu stays within what the role may open", () => {
    expect(mobileNav(canFor(WAITER)).map((i) => i.label)).toEqual([
      "Home", "Orders", "New order", "Tables", "Settings",
    ]);
    expect(mobileNav(canFor(KITCHEN)).map((i) => i.label)).toEqual([
      "Home", "Orders", "Kitchen", "Settings",
    ]);
  });
});

describe("route guards", () => {
  it("waiter direct URLs to unassigned screens are refused", () => {
    const can = canFor(WAITER);
    for (const path of [
      "/app/reports", "/app/customers", "/app/menu/builder", "/app/menu/products",
      "/app/store", "/app/store/branches/abc", "/app/store/domains",
      "/app/team", "/app/subscription", "/app/kitchen",
    ]) {
      const req = routeRequirement(path);
      expect(req, path).not.toBeNull();
      expect(meetsRequirement(can, req ?? undefined), path).toBe(false);
    }
    for (const path of ["/app", "/app/orders", "/app/orders/new", "/app/tables", "/app/tables/sessions/x", "/app/settings"]) {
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

  it("manager opens team and menu by URL, not shop settings or plan", () => {
    const can = canFor(MANAGER);
    expect(meetsRequirement(can, routeRequirement("/app/team") ?? undefined)).toBe(true);
    expect(meetsRequirement(can, routeRequirement("/app/menu/import") ?? undefined)).toBe(true);
    expect(meetsRequirement(can, routeRequirement("/app/store") ?? undefined)).toBe(false);
    expect(meetsRequirement(can, routeRequirement("/app/subscription") ?? undefined)).toBe(false);
  });
});


describe("mobile header menu (G1 — Plan & bills reachable on a phone)", () => {
  it("owner: bottom bar stays five daily items, menu carries Plan & bills and the rest", () => {
    const quick = mobileNav(() => true).map((i) => i.label);
    expect(quick).toHaveLength(5);
    const menu = mobileMenuNav(() => true).map((i) => i.label);
    expect(menu).toContain("Plan & bills");
    expect(menu).toContain("My shop");
    expect(menu).toContain("Your team");
    // No destination is in both, and together they cover the whole nav.
    expect(menu.filter((l) => quick.includes(l))).toEqual([]);
    expect([...quick, ...menu].sort()).toEqual(visibleNav(() => true).map((i) => i.label).sort());
  });

  it("subscription.view alone is enough to reach Plan & bills on mobile", () => {
    const can = canFor(["subscription.view"]);
    expect(mobileMenuNav(can).map((i) => i.label)).toContain("Plan & bills");
  });

  it("staff without subscription.view never see Plan & bills anywhere on mobile", () => {
    for (const perms of [MANAGER, CASHIER, WAITER, KITCHEN, []]) {
      const labels = [...mobileNav(canFor(perms)), ...mobileMenuNav(canFor(perms))].map((i) => i.label);
      expect(labels).not.toContain("Plan & bills");
    }
  });
});
