import { describe, expect, it } from "vitest";
import { entitlementView, featureLabel } from "./entitlements";

describe("entitlementView", () => {
  it("renders boolean entitlements as included / not included", () => {
    expect(entitlementView({ featureKey: "storefront.customization", booleanValue: true })).toEqual({
      label: "Shop page colours and style",
      state: "included",
      text: "Included",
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
});
