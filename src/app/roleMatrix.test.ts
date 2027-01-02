import { describe, expect, it } from "vitest";
import { childNav, meetsRequirement, mobileBarTabs, mobileMoreNav, routeRequirement, visibleNav } from "./nav";
import { EDITABLE_PERMISSIONS, PERMISSIONS } from "@/lib/permissions";

/** Role-matrix (owner directive): representative permission sets per
 *  role template. Nav hides unassigned screens; direct URLs refuse. */
const can = (perms: string[]) => (p: string) => perms.includes(p);
const OWNER = PERMISSIONS.map((p) => p.name);
const MANAGER = ["store.view","catalog.view","catalog.manage","orders.view","orders.create","orders.update","orders.discount","kitchen.view","kitchen.update","tables.view","tables.manage","payments.confirm","tenants.members.read"];
const STAFF = ["store.view","catalog.view","orders.view","orders.create","tables.view"];
const KITCHEN = ["kitchen.view","kitchen.update","orders.view"];

describe("role matrix", () => {
  it("owner sees exactly the 11 separate homes, every destination mapped inside", () => {
    expect(visibleNav(can(OWNER)).map((i) => i.label)).toEqual([
      "Dashboard", "Orders", "Kitchen", "Delivery", "Tables",
      "Menu", "Shop", "Reports & customers", "Team", "Plan & bills", "Settings",
    ]);
    expect(visibleNav(can(OWNER)).map((i) => i.group)).toEqual([
      "Run today", "Run today", "Run today", "Run today", "Run today",
      "Run shop", "Run shop", "Run shop", "Run shop", "Account", "Account",
    ]);
    // 34: no Shop overview (owner 2026-12-31) and no Building area
    // destination (removed from normal UI 2027-01-02, nav.test pins
    // the same count + no search hit).
    expect(childNav(can(OWNER)).length).toBe(34);
  });
  it("manager: menu+orders+team, no shop settings, no plan & bills", () => {
    const labels = visibleNav(can(MANAGER)).map((i) => i.label);
    expect(labels).toContain("Menu");
    expect(labels).toContain("Orders");
    // Manager holds kitchen/tables/orders permissions: each
    // Run-today job is its own home for them too.
    expect(labels).toContain("Kitchen");
    expect(labels).toContain("Delivery");
    expect(labels).toContain("Tables");
    expect(labels).not.toContain("Plan & bills");
    const children = childNav(can(MANAGER)).map((i) => i.label);
    expect(children).toContain("Menu");
    expect(children).toContain("Delivery");
    expect(children).not.toContain("Details"); // whole-business only
    expect(children).toContain("Tables & QR codes"); // inside Shop home
    expect(meetsRequirement(can(MANAGER), routeRequirement("/app/store/details") ?? undefined)).toBe(false);
    expect(meetsRequirement(can(MANAGER), routeRequirement("/app/store", "?tab=details") ?? undefined)).toBe(false);
    expect(meetsRequirement(can(MANAGER), routeRequirement("/app/store", "?tab=tables-qr") ?? undefined)).toBe(true);
    expect(meetsRequirement(can(MANAGER), routeRequirement("/app/store") ?? undefined)).toBe(true); // lands on Table setup tab
    expect(meetsRequirement(can(MANAGER), routeRequirement("/app/menu/builder") ?? undefined)).toBe(true);
  });
  it("staff: daily work only, no menu builder/reports/team", () => {
    const labels = visibleNav(can(STAFF)).map((i) => i.label);
    // Staff hold orders+tables but no kitchen.view: Delivery and
    // Tables homes present, Kitchen home absent.
    expect(labels).toEqual(["Dashboard", "Orders", "Delivery", "Tables", "Menu", "Shop", "Settings"]);
    expect(labels).not.toContain("Kitchen");
    const children = childNav(can(STAFF)).map((i) => i.label);
    expect(children).not.toContain("Menu");
    expect(children).toContain("Foods");
    expect(children).toContain("Branches");
    expect(children).not.toContain("Reports");
    expect(children).not.toContain("Team");
  });
  it("kitchen: own Kitchen home, no new order", () => {
    const labels = visibleNav(can(KITCHEN)).map((i) => i.label);
    // Exact subset: kitchen+orders permissions only — no Tables
    // (no tables.view), Menu, Shop, Reports, Team or Plan & bills.
    expect(labels).toEqual(["Dashboard", "Orders", "Kitchen", "Delivery", "Settings"]);
    const children = childNav(can(KITCHEN)).map((i) => i.label);
    expect(children).toContain("Kitchen");
    expect(children).not.toContain("New order");
  });
  it("legacy permissions are not offered in the role editor", () => {
    expect(EDITABLE_PERMISSIONS.some((p) => p.name.startsWith("sales."))).toBe(false);
    expect(EDITABLE_PERMISSIONS.some((p) => p.name.startsWith("products."))).toBe(false);
  });
});

describe("management shell role matrix", () => {
  const CASHIER = ["orders.create","orders.view","store.view","catalog.view","billing.view","payments.confirm"];
  const WAITER = ["orders.view","orders.create","tables.view","store.view","catalog.view"];
  it("Plan & bills in mobile More only for subscription.view holders", () => {
    expect(mobileMoreNav(can(OWNER)).map((i) => i.label)).toContain("Plan & bills");
    for (const role of [MANAGER, STAFF, KITCHEN, CASHIER, WAITER]) {
      const mobile = [...mobileBarTabs(can(role)), ...mobileMoreNav(can(role))].map((i) => i.label);
      expect(mobile).not.toContain("Plan & bills");
    }
  });
  it("Preview in Menu nav for catalog managers only; kitchen keeps delivery/alerts", () => {
    expect(childNav(can(OWNER)).map((i) => i.label)).toContain("Preview");
    expect(childNav(can(MANAGER)).map((i) => i.label)).toContain("Preview");
    for (const role of [STAFF, KITCHEN, CASHIER, WAITER])
      expect(childNav(can(role)).map((i) => i.label)).not.toContain("Preview");
    // Preserved visibility (not silently changed by the shell round):
    const kitchen = childNav(can(KITCHEN)).map((i) => i.label);
    expect(kitchen).toContain("Delivery");
    expect(kitchen).toContain("Alerts");
    expect(kitchen).toContain("Kitchen");
  });
  it("homes keep sidebar order for every role, at most eleven, groups in order", () => {
    const order = ["today","orders","kitchen","delivery","tables","menu","shop","reports","team","plan","settings"];
    const groupOrder = ["Run today", "Run shop", "Account"];
    for (const role of [OWNER, MANAGER, STAFF, KITCHEN, CASHIER, WAITER]) {
      const items = visibleNav(can(role));
      const homes = items.map((i) => i.home);
      expect(homes).toEqual(order.filter((h) => homes.includes(h as never)));
      expect(homes.length).toBeLessThanOrEqual(11);
      // Group headings never go backwards for any role subset.
      const groups = items.map((i) => groupOrder.indexOf(i.group!));
      expect(groups).toEqual([...groups].sort((a, b) => a - b));
    }
  });
});
