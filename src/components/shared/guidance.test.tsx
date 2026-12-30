import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Checklist, ChecklistSummary, StickyActionBar, stickyActionBarContentClass, type ChecklistItem } from "./guidance";

const items: ChecklistItem[] = [
  { id: "plan", label: "Choose a plan", state: "done" },
  { id: "group", label: "Add a group", state: "blocked", consequence: "Foods need a group, like Burgers.", action: <a href="/menu/groups">Add group</a> },
  { id: "food", label: "Add a food", state: "blocked", action: <a href="/menu/foods">Add food</a> },
  { id: "photo", label: "Add a shop photo", state: "optional", action: <a href="/shop/photo">Add photo</a> },
];

describe("Checklist + ChecklistSummary (one readiness truth)", () => {
  it("summary counts needed steps only and names the one next action", () => {
    render(<ChecklistSummary items={items} />);
    expect(screen.getByText("1 of 3 done — next: Add a group")).toBeInTheDocument();
  });

  it("all needed done: optional steps do not block the done line", () => {
    const done = items.map((i) => (i.state === "blocked" ? { ...i, state: "done" as const } : i));
    render(<ChecklistSummary items={done} />);
    expect(screen.getByText("All 3 needed steps done.")).toBeInTheDocument();
  });

  it("only optional / empty summaries stay truthful", () => {
    const { rerender } = render(<ChecklistSummary items={[{ id: "p", label: "Photo", state: "optional" }]} />);
    expect(screen.getByText(/Nothing needed/)).toBeInTheDocument();
    rerender(<ChecklistSummary items={[]} />);
    expect(screen.getByText("Nothing to do here yet.")).toBeInTheDocument();
  });

  it("rows carry icon+word state, consequence, scope and fix action; first blocked is next", () => {
    render(
      <Checklist
        label="Before you open"
        items={[...items.slice(0, 3), { id: "hours", label: "Set opening hours", state: "optional", scope: "Main Branch" }]}
      />,
    );
    expect(screen.getByRole("list", { name: "Before you open" })).toBeInTheDocument();
    expect(screen.getByText("Done")).toBeInTheDocument();
    expect(screen.getAllByText(/Needed/)).toHaveLength(2);
    expect(screen.getByText("Optional")).toBeInTheDocument();
    expect(screen.getByText("Foods need a group, like Burgers.")).toBeInTheDocument();
    expect(screen.getByText(/Main Branch/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add group" })).toBeInTheDocument();
    const next = screen.getByText(/Add a group/).closest("li")!;
    expect(next).toHaveAttribute("data-next", "true");
    expect(next).toHaveTextContent("(do this next)");
    expect(screen.getByText(/Add a food/).closest("li")).not.toHaveAttribute("data-next");
  });

  it("done items show no fix action even if one is passed", () => {
    render(<Checklist label="Setup" items={[{ id: "a", label: "Plan", state: "done", action: <a href="/x">Fix</a> }]} />);
    expect(screen.queryByRole("link", { name: "Fix" })).toBeNull();
  });
});

describe("StickyActionBar shell", () => {
  it("sticks above the phone bottom nav with safe-area, z-bar token, status + actions", () => {
    render(
      <StickyActionBar label="Save food" status={<span>Unsaved changes</span>}>
        <button>Save food</button>
      </StickyActionBar>,
    );
    const bar = screen.getByRole("group", { name: "Save food" });
    expect(bar.className).toContain("sticky");
    expect(bar.className).toContain("z-bar");
    expect(bar.className).toContain("bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))]");
    expect(bar.className).toContain("md:bottom-0");
    expect(bar.className).toContain("border-t");
    expect(bar.className).not.toContain("rounded-card");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save food" })).toBeInTheDocument();
  });

  it("without a bottom nav it sits at the safe-area bottom; content class clears it", () => {
    render(
      <StickyActionBar label="Save" aboveBottomNav={false}>
        <button>Save</button>
      </StickyActionBar>,
    );
    expect(screen.getByRole("group", { name: "Save" }).className).toContain(
      "bottom-0",
    );
    expect(stickyActionBarContentClass).toBe("pb-52 md:pb-36");
  });

  it("form inset + sticky=false is a static form-width bar at the form end (owner final)", () => {
    render(
      <StickyActionBar label="Save food" inset="form" sticky={false}>
        <button>Save</button>
      </StickyActionBar>,
    );
    const bar = screen.getByRole("group", { name: "Save food" });
    expect(bar.getAttribute("data-action-bar")).toBe("static");
    expect(bar.className).toContain("static");
    expect(bar.className).not.toContain("sticky");
    expect(bar.className).not.toContain("bottom-");
    expect(bar.className).toContain("rounded-card");
    expect(bar.className).not.toContain("-mx-3");
    expect(bar.className).not.toContain("lg:-mx-6");
  });

  it("in-card inset spans card padding, never page padding", () => {
    render(
      <StickyActionBar label="Save branch" inset="card">
        <button>Save</button>
      </StickyActionBar>,
    );
    const bar = screen.getByRole("group", { name: "Save branch" });
    expect(bar.className).toContain("-mx-[0.875rem]");
    expect(bar.className).not.toContain("lg:-mx-6");
  });
});
