import { describe, expect, it } from "vitest";
import { planGateState } from "./gate";
import type { CurrentSubscription } from "./api";

function sub(status: string | number, extra: Partial<CurrentSubscription> = {}): CurrentSubscription {
  return {
    id: "s1",
    planId: "p1",
    planVersionId: "v1",
    planName: "Starter",
    planVersion: 1,
    status,
    billingCycle: 0,
    agreedPrice: 1500,
    currency: "PKR",
    startsAtUtc: "2026-12-01T00:00:00Z",
    graceExtensionDays: 0,
    ...extra,
  };
}

describe("planGateState (D-146F: no plan, no operations)", () => {
  const now = new Date("2026-12-10T12:00:00Z");

  it("no subscription is the no-plan state", () => {
    expect(planGateState(null, now)).toBe("no-plan");
    expect(planGateState(undefined, now)).toBe("no-plan");
  });

  it("trialing and active are entitled (numeric and named statuses)", () => {
    expect(planGateState(sub(1), now)).toBe("entitled");
    expect(planGateState(sub("Trialing"), now)).toBe("entitled");
    expect(planGateState(sub(2), now)).toBe("entitled");
    expect(planGateState(sub("Active"), now)).toBe("entitled");
  });

  it("pending (chosen, unpaid) is not entitled", () => {
    expect(planGateState(sub(0), now)).toBe("pending-payment");
  });

  it("past due is entitled only inside grace", () => {
    expect(planGateState(sub(3, { graceEndsAtUtc: "2026-12-15T00:00:00Z" }), now)).toBe("entitled");
    expect(planGateState(sub(3, { graceEndsAtUtc: "2026-12-05T00:00:00Z" }), now)).toBe("ended");
    expect(planGateState(sub(3, { graceEndsAtUtc: null }), now)).toBe("ended");
  });

  it("a passed cancellation date or future start is not entitled (backend IsEntitled)", () => {
    expect(planGateState(sub(2, { cancelAtUtc: "2026-12-01T00:00:00Z" }), now)).toBe("ended");
    expect(planGateState(sub(2, { cancelAtUtc: "2027-01-01T00:00:00Z" }), now)).toBe("entitled");
    expect(planGateState(sub(2, { startsAtUtc: "2027-01-01T00:00:00Z" }), now)).toBe("pending-payment");
  });

  it("suspended, expired and cancelled are not entitled", () => {
    expect(planGateState(sub(4), now)).toBe("suspended");
    expect(planGateState(sub(5), now)).toBe("ended");
    expect(planGateState(sub(6), now)).toBe("ended");
  });
});

import { PLAN_GATE_MESSAGE } from "./gate";

describe("J-08 expiry vs suspension copy stays separated", () => {
  it("suspension names Dastarkhwan and contact, not plan choice", () => {
    expect(PLAN_GATE_MESSAGE.suspended).toContain("paused by Dastarkhwan");
    expect(PLAN_GATE_MESSAGE.suspended).toContain("not the same as your plan ending");
    expect(PLAN_GATE_MESSAGE.suspended).toContain("contact Dastarkhwan");
  });
  it("expiry lets placed orders and cash finish", () => {
    expect(PLAN_GATE_MESSAGE.ended).toContain("plan has ended");
    expect(PLAN_GATE_MESSAGE.ended).toContain("already placed can still be finished");
    expect(PLAN_GATE_MESSAGE.ended).toContain("cash collected");
  });
});
