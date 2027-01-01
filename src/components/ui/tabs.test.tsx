import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TabPanel, Tabs } from "./tabs";
import { Users } from "lucide-react";

function Harness() {
  const [value, setValue] = useState("one");
  return (
    <div>
      <Tabs
        idPrefix="demo"
        label="Demo"
        value={value}
        onChange={setValue}
        items={[
          { value: "one", label: "One" },
          { value: "two", label: "Two", disabled: true },
          { value: "three", label: "Three" },
        ]}
      />
      <TabPanel idPrefix="demo" value={value}>
        Panel {value}
      </TabPanel>
    </div>
  );
}

describe("Tabs (UX-023 APG pattern)", () => {
  it("wires tablist/tab/tabpanel with aria-selected, controls, labelledby", () => {
    render(<Harness />);
    expect(screen.getByRole("tablist", { name: "Demo" })).toBeTruthy();
    const one = screen.getByRole("tab", { name: "One" });
    const three = screen.getByRole("tab", { name: "Three" });
    expect(one).toHaveAttribute("aria-selected", "true");
    expect(three).toHaveAttribute("aria-selected", "false");
    expect(one).toHaveAttribute("aria-controls", "demo-panel-one");
    const panel = screen.getByRole("tabpanel");
    expect(panel).toHaveAttribute("id", "demo-panel-one");
    expect(panel).toHaveAttribute("aria-labelledby", "demo-tab-one");
    // Roving tabindex: only the selected tab is in the Tab order.
    expect(one).toHaveAttribute("tabindex", "0");
    expect(three).toHaveAttribute("tabindex", "-1");
  });

  it("arrow keys move focus + activate, skipping disabled, wrapping", () => {
    render(<Harness />);
    const one = screen.getByRole("tab", { name: "One" });
    const three = screen.getByRole("tab", { name: "Three" });
    one.focus();
    fireEvent.keyDown(one, { key: "ArrowRight" });
    // "Two" is disabled, so ArrowRight lands on Three and selects it.
    expect(document.activeElement).toBe(three);
    expect(three).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Panel three");
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "demo-tab-three");
    fireEvent.keyDown(three, { key: "ArrowRight" });
    expect(document.activeElement).toBe(one);
    fireEvent.keyDown(one, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(three);
  });

  it("Home/End jump to first/last enabled tab", () => {
    render(<Harness />);
    const one = screen.getByRole("tab", { name: "One" });
    const three = screen.getByRole("tab", { name: "Three" });
    one.focus();
    fireEvent.keyDown(one, { key: "End" });
    expect(document.activeElement).toBe(three);
    fireEvent.keyDown(three, { key: "Home" });
    expect(document.activeElement).toBe(one);
    expect(one).toHaveAttribute("aria-selected", "true");
  });

  it("tabs never scroll; group labels render once", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(
      <Tabs
        idPrefix="grp"
        label="Grouped"
        value="three"
        onChange={() => {}}
        variant="filled"
        items={[
          { value: "one", label: "One", group: "Identity" },
          { value: "two", label: "Two", group: "Identity" },
          { value: "three", label: "Three", group: "Selling" },
        ]}
      />,
    );
    expect(screen.getAllByText("Identity")).toHaveLength(1);
    expect(screen.getByText("Selling")).toBeTruthy();
    // Strip-local: scrollIntoView (which scrolls ancestors/page) unused.
    expect(scroll).not.toHaveBeenCalled();
  });

  it("no sideways scroll on any device: strip wraps/fits, no cue", () => {
    const { container } = render(
      <Tabs idPrefix="fit" label="Fit" value="one" onChange={() => {}}
        items={[{ value: "one", label: "One" }, { value: "two", label: "Two" }]} />,
    );
    const list = container.querySelector('[role="tablist"]') as HTMLElement;
    expect(list.className).toContain("flex-wrap");
    expect(list.className).not.toContain("overflow-x-auto");
    expect(container.querySelector("[data-tab-cue]")).toBeNull();
  });

  it("responsive: 4-5/long labels get a visible mobile section selector, desktop tabs stay", () => {
    const onChange = vi.fn();
    render(
      <Tabs
        idPrefix="branch"
        label="Branch settings"
        variant="underline"
        responsive
        value="details"
        onChange={onChange}
        items={[
          { value: "details", label: "Details" },
          { value: "ordering", label: "Ordering" },
          { value: "team", label: "Team & equipment" },
        ]}
      />,
    );
    const select = screen.getByRole("combobox", { name: "Branch settings" });
    expect(select.tagName).toBe("BUTTON"); // consistent searchable dropdown
    fireEvent.change(select, { target: { value: "ordering" } });
    expect(onChange).toHaveBeenCalledWith("ordering");
    // Underline workspace level: text-only, brand underline when active.
    expect(screen.getByRole("tab", { name: "Details" }).className).toContain("border-brand");
  });

  it("responsive: absent-tab value shows no selection in the mobile selector", () => {
    render(
      <Tabs
        idPrefix="branch2"
        label="Branch settings"
        variant="underline"
        responsive
        value={"gone" as never}
        onChange={() => {}}
        items={[
          { value: "details", label: "Details" },
          { value: "ordering", label: "Ordering" },
          { value: "team", label: "Team & equipment" },
        ]}
      />,
    );
    const select = screen.getByRole("combobox", { name: "Branch settings" }) as HTMLButtonElement;
    expect(select.value).toBe("");
    expect(select).toHaveTextContent("Choose a section");
  });

  it("responsive: 2-3 short labels segment visibly, no selector, no hidden scroll", () => {
    render(
      <Tabs
        idPrefix="seg"
        label="Seg"
        variant="underline"
        responsive
        value="one"
        onChange={() => {}}
        items={[
          { value: "one", label: "One" },
          { value: "two", label: "Two" },
        ]}
      />,
    );
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByRole("tablist").className).toContain("max-md:grid-cols-2");
  });

  it("click still selects; density classes hold 44px until lg", () => {
    render(<Harness />);
    const three = screen.getByRole("tab", { name: "Three" });
    fireEvent.click(three);
    expect(three).toHaveAttribute("aria-selected", "true");
    expect(three.className).toContain("min-h-touch");
    expect(three.className).toContain("lg:min-h-control");
    expect(three.className).not.toContain("sm:min-h");
  });
});

