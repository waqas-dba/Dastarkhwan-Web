import { describe, expect, it } from "vitest";
import { todaySetupComplete, todaySetupTasks, type TodaySetupFacts } from "./todaySetup";
import type { OnboardingReadiness } from "@/features/onboarding/api";

const allDone: TodaySetupFacts = {
  shopContact: true, planOn: true, branchAddressHours: true,
  orderingWays: true, menuFoods: true, menuLiveShopOpen: true, mainBranchId: "b1",
};
const readiness = (states: Record<string, string>): OnboardingReadiness => ({
  tenantId: "t1", scope: "tenant", setupComplete: false, tradingNow: false,
  nextStep: null,
  requirements: Object.entries(states).map(([key, state]) => ({
    key, state, label: key, missingCodes: [],
  })),
  warnings: [], branches: [],
});

describe("Today setup checklist (P1)", () => {
  it("six tasks in flexible order, each with why, state and exact action", () => {
    const tasks = todaySetupTasks(null, "t1", { ...allDone, menuFoods: false, planOn: null });
    expect(tasks.map((t) => t.label)).toEqual([
      "Shop name & contact", "Plan & payment", "Branch address & hours",
      "Ways to order", "Menu foods", "Menu live & shop open",
    ]);
    expect(tasks.every((t) => t.why.length > 10 && t.actionLabel && t.to)).toBe(true);
    expect(tasks.find((t) => t.id === "menu")?.state).toBe("blocked");
    expect(tasks.find((t) => t.id === "plan")?.state).toBe("unknown");
    expect(tasks.find((t) => t.id === "branch")?.to).toBe("/app/store/branches/b1/details");
    expect(todaySetupComplete(tasks)).toBe(false);
    expect(todaySetupComplete(todaySetupTasks(null, "t1", allDone))).toBe(true);
  });

  it("readiness legs are the authority; not_applicable never blocks", () => {
    const r = readiness({
      "store.created": "satisfied", "store.contact": "missing",
      "plan.entitled": "satisfied",
      "branch.exists": "satisfied", "branch.address": "satisfied", "branch.hours": "satisfied",
      "branch.channel": "satisfied", "branch.delivery_coverage": "not_applicable",
      "menu.category": "satisfied", "menu.sellable_item": "satisfied",
      "menu.published": "missing", "store.active": "missing",
    });
    const tasks = todaySetupTasks(r, "t1", allDone);
    // Branch/ordering/open legs are partial in this answer (keys
    // absent) with no known-missing leg for ordering: unknown,
    // never done. Shop/open have a known missing leg: blocked.
    expect(tasks.map((t) => t.state)).toEqual(["blocked", "done", "unknown", "unknown", "done", "blocked"]);
  });

  it("partial legs are unknown, never done on the satisfied subset", () => {
    // Only one of the branch task's five legs answered, satisfied.
    const r = readiness({ "branch.exists": "satisfied" });
    expect(todaySetupTasks(r, "t1", allDone).find((t) => t.id === "branch")?.state).toBe("unknown");
    // A known missing leg still blocks even when others are absent.
    const r2 = readiness({ "branch.exists": "satisfied", "branch.hours": "missing" });
    expect(todaySetupTasks(r2, "t1", allDone).find((t) => t.id === "branch")?.state).toBe("blocked");
    // Unrecognised state is unknown, not done.
    const r3 = readiness({
      "menu.category": "satisfied", "menu.sellable_item": "something_new",
    });
    expect(todaySetupTasks(r3, "t1", allDone).find((t) => t.id === "menu")?.state).toBe("unknown");
  });

  it("restricted plan leg counts done; other-tenant readiness is ignored", () => {
    const r = readiness({ "plan.entitled": "missing" });
    expect(todaySetupTasks(r, "t1", allDone, { planLegSatisfied: true })[1]?.state).toBe("done");
    expect(todaySetupTasks(r, "other", { ...allDone, planOn: false })[1]?.state).toBe("blocked");
  });
});
