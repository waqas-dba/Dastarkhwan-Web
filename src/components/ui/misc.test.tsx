import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CountBadge, SLOW_LOADING_MS, SkeletonPage } from "./misc";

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
