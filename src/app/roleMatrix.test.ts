import { describe, expect, it } from "vitest";
import { meetsRequirement, mobileBarTabs, mobileMoreNav, mobileMorePinned, routeRequirement, visibleNav } from "./nav";
import { EDITABLE_PERMISSIONS, PERMISSIONS } from "@/lib/permissions";

/** Role-matrix (owner directive): representative permission sets per
 *  role template. Nav hides unassigned screens; direct URLs refuse. */
const can = (perms: string[]) => (p: string) => perms.includes(p);
const OWNER = PERMISSIONS.map((p) => p.name);
const MANAGER = ["store.view","catalog.view","catalog.manage","orders.view","orders.create","orders.update","orders.discount","kitchen.view","kitchen.update","tables.view","tables.manage","payments.confirm","tenants.members.read"];
const STAFF = ["store.view","catalog.view","orders.view","orders.create","tables.view"];
const KITCHEN = ["kitchen.view","kitchen.update","orders.view"];

describe("role matrix", () => {
  it("owner sees every nav screen", () => {
    expect(visibleNav(can(OWNER)).length).toBeGreaterThan(15);
  });
  it("manager: menu+orders+team, no shop settings, no plan & bills", () => {
    const labels = visibleNav(can(MANAGER)).map((i) => i.label);
    expect(labels).toContain("Menu builder");
    expect(labels).toContain("Delivery board");
    expect(labels).not.toContain("Shop overview");
    expect(labels).not.toContain("Tables & QR codes"); // Wave 2: search/deep link, route still allowed below
    expect(labels).not.toContain("Plan & bills");
    expect(meetsRequirement(can(MANAGER), routeRequirement("/app/store/details") ?? undefined)).toBe(false);
    expect(meetsRequirement(can(MANAGER), routeRequirement("/app/store", "?tab=details") ?? undefined)).toBe(false);
    expect(meetsRequirement(can(MANAGER), routeRequirement("/app/store", "?tab=tables-qr") ?? undefined)).toBe(true);
    expect(meetsRequirement(can(MANAGER), routeRequirement("/app/store") ?? undefined)).toBe(true); // lands on Table setup tab
    expect(meetsRequirement(can(MANAGER), routeRequirement("/app/menu/builder") ?? undefined)).toBe(true);
  });
  it("staff: daily work only, no menu builder/reports/team", () => {
    const labels = visibleNav(can(STAFF)).map((i) => i.label);
    expect(labels).toContain("Orders");
    expect(labels).not.toContain("Menu builder");
    expect(labels).toContain("Foods");
    expect(labels).toContain("Branches");
    expect(labels).not.toContain("Reports");
    expect(labels).not.toContain("Team");
  });
  it("kitchen: kitchen screen, no new order", () => {
    const labels = visibleNav(can(KITCHEN)).map((i) => i.label);
    expect(labels).toContain("Kitchen");
    expect(labels).not.toContain("New order");
  });
  it("legacy permissions are not offered in the role editor", () => {
    expect(EDITABLE_PERMISSIONS.some((p) => p.name.startsWith("sales."))).toBe(false);
    expect(EDITABLE_PERMISSIONS.some((p) => p.name.startsWith("products."))).toBe(false);
  });
});

describe("management shell role matrix", () => {
  const CASHIER = ["orders.create","orders.view","store.view","catalog.view","billing.view","payments.confirm"];
  const WAITER = ["orders.view","orders.create","tables.view","store.view","catalog.view"];
  it("Plan & bills pinned in mobile More only for subscription.view holders", () => {
    expect(mobileMorePinned(can(OWNER)).map((i) => i.label)).toEqual(["Plan & bills"]);
    for (const role of [MANAGER, STAFF, KITCHEN, CASHIER, WAITER]) {
      expect(mobileMorePinned(can(role))).toEqual([]);
      const mobile = [...mobileBarTabs(can(role)), ...mobileMoreNav(can(role))].map((i) => i.label);
      expect(mobile).not.toContain("Plan & bills");
    }
  });
  it("Preview in Menu nav for catalog managers only; kitchen keeps delivery/alerts", () => {
    expect(visibleNav(can(OWNER)).map((i) => i.label)).toContain("Preview menu");
    expect(visibleNav(can(MANAGER)).map((i) => i.label)).toContain("Preview menu");
    for (const role of [STAFF, KITCHEN, CASHIER, WAITER])
      expect(visibleNav(can(role)).map((i) => i.label)).not.toContain("Preview menu");
    // Preserved visibility (not silently changed by the shell round):
    const kitchen = visibleNav(can(KITCHEN)).map((i) => i.label);
    expect(kitchen).toContain("Delivery board");
    expect(kitchen).toContain("Alerts");
    expect(kitchen).toContain("Kitchen");
  });
  it("groups are the management hierarchy for every role", () => {
    const order = [undefined,"Daily work","Menu","Insights","Shop","Business"];
    for (const role of [OWNER, MANAGER, STAFF, KITCHEN, CASHIER, WAITER]) {
      const groups = [...new Set(visibleNav(can(role)).map((i) => i.group))];
      expect(groups).toEqual(order.filter((g) => groups.includes(g)));
    }
  });
});
