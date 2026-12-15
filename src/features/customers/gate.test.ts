import { describe, expect, it } from "vitest";
import { PERM } from "@/lib/permissions";
import { canSeeCustomers } from "./CustomersPage";
import { canSeeReports } from "@/features/reports/ReportsPage";

// M2: the server enforces orders.view AND (billing.view OR
// tenants.members.read) for customers/reports — a cashier passes via
// billing.view. The FE gates (and copy) must say owner, managers AND
// cashiers, never "owner and managers only".
const holder =
  (...perms: string[]) =>
  (permission: string) =>
    perms.includes(permission);

describe("customers/reports gate mirrors the server rule", () => {
  it("cashier (orders.view + billing.view) passes both", () => {
    const cashier = holder(PERM.ordersView, PERM.billingView);
    expect(canSeeCustomers(cashier)).toBe(true);
    expect(canSeeReports(cashier)).toBe(true);
  });

  it("manager (orders.view + tenants.members.read) passes both", () => {
    const manager = holder(PERM.ordersView, PERM.tenantsMembersRead);
    expect(canSeeCustomers(manager)).toBe(true);
    expect(canSeeReports(manager)).toBe(true);
  });

  it("waiter/kitchen (orders.view alone) passes neither", () => {
    const waiter = holder(PERM.ordersView);
    expect(canSeeCustomers(waiter)).toBe(false);
    expect(canSeeReports(waiter)).toBe(false);
  });

  it("billing.view without orders.view passes neither", () => {
    const billingOnly = holder(PERM.billingView);
    expect(canSeeCustomers(billingOnly)).toBe(false);
    expect(canSeeReports(billingOnly)).toBe(false);
  });
});
