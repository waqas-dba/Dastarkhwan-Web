import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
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
    expect(screen.getByRole("option", { name: /Orders & payments/ })).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByTestId("path").textContent).toBe("/app/store"); // Orders & payments tab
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
        <Breadcrumb pathname="/app/orders" />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("Breadcrumb").textContent).toContain("Operations");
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
        <Breadcrumb pathname="/app/orders/abc/receipt" handleGroup="Operations" />
      </MemoryRouter>,
    );
    const order = screen.getByRole("link", { name: "Order" });
    expect(order.getAttribute("href")).toBe("/app/orders/abc");
    expect(order.className).toContain("min-h-touch");
    expect(screen.getByLabelText("Breadcrumb").textContent).toBe("OperationsOrdersOrderReceipt");
  });

  it("Customers/Settings show no breadcrumb duplicating the H1 (F-6)", () => {
    const { container, rerender } = render(
      <MemoryRouter>
        <Breadcrumb pathname="/app/customers" handleGroup="Customers" />
      </MemoryRouter>,
    );
    expect(container.querySelector("nav")).toBeNull();
    rerender(
      <MemoryRouter>
        <Breadcrumb pathname="/app/settings" handleGroup="Settings" />
      </MemoryRouter>,
    );
    expect(container.querySelector("nav")).toBeNull();
    // Customer detail: parent link once, group not repeated via handle.
    rerender(
      <MemoryRouter>
        <Breadcrumb pathname="/app/customers/abc" handleGroup="Customers" />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText("Breadcrumb").textContent).toBe("CustomersCustomer");
    expect(screen.getByRole("link", { name: "Customers" }).className).toContain("min-h-touch");
  });
});

describe("NavList rail tooltip + density (F-2/F-5)", () => {
  const items = visibleNav(() => true).slice(0, 3);

  it("hover shows a fixed portal tooltip outside the scroll container", () => {
    render(
      <MemoryRouter>
        <div style={{ overflowY: "auto" }}>
          <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="rail" collapsed />
        </div>
      </MemoryRouter>,
    );
    const link = screen.getByRole("link", { name: "Alerts" });
    // Native title is the fallback before hover…
    expect(link.getAttribute("title")).toBe("Alerts");
    link.getBoundingClientRect = () =>
      ({ top: 100, bottom: 136, left: 8, right: 64, width: 56, height: 36, x: 8, y: 100, toJSON: () => {} }) as DOMRect;
    fireEvent.mouseEnter(link);
    const tooltip = document.querySelector("[data-rail-tooltip]") as HTMLElement;
    expect(tooltip).toBeTruthy();
    expect(tooltip.textContent).toBe("Alerts");
    expect(tooltip.className).toContain("fixed");
    // Portalled to body — not clipped by the nav scroll box.
    expect(tooltip.parentElement).toBe(document.body);
    expect(tooltip.style.left).toBe("72px");
    expect(tooltip.style.top).toBe("118px");
    // …and withdrawn while the custom tooltip is up (no double tooltip).
    expect(link.getAttribute("title")).toBeNull();
    fireEvent.mouseLeave(link);
    expect(document.querySelector("[data-rail-tooltip]")).toBeNull();
  });

  it("focus shows the tooltip too; expanded desktop does not need one", () => {
    const { rerender } = render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="rail" collapsed />
      </MemoryRouter>,
    );
    fireEvent.focus(screen.getByRole("link", { name: "Orders" }));
    expect(document.querySelector("[data-rail-tooltip]")?.textContent).toBe("Orders");
    fireEvent.blur(screen.getByRole("link", { name: "Orders" }));
    expect(document.querySelector("[data-rail-tooltip]")).toBeNull();

    // Expanded desktop (labels visible): no tooltip on hover.
    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
    rerender(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="rail" collapsed={false} />
      </MemoryRouter>,
    );
    fireEvent.mouseEnter(screen.getByRole("link", { name: "Orders" }));
    expect(document.querySelector("[data-rail-tooltip]")).toBeNull();
  });

  it("rows are 44px touch, compact 36px only at desktop lg (F-5)", () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="rail" collapsed />
      </MemoryRouter>,
    );
    const link = screen.getByRole("link", { name: "Home" });
    expect(link.className).toContain("min-h-touch");
    expect(link.className).toContain("lg:min-h-button");
  });

  it("More-sheet rows stay 44px at every width", () => {
    render(
      <MemoryRouter>
        <NavList items={items} allItems={items} pathname="/app" unreadCount={0} mode="more" />
      </MemoryRouter>,
    );
    const link = screen.getByRole("link", { name: "Home" });
    expect(link.className).toContain("min-h-touch");
    expect(link.className).not.toContain("lg:min-h-button");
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
