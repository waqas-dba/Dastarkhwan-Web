import { describe, expect, it } from "vitest";
import { circuitPollDelay, pollDelayMs, visibleRefetchInterval } from "./polling";

describe("visibleRefetchInterval (Q-01)", () => {
  it("always arms the interval — TanStack pauses it in background and resumes on return", () => {
    const interval = visibleRefetchInterval(60_000);
    expect(interval()).toBe(60_000);
    // Even while hidden: returning false would disarm the timer for
    // good (the stale-across-closing-time bug).
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    expect(interval()).toBe(60_000);
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
  });
});

describe("circuitPollDelay (NET-01)", () => {
  it("healthy cadence unchanged when the circuit is closed", () => {
    expect(circuitPollDelay(5_000, 0, 1_000)).toBe(5_000);
    expect(circuitPollDelay(5_000, 900, 1_000)).toBe(5_000);
  });
  it("stretches past the cooldown while the circuit is open, never disarms", () => {
    expect(circuitPollDelay(5_000, 31_000, 1_000)).toBe(30_250);
    expect(circuitPollDelay(60_000, 31_000, 1_000)).toBe(60_000);
  });
});

describe("pollDelayMs (Q-01 backoff + jitter)", () => {
  const mid = () => 0.5; // jitter factor exactly 1
  it("healthy cadence is the base delay", () => {
    expect(pollDelayMs(0, 30_000, mid)).toBe(30_000);
  });
  it("backs off exponentially and caps at two minutes", () => {
    expect(pollDelayMs(1, 30_000, mid)).toBe(60_000);
    expect(pollDelayMs(2, 30_000, mid)).toBe(120_000);
    expect(pollDelayMs(9, 30_000, mid)).toBe(120_000);
  });
  it("jitter stays within ±10%", () => {
    expect(pollDelayMs(0, 30_000, () => 0)).toBe(27_000);
    expect(pollDelayMs(0, 30_000, () => 1)).toBe(33_000);
  });
});
