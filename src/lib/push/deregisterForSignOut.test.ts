import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deregisterPushBestEffort,
  PUSH_DEREGISTER_BUDGET_MS,
} from "./deregisterForSignOut";

/** D-02: the push pre-step before logout / password change /
 *  deletion must never block or break sign-out — chunk-load
 *  failure, deregister failure and a hung call all resolve. */
const push = vi.hoisted(() => ({
  behaviour: "ok" as "ok" | "reject" | "hang",
  calls: [] as string[],
}));
vi.mock("./pushClient", () => ({
  deregisterPushForSignOut: vi.fn(async (plane: string) => {
    push.calls.push(plane);
    if (push.behaviour === "reject") throw new Error("chunk load failed");
    if (push.behaviour === "hang") await new Promise(() => undefined);
  }),
}));

beforeEach(() => {
  push.behaviour = "ok";
  push.calls = [];
});
afterEach(() => {
  vi.useRealTimers();
});

describe("deregisterPushBestEffort (D-02)", () => {
  it("deregisters the requested plane", async () => {
    await expect(deregisterPushBestEffort("tenant")).resolves.toBeUndefined();
    expect(push.calls).toEqual(["tenant"]);
  });

  it("a deregister/chunk failure resolves instead of rejecting", async () => {
    push.behaviour = "reject";
    await expect(deregisterPushBestEffort("platform")).resolves.toBeUndefined();
  });

  it("a hung deregister is cut off at the budget", async () => {
    vi.useFakeTimers();
    push.behaviour = "hang";
    let settled = false;
    const run = deregisterPushBestEffort("tenant").then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(PUSH_DEREGISTER_BUDGET_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await run;
    expect(settled).toBe(true);
    expect(PUSH_DEREGISTER_BUDGET_MS).toBeLessThanOrEqual(5_000);
  });
});
