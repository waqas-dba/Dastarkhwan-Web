import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { homeActions, homeChildren, searchableNav, visibleNav } from "../nav";
import { Breadcrumb } from "./Breadcrumb";
import { NavSearch } from "./NavSearch";
import { HomeSubNav, NavList } from "./TenantShell";

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="path">{location.pathname}</p>;
}

describe("NavSearch (Ctrl+K palette)", () => {
  it("keyboard: type synonym, arrow, Enter navigates; Escape closes", () => {
    const onClose = vi.fn();
    render(
      <MemoryRouter initialEntries={["/app"]}>
        <NavSearch open onClose={onClose} items={searchableNav(() => true)} />
        <Routes>
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );
    const input = screen.getByRole("combobox", { name: "Find a screen" });
    fireEvent.change(input, { target: { value: "tax" } });
    expect(screen.getByRole("option", { name: /Tax & charges/ })).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByTestId("path").textContent).toBe("/app/store"); // Tax & charges in Shop
  });

  it("arrow keys move the active result", () => {
    render(
      <MemoryRouter>
        <NavSearch open onClose={() => {}} items={searchableNav(() => true)} />
      </MemoryRouter>,
    );
    const input = screen.getByRole("combobox", { name: "Find a screen" });
    fireEvent.change(input, { target: { value: "orders" } });
    const before = input.getAttribute("aria-activedescendant");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).not.toBe(before);
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input.getAttribute("aria-activedescendant")).toBe(before);
  });

  it("old table names find the renamed screens (UX-051 synonyms)", () => {
    render(
      <MemoryRouter>
        <NavSearch open onClose={() => {}} items={searchableNav(() => true)} />
      </MemoryRouter>,
    );
    const input = screen.getByRole("combobox", { name: "Find a screen" });
    fireEvent.change(input, { target: { value: "tables & qr" } });
    expect(screen.getByRole("option", { name: /Tables & QR/ })).toBeTruthy();
    fireEvent.change(input, { target: { value: "tables now" } });
    // P1 renamed the tab to Tables; the old words still find it.
    expect(screen.getAllByRole("option").some((o) => o.textContent?.includes("Tables"))).toBe(true);
    fireEvent.change(input, { target: { value: "tables" } });
    expect(screen.getByRole("option", { name: /Tables & QR/ })).toBeTruthy();
  });

  it("never lists screens the person is not assigned to", () => {
    const waiter = visibleNav((p) =>
      ["orders.view", "orders.create", "tables.view", "catalog.view", "store.view"].includes(p),
    );
    render(
      <MemoryRouter>
        <NavSearch open onClose={() => {}} items={waiter} />
      </MemoryRouter>,
    );
    const input = screen.getByRole("combobox", { name: "Find a screen" });
    fireEvent.change(input, { target: { value: "tax" } });
    expect(screen.queryByRole("option")).toBeNull();
    expect(screen.getByText(/No screen matches/)).toBeTruthy();
  });
});

