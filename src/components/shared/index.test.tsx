import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ConfirmDialog, EmptyState, ErrorState, ErrorSummary, Field, FilterBar, FilterField, HeaderSlotProvider, InlineField, JourneyBar, PageHeader, PageHeaderSlot, Pager, SaveStatus, SectionCard, TableShell, TabTools, TabToolsSlot, problemMessage, tdCls, thCls } from "./index";
import { MemoryRouter } from "react-router-dom";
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

describe("ErrorSummary + ConfirmDialog summary (UX-SM-01 SM-08)", () => {
  it("summary focuses itself, items focus their field, wording identical", () => {
    render(
      <div>
        <ErrorSummary errors={[{ fieldId: "tax", message: "Tax must be a number." }]} />
        <input id="tax" defaultValue="abc" />
      </div>,
    );
    expect(screen.getByRole("heading", { name: "There is a problem" })).toBeInTheDocument();
    expect(document.activeElement).toHaveAttribute("aria-label", "There is a problem");
    fireEvent.click(screen.getByRole("button", { name: "Tax must be a number." }));
    expect(document.activeElement).toBe(document.getElementById("tax"));
    expect((document.getElementById("tax") as HTMLInputElement).value).toBe("abc");
  });
  it("confirm shows old to new rows", () => {
    render(
      <ConfirmDialog open title="Change tax?" body="New orders only." confirmLabel="Save"
        summary={[{ label: "Tax", from: "5%", to: "8%" }]} onConfirm={vi.fn()} onClose={vi.fn()} />,
    );
    expect(screen.getByText("Tax:")).toBeInTheDocument();
    expect(screen.getByText("5%")).toBeInTheDocument();
    expect(screen.getByText("8%")).toBeInTheDocument();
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
  it("PageHeader exact compact pattern: title + chip + info, verbose behind info, Back C", () => {
    const { rerender } = render(
      <PageHeader
        title="Your menu"
        chip="Live"
        scope="Whole shop — one menu, branch prices can differ"
        subtitle="Live for customers."
        action={<button type="button">Add food</button>}
      />,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Your menu" })).toBeInTheDocument();
    expect(screen.getByText("Live")).toBeInTheDocument();
    // Verbose scope/subtitle are NOT stacked lines; they sit behind (i).
    expect(screen.queryByText(/branch prices can differ/)).toBeNull();
    expect(screen.queryByText("Live for customers.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Your menu/ }));
    expect(screen.getByText(/Live for customers\. Whole shop/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Back/ })).toBeNull();
    rerender(
      <MemoryRouter>
        <PageHeader title="Shop profile" back={{ to: "/app/store?tab=branches", label: "Back to Shop" }} />
      </MemoryRouter>,
    );
    const back = screen.getByRole("link", { name: "Back to Shop" });
    expect(back).toHaveAttribute("href", "/app/store?tab=branches");
    // Icon-only Back (owner 2027-01-01): no visible text, destination
    // in accessible label + tooltip.
    expect(back.textContent).toBe("");
    expect(back).toHaveAttribute("title", "Back to Shop");
    rerender(<PageHeader embedded title="Branches" />);
    expect(screen.getByRole("heading", { level: 2, name: "Branches" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });

  it("PageHeader compact: title/chip/info order, action wraps naturally (no forced own row)", () => {
    render(
      <PageHeader
        compact
        title="Your menu"
        chip="Live"
        subtitle="Everything you sell."
        action={<button type="button">See as customer</button>}
      />,
    );
    const heading = screen.getByRole("heading", { name: "Your menu" });
    const chip = screen.getByText("Live");
    const info = screen.getByRole("button", { name: /Your menu/ });
    expect(heading.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chip.compareDocumentPosition(info) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const header = document.querySelector("[data-compact-header]")!;
    expect(header.className).toContain("lg:min-h-0");
    const actionWrap = screen.getByRole("button", { name: "See as customer" }).parentElement!;
    expect(actionWrap.className).not.toContain("basis-full");
  });

  it("PageHeader portals above tabs and TabTools into the tab row", () => {
    render(
      <HeaderSlotProvider>
        <PageHeaderSlot />
        <nav aria-label="Menu sections">
          Menu Foods <TabToolsSlot />
        </nav>
        <PageHeader title="Your menu" chip="Live" />
        <TabTools>
          <button type="button">Add group</button>
        </TabTools>
      </HeaderSlotProvider>,
    );
    const heading = screen.getByRole("heading", { name: "Your menu" });
    const nav = screen.getByRole("navigation", { name: "Menu sections" });
    // Row 1 (title) before Row 2 (tabs); tools inside the tab row.
    expect(heading.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(nav.contains(screen.getByRole("button", { name: "Add group" }))).toBe(true);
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
    expect(stat.className).toContain("mb-section");
    expect(screen.getByLabelText("Careful").className).toContain("mb-6");
    expect(screen.getByLabelText("Careful").className).not.toContain("mb-3");
    // P3/DS-02: warning tint is the soft token, not an ad-hoc alpha.
    expect(screen.getByLabelText("Careful").className).toContain("bg-warning-soft");
    expect(screen.getByLabelText("Careful").className).not.toContain("bg-warning/10");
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
    expect(table.className).toContain("mb-section");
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
    expect(screen.getByText("Burger").className).toContain("text-body");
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

  it("SaveStatus pristine never claims a save or live-now before any save", () => {
    const { rerender } = render(
      <SaveStatus state="pristine" what="Delivery settings" model="live-now" />,
    );
    expect(screen.getByText("Delivery settings — no changes to save.")).toBeInTheDocument();
    expect(screen.queryByText(/customers see it now/)).toBeNull();
    expect(screen.queryByText(/saved/)).toBeNull();
    // After an actual save the live-now sentence is the wording.
    rerender(<SaveStatus state="saved" what="Delivery settings" model="live-now" />);
    expect(
      screen.getByText("Delivery settings saved — customers see it now."),
    ).toBeInTheDocument();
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

describe("Field example slot + required/optional semantics (Phase 1)", () => {
  it("example = format above the field, helper = consequence below, both aria-wired in order", () => {
    render(
      <Field label="Mobile number" htmlFor="mob" example="0300 1234567" helper="Customers see this number." error="Write the full number.">
        <input id="mob" />
      </Field>,
    );
    const input = screen.getByLabelText(/Mobile number/);
    expect(screen.getByText("Example: 0300 1234567")).toBeVisible();
    expect(screen.getByText("Customers see this number.")).toBeVisible();
    expect(input.getAttribute("aria-describedby")).toBe("mob-example mob-help mob-error");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    // Example sits between label and field (visible before typing).
    const example = document.getElementById("mob-example")!;
    expect(example.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("existing call shape unchanged: no example, no marker, helper/error wiring as before", () => {
    render(
      <Field label="Food name" htmlFor="food" helper="Customers see this.">
        <input id="food" />
      </Field>,
    );
    expect(screen.queryByText(/Example:/)).toBeNull();
    expect(screen.queryByText("(optional)")).toBeNull();
    expect(screen.queryByText("(needed)")).toBeNull();
    expect(screen.getByLabelText(/Food name/).getAttribute("aria-describedby")).toBe("food-help");
    expect(screen.getByLabelText(/Food name/).getAttribute("aria-required")).toBeNull();
  });

  it("optional marks (optional); required marks (needed) in words + aria-required; optional wins", () => {
    const { rerender } = render(
      <Field label="Description" htmlFor="desc" optional>
        <input id="desc" />
      </Field>,
    );
    expect(screen.getByText("(optional)")).toBeInTheDocument();
    rerender(
      <Field label="Price (Rs.)" htmlFor="price" required>
        <input id="price" />
      </Field>,
    );
    expect(screen.getByText("(needed)")).toBeInTheDocument();
    expect(screen.getByLabelText(/Price/).getAttribute("aria-required")).toBe("true");
    rerender(
      <Field label="Price (Rs.)" htmlFor="price" required optional>
        <input id="price" />
      </Field>,
    );
    expect(screen.getByText("(optional)")).toBeInTheDocument();
    expect(screen.queryByText("(needed)")).toBeNull();
    expect(screen.getByLabelText(/Price/).getAttribute("aria-required")).toBeNull();
  });

  it("merges with a describedby the control already carries", () => {
    render(
      <>
        <p id="extra-note">Shared with 14 foods.</p>
        <Field label="Choice name" htmlFor="choice" helper="Customers pick one.">
          <input id="choice" aria-describedby="extra-note" />
        </Field>
      </>,
    );
    expect(screen.getByLabelText(/Choice name/).getAttribute("aria-describedby")).toBe("extra-note choice-help");
  });

  it("array children [input, error]: only the id-matching control is injected, existing describedby merged", () => {
    render(
      <Field label="Food name" htmlFor="pname" example="Chicken Burger" helper="Customers see this.">
        <input id="pname" aria-describedby="pname-error" aria-invalid />
        <p id="pname-error" role="alert">Write the food name.</p>
      </Field>,
    );
    const input = screen.getByLabelText(/Food name/);
    // Existing id kept first, example/helper merged in, no duplicates.
    expect(input.getAttribute("aria-describedby")).toBe("pname-error pname-example pname-help");
    const error = document.getElementById("pname-error")!;
    expect(error.getAttribute("aria-describedby")).toBeNull();
    expect(error.getAttribute("aria-invalid")).toBeNull();
  });

  it("array children [input, datalist]: helper reaches the input, datalist untouched", () => {
    render(
      <Field label="City" htmlFor="city" helper="Customers pick their city first, then your branch.">
        <input id="city" list="known-cities" />
        <datalist id="known-cities">
          <option value="Lahore" />
        </datalist>
      </Field>,
    );
    expect(screen.getByLabelText(/City/).getAttribute("aria-describedby")).toBe("city-help");
    expect(document.getElementById("known-cities")!.getAttribute("aria-describedby")).toBeNull();
  });

  it("single child unchanged: example/helper/error wired exactly as before", () => {
    render(
      <Field label="Price (Rs.)" htmlFor="pprice" example="450" helper="Leave empty if sizes have the prices." error="Write a price.">
        <input id="pprice" />
      </Field>,
    );
    const input = screen.getByLabelText(/Price/);
    expect(input.getAttribute("aria-describedby")).toBe("pprice-example pprice-help pprice-error");
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });
});

describe("InlineField (visible mini-label for row editors)", () => {
  it("label is visible and tied, error/helper/example wired, compact", () => {
    render(
      <InlineField label="Extra price (Rs.)" htmlFor="xp" example="50" error="Write a price, like 50.">
        <input id="xp" className="min-h-touch lg:min-h-control" />
      </InlineField>,
    );
    const label = screen.getByText(/Extra price/);
    expect(label).toBeVisible();
    expect(label.className).toContain("text-caption");
    const input = screen.getByLabelText(/Extra price/);
    expect(input.getAttribute("aria-describedby")).toBe("xp-example xp-error");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Example: 50")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Write a price, like 50.");
  });
});

describe("EmptyState four kinds (Phase 1)", () => {
  it("each kind renders its kind marker, body and action", () => {
    const { container, rerender } = render(
      <EmptyState kind="first-run" title="No groups yet" body="Groups hold your foods, like Burgers and Pizza." action={<button>Add group</button>} />,
    );
    expect(container.querySelector("[data-empty-kind]")).toHaveAttribute("data-empty-kind", "first-run");
    expect(screen.getByRole("button", { name: "Add group" })).toBeInTheDocument();
    rerender(<EmptyState kind="filtered" title="No food matches 'piza'" action={<button>Clear search</button>} />);
    expect(container.querySelector("[data-empty-kind]")).toHaveAttribute("data-empty-kind", "filtered");
    rerender(<EmptyState kind="waiting" title="No orders yet" body="New orders will appear here." />);
    expect(container.querySelector("[data-empty-kind]")).toHaveAttribute("data-empty-kind", "waiting");
    rerender(<EmptyState kind="blocked" title="Phone alerts are not in your plan" body="Choose a plan with phone alerts under Plan & bills." action={<button>See Plan & bills</button>} />);
    expect(container.querySelector("[data-empty-kind]")).toHaveAttribute("data-empty-kind", "blocked");
  });

  it("backward compatible: kind omitted defaults by action presence, title-only still renders", () => {
    const { container, rerender } = render(<EmptyState title="Nothing here" body="Add the first one." action={<button>Add</button>} />);
    expect(container.querySelector("[data-empty-kind]")).toHaveAttribute("data-empty-kind", "first-run");
    rerender(<EmptyState title="Nothing here yet" />);
    expect(container.querySelector("[data-empty-kind]")).toHaveAttribute("data-empty-kind", "waiting");
    expect(screen.getByText("Nothing here yet")).toBeInTheDocument();
  });

  it("as=h2 makes the title a heading when the empty state heads the section", () => {
    render(<EmptyState kind="waiting" as="h2" title="No orders yet" body="New orders will appear here." />);
    expect(screen.getByRole("heading", { level: 2, name: "No orders yet" })).toBeInTheDocument();
  });
});
