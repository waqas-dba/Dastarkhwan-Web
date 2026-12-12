import { describe, expect, it } from "vitest";
import { meetsRequirement, routeRequirement, visibleNav } from "./nav";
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
    expect(labels).toContain("Delivery");
    expect(labels).not.toContain("Shop details");
    expect(labels).not.toContain("Plan & bills");
    expect(meetsRequirement(can(MANAGER), routeRequirement("/app/store/details") ?? undefined)).toBe(false);
    expect(meetsRequirement(can(MANAGER), routeRequirement("/app/menu/builder") ?? undefined)).toBe(true);
  });
  it("staff: daily work only, no menu builder/reports/team", () => {
    const labels = visibleNav(can(STAFF)).map((i) => i.label);
    expect(labels).toContain("Orders");
    expect(labels).not.toContain("Menu builder");
    expect(labels).toContain("All foods");
    expect(labels).toContain("Branches");
    expect(labels).not.toContain("Reports");
    expect(labels).not.toContain("Manage employees");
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
