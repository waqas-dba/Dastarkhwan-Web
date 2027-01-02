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

describe("NavList separate grouped homes (2027-01-02)", () => {
  const items = visibleNav(() => true);

  it("owner sidebar is exactly the 11 homes as direct links, no group buttons", () => {
    const { unmount } = render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="rail" collapsed={false} dark />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual([
      "Dashboard", "Orders", "Kitchen", "Delivery", "Tables",
      "Menu", "Shop", "Reports & customers", "Team", "Plan & bills", "Settings",
    ]);
    expect(screen.queryByRole("button")).toBeNull();
    expect(document.querySelector("[data-nav-flyout]")).toBeNull();
    // Rail mode: no group headings, descriptions or journey note —
    // those belong to the expanded drawer / phone More.
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByText("See today, urgent first")).toBeNull();
    expect(screen.queryByText("One order travels")).toBeNull();
    // Alerts is topbar-only, never a nav row.
    expect(screen.queryByRole("link", { name: "Alerts" })).toBeNull();
    expect(screen.getByRole("link", { name: "Dashboard" }).getAttribute("aria-current")).toBe("page");
    unmount();
    // Expanded drawer: same 11 direct links under Run today /
    // Run shop / Account headings, each with its description,
    // plus the one-order journey note. Headings are not buttons.
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="expanded" dark />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toEqual([
      "Dashboard", "Orders", "Kitchen", "Delivery", "Tables",
      "Menu", "Shop", "Reports & customers", "Team", "Plan & bills", "Settings",
    ]);
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual([
      "Run today", "Run shop", "Account",
    ]);
    expect(screen.queryByRole("button")).toBeNull();
    for (const description of [
      "See today, urgent first", "Answer + find", "Cook only", "Rider + cash",
      "Floor + bills", "Foods, deals, prices", "Branches and setup",
      "Sales and customer book", "People and jobs", "Pay and receipts",
      "My account and this app",
    ])
      expect(screen.getByText(description)).toBeTruthy();
    expect(screen.getByText("One order travels")).toBeTruthy();
    expect(screen.getByText(/Separate homes are separate staff jobs/)).toBeTruthy();
    expect(screen.getByText("1 Answer · 2 Cook · 3 Send · 4 Table")).toBeTruthy();
  });

  it("Kitchen home lights on its own route; unread count rides Orders, not Kitchen", () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app/kitchen" unreadCount={3} mode="rail" collapsed={false} dark />
      </MemoryRouter>,
    );
    const orders = screen.getByRole("link", { name: "Orders, 3 unread" });
    expect(orders.getAttribute("aria-current")).toBeNull();
    expect(orders.textContent).toContain("3");
    expect(screen.getByRole("link", { name: "Kitchen" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Delivery" }).getAttribute("aria-current")).toBeNull();
    expect(screen.getByRole("link", { name: "Tables" }).getAttribute("aria-current")).toBeNull();
    expect(screen.getByRole("link", { name: "Dashboard" }).getAttribute("aria-current")).toBeNull();
  });

  it("icon-only rail keeps every home a direct labelled link (tablet/desktop collapsed)", () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app/store" search="?tab=tax" unreadCount={0} mode="rail" collapsed dark />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole("link")).toHaveLength(11);
    expect(screen.queryByRole("button")).toBeNull();
    const shop = screen.getByRole("link", { name: "Shop" });
    expect(shop.getAttribute("title")).toBe("Shop");
    expect(shop.getAttribute("aria-current")).toBe("page");
    expect(shop.className).toContain("min-h-touch");
    expect(shop.className).toContain("lg:min-h-button");
  });

  it("More rows stay 44px at every width, grouped under headings", () => {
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
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual([
      "Run today", "Run shop", "Account",
    ]);
    // Journey note is expanded-drawer only, not phone More.
    expect(screen.queryByText("One order travels")).toBeNull();
  });
});

describe("HomeSubNav in-home tabs (P1)", () => {
  it("Orders/Kitchen/Delivery/Tables homes render no tab strip; New order and Alerts absent", () => {
    // Separate homes: each holds only its own screen, so there is
    // no in-home tab strip to render (single child, no actions).
    for (const [home, label, path] of [
      ["orders", "Orders", "/app/orders"],
      ["kitchen", "Kitchen", "/app/kitchen"],
      ["delivery", "Delivery", "/app/delivery"],
      ["tables", "Tables", "/app/tables"],
    ] as const) {
      const children = homeChildren(() => true, () => true, undefined, home);
      expect(children.map((i) => i.label)).toEqual([label]);
      const { container, unmount } = render(
        <MemoryRouter>
          <HomeSubNav homeLabel={label} items={children} pathname={path} />
        </MemoryRouter>,
      );
      expect(container.textContent).toBe("");
      expect(screen.queryByLabelText(`${label} sections`)).toBeNull();
      expect(screen.queryByRole("link", { name: "Alerts" })).toBeNull();
      expect(screen.queryByRole("link", { name: "New order" })).toBeNull();
      unmount();
    }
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
      "Foods", "Extras — Extra choices", "Deals", "Prices", "Import & export",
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
    // App-tab height 52 below lg, folder tab 40 on desktop.
    expect(screen.getByRole("link", { name: "Foods" }).className).toContain("max-lg:min-h-[52px]");
    expect(screen.getByRole("link", { name: "Foods" }).className).toContain("lg:min-h-[40px]");
    // Necessary-text: no permanent workflow sentence under tabs.
    expect(screen.queryByLabelText("How your menu is built")).toBeNull();
  });
});

describe("Deep review visual levels", () => {
  it("Menu workspace: app tabs icon+word one row, no selector, desktop folder", () => {
    // Tab-strip visual levels now live on multi-screen homes
    // (Menu/Shop/…); Orders/Kitchen/Delivery/Tables are separate
    // single-screen homes with no strip (asserted above).
    const children = homeChildren(() => true, () => true, undefined, "menu");
    render(
      <MemoryRouter>
        <HomeSubNav homeLabel="Menu" items={children} pathname="/app/menu/products" counts={{ "/app/menu/products": 3 }} />
      </MemoryRouter>,
    );
    expect(screen.queryByLabelText("Menu section")).toBeNull();
    const deals = screen.getByRole("link", { name: "Deals" });
    expect(deals.querySelector("svg")).toBeTruthy();
    expect(deals.className).toContain("max-lg:flex-col");
    expect(deals.className).toContain("lg:rounded-t-control");
    expect(screen.getByRole("link", { name: "Foods, 3 needing attention" })).toBeTruthy();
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
    expect(screen.queryByRole("link", { name: "Menu" })).toBeNull(); // single menu: no Menu tab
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
    expect(screen.queryByRole("link", { name: "Menu" })).toBeNull(); // single menu: no Menu tab
  });

  it("More rows are grouped, sidebar order, with plain explanations", () => {
    const homes = visibleNav(() => true);
    render(
      <MemoryRouter>
        <NavList items={homes} allItems={homes} pathname="/app" mode="more" unreadCount={0} />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual([
      "DashboardSee today, urgent first",
      "OrdersAnswer + find",
      "KitchenCook only",
      "DeliveryRider + cash",
      "TablesFloor + bills",
      "MenuFoods, deals, prices",
      "ShopBranches and setup",
      "Reports & customersSales and customer book",
      "TeamPeople and jobs",
      "Plan & billsPay and receipts",
      "SettingsMy account and this app",
    ]);
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual([
      "Run today", "Run shop", "Account",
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
