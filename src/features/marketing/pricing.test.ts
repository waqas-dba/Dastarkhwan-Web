import { describe, expect, it } from "vitest";
import { entitlementIncluded, formatPlanMoney, isBuyable, planCta, publicEntitlements } from "./pricing";
import type { PlanDto } from "@/features/subscription/api";

const plan = (patch: Partial<PlanDto>): PlanDto => ({ id: "1", code: "A", name: "A", ...patch });

describe("pricing honesty (M-1/M-2)", () => {
  it("null price = coming soon, no trial CTA", () => {
    expect(isBuyable(plan({ monthlyPrice: null, trialDays: 14 }))).toBe(false);
    expect(planCta(plan({ monthlyPrice: null, trialDays: 14 }))).toBe("Coming soon");
  });
  it("CTA never claims choice or a trial — Dastarkhwan sets up the starting plan", () => {
    expect(planCta(plan({ monthlyPrice: 100, trialDays: 14 }))).toBe("Set up your restaurant");
    expect(planCta(plan({ monthlyPrice: 100, trialDays: 0 }))).toBe("Set up your restaurant");
    expect(planCta(plan({ monthlyPrice: 100, trialDays: null }))).toBe("Set up your restaurant");
  });
  it("owner-created public features are shown (backend filters internal ones); numeric 0 is not included", () => {
    const p = plan({ entitlements: [
      { featureKey: "store.max_branches", numericValue: 0 },
      { featureKey: "lane.custom_feature", booleanValue: true },
      { featureKey: "ordering.delivery", booleanValue: true },
    ] });
    expect(publicEntitlements(p).map((e) => e.featureKey)).toEqual([
      "store.max_branches",
      "lane.custom_feature",
      "ordering.delivery",
    ]);
    expect(entitlementIncluded({ featureKey: "store.max_branches", numericValue: 0 })).toBe(false);
    expect(entitlementIncluded({ featureKey: "store.max_branches", numericValue: 3 })).toBe(true);
  });
  it("money uses the plan currency", () => {
    expect(formatPlanMoney(100, "PKR")).toMatch(/100/);
    expect(formatPlanMoney(100, "USD")).toMatch(/100/);
    expect(formatPlanMoney(100, "ZZZ")).toContain("100");
  });
});
