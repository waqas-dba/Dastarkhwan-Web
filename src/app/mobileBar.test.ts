import { describe, expect, it } from "vitest";
import { isMobileBarTabActive, mobileBarTabs, mobileMoreNav, visibleNav } from "./nav";

/**
 * Phone bottom bar: Today / Orders / New order (centre) / Menu, plus a labelled
 * More button in the shell. Permission fixtures mirror the backend role
 * templates (same sets as nav.test.ts); owner passes everything.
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
const tabs = (perms: string[], tenant?: string[]) =>
  mobileBarTabs(canFor(perms), tenant ? canFor(tenant) : canFor(perms));

describe("mobile bottom bar tabs", () => {
  it("owner gets Today / Orders / New order (centre, prominent) / Menu (builder)", () => {
    const bar = mobileBarTabs(() => true);
    expect(bar.map((i) => i.label)).toEqual(["Today", "Orders", "New order", "Menu"]);
    expect(bar.map((i) => i.to)).toEqual(["/app", "/app/orders", "/app/orders/new", "/app/menu/builder"]);
    expect(bar[2]?.prominent).toBe(true);
    expect(bar.filter((i) => i.prominent)).toHaveLength(1);
  });

  it("manager gets the same four, Menu opening the builder", () => {
    const bar = tabs(MANAGER);
    expect(bar.map((i) => i.label)).toEqual(["Today", "Orders", "New order", "Menu"]);
    expect(bar[3]?.to).toBe("/app/menu/builder");
  });

  it("kitchen staff get Kitchen in the prominent centre slot, then Delivery fills", () => {
    const bar = tabs(KITCHEN);
    expect(bar.map((i) => i.label)).toEqual(["Today", "Orders", "Kitchen", "Delivery board"]);
    expect(bar[2]?.prominent).toBe(true);
    expect(bar).toHaveLength(4);
  });

  it("floor staff without orders.create get Tables now in the centre slot", () => {
    const bar = tabs(["orders.view", "tables.view", "catalog.view"]);
    expect(bar.map((i) => i.label)).toEqual(["Today", "Orders", "Tables now", "Menu"]);
    expect(bar[2]?.prominent).toBe(true);
  });

  it("view-only menu opens the foods list, still labelled Menu", () => {
    for (const perms of [WAITER, CASHIER]) {
      const menu = tabs(perms).find((i) => i.label === "Menu");
      expect(menu?.to).toBe("/app/menu/products");
    }
    expect(tabs(WAITER).map((i) => i.label)).toEqual(["Today", "Orders", "New order", "Menu"]);
    expect(tabs(CASHIER).map((i) => i.label)).toEqual(["Today", "Orders", "New order", "Menu"]);
  });

  it("branch-only catalog.manage never opens the builder tab", () => {
    // Branch manager: effective set holds catalog.manage for the branch,
    // whole-business set is empty, so Menu must fall back to the foods list.
    const effective = [...MANAGER, "kitchen.view"];
    const bar = tabs(effective, []);
    expect(bar.map((i) => i.label)).toEqual(["Today", "Orders", "New order", "Menu"]);
    expect(bar[3]?.to).toBe("/app/menu/products");
  });

  it("a person with no job yet gets Today and Settings only", () => {
    expect(tabs([]).map((i) => i.label)).toEqual(["Today", "Settings"]);
  });

  it("never more than four tabs, never a duplicate destination", () => {
    for (const perms of [MANAGER, CASHIER, WAITER, KITCHEN, [], ["orders.view"], ["kitchen.view"]]) {
      const bar = tabs(perms);
      expect(bar.length).toBeLessThanOrEqual(4);
      expect(new Set(bar.map((i) => i.to)).size).toBe(bar.length);
      // Every tab is a destination the person may actually open.
      const visible = new Set(visibleNav(canFor(perms)).map((i) => i.to));
      for (const tab of bar) expect(visible.has(tab.to)).toBe(true);
    }
    const owner = mobileBarTabs(() => true);
    expect(owner.length).toBeLessThanOrEqual(4);
    expect(new Set(owner.map((i) => i.to)).size).toBe(owner.length);
  });
});

describe("mobile More sheet destinations", () => {
  it("owner: More excludes the bar tabs and carries the rest, incl. Plan & bills", () => {
    const bar = mobileBarTabs(() => true);
    const more = mobileMoreNav(() => true);
    expect(more.filter((i) => bar.some((t) => t.to === i.to))).toEqual([]);
    expect(more.map((i) => i.label)).toContain("Plan & bills");
    expect(more.map((i) => i.label)).toContain("Alerts");
    expect(more.map((i) => i.label)).toContain("Shop overview");
    expect(more.map((i) => i.label)).toContain("Branches");
    expect(more.map((i) => i.label)).not.toContain("Look & colours"); // Wave 2: landing/search only
    expect(more.map((i) => i.label)).not.toContain("Custom domain"); // tab inside Shop
    expect(more.map((i) => i.label)).toContain("Foods");
    expect(more.map((i) => i.label)).toContain("Settings");
    // Bar + More together cover the whole visible nav exactly once.
    expect([...bar, ...more].map((i) => i.to).sort()).toEqual(
      visibleNav(() => true).map((i) => i.to).sort(),
    );
  });

  it("More stays permission-true for staff", () => {
    for (const perms of [MANAGER, CASHIER, WAITER, KITCHEN, []]) {
      const more = mobileMoreNav(canFor(perms));
      const visible = new Set(visibleNav(canFor(perms)).map((i) => i.to));
      for (const item of more) expect(visible.has(item.to)).toBe(true);
      expect(more.map((i) => i.label)).not.toContain("Plan & bills");
      const bar = tabs(perms);
      expect(more.filter((i) => bar.some((t) => t.to === i.to))).toEqual([]);
    }
  });
});

describe("bottom bar active tab", () => {
  it("Menu lights up on every /app/menu/* screen", () => {
    const bar = mobileBarTabs(() => true);
    const menu = bar.find((i) => i.label === "Menu")!;
    for (const path of ["/app/menu/builder", "/app/menu/products", "/app/menu/import", "/app/menu/products/new"]) {
      expect(isMobileBarTabActive(bar, menu, path), path).toBe(true);
    }
    expect(isMobileBarTabActive(bar, menu, "/app/orders")).toBe(false);
  });

  it("Home lights only on /app, Orders on order screens", () => {
    const bar = mobileBarTabs(() => true);
    const home = bar[0]!;
    const orders = bar[1]!;
    expect(isMobileBarTabActive(bar, home, "/app")).toBe(true);
    expect(isMobileBarTabActive(bar, home, "/app/orders")).toBe(false);
    expect(isMobileBarTabActive(bar, orders, "/app/orders")).toBe(true);
    expect(isMobileBarTabActive(bar, orders, "/app/orders/abc")).toBe(true);
  });

  it("longest route wins: New order, not Orders, on /app/orders/new", () => {
    const bar = tabs(WAITER);
    const orders = bar.find((i) => i.label === "Orders")!;
    const fresh = bar.find((i) => i.label === "New order")!;
    expect(isMobileBarTabActive(bar, fresh, "/app/orders/new")).toBe(true);
    expect(isMobileBarTabActive(bar, orders, "/app/orders/new")).toBe(false);
  });
});
