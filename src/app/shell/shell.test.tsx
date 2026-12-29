import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { searchableNav, visibleNav } from "../nav";
import { Breadcrumb } from "./Breadcrumb";
import { NavSearch } from "./NavSearch";
import { NavList } from "./TenantShell";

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
        <NavSearch open onClose={() => {}} items={visibleNav(() => true)} />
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
    fireEvent.change(input, { target: { value: "tables" } });
    expect(screen.getByRole("option", { name: /Tables now/ })).toBeTruthy();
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
        <Breadcrumb pathname="/app/menu/builder" />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("Breadcrumb").textContent).toContain("Menu");
    expect(screen.queryByRole("link")).toBeNull();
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
        <Breadcrumb pathname="/app/orders/abc/receipt" handleGroup="Daily work" />
      </MemoryRouter>,
    );
    const order = screen.getByRole("link", { name: "Order" });
    expect(order.getAttribute("href")).toBe("/app/orders/abc");
    expect(order.className).toContain("min-h-touch");
    expect(screen.getByLabelText("Breadcrumb").textContent).toBe("Daily workOrdersOrderReceipt");
  });

  it("Settings shows no breadcrumb duplicating the H1; Customers shows its Insights group (F-6)", () => {
    const { container, rerender } = render(
      <MemoryRouter>
        <Breadcrumb pathname="/app/customers" handleGroup="Insights" />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("Breadcrumb").textContent).toBe("Insights");
    rerender(
      <MemoryRouter>
        <Breadcrumb pathname="/app/settings" handleGroup="Settings" />
      </MemoryRouter>,
    );
    expect(container.querySelector("nav")).toBeNull();
    // Customer detail: parent link once, group not repeated via handle.
    rerender(
      <MemoryRouter>
        <Breadcrumb pathname="/app/customers/abc" handleGroup="Insights" />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("Breadcrumb").textContent).toBe("InsightsCustomersCustomer");
    expect(screen.getByRole("link", { name: "Customers" }).className).toContain("min-h-touch");
  });
});

describe("NavList collapsed-rail flyout (UX-022)", () => {
  const items = visibleNav(() => true);

  it("hover on a group icon opens a labelled flyout of its items", () => {
    render(
      <MemoryRouter>
        <div style={{ overflowY: "auto" }}>
          <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="rail" collapsed />
        </div>
      </MemoryRouter>,
    );
    // Rail shows one button per group, not 23 bare icons.
    const trigger = screen.getByRole("button", { name: "Daily work" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "Alerts" })).toBeNull();
    trigger.getBoundingClientRect = () =>
      ({ top: 100, bottom: 136, left: 8, right: 64, width: 56, height: 36, x: 8, y: 100, toJSON: () => {} }) as DOMRect;
    fireEvent.mouseEnter(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const flyout = document.querySelector("[data-nav-flyout]") as HTMLElement;
    expect(flyout).toBeTruthy();
    expect(flyout.textContent).toContain("Daily work");
    // Portalled to body with fixed positioning — not clipped by the rail.
    expect(flyout.parentElement).toBe(document.body);
    expect(flyout.className).toContain("fixed");
    expect(flyout.style.left).toBe("72px");
    expect(screen.getByRole("link", { name: "Orders" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Alerts" })).toBeTruthy();
    // Items outside the group are not in the flyout.
    expect(screen.queryByRole("link", { name: "Menu builder" })).toBeNull();
    // The click ending the hover gesture does not close it; the
    // next click does.
    fireEvent.click(trigger);
    expect(document.querySelector("[data-nav-flyout]")).toBeTruthy();
    fireEvent.click(trigger);
    expect(document.querySelector("[data-nav-flyout]")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("tablet tap sequence: focus/mouseEnter then click stays open, second tap closes", () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="rail" collapsed />
      </MemoryRouter>,
    );
    const trigger = screen.getByRole("button", { name: "Daily work" });
    // Focus alone never opens the flyout.
    fireEvent.focus(trigger);
    expect(document.querySelector("[data-nav-flyout]")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    // A tap's synthetic mouseEnter + click is one gesture: open, and
    // the click must not toggle it shut again.
    fireEvent.mouseEnter(trigger);
    fireEvent.click(trigger);
    expect(document.querySelector("[data-nav-flyout]")).toBeTruthy();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("link", { name: "Orders" })).toBeTruthy();
    // Second tap closes.
    fireEvent.click(trigger);
    expect(document.querySelector("[data-nav-flyout]")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    // A plain tap (click only, no hover) still opens on first tap.
    fireEvent.click(trigger);
    expect(document.querySelector("[data-nav-flyout]")).toBeTruthy();
  });

  it("Shop flyout carries shop tasks; tap opens, outside tap closes", () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app/orders" unreadCount={3} mode="rail" collapsed />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Shop" }));
    expect(screen.getByRole("link", { name: "Shop overview" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Branches" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Tables & QR codes" })).toBeNull();
    fireEvent.pointerDown(document.body);
    expect(document.querySelector("[data-nav-flyout]")).toBeNull();
    // Orders flyout shows the unread count on Orders/Alerts, and
    // the count is in the accessible names, not just the pill/dot.
    fireEvent.click(screen.getByRole("button", { name: "Daily work, 3 unread" }));
    expect(screen.getByRole("link", { name: "Orders, 3 unread" }).textContent).toContain("3");
    expect(screen.getByRole("link", { name: "Tables now" })).toBeTruthy();
  });

  it("keyboard: ArrowDown enters the flyout, arrows move, Escape returns focus", async () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="rail" collapsed />
      </MemoryRouter>,
    );
    const trigger = screen.getByRole("button", { name: "Menu" });
    fireEvent.focus(trigger);
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("link", { name: "Menu builder" })),
    );
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Foods" }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Menu builder" }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(document.querySelector("[data-nav-flyout]")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("hover leaving both trigger and flyout closes it; entering the flyout keeps it", () => {
    vi.useFakeTimers();
    try {
      render(
        <MemoryRouter>
          <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="rail" collapsed />
        </MemoryRouter>,
      );
      const trigger = screen.getByRole("button", { name: "Shop" });
      fireEvent.mouseEnter(trigger);
      fireEvent.mouseLeave(trigger);
      fireEvent.mouseEnter(document.querySelector("[data-nav-flyout]")!);
      act(() => vi.advanceTimersByTime(300));
      expect(document.querySelector("[data-nav-flyout]")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Branches" })).toBeTruthy();
      fireEvent.mouseLeave(document.querySelector("[data-nav-flyout]")!);
      act(() => vi.advanceTimersByTime(300));
      expect(document.querySelector("[data-nav-flyout]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("expanded desktop shows labelled groups, no flyout triggers", () => {
    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="rail" collapsed={false} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Orders" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Daily work group" }).getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector("[data-nav-flyout]")).toBeNull();
  });

  it("rail group buttons are 44px touch, compact only at desktop lg (B6)", () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="rail" collapsed />
      </MemoryRouter>,
    );
    const trigger = screen.getByRole("button", { name: "Daily work" });
    expect(trigger.className).toContain("min-h-touch");
    expect(trigger.className).toContain("lg:min-h-button");
  });
});

