import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ConfirmDialog, ErrorState, FilterBar, FilterField, JourneyBar, PageHeader, Pager, SaveStatus, SectionCard, TableShell, problemMessage, tdCls, thCls } from "./index";
import { noteNetworkFailure, resetServerDownCircuit } from "@/lib/api/circuit";
import { CountBadge } from "@/components/ui/misc";
import { ApiProblem } from "@/lib/api/problem";

describe("ConfirmDialog", () => {
  it("renders children between the body and the buttons", () => {
    render(
      <ConfirmDialog
        open
        title="Cancel your plan?"
        body="Your plan will end."
        confirmLabel="Yes, cancel"
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      >
        <label htmlFor="why">Why?</label>
        <textarea id="why" />
      </ConfirmDialog>,
    );
    expect(screen.getByText("Your plan will end.")).toBeInTheDocument();
    expect(screen.getByLabelText("Why?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Yes, cancel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go back" })).toBeInTheDocument();
  });

  it("without children it behaves as before (typed gate intact)", () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Delete?"
        body="This cannot be undone."
        confirmLabel="Delete"
        typed="DELETE"
        onConfirm={onConfirm}
        onClose={vi.fn()}
      />,
    );
    const confirm = screen.getByRole("button", { name: "Delete" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Type/), { target: { value: "DELETE" } });
    expect(confirm).not.toBeDisabled();
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe("problemMessage", () => {
  it("deals/reports entitlement refusals are plain, with what still works", () => {
    expect(problemMessage(new ApiProblem(403, "catalog.deals_not_entitled", "raw"))).toMatch(
      /does not include deals.*existing deals keep working/i,
    );
    expect(problemMessage(new ApiProblem(403, "orders.reports_not_entitled", "raw"))).toMatch(
      /Advanced reports are not included.*basic summary/i,
    );
  });

  it("maps concurrency_failure to plain words, bare or namespaced", () => {
    expect(problemMessage(new ApiProblem(409, "concurrency_failure", "raw"))).toBe(
      "That was already done. Please check the page again.",
    );
    expect(problemMessage(new ApiProblem(409, "subscription.concurrency_failure", "raw"))).toBe(
      "That was already done. Please check the page again.",
    );
  });

  it("shows the plain media quota / unreadable-picture refusal with its numbers (MVP-02/03)", () => {
    expect(problemMessage(new ApiProblem(413, "media.quota_exceeded",
      "Photo space is full: 500 MB of 500 MB used. Delete pictures you no longer use, then try again.")))
      .toContain("Photo space is full: 500 MB of 500 MB used.");
    expect(problemMessage(new ApiProblem(400, "media.image_unreadable",
      "This picture could not be read safely. Please try a different JPG, PNG or WebP picture.")))
      .toContain("could not be read safely");
  });
});

describe("P0 header/scope + card contract", () => {
  it("PageHeader: one h1, one scope line; embedded is h2", () => {
    const { rerender } = render(<PageHeader title="Orders" scope="Show branch: Main" />);
    expect(screen.getByRole("heading", { level: 1, name: "Orders" })).toBeInTheDocument();
    expect(screen.getAllByText("Show branch: Main")).toHaveLength(1);
    rerender(<PageHeader embedded title="Branches" />);
    expect(screen.getByRole("heading", { level: 2, name: "Branches" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });

  it("SectionCard variants share one shape; layout class keeps spacing", () => {
    render(
      <>
        <SectionCard title="Sales" variant="stat">1</SectionCard>
        <SectionCard ariaLabel="Careful" variant="warning" className="mb-6">2</SectionCard>
        <SectionCard ariaLabel="Delete" variant="danger">3</SectionCard>
      </>,
    );
    const stat = screen.getByLabelText("Sales");
    expect(stat.className).toContain("rounded-card");
    expect(stat.className).toContain("mb-3");
    expect(screen.getByLabelText("Careful").className).toContain("mb-6");
    expect(screen.getByLabelText("Careful").className).not.toContain("mb-3");
    expect(screen.getByLabelText("Delete").className).toContain("border-danger/40");
  });

  it("SectionCard emphasis + role restored; mt-* does not cancel mb-3", () => {
    render(
      <>
        <SectionCard ariaLabel="Finish" variant="emphasis" className="mb-0">x</SectionCard>
        <SectionCard ariaLabel="Table" role="note" className="mt-4">y</SectionCard>
      </>,
    );
    const finish = screen.getByLabelText("Finish");
    expect(finish.className).toContain("border-2");
    expect(finish.className).toContain("border-brand/60");
    expect(finish.className).not.toContain("mb-3");
    const table = screen.getByRole("note", { name: "Table" });
    expect(table.className).toContain("mt-4");
    expect(table.className).toContain("mb-3");
  });

  it("CountBadge: one geometry, nothing at zero", () => {
    const { container, rerender } = render(<CountBadge count={0} />);
    expect(container.querySelector("[data-count-badge]")).toBeNull();
    rerender(<CountBadge count={3} />);
    const badge = container.querySelector("[data-count-badge]")!;
    // Accessible count, not number alone: "3 unread" for screen readers.
    expect(badge.textContent).toContain("3 unread");
    expect(screen.getByText("3 unread").className).toContain("sr-only");
    expect(badge.className).toContain("rounded-badge");
    expect(badge.className).toContain("h-5");
  });
});

describe("P1 table/pager/filter/journey/save standard", () => {
  it("Pager says range + total + page, and pages both ways", () => {
    const onPage = vi.fn();
    render(<Pager page={2} pageSize={30} totalCount={128} shownCount={30} noun="foods" onPage={onPage} />);
    expect(screen.getByText("Showing 31–60 of 128 foods · page 2 of 5")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(onPage).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onPage).toHaveBeenCalledWith(3);
  });

  it("Pager on one page still says the total; empty renders nothing", () => {
    const { rerender } = render(<Pager page={1} pageSize={30} totalCount={7} noun="foods" onPage={vi.fn()} />);
    expect(screen.getByText("Showing 1–7 of 7 foods")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    rerender(<Pager page={1} pageSize={30} totalCount={0} noun="foods" onPage={vi.fn()} />);
    expect(screen.queryByText(/Showing/)).toBeNull();
  });

  it("TableShell carries a caption and the shared th/td classes", () => {
    render(
      <TableShell caption="Foods">
        <thead><tr><th className={thCls}>Food</th></tr></thead>
        <tbody><tr><td className={tdCls}>Burger</td></tr></tbody>
      </TableShell>,
    );
    expect(screen.getByRole("table", { name: "Foods" })).toBeInTheDocument();
    expect(screen.getByText("Burger").className).toContain("text-sm");
  });

  it("FilterField label is visible and tied to its control", () => {
    render(
      <FilterBar label="Order filters">
        <FilterField label="Show branch" htmlFor="fb-branch">
          <select id="fb-branch"><option>All branches</option></select>
        </FilterField>
      </FilterBar>,
    );
    expect(screen.getByLabelText("Show branch")).toBeInTheDocument();
    expect(screen.getByText("Show branch")).toBeVisible();
  });

  it("JourneyBar names the current step and ticks finished ones", () => {
    render(<JourneyBar label="Menu steps" steps={["Draft", "Check", "Preview", "Put live"]} current={1} />);
    expect(screen.getByText(/Check/).closest("[aria-current]")).toHaveAttribute("aria-current", "step");
    expect(screen.getByText("(done)")).toBeInTheDocument();
    expect(screen.getByText("(you are here)")).toBeInTheDocument();
  });

  it("SaveStatus uses one wording for unsaved/saving/saved", () => {
    const { rerender } = render(<SaveStatus state="unsaved" />);
    expect(screen.getByText(/Unsaved changes/)).toBeInTheDocument();
    rerender(<SaveStatus state="saving" />);
    expect(screen.getByText("Saving…")).toBeInTheDocument();
    rerender(<SaveStatus state="saved" what="Shop details" />);
    expect(screen.getByText("Shop details saved.")).toBeInTheDocument();
  });
});

describe("ErrorState retry dedupe (server-down banner is the single CTA)", () => {
  afterEach(() => {
    act(() => resetServerDownCircuit());
  });

  it("shows its own Try again while the server is reachable", () => {
    const onRetry = vi.fn();
    render(<ErrorState message="We could not reach the server." onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("suppresses the local button while the circuit is open, plain error retained, and restores it after", () => {
    render(<ErrorState message="We could not reach the server." onRetry={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    // Three consecutive network failures open the circuit — the
    // global banner (with its own "Try again now") takes over.
    act(() => {
      noteNetworkFailure();
      noteNetworkFailure();
      noteNetworkFailure();
    });
    expect(screen.getByRole("alert")).toHaveTextContent("We could not reach the server.");
    expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();
    act(() => resetServerDownCircuit());
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
