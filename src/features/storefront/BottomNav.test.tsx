import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ShopBottomNav, TableBottomNav } from "./BottomNav";

describe("ShopBottomNav (v7 phone app bar, every shop page)", () => {
  it("five icon+word buttons, accessible name = visible text, cart badge", () => {
    render(
      <MemoryRouter>
        <ShopBottomNav base="/shop" active="cart" cartCount={2} />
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
        <ShopBottomNav base="/shop" />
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
        <ShopBottomNav base="/shop" />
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

  it("clean links only: free base carries slug once, own-domain base never repeats it, no branch links", () => {
    const profile = { name: "Shop", hasPublishedOrderingTerms: true, hasPublishedPrivacyPolicy: true, branches: [] } as never;
    const { unmount } = render(
      <MemoryRouter>
        <ShopBottomNav base="/thori-foods" profile={profile} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("link", { name: /Food menu/ }).getAttribute("href")).toBe("/thori-foods#menu");
    expect(screen.getByRole("link", { name: /Find us/ }).getAttribute("href")).toBe("/thori-foods/branches");
    expect(screen.getByRole("link", { name: /Contact us/ }).getAttribute("href")).toBe("/thori-foods/contact");
    expect(screen.getByRole("link", { name: /Ordering terms/ }).getAttribute("href")).toBe("/thori-foods/ordering-terms");
    expect(screen.getByRole("link", { name: /Privacy policy/ }).getAttribute("href")).toBe("/thori-foods/privacy");
    unmount();
    render(
      <MemoryRouter>
        <ShopBottomNav base="" profile={profile} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("link", { name: /Food menu/ }).getAttribute("href")).toBe("/#menu");
    expect(screen.getByRole("link", { name: /Find us/ }).getAttribute("href")).toBe("/branches");
    expect(screen.getByRole("link", { name: /Contact us/ }).getAttribute("href")).toBe("/contact");
    for (const a of document.querySelectorAll("a[href]")) {
      expect(a.getAttribute("href")).not.toContain("/s/");
      expect(a.getAttribute("href")).not.toContain("/b/");
      expect(a.getAttribute("href")).not.toContain("thori-foods");
    }
  });
  it("Track goes to the clean order address for the base", () => {
    function Probe() {
      const loc = useLocation();
      return <p>{loc.pathname}</p>;
    }
    render(
      <MemoryRouter initialEntries={["/contact"]}>
        <ShopBottomNav base="" />
        <Probe />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Track" }));
    fireEvent.change(screen.getByLabelText("Order number"), { target: { value: "DK-9" } });
    fireEvent.click(screen.getByRole("button", { name: "Track order" }));
    expect(screen.getByText("/order/DK-9")).toBeTruthy();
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
