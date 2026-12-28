import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Chip, CountBadge, SLOW_LOADING_MS, SkeletonPage } from "./misc";

/** Owner stuck-skeleton report 2026-12-18: a placeholder must never sit
 *  silent forever. SkeletonPage explains itself and offers a reload
 *  after SLOW_LOADING_MS, and stays quiet before that. */
describe("SkeletonPage slow escalation", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays a plain skeleton while loading is still normal", () => {
    vi.useFakeTimers();
    render(<SkeletonPage />);
    act(() => {
      vi.advanceTimersByTime(SLOW_LOADING_MS - 1);
    });
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reload the page" })).not.toBeInTheDocument();
  });

  it("names the problem and offers a reload when loading drags on", () => {
    vi.useFakeTimers();
    render(<SkeletonPage />);
    act(() => {
      vi.advanceTimersByTime(SLOW_LOADING_MS);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/taking longer than usual/i);
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeInTheDocument();
  });
});

describe("CountBadge cap (U-05)", () => {
  it("caps the visible count at 99+ and keeps the exact count for screen readers", () => {
    render(<CountBadge count={150} />);
    expect(screen.getByText("99+")).toBeInTheDocument();
    expect(screen.getByText("150 unread")).toBeInTheDocument();
  });

  it("shows small counts exactly and hides zero", () => {
    const { rerender } = render(<CountBadge count={3} />);
    expect(screen.getByText("3", { selector: "[aria-hidden]" })).toBeInTheDocument();
    rerender(<CountBadge count={0} />);
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });
});

describe("DS-06 CountBadge tones and incomplete counts", () => {
  it("brand tone is the information-count fill; danger stays the default", () => {
    const { rerender } = render(<CountBadge count={2} tone="brand" label="items in cart" />);
    expect(screen.getByText("2 items in cart").closest("[data-count-badge]")?.className).toContain("bg-brand");
    rerender(<CountBadge count={2} />);
    expect(screen.getByText("2 unread").closest("[data-count-badge]")?.className).toContain("bg-danger");
  });

  it("renders an incomplete count at zero only with a display override", () => {
    render(<CountBadge count={0} display="?" ariaLabel="Waiting count is not complete" />);
    expect(screen.getByLabelText("Waiting count is not complete")).toHaveTextContent("?");
  });
});

describe("DS-06 Chip", () => {
  it("selected chip is pressed, brand-filled with on-brand text and a check", () => {
    render(
      <Chip selected onClick={() => {}}>
        Burgers
      </Chip>,
    );
    const chip = screen.getByRole("button", { name: /Burgers/ });
    expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(chip.className).toContain("min-h-touch");
    expect(chip.firstElementChild?.className).toContain("h-9");
    expect(chip.firstElementChild?.className).toContain("bg-brand");
    expect(chip.firstElementChild?.className).toContain("text-on-brand");
    expect(chip.querySelector("svg")).not.toBeNull();
  });

  it("unselected chip is an outline with no check; dashed means creates", () => {
    render(
      <Chip dashed selected={false} onClick={() => {}}>
        + New group
      </Chip>,
    );
    const chip = screen.getByRole("button", { name: /New group/ });
    expect(chip).toHaveAttribute("aria-pressed", "false");
    expect(chip.firstElementChild?.className).toContain("border-dashed");
    expect(chip.querySelector("svg")).toBeNull();
  });
});
