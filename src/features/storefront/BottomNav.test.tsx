import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ShopBottomNav, TableBottomNav } from "./BottomNav";

describe("ShopBottomNav (v7 phone app bar, every shop page)", () => {
  it("five icon+word buttons, accessible name = visible text, cart badge", () => {
    render(
      <MemoryRouter>
        <ShopBottomNav slug="shop" active="cart" cartCount={2} />
      </MemoryRouter>,
    );
    const nav = screen.getByRole("navigation", { name: "Shop navigation" });
    expect(nav.className).toContain("sm:hidden");
    expect(nav.className).toContain("safe-area-inset-bottom");
    for (const label of ["Menu", "Search", "Track", "More"])
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    expect(screen.getByRole("button", { name: "2 Cart" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "2 Cart" }).getAttribute("aria-current")).toBe("page");
  });
  it("Track and More sheets open", () => {
    render(
      <MemoryRouter>
        <ShopBottomNav slug="shop" />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Track" }));
    expect(screen.getByLabelText("Order number")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("link", { name: /Food menu/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Find us/ })).toBeTruthy();
  });
  it("sheet buttons announce dialog + expanded; plain buttons do not", () => {
    render(
      <MemoryRouter>
        <ShopBottomNav slug="shop" />
      </MemoryRouter>,
    );
    for (const label of ["Track", "More"]) {
      const btn = screen.getByRole("button", { name: label });
      expect(btn.getAttribute("aria-haspopup")).toBe("dialog");
      expect(btn.getAttribute("aria-expanded")).toBe("false");
    }
    for (const label of ["Menu", "Search", "Cart"]) {
      const btn = screen.getByRole("button", { name: label });
      expect(btn.getAttribute("aria-haspopup")).toBeNull();
      expect(btn.getAttribute("aria-expanded")).toBeNull();
    }
    // Keep element refs: an open sheet aria-hides the bar behind it,
    // so role queries cannot see these buttons while it is open.
    const track = screen.getByRole("button", { name: "Track" });
    const more = screen.getByRole("button", { name: "More" });
    fireEvent.click(track);
    expect(track.getAttribute("aria-expanded")).toBe("true");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(track.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
  });
  it("table bar More sheet button announces dialog + expanded", () => {
    render(
      <MemoryRouter>
        <TableBottomNav cartCount={0} onMenu={() => {}} onSearch={() => {}} onCart={() => {}} onBill={() => {}} />
      </MemoryRouter>,
    );
    const more = screen.getByRole("button", { name: "More" });
    expect(more.getAttribute("aria-haspopup")).toBe("dialog");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    for (const label of ["Menu", "Search", "Cart", "Bill"]) {
      expect(screen.getByRole("button", { name: label }).getAttribute("aria-haspopup")).toBeNull();
      expect(screen.getByRole("button", { name: label }).getAttribute("aria-expanded")).toBeNull();
    }
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
  });
});
