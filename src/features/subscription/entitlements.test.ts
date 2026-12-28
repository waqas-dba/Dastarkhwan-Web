import { describe, expect, it } from "vitest";
import { entitlementView, featureLabel } from "./entitlements";

describe("entitlementView", () => {
  it("renders boolean entitlements as included / not included", () => {
    expect(entitlementView({ featureKey: "storefront.customization", booleanValue: true })).toEqual({
      label: "Shop page colours and style",
      state: "included",
      text: "Included",
      isOverride: false,
    });
    expect(entitlementView({ featureKey: "ordering.delivery", booleanValue: false }).state).toBe(
      "not-included",
    );
  });

  it("renders numeric and unlimited limits", () => {
    expect(entitlementView({ featureKey: "store.max_branches", numericValue: 3 }).text).toBe("Up to 3");
    expect(entitlementView({ featureKey: "store.max_branches", unlimited: true }).text).toBe("Unlimited");
  });

  it("an entitlement with no value is 'not set up yet', never silently included", () => {
    expect(entitlementView({ featureKey: "ordering.dine_in" }).state).toBe("unset");
  });

  it("unknown keys are shown prettified, not hidden or invented", () => {
    expect(featureLabel("reports.advanced_export")).toBe("Reports advanced export");
  });
  it("prefers the backend feature name over the key-derived label (Lane D)", () => {
    expect(
      entitlementView({ featureKey: "lane.d_delivery", featureName: "Rider delivery", booleanValue: true }).label,
    ).toBe("Rider delivery");
  });

  it("renders the backend plain name + unit with no key mapping (OB-10)", () => {
    const view = entitlementView({
      featureKey: "delivery.max_zones_per_branch",
      featureName: "Delivery areas per branch",
      unit: "delivery areas",
      type: "Numeric",
      numericValue: 4,
    });
    expect(view.label).toBe("Delivery areas per branch");
    expect(view.text).toBe("Up to 4 delivery areas");
    expect(
      entitlementView({ featureKey: "store.max_branches", unit: "branches", unlimited: true }).text,
    ).toBe("Unlimited branches");
  });

  it("a limit of 1 singularises the plural unit (D2)", () => {
    expect(
      entitlementView({ featureKey: "store.max_branches", unit: "branches", numericValue: 1 }).text,
    ).toBe("Up to 1 branch");
    expect(
      entitlementView({
        featureKey: "delivery.max_zones_per_branch",
        unit: "delivery areas",
        numericValue: 1,
      }).text,
    ).toBe("Up to 1 delivery area");
    expect(
      entitlementView({
        featureKey: "store.max_employees_per_branch",
        unit: "employees",
        numericValue: 1,
      }).text,
    ).toBe("Up to 1 employee");
    expect(
      entitlementView({ featureKey: "store.max_branches", unit: "branches", numericValue: 3 }).text,
    ).toBe("Up to 3 branches");
  });

  it("numeric 0 is not included, never 'up to 0' (Lane D)", () => {
    expect(entitlementView({ featureKey: "store.max_branches", numericValue: 0 }).state).toBe("not-included");
  });
});

describe("override vs plan source (D-146C)", () => {
  it("marks override-supplied values, plan values are not marked", () => {
    expect(entitlementView({ featureKey: "store.max_branches", numericValue: 9, source: "Override" }).isOverride).toBe(true);
    expect(entitlementView({ featureKey: "store.max_branches", numericValue: 3, source: "Plan" }).isOverride).toBe(false);
    expect(entitlementView({ featureKey: "store.max_branches", numericValue: 3 }).isOverride).toBe(false);
  });
});

describe("owner-added entitlement keys (2026-12-20)", () => {
  it("plain names for advanced reports and deals", () => {
    expect(featureLabel("reports.advanced")).toBe("Advanced reports");
    expect(featureLabel("catalog.deals")).toBe("Deals");
    expect(featureLabel("kitchen.display")).toBe("Kitchen board");
    expect(entitlementView({ featureKey: "kitchen.display", booleanValue: false })).toMatchObject({
      label: "Kitchen board", state: "not-included",
    });
    expect(entitlementView({ featureKey: "catalog.deals", booleanValue: false }).state).toBe(
      "not-included",
    );
  });
});

import { isStartHerePlan, sortPlansStartHereFirst, START_HERE_LINE } from "./entitlements";

describe("J-03 start-here framing from plan data only", () => {
  const basic = [
    { featureKey: "store.max_branches", numericValue: 1 },
    { featureKey: "delivery.max_zones_per_branch", numericValue: 1 },
    { featureKey: "store.digital_menu", booleanValue: true },
    { featureKey: "ordering.dine_in", booleanValue: true },
    { featureKey: "ordering.takeaway", booleanValue: true },
    { featureKey: "ordering.whatsapp", booleanValue: true },
    { featureKey: "ordering.delivery", booleanValue: true },
    { featureKey: "store.max_employees_per_branch", numericValue: 5 },
  ];
  const without = (key: string) => basic.filter((e) => e.featureKey !== key);
  const withValue = (key: string, patch: object) =>
    basic.map((e) => (e.featureKey === key ? { ...e, ...patch } : e));
  it("1 branch + 1 area + every essential frames start-here; anything else does not", () => {
    expect(isStartHerePlan(basic)).toBe(true);
    expect(isStartHerePlan(withValue("store.max_branches", { numericValue: 3 }))).toBe(false);
    expect(isStartHerePlan([{ featureKey: "store.max_branches", numericValue: 1 }])).toBe(false);
    expect(isStartHerePlan(undefined)).toBe(false);
    expect(isStartHerePlan(withValue("store.max_branches", { numericValue: undefined, unlimited: true }))).toBe(false);
  });
  it("a 1/1 plan missing an essential gets no start-here claim", () => {
    // Menu or any ordering channel off/absent: "everything you need
    // to open and take orders" would be untrue.
    for (const key of [
      "store.digital_menu",
      "ordering.dine_in",
      "ordering.takeaway",
      "ordering.whatsapp",
      "ordering.delivery",
    ]) {
      expect(isStartHerePlan(without(key))).toBe(false);
      expect(isStartHerePlan(withValue(key, { booleanValue: false }))).toBe(false);
    }
    // No employees (absent or explicit 0) cannot open either;
    // unlimited employees still qualifies.
    expect(isStartHerePlan(without("store.max_employees_per_branch"))).toBe(false);
    expect(isStartHerePlan(withValue("store.max_employees_per_branch", { numericValue: 0 }))).toBe(false);
    expect(
      isStartHerePlan(
        withValue("store.max_employees_per_branch", { numericValue: undefined, unlimited: true }),
      ),
    ).toBe(true);
  });
  it("Kitchen board is not a Basic essential: off/absent still start-here, line never claims it", () => {
    expect(isStartHerePlan([...basic, { featureKey: "kitchen.display", booleanValue: false }])).toBe(true);
    expect(START_HERE_LINE.toLowerCase()).not.toContain("kitchen");
  });
  it("sort is stable Basic-first, others keep API order", () => {
    const a = { id: "a", entitlements: [{ featureKey: "store.max_branches", numericValue: 3 }] };
    const b = { id: "b", entitlements: basic };
    const c = { id: "c", entitlements: [] };
    expect(sortPlansStartHereFirst([a, b, c]).map((p) => p.id)).toEqual(["b", "a", "c"]);
  });
});