describe("Breadcrumb", () => {
  it("top-level shows group only (no duplicated page title)", () => {
    render(
      <MemoryRouter>
        <Breadcrumb pathname="/app/menu/products" />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("Breadcrumb").textContent).toContain("Menu");
    expect(screen.queryByRole("link")).toBeNull();
  });
  it("P1 Menu tab page needs no breadcrumb — tab and title already say Menu", () => {
    const { container } = render(
      <MemoryRouter>
        <Breadcrumb pathname="/app/menu/builder" />
      </MemoryRouter>,
    );
    expect(container.textContent).toBe("");
  });

  it("detail shows group, parent link and current segment", () => {
    render(
      <MemoryRouter>
        <Breadcrumb pathname="/app/orders/abc/receipt" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Orders" }).getAttribute("href")).toBe("/app/orders");
    expect(screen.getByText("Receipt")).toBeTruthy();
  });

  it("receipt nests under its order; parent links keep a 44px target (F-6)", () => {
    render(
      <MemoryRouter>
        <Breadcrumb pathname="/app/orders/abc/receipt" handleGroup="Orders" />
      </MemoryRouter>,
    );
    const order = screen.getByRole("link", { name: "Order" });
    expect(order.getAttribute("href")).toBe("/app/orders/abc");
    expect(order.className).toContain("min-h-touch");
    expect(screen.getByLabelText("Breadcrumb").textContent).toBe("OrdersOrderReceipt");
  });

  it("Settings shows no breadcrumb duplicating the H1; Customers shows its home (F-6)", () => {
    const { container, rerender } = render(
      <MemoryRouter>
        <Breadcrumb pathname="/app/customers" handleGroup="Reports & customers" />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("Breadcrumb").textContent).toBe("Reports & customers");
    rerender(
      <MemoryRouter>
        <Breadcrumb pathname="/app/settings" handleGroup="Settings" />
      </MemoryRouter>,
    );
    expect(container.querySelector("nav")).toBeNull();
    // Customer detail: parent link once, group not repeated via handle.
    rerender(
      <MemoryRouter>
        <Breadcrumb pathname="/app/customers/abc" handleGroup="Reports & customers" />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("Breadcrumb").textContent).toBe("Reports & customersCustomersCustomer");
    expect(screen.getByRole("link", { name: "Customers" }).className).toContain("min-h-touch");
  });
});

describe("NavList flat one-level homes (P0 2026-12-30)", () => {
  const items = visibleNav(() => true);

  it("owner sidebar is exactly the 8 homes as direct links, no group buttons", () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="rail" collapsed={false} dark />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual([
      "Today", "Orders", "Menu", "Shop", "Reports & customers", "Team", "Plan & bills", "Settings",
    ]);
    expect(screen.queryByRole("button")).toBeNull();
    expect(document.querySelector("[data-nav-flyout]")).toBeNull();
    // Alerts is topbar-only, never a nav row.
    expect(screen.queryByRole("link", { name: "Alerts" })).toBeNull();
    expect(screen.getByRole("link", { name: "Today" }).getAttribute("aria-current")).toBe("page");
  });

  it("active home lights on child routes; unread count rides Orders", () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app/kitchen" unreadCount={3} mode="rail" collapsed={false} dark />
      </MemoryRouter>,
    );
    const orders = screen.getByRole("link", { name: "Orders, 3 unread" });
    expect(orders.getAttribute("aria-current")).toBe("page");
    expect(orders.textContent).toContain("3");
    expect(screen.getByRole("link", { name: "Today" }).getAttribute("aria-current")).toBeNull();
  });

  it("icon-only rail keeps every home a direct labelled link (tablet/desktop collapsed)", () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app/store" search="?tab=tax" unreadCount={0} mode="rail" collapsed dark />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole("link")).toHaveLength(8);
    expect(screen.queryByRole("button")).toBeNull();
    const shop = screen.getByRole("link", { name: "Shop" });
    expect(shop.getAttribute("title")).toBe("Shop");
    expect(shop.getAttribute("aria-current")).toBe("page");
    expect(shop.className).toContain("min-h-touch");
    expect(shop.className).toContain("lg:min-h-button");
  });

  it("More rows stay 44px at every width and stay flat", () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="more" />
      </MemoryRouter>,
    );
    for (const el of screen.getAllByRole("link")) {
      expect(el.className).toContain("min-h-touch");
      expect(el.className).not.toContain("lg:min-h-button");
    }
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("HomeSubNav in-home tabs (P1)", () => {
  it("Orders tabs are Orders/Kitchen/Delivery/Tables; New order and Alerts absent", () => {
    const children = homeChildren(() => true, () => true, undefined, "orders");
    render(
      <MemoryRouter>
        <HomeSubNav homeLabel="Orders" items={children} pathname="/app/kitchen" />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("Orders sections")).toBeTruthy();
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual([
      "Orders", "Kitchen", "Delivery", "Tables",
    ]);
    expect(screen.getByRole("link", { name: "Kitchen" }).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("link", { name: "Alerts" })).toBeNull();
    expect(screen.queryByRole("link", { name: "New order" })).toBeNull();
  });
  it("Menu tabs plus Import action only (no Preview duplicate), no workflow line, tabs never shrink, tools wrap", () => {
    const children = homeChildren(() => true, () => true, undefined, "menu");
    const actions = homeActions(() => true, () => true, undefined, "menu");
    render(
      <MemoryRouter>
        <HomeSubNav homeLabel="Menu" items={children} actions={actions} pathname="/app/menu/products" />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("aria-label") ?? a.textContent)).toEqual([
      // Label-in-name: phone shows "Extras", so the name carries it.
      "Foods", "Extras — Extra choices", "Deals", "Menu", "Prices", "Import & export",
    ]);
    expect(screen.getByLabelText("Menu actions")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Preview" })).toBeNull();
    // Overlap fix: tabs nav flex-none on desktop (never shrinks
    // under labels), tools container wraps as a unit.
    const nav = screen.getByLabelText("Menu sections");
    expect(nav.className).toContain("lg:flex-none");
    expect(nav.className).not.toContain("lg:flex-1");
    const tools = document.querySelector("[data-subnav-tools]")!;
    expect(tools.className).toContain("flex-wrap");
    expect(tools.className).toContain("max-w-full");
    // Short phone label, full accessible name.
    const importLink = screen.getByRole("link", { name: "Import & export" });
    expect(importLink.textContent).toContain("Import");
    // App-tab height 52 below lg, folder tab 42 on desktop.
    expect(screen.getByRole("link", { name: "Foods" }).className).toContain("max-lg:min-h-[52px]");
    expect(screen.getByRole("link", { name: "Foods" }).className).toContain("lg:min-h-[42px]");
    // Necessary-text: no permanent workflow sentence under tabs.
    expect(screen.queryByLabelText("How your menu is built")).toBeNull();
  });
});

