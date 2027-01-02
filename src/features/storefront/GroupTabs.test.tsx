import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fitGroupWindow, GroupTabs } from "./GroupTabs";

const groups = ["Burgers", "Pizza", "Drinks", "Desserts", "Deals", "Sides", "Shakes"].map(
  (name, idx) => ({ idx, name, count: idx + 2 }),
);
const many = Array.from({ length: 30 }, (_, idx) => ({
  idx,
  name: `Group ${idx + 1}`,
  count: 5,
}));
const setWidth = (w: number) => {
  Object.defineProperty(window, "innerWidth", { value: w, configurable: true });
  fireEvent(window, new Event("resize"));
};

describe("fitGroupWindow (v7 many groups)", () => {
  it("fits by measured width, overflow only when needed", () => {
    const phone = fitGroupWindow(many, 0, 358);
    expect(phone.overflow).toBe(true);
    expect(phone.visible.length).toBeGreaterThanOrEqual(3);
    expect(phone.visible.length).toBeLessThan(30);
    const wide = fitGroupWindow(groups, 0, 1200);
    expect(wide.overflow).toBe(false);
    expect(wide.visible).toHaveLength(7);
  });
});

describe("GroupTabs (tabs never scroll; v7 carousel + More sheet)", () => {
  it("phone: chips fit, icon More opens searchable sheet; tap selects", () => {
    setWidth(390);
    const onSelect = vi.fn();
    const { container } = render(<GroupTabs groups={many} activeIdx={0} onSelect={onSelect} />);
    const nav = screen.getByRole("navigation", { name: "Menu groups" });
    expect(nav.className).not.toContain("overflow-x-auto");
    expect(screen.getByRole("button", { name: "Group 1" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Group 30" })).toBeNull();
    // Start: right arrow only, no left arrow.
    expect(screen.getByRole("button", { name: "Next groups" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Previous groups" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /More — all 30 menu groups/ }));
    expect(screen.getByRole("dialog", { name: "All menu groups" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Find a group"), { target: { value: "Group 30" } });
    fireEvent.click(screen.getByRole("button", { name: /Group 30/ }));
    expect(onSelect).toHaveBeenCalledWith(29);
    expect(container.querySelector("[data-tab-cue]")).toBeNull();
    setWidth(1024);
  });

  it("arrows shift the window; left appears only after moving", () => {
    setWidth(390);
    render(<GroupTabs groups={many} activeIdx={0} onSelect={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Next groups" }));
    expect(screen.getByRole("button", { name: "Previous groups" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Group 1" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Previous groups" }));
    expect(screen.getByRole("button", { name: "Group 1" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Previous groups" })).toBeNull();
    setWidth(1024);
  });

  it("current group is promoted into the phone window", () => {
    setWidth(390);
    render(<GroupTabs groups={groups} activeIdx={6} onSelect={() => {}} />);
    expect(screen.getByRole("button", { name: "Shakes" })).toHaveAttribute("aria-current", "true");
    setWidth(1024);
  });

  it("desktop: few groups all fit, no More, no arrows", () => {
    setWidth(1280);
    render(<GroupTabs groups={groups} activeIdx={0} onSelect={() => {}} />);
    for (const g of groups) expect(screen.getByRole("button", { name: g.name })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /More/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /groups$/ })).toBeNull();
    setWidth(1024);
  });

  it("desktop many groups: one carousel row + More, never wrapped rows", () => {
    setWidth(1280);
    render(<GroupTabs groups={many} activeIdx={0} onSelect={() => {}} />);
    expect(screen.getByRole("button", { name: /More — all 30/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Group 30" })).toBeNull();
    setWidth(1024);
  });
});