describe("NavList collapsible groups (UX-022)", () => {
  const items = visibleNav(() => true);

  it("Shop group header is one clickable icon+label button", () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="more" />
      </MemoryRouter>,
    );
    const header = screen.getByRole("button", { name: "Shop group" });
    expect(header.textContent).toContain("Shop");
    expect(header.querySelector("svg")).toBeTruthy(); // group icon inside the button
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(header.getAttribute("aria-controls")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Shop overview" })).toBeTruthy();
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "Shop overview" })).toBeNull();
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("link", { name: "Shop overview" })).toBeTruthy();
    // Collapsing one group leaves the others alone.
    fireEvent.click(screen.getByRole("button", { name: "Menu group" }));
    expect(screen.queryByRole("link", { name: "Deals" })).toBeNull();
    expect(screen.getByRole("link", { name: "Shop overview" })).toBeTruthy();
  });

  it("active group auto-opens; other persisted collapses stay shut", () => {
    render(
      <MemoryRouter>
        <NavList
          items={items}
          allItems={items}
          pathname="/app/store"
          search="?tab=tables-qr"
          unreadCount={0}
          mode="more"
          defaultCollapsedGroups={["Shop", "Menu"]}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "Shop group" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("link", { name: "Shop overview" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Menu group" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "Deals" })).toBeNull();
  });

  it("controlled state: header click reports the toggle, parent owns the state", () => {
    const onToggleGroup = vi.fn();
    render(
      <MemoryRouter>
        <NavList
          items={items}
          allItems={items}
          pathname="/app"
          unreadCount={0}
          mode="more"
          collapsedGroups={["Menu"]}
          onToggleGroup={onToggleGroup}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("link", { name: "Deals" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Menu group" }));
    expect(onToggleGroup).toHaveBeenCalledWith("Menu");
  });

  it("search results are flat: no group buttons, every match visible", () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="more" collapsible={false} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("button", { name: /group/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Deals" })).toBeTruthy();
  });

  it("More-sheet rows and group headers stay 44px at every width", () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="more" />
      </MemoryRouter>,
    );
    for (const el of [
      screen.getByRole("link", { name: "Today" }),
      screen.getByRole("button", { name: "Shop group" }),
    ]) {
      expect(el.className).toContain("min-h-touch");
      expect(el.className).not.toContain("lg:min-h-button");
    }
  });

  it("collapsed group with unread orders still shows the count on its header", () => {
    render(
      <MemoryRouter>
        <NavList
          items={items}
          allItems={items}
          pathname="/app/settings"
          unreadCount={5}
          mode="more"
          defaultCollapsedGroups={["Daily work"]}
        />
      </MemoryRouter>,
    );
    const header = screen.getByRole("button", { name: "Daily work group, 5 unread" });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(header.textContent).toContain("5");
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