describe("Tabs app variant (owner app-tabs-top)", () => {
  it("icon+short word, count badge, no selector", () => {
    render(
      <Tabs idPrefix="app" label="Menu sections" variant="app" value="extras" onChange={() => {}}
        items={[
          { value: "menu", label: "Menu", icon: Users },
          { value: "extras", label: "Extra choices", shortLabel: "Extras", icon: Users, count: 2, countTone: "action", ariaLabel: "Extra choices, 2 needing attention" },
        ]} />,
    );
    expect(screen.queryByRole("combobox")).toBeNull();
    // Label-in-name: phone-visible "Extras" is inside the name too.
    const tab = screen.getByRole("tab", { name: "Extras — Extra choices, 2 needing attention" });
    expect(tab.textContent).toContain("Extras");
    expect(tab.className).toContain("max-lg:flex-col");
    expect(tab.className).toContain("lg:border-t-accent");
    expect(tab.className).toContain("lg:bg-surface");
    expect(tab.getAttribute("aria-selected")).toBe("true");
  });
});

describe("Tabs useful app variant (device-adaptive)", () => {
  it("Alt+number jumps, dirty/status/count words in name + title, actions slot", () => {
    const onChange = vi.fn();
    render(
      <Tabs idPrefix="useful" label="Settings sections" variant="app" value="account"
        onChange={onChange} actions={<button type="button">Add food</button>}
        items={[
          { value: "account", label: "My account", shortLabel: "Account", icon: Users, dirty: true },
          { value: "prefs", label: "Preferences", shortLabel: "Look", icon: Users, status: "setup", statusLabel: "needs a check" },
          { value: "bills", label: "Bills", icon: Users, count: 2, countTone: "action", countLabel: "bills to pay" },
        ]} />,
    );
    expect(screen.getByRole("tab", { name: "My account, unsaved changes" })).toBeTruthy();
    // "Look" is the phone-visible word — it must be in the name.
    expect(screen.getByRole("tab", { name: "Look — Preferences, needs a check" })).toBeTruthy();
    const bills = screen.getByRole("tab", { name: "Bills, 2 bills to pay" });
    expect(bills.getAttribute("title")).toContain("Alt+3");
    expect(screen.getByRole("button", { name: "Add food" })).toBeTruthy();
    // Overlap fix: with tools beside them, folder tabs never shrink
    // below label width; tools wrap as a unit (max-w-full).
    const strip = screen.getByRole("tablist", { name: "Settings sections" });
    expect(strip.className).toContain("lg:flex-none");
    expect(strip.className).not.toContain("min-w-0 flex-1");
    expect(screen.getByRole("tab", { name: /My account/ }).className).toContain("lg:shrink-0");
    expect(screen.getByRole("tab", { name: /My account/ }).className).toContain("max-lg:min-h-[52px]");
    expect(screen.getByRole("tab", { name: /My account/ }).className).toContain("lg:min-h-[40px]");
    const toolsWrap = screen.getByRole("button", { name: "Add food" }).parentElement!;
    expect(toolsWrap.className).toContain("flex-wrap");
    expect(toolsWrap.className).toContain("max-w-full");
    expect(toolsWrap.className).not.toContain("shrink-0");
    fireEvent.keyDown(window, { key: "3", altKey: true });
    expect(onChange).toHaveBeenCalledWith("bills");
    fireEvent.keyDown(window, { key: "9", altKey: true });
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe("Tabs overflow More sheet (owner 2026-12-31 Shop sections)", () => {
  const many = [
    "Branches", "Delivery", "Tables", "Details", "Online", "Look",
    "Policies", "Tax", "Area", "Domain", "Business",
  ].map((label) => ({
    value: label.toLowerCase(),
    label,
    shortLabel: label,
    icon: Users,
    fact: `${label} fact`,
  }));
  function ManyHarness({ initial = "branches" }: { initial?: string }) {
    const [value, setValue] = useState(initial);
    return (
      <Tabs
        idPrefix="shop"
        label="Shop sections"
        variant="app"
        overflowSheetTitle="All shop sections"
        value={value}
        onChange={setValue}
        items={many}
      />
    );
  }
  const setWidth = (w: number) => {
    Object.defineProperty(window, "innerWidth", { value: w, configurable: true });
    fireEvent(window, new Event("resize"));
  };

  it("phone: first 4 + More, searchable sheet lists overflow, tap opens section", () => {
    setWidth(390);
    render(<ManyHarness />);
    const strip = screen.getByRole("tablist", { name: "Shop sections" });
    expect(strip.querySelectorAll('[role="tab"]')).toHaveLength(4);
    expect(screen.getByRole("tab", { name: "Branches" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Business" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /More — All shop sections/ }));
    expect(screen.getByRole("dialog", { name: "All shop sections" })).toBeTruthy();
    expect(screen.getByText("Business fact")).toBeTruthy();
    fireEvent.click(screen.getByRole("option", { name: /Business/ }));
    // Current section promoted into the row, sheet closed.
    expect(screen.queryByRole("dialog", { name: "All shop sections" })).toBeNull();
    const promoted = screen.getByRole("tab", { name: "Business" });
    expect(promoted.getAttribute("aria-selected")).toBe("true");
    expect(strip.querySelectorAll('[role="tab"]')).toHaveLength(4);
    setWidth(1024);
  });

  it("many app tabs without a sheet title still use More, never scroll", () => {
    setWidth(390);
    render(
      <Tabs idPrefix="many" label="Branch sections" variant="app" value="a" onChange={() => {}}
        items={["a", "b", "c", "d", "e", "f", "g"].map((v) => ({ value: v, label: v.toUpperCase(), icon: Users }))} />,
    );
    const strip = screen.getByRole("tablist", { name: "Branch sections" });
    expect(strip.querySelectorAll('[role="tab"]')).toHaveLength(4);
    expect(strip.className).not.toContain("overflow-x-auto");
    fireEvent.click(screen.getByRole("button", { name: /More — Branch sections/ }));
    expect(screen.getByRole("dialog", { name: "Branch sections" })).toBeTruthy();
    setWidth(1024);
  });

  it("tablet: first 6 + More; desktop: 8 folder tabs + More (fit-or-More)", () => {
    setWidth(834);
    const { rerender } = render(<ManyHarness />);
    expect(screen.getByRole("tablist").querySelectorAll('[role="tab"]')).toHaveLength(6);
    expect(screen.getByRole("button", { name: /More — All shop sections/ })).toBeTruthy();
    setWidth(1280);
    rerender(<ManyHarness />);
    expect(screen.getByRole("tablist").querySelectorAll('[role="tab"]')).toHaveLength(8);
    expect(screen.getByRole("button", { name: /More — All shop sections, 3 more/ })).toBeTruthy();
    // Tabs never scroll on any device (owner 2026-12-31): no
    // overflow-x-auto anywhere, tabs shrink/flex to fit.
    const strip = screen.getByRole("tablist");
    expect(strip.className).not.toContain("overflow-x-auto");
    const tab = screen.getByRole("tab", { name: "Branches" });
    expect(tab.className).toContain("lg:h-[40px]");
    expect(tab.className).toContain("lg:min-w-0");
    setWidth(1024);
  });
});
