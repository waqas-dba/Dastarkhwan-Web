import { describe, expect, it, vi } from "vitest";
import { ApiProblem } from "@/lib/api/problem";

const circuit = vi.hoisted(() => ({ down: false }));
vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async () => ({})),
}));
vi.mock("@/lib/api/circuit", () => ({
  isServerDown: () => circuit.down,
}));

import { FIRST_PAINT_TIMEOUT_MS, firstPaintRetry } from "./api";

/** WS-11 P0: hanging profile was 30s × 3 attempts ≈ 97s LCP. First
 *  paint now bounds at 8s × at most 2 attempts, no retry on a decided
 *  refusal, and none while the server-down circuit is open. */
describe("firstPaintRetry", () => {
  it("bounds first paint at 8s (was 30s × 3 attempts ≈ 97s)", () => {
    expect(FIRST_PAINT_TIMEOUT_MS).toBe(8_000);
  });

  it("retries a transient failure once, then stops", () => {
    circuit.down = false;
    const timeout = new ApiProblem(0, "network.timeout", "slow");
    expect(firstPaintRetry(0, timeout)).toBe(true);
    expect(firstPaintRetry(1, timeout)).toBe(false);
  });

  it("never retries a decided refusal (404 shop not found)", () => {
    circuit.down = false;
    expect(firstPaintRetry(0, new ApiProblem(404, "store.not_found", "no"))).toBe(false);
  });

  it("never retries while the circuit is open", () => {
    circuit.down = true;
    expect(firstPaintRetry(0, new ApiProblem(0, "network.server_unreachable", "down"))).toBe(false);
    circuit.down = false;
  });
});
