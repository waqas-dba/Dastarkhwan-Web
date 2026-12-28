import { describe, expect, it } from "vitest";
import {
  BUNDLED_KNOWN_FEATURE_KEYS,
  groupKnownFeatureKeys,
  knownFeatureKey,
  knownKeysFromDto,
} from "./featureKeys";

describe("known feature key catalogue", () => {
  it("bundled fallback mirrors exactly the fourteen keys the backend reads, with their kinds", () => {
    // Backend registry: KnownEntitlementKeys.All (Subscription.Contracts).
    expect(BUNDLED_KNOWN_FEATURE_KEYS.map((k) => [k.key, k.type])).toEqual([
      ["store.max_branches", "Numeric"],
      ["store.digital_menu", "Boolean"],
      ["ordering.dine_in", "Boolean"],
      ["ordering.takeaway", "Boolean"],
      ["ordering.whatsapp", "Boolean"],
      ["ordering.delivery", "Boolean"],
      ["storefront.customization", "Boolean"],
      ["store.custom_domain", "Boolean"],
      ["delivery.max_zones_per_branch", "Numeric"],
      ["store.max_employees_per_branch", "Numeric"],
      ["reports.advanced", "Boolean"],
      ["catalog.deals", "Boolean"],
      ["notifications.push_alerts", "Boolean"],
      ["kitchen.display", "Boolean"],
    ]);
    // Plain names for the owner-added keys (2026-12-20/21).
    expect(knownFeatureKey("reports.advanced")?.name).toBe("Advanced reports");
    expect(knownFeatureKey("catalog.deals")?.name).toBe("Deals");
    expect(knownFeatureKey("notifications.push_alerts")?.name).toBe("Phone alerts");
    expect(knownFeatureKey("kitchen.display")?.name).toBe("Kitchen board");
    // Every key has a plain name a non-technical operator can pick by.
    expect(BUNDLED_KNOWN_FEATURE_KEYS.every((k) => k.name.length > 3 && k.purpose.length > 10)).toBe(true);
  });

  it("never offers permission keys as features", () => {
    expect(knownFeatureKey("orders.discount")).toBeUndefined();
    // catalog.deals is a real entitlement since 2026-12-20; permission
    // keys like orders.discount are still never offered as features.
    expect(BUNDLED_KNOWN_FEATURE_KEYS.some((k) => k.key === "catalog.deals")).toBe(true);
    expect(BUNDLED_KNOWN_FEATURE_KEYS.some((k) => k.key.startsWith("orders."))).toBe(false);
  });

  it("endpoint rows win for key, kind, purpose and group; bundled copy only suggests the name", () => {
    const keys = knownKeysFromDto([
      { key: "store.max_branches", type: 1, purpose: "Server purpose.", group: "Store" },
      { key: "ordering.delivery", type: 0, purpose: "Delivery purpose.", group: "Ordering" },
      // A key this build does not know yet: name is humanised, kind/group from server.
      { key: "loyalty.points", type: 1, purpose: "Points purpose.", group: "Loyalty" },
    ]);
    expect(keys[0]).toMatchObject({
      key: "store.max_branches",
      type: "Numeric",
      purpose: "Server purpose.",
      group: "Store",
      name: "Branches",
      unit: "branches",
      unlimitedAllowed: true,
    });
    expect(keys[1]).toMatchObject({ type: "Boolean", name: "Delivery ordering" });
    expect(keys[2]).toMatchObject({ type: "Numeric", group: "Loyalty", name: "Points" });
    // Server-sent plain name/unit/unlimited win over the bundled copy.
    const [serverNamed] = knownKeysFromDto([
      {
        key: "store.max_branches", type: 1, purpose: "P.", group: "Store",
        name: "Shop locations", unit: "locations", unlimitedAllowed: false,
      },
    ]);
    expect(serverNamed).toMatchObject({
      name: "Shop locations", unit: "locations", unlimitedAllowed: false,
    });
    // An explicit server unit: null means "no unit" and wins over the
    // bundled suggestion; only an absent field falls back (R2-FE-09).
    const [nullUnit] = knownKeysFromDto([
      { key: "store.max_branches", type: 1, purpose: "P.", group: "Store", unit: null },
    ]);
    expect(nullUnit?.unit).toBeUndefined();
  });

  it("groups by server group in server order and searches by plain words", () => {
    const keys = knownKeysFromDto([
      { key: "ordering.delivery", type: 0, purpose: "Home delivery.", group: "Ordering" },
      { key: "store.max_branches", type: 1, purpose: "How many branches.", group: "Store" },
      { key: "ordering.takeaway", type: 0, purpose: "Collect from shop.", group: "Ordering" },
    ]);
    const groups = groupKnownFeatureKeys(keys);
    expect(groups.map((g) => g.group)).toEqual(["Ordering", "Store"]);
    expect(groups[0]?.keys.map((k) => k.key)).toEqual(["ordering.delivery", "ordering.takeaway"]);

    const branches = groupKnownFeatureKeys(keys, "how many branches").flatMap((g) => g.keys);
    expect(branches.map((k) => k.key)).toEqual(["store.max_branches"]);
    expect(groupKnownFeatureKeys(keys, "zzzz")).toEqual([]);
  });
});
