import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTimers } from "./useTimers";

describe("useTimers", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("fires while mounted", () => {
    const fn = vi.fn();
    const { result } = renderHook(() => useTimers());
    act(() => {
      result.current(fn, 50);
    });
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("clears pending timers on unmount so they never touch a gone document", () => {
    const fn = vi.fn();
    const { result, unmount } = renderHook(() => useTimers());
    act(() => {
      result.current(fn, 50);
      result.current(fn, 100);
    });
    unmount();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(fn).not.toHaveBeenCalled();
  });
});
