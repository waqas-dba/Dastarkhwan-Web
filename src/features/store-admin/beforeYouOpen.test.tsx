import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { BeforeYouOpen } from "./BeforeYouOpen";
import type { ChecklistItem } from "./completeness";

/** Lane D (Phase 1 / D2b): BeforeYouOpen is a shared-Checklist
 *  consumer — summary and rows derive from the same items, exactly
 *  one next action is emphasised, and unreadable facts stay
 *  "Could not check" instead of masquerading as missing or done. */
const items: ChecklistItem[] = [
  { id: "contact", label: "Phone number customers can reach", done: true },
  { id: "hours", label: "Opening hours", done: false, unknown: true, fixHref: "/app/store/branches/b1/hours", fixLabel: "Set hours" },
  { id: "menu", label: "Menu live with at least one food", done: false, fixHref: "/app/menu/builder", fixLabel: "Go to menu" },
  { id: "plan", label: "Your plan is on", done: false, fixHref: "/app/subscription", fixLabel: "Open Plan & bills" },
];

describe("BeforeYouOpen (shared Checklist)", () => {
  it("summary names the one next needed step; unknown is Could not check, not next", () => {
    render(
      <MemoryRouter>
        <BeforeYouOpen items={items} />
      </MemoryRouter>,
    );
    expect(screen.getByText("1 of 4 done — next: Menu live with at least one food")).toBeInTheDocument();
    expect(screen.getByText("Could not check")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Check it" })).toHaveAttribute("href", "/app/store/branches/b1/hours");
    const next = screen.getAllByText(/Menu live with at least one food/).map((el) => el.closest("li")).find(Boolean)!;
    expect(next).toHaveAttribute("data-next", "true");
    expect(screen.getByText(/Your plan is on/).closest("li")).not.toHaveAttribute("data-next");
    expect(screen.getByRole("list", { name: "Before you open" })).toBeInTheDocument();
  });

  it("unknown-only remainder never claims all done", () => {
    render(
      <MemoryRouter>
        <BeforeYouOpen items={items.slice(0, 2)} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/could not check some steps/)).toBeInTheDocument();
    expect(screen.queryByText(/Everything is ready/)).toBeNull();
  });

  it("unknown shows Retry when the caller can re-read (UX-SM-01)", () => {
    const onRetry = vi.fn();
    render(
      <MemoryRouter>
        <BeforeYouOpen items={items.slice(0, 2)} onRetry={onRetry} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Needed")).toBeNull();
  });

  it("complete list says ready and shows no fix actions", () => {
    render(
      <MemoryRouter>
        <BeforeYouOpen items={items.map((i) => ({ ...i, done: true, unknown: false }))} />
      </MemoryRouter>,
    );
    expect(screen.getByText("All 4 needed steps done.")).toBeInTheDocument();
    expect(screen.getByText(/Everything is ready/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
