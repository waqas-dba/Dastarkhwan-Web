import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GroupTabs } from "./GroupTabs";

const groups = ["Burgers", "Pizza", "Drinks", "Desserts", "Deals", "Sides", "Shakes"].map(
  (name, idx) => ({ idx, name }),
);
const setWidth = (w: number) => {
  Object.defineProperty(window, "innerWidth", { value: w, configurable: true });
  fireEvent(window, new Event("resize"));
};

describe("GroupTabs (tabs never scroll, owner 2026-12-31)", () => {
  it("phone: first 3 + More sheet with every group; tap selects", () => {
    setWidth(390);
    const onSelect = vi.fn();
    const { container } = render(<GroupTabs groups={groups} activeIdx={0} onSelect={onSelect} />);
    const nav = screen.getByRole("navigation", { name: "Menu groups" });
    expect(nav.className).not.toContain("overflow-x-auto");
    expect(screen.getByRole("button", { name: "Burgers" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Shakes" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More — all menu groups" }));
    expect(screen.getByRole("dialog", { name: "All menu groups" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Shakes" }));
    expect(onSelect).toHaveBeenCalledWith(6);
    expect(container.querySelector("[data-tab-cue]")).toBeNull();
    setWidth(1024);
  });

  it("current group is promoted into the phone row", () => {
    setWidth(390);
    render(<GroupTabs groups={groups} activeIdx={6} onSelect={() => {}} />);
    expect(screen.getByRole("button", { name: "Shakes" })).toHaveAttribute("aria-current", "true");
    setWidth(1024);
  });

  it("desktop: every group fits, no More", () => {
    setWidth(1280);
    render(<GroupTabs groups={groups} activeIdx={0} onSelect={() => {}} />);
    for (const g of groups) expect(screen.getByRole("button", { name: g.name })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /More/ })).toBeNull();
    setWidth(1024);
  });
});
