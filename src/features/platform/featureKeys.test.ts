import { describe, expect, it } from "vitest";
import { KNOWN_FEATURE_KEYS, knownFeatureKey, searchKnownFeatureKeys } from "./featureKeys";

describe("known feature key catalogue", () => {
  it("mirrors exactly the seven keys the backend reads, with their kinds", () => {
    expect(KNOWN_FEATURE_KEYS.map((k) => [k.key, k.type])).toEqual([
      ["store.max_branches", "Numeric"],
      ["ordering.dine_in", "Boolean"],
      ["ordering.takeaway", "Boolean"],
      ["ordering.whatsapp", "Boolean"],
      ["ordering.delivery", "Boolean"],
      ["store.digital_menu", "Boolean"],
      ["storefront.customization", "Boolean"],
    ]);
  });

  it("never offers permission keys as features", () => {
    expect(knownFeatureKey("orders.discount")).toBeUndefined();
    expect(KNOWN_FEATURE_KEYS.some((k) => k.key.startsWith("catalog."))).toBe(false);
    expect(KNOWN_FEATURE_KEYS.some((k) => k.key.startsWith("orders."))).toBe(false);
  });

  it("searches by plain words, key fragments and area", () => {
    const delivery = searchKnownFeatureKeys("delivery").flatMap((g) => g.keys);
    expect(delivery.map((k) => k.key)).toContain("ordering.delivery");
    const branches = searchKnownFeatureKeys("how many branches").flatMap((g) => g.keys);
    expect(branches.map((k) => k.key)).toEqual(["store.max_branches"]);
    expect(searchKnownFeatureKeys("zzzz")).toEqual([]);
    expect(searchKnownFeatureKeys("").flatMap((g) => g.keys)).toHaveLength(7);
  });
});
