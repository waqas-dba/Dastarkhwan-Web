import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ConfirmDialog, problemMessage } from "./index";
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
  it("maps concurrency_failure to plain words, bare or namespaced", () => {
    expect(problemMessage(new ApiProblem(409, "concurrency_failure", "raw"))).toBe(
      "That was already done. Please check the page again.",
    );
    expect(problemMessage(new ApiProblem(409, "subscription.concurrency_failure", "raw"))).toBe(
      "That was already done. Please check the page again.",
    );
  });
});
