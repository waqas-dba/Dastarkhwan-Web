import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  ContextualShortcutsBar,
  contextualShortcuts,
  shortcutRole,
  type ContextualInput,
} from "./contextualShortcuts";

/**
 * Expert main-menu app contextual shortcuts (prototype
 * 2027-01-02): one row, max 4, urgent first, role/plan/branch
 * truth, never New order / Alerts.
 */
const allPerms = {
  ordersView: true,
  catalogManage: true,
  storeManageTenant: true,
  branchesManage: true,
  paymentsConfirm: true,
  tablesView: true,
  kitchenView: true,
  subscriptionView: true,
};
const base: ContextualInput = {
  role: "owner",
  planBlocked: false,
  kitchenNotIncluded: false,
  waitingCount: 0,
  setupDue: false,
  billDue: false,
  activeHome: "menu",
  permissions: allPerms,
};
const ids = (input: ContextualInput) => contextualShortcuts(input).chips.map((c) => c.id);

describe("contextual shortcuts derivation (prototype exact)", () => {
  it("owner busy: waiting first, then Find · Sold out · Pause (no setup/bill crowding)", () => {
    const input = { ...base, waitingCount: 3, setupDue: true, billDue: true };
    expect(ids(input)).toEqual(["orders", "find", "soldout", "pause"]);
    const { busy, chips } = contextualShortcuts(input);
    expect(busy).toBe(true);
    expect(chips[0]).toMatchObject({ label: "3 waiting", small: "Orders", tone: "red", to: "/app/orders" });
  });

  it("owner quiet: setup/bill first, then Find · Share menu", () => {
    expect(ids({ ...base, setupDue: true, billDue: true })).toEqual(["shop", "plan", "find", "share"]);
    expect(ids(base)).toEqual(["find", "share", "soldout", "pause"]);
  });

  it("manager busy same operational set; share needs whole-business store.manage", () => {
    expect(ids({ ...base, role: "manager", waitingCount: 2 })).toEqual(["orders", "find", "soldout", "pause"]);
    const branchManager = {
      ...base,
      role: "manager" as const,
      permissions: { ...allPerms, storeManageTenant: false, subscriptionView: false },
    };
    expect(ids(branchManager)).toEqual(["find", "soldout", "pause"]);
  });

  it("cashier: waiting · Collect · Bill asked · Find; waiter: waiting · Tables · Bill asked · Pickup", () => {
    expect(ids({ ...base, role: "cashier", waitingCount: 1 })).toEqual(["orders", "collect", "bill", "find"]);
    expect(ids({ ...base, role: "waiter", waitingCount: 1 })).toEqual(["orders", "tables", "bill", "pickup"]);
    expect(ids({ ...base, role: "cashier" })).toEqual(["collect", "bill", "find", "pickup"]);
  });

  it("kitchen Premium: one Cooking chip, never duplicated; Kitchen Basic: no fake row", () => {
    expect(ids({ ...base, role: "kitchen", waitingCount: 3 })).toEqual(["orders"]);
    expect(contextualShortcuts({ ...base, role: "kitchen", waitingCount: 3 }).chips[0]).toMatchObject({
      small: "Cooking",
      to: "/app/kitchen",
    });
    expect(ids({ ...base, role: "kitchen" })).toEqual(["cooking"]);
    expect(ids({ ...base, role: "kitchen", kitchenNotIncluded: true, waitingCount: 3 })).toEqual([]);
  });

  it("no plan: owner Pay bill only, staff nothing", () => {
    expect(ids({ ...base, planBlocked: true, waitingCount: 3 })).toEqual(["plan"]);
    expect(ids({ ...base, role: "manager", planBlocked: true })).toEqual([]);
    expect(ids({ ...base, role: "cashier", planBlocked: true })).toEqual([]);
  });

  it("needs-you chip to the open screen drops; action shortcuts stay; max 4 always", () => {
    expect(ids({ ...base, waitingCount: 3, activeHome: "orders" })).toEqual(["find", "soldout", "pause"]);
    expect(ids({ ...base, setupDue: true, billDue: true, activeHome: "plan" })).toEqual([
      "shop",
      "find",
      "share",
      "soldout",
    ]);
    for (const role of ["owner", "manager", "cashier", "waiter", "kitchen", "staff"] as const)
      for (const waitingCount of [0, 5])
        expect(contextualShortcuts({ ...base, role, waitingCount, setupDue: true, billDue: true }).chips.length)
          .toBeLessThanOrEqual(4);
  });

  it("permission truth filters daily chips; unknown waiting is never busy", () => {
    const noCatalog = { ...base, permissions: { ...allPerms, catalogManage: false } };
    expect(ids(noCatalog)).toEqual(["find", "share", "pause"]);
    const { busy, chips } = contextualShortcuts({ ...base, waitingCount: null, setupDue: true });
    expect(busy).toBe(false);
    expect(chips[0]?.id).toBe("shop");
  });

  it("never New order or Alerts", () => {
    for (const role of ["owner", "manager", "cashier", "waiter", "kitchen"] as const)
      for (const waitingCount of [0, 3]) {
        const labels = contextualShortcuts({ ...base, role, waitingCount }).chips.map(
          (c) => `${c.label} ${c.small} ${c.to}`,
        );
        expect(labels.join(" ")).not.toMatch(/New order|Alerts|notifications|orders\/new/);
      }
  });

  it("role derivation: owner flag, manager, cashier, waiter, kitchen-only", () => {
    expect(shortcutRole(true, ["Cashier"])).toBe("owner");
    expect(shortcutRole(false, ["Branch Manager"])).toBe("manager");
    expect(shortcutRole(false, ["Cashier", "Kitchen"])).toBe("cashier");
    expect(shortcutRole(false, ["Waiter"])).toBe("waiter");
    expect(shortcutRole(false, ["Kitchen"])).toBe("kitchen");
    expect(shortcutRole(false, [])).toBe("staff");
  });
});

describe("ContextualShortcutsBar render", () => {
  it("busy row: NEEDS YOU NOW label, four chips with real hrefs", () => {
    render(
      <MemoryRouter>
        <ContextualShortcutsBar input={{ ...base, waitingCount: 3 }} />
      </MemoryRouter>,
    );
    expect(screen.getByText("NEEDS YOU NOW")).toBeTruthy();
    expect(screen.getByText("urgent first")).toBeTruthy();
    expect(screen.getByRole("link", { name: /3 waiting/ }).getAttribute("href")).toBe("/app/orders");
    expect(screen.getByRole("link", { name: /Find order/ }).getAttribute("href")).toBe("/app/orders");
    expect(screen.getByRole("link", { name: /Mark sold out/ }).getAttribute("href")).toBe("/app/menu/products");
    expect(screen.getByRole("link", { name: /Pause orders/ }).getAttribute("href")).toBe("/app");
    expect(screen.queryByText(/New order|Alerts/)).toBeNull();
  });

  it("quiet row: DAILY USE label; empty derivation renders nothing", () => {
    const { container, rerender } = render(
      <MemoryRouter>
        <ContextualShortcutsBar input={base} />
      </MemoryRouter>,
    );
    expect(screen.getByText("DAILY USE")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Share menu/ }).getAttribute("href")).toBe("/app/store?tab=online");
    rerender(
      <MemoryRouter>
        <ContextualShortcutsBar input={{ ...base, role: "kitchen", kitchenNotIncluded: true }} />
      </MemoryRouter>,
    );
    expect(container.querySelector("[data-contextual-shortcuts]")).toBeNull();
  });
});