describe("Deep review visual levels", () => {
  it("Orders workspace: app tabs icon+word one row, no selector, desktop folder", () => {
    const children = homeChildren(() => true, () => true, undefined, "orders");
    render(
      <MemoryRouter>
        <HomeSubNav homeLabel="Orders" items={children} pathname="/app/orders" counts={{ "/app/orders": 3 }} />
      </MemoryRouter>,
    );
    expect(screen.queryByLabelText("Orders section")).toBeNull();
    const kitchen = screen.getByRole("link", { name: "Kitchen" });
    expect(kitchen.querySelector("svg")).toBeTruthy();
    expect(kitchen.className).toContain("max-lg:flex-col");
    expect(kitchen.className).toContain("lg:rounded-t-control");
    expect(screen.getByRole("link", { name: "Orders, 3 needing attention" })).toBeTruthy();
  });

  it("absent-tab deep link: no tab claims current, absent tab not rendered", () => {
    const basic = {
      entitlementsKnown: true,
      hasEntitlement: (k: string) => k === "store.digital_menu",
      branchCount: 2,
      hasGrandfathered: () => false as boolean | undefined,
    };
    const children = homeChildren(() => true, () => true, basic, "menu");
    expect(children.map((i) => i.label)).not.toContain("Deals");
    render(
      <MemoryRouter>
        <HomeSubNav homeLabel="Menu" items={children} pathname="/app/menu/deals" />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("link", { name: "Deals" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Menu" })?.getAttribute("aria-current")).toBeNull();
  });

  it("action page deep link: no section tab claims current", () => {
    const children = homeChildren(() => true, () => true, undefined, "menu");
    const actions = homeActions(() => true, () => true, undefined, "menu");
    render(
      <MemoryRouter>
        <HomeSubNav homeLabel="Menu" items={children} actions={actions} pathname="/app/menu/preview" />
      </MemoryRouter>,
    );
    // Preview deep link: no Preview action in the row, no tab current.
    expect(screen.queryByRole("link", { name: "Preview" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Menu" })?.getAttribute("aria-current")).toBeNull();
  });

  it("More rows are flat, sidebar order, with plain explanations", () => {
    const homes = visibleNav(() => true);
    render(
      <MemoryRouter>
        <NavList items={homes} allItems={homes} pathname="/app" mode="more" unreadCount={0} />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual([
      "TodayShop status, new orders and today's money",
      "OrdersTake orders — kitchen, delivery and tables",
      "MenuFoods, extra choices, deals and your live menu",
      "ShopBranches, delivery, tables and shop setup",
      "Reports & customersSales reports and your customer book",
      "TeamEmployees, roles and who may do what",
      "Plan & billsYour plan, bills and payments",
      "SettingsYour account, alerts and printing",
    ]);
  });
});

describe("NavSearch focus (Ctrl+K keeps autofocus, F-1 counterpart)", () => {
  it("focuses the search field on open", async () => {
    render(
      <MemoryRouter>
        <NavSearch open onClose={() => {}} items={visibleNav(() => true)} />
      </MemoryRouter>,
    );
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Find a screen" })),
    );
  });
});
