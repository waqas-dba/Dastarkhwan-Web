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
    expect(entitlementView({ featureKey: "catalog.deals", booleanValue: false }).state).toBe(
      "not-included",
    );
  });
});
