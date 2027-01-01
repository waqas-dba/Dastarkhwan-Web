import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { newOrderVisible, planGateState, setupPlanSatisfied, usePlanGate } from "./gate";
import type { CurrentSubscription } from "./api";
import { setTenantSession } from "@/lib/auth/session";

const hookState = vi.hoisted(() => ({
  current: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: vi.fn(async (path: string) => {
    if (path === "/subscription/current") return hookState.current;
    throw new Error(`unexpected ${path}`);
  }),
}));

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

  it("pending upgrade never restricts: current plan stays entitled (2027-01-01)", () => {
    // Legacy operationsRestricted is ignored — the shop keeps
    // working normally on the plan already paid for.
    expect(planGateState(sub(2, { operationsRestricted: true }), now)).toBe("entitled");
    expect(planGateState(sub("Active", { operationsRestricted: true }), now)).toBe("entitled");
    expect(planGateState(sub(1, { operationsRestricted: true }), now)).toBe("entitled");
    expect(
      planGateState(
        sub(3, { graceEndsAtUtc: "2026-12-15T00:00:00Z", operationsRestricted: true }),
        now,
      ),
    ).toBe("entitled");
  });

  it("no restriction flag (downgrade waiting, older payload) stays entitled", () => {
    expect(planGateState(sub(2, { operationsRestricted: false }), now)).toBe("entitled");
    expect(planGateState(sub(2, { operationsRestricted: null }), now)).toBe("entitled");
    expect(planGateState(sub(2), now)).toBe("entitled");
  });

  it("a more fundamental closed state keeps its own reason over restriction", () => {
    expect(planGateState(sub(0, { operationsRestricted: true }), now)).toBe("pending-payment");
    expect(planGateState(sub(4, { operationsRestricted: true }), now)).toBe("suspended");
    expect(planGateState(sub(5, { operationsRestricted: true }), now)).toBe("ended");
    expect(
      planGateState(sub(3, { graceEndsAtUtc: "2026-12-05T00:00:00Z", operationsRestricted: true }), now),
    ).toBe("ended");
    expect(
      planGateState(sub(2, { startsAtUtc: "2027-01-01T00:00:00Z", operationsRestricted: true }), now),
    ).toBe("pending-payment");
    expect(
      planGateState(sub(2, { cancelAtUtc: "2026-12-01T00:00:00Z", operationsRestricted: true }), now),
    ).toBe("ended");
  });
});

describe("setupPlanSatisfied (D1: restricted is plan-on, not setup-needed)", () => {
  it("entitled and restricted satisfy the setup plan leg", () => {
    expect(setupPlanSatisfied("entitled")).toBe(true);
    expect(setupPlanSatisfied("restricted")).toBe(true);
  });
  it("no-plan, unpaid, suspended and ended do not", () => {
    expect(setupPlanSatisfied("no-plan")).toBe(false);
    expect(setupPlanSatisfied("pending-payment")).toBe(false);
    expect(setupPlanSatisfied("suspended")).toBe(false);
    expect(setupPlanSatisfied("ended")).toBe(false);
  });
  it("loading stays unknown", () => {
    expect(setupPlanSatisfied("loading")).toBeNull();
  });
});

describe("usePlanGate pending upgrade", () => {
  it("pending upgrade stays entitled so controls stay open", async () => {
    // Scoped token (tenant_id claim) so the gate query is enabled.
    const scopedToken = `x.${btoa(JSON.stringify({ tenant_id: "t1" }))}.y`;
    setTenantSession({ accessToken: scopedToken, user: { id: "u1", email: "a@b.c" } });
    hookState.current = {
      id: "s1", planId: "p1", planVersionId: "v1", planName: "Basic", planVersion: 1,
      status: "Active", billingCycle: 0, agreedPrice: 1500, currency: "PKR",
      startsAtUtc: new Date(Date.now() - 86400000).toISOString(),
      currentPeriodEndsAtUtc: new Date(Date.now() + 86400000 * 10).toISOString(),
      graceExtensionDays: 0, entitlements: [],
      pendingPlanChangeStatus: "Pending", pendingPlanName: "Growth",
      pendingChangeDirection: "Upgrade", operationsRestricted: true,
    };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: qc }, children);
    const { result } = renderHook(() => usePlanGate(), { wrapper });
    await waitFor(() => expect(result.current.state).toBe("entitled"));
    expect(result.current.entitled).toBe(true);
    expect(result.current.subscription?.planName).toBe("Basic");
  });
});

import { PLAN_GATE_MESSAGE } from "./gate";

describe("J-08 expiry vs suspension copy stays separated", () => {
  it("suspension names Dastarkhwan and contact, not plan choice", () => {
    expect(PLAN_GATE_MESSAGE.suspended).toContain("paused by Dastarkhwan");
    expect(PLAN_GATE_MESSAGE.suspended).toContain("not the same as your plan ending");
    expect(PLAN_GATE_MESSAGE.suspended).toContain("contact Dastarkhwan");
  });
  it("legacy restricted copy names working normally, not a restriction", () => {
    expect(PLAN_GATE_MESSAGE.restricted).toContain("upgrade is not active yet");
    expect(PLAN_GATE_MESSAGE.restricted).toContain("working normally on your current plan");
    expect(PLAN_GATE_MESSAGE.restricted).toContain("not the same as it being checked");
    expect(PLAN_GATE_MESSAGE.restricted).toContain("cancel the upgrade");
    expect(PLAN_GATE_MESSAGE.restricted).not.toContain("restricted until");
  });
  it("expiry lets placed orders and cash finish", () => {
    expect(PLAN_GATE_MESSAGE.ended).toContain("plan has ended");
    expect(PLAN_GATE_MESSAGE.ended).toContain("already placed can still be finished");
    expect(PLAN_GATE_MESSAGE.ended).toContain("cash collected");
  });
});

describe("newOrderVisible (header role x subscription matrix)", () => {
  it("owner/manager/cashier/waiter with orders.create see it on an entitled plan; kitchen (no create) never", () => {
    expect(newOrderVisible("entitled", true)).toBe(true);
    expect(newOrderVisible("entitled", false)).toBe(false);
  });
  it("known no-plan/pending/suspended/ended removes New order; loading never false-hides", () => {
    for (const s of ["no-plan", "pending-payment", "suspended", "ended"] as const)
      expect(newOrderVisible(s, true), s).toBe(false);
    expect(newOrderVisible("loading", true)).toBe(true);
  });
});
