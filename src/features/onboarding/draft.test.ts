import { describe, expect, it } from "vitest";
import {
  ONBOARDING_DRAFT_TTL_MS,
  clearDraft,
  draftKey,
  draftedFields,
  firstFoodKeyFor,
  loadDraft,
  saveDraft,
} from "./draft";

describe("onboarding draft (MVP-03)", () => {
  it("round-trips unsaved typing through storage, keyed by account", () => {
    const key = draftKey("user-1");
    saveDraft(key, { businessName: "Khan Foods", openTime: "08:30", itemName: "Burger" });
    expect(loadDraft(key)).toEqual({
      businessName: "Khan Foods",
      openTime: "08:30",
      itemName: "Burger",
    });
    // Another account on the same device sees nothing.
    expect(loadDraft(draftKey("user-2"))).toEqual({});
    clearDraft(key);
    expect(loadDraft(key)).toEqual({});
  });

  it("drafted fields are exactly the fields the owner typed in", () => {
    expect([...draftedFields({ city: "Lahore", itemPrice: "450" })].sort()).toEqual([
      "city",
      "itemPrice",
    ]);
    expect(draftedFields({}).size).toBe(0);
  });

  it("expires after the TTL and treats legacy unstamped drafts as expired (D4g)", () => {
    const key = draftKey("user-1");
    saveDraft(key, { businessName: "Old Foods" }, 1_000);
    expect(loadDraft(key, 1_000 + ONBOARDING_DRAFT_TTL_MS + 1)).toEqual({});
    localStorage.setItem(key, JSON.stringify({ businessName: "Legacy Foods" }));
    expect(loadDraft(key)).toEqual({});
  });

  it("first-food key replays only for the identical payload (OB-08)", () => {
    const draft = { firstFoodKey: "key-1", firstFoodFingerprint: "fp-a" };
    expect(firstFoodKeyFor(draft, "fp-a")).toBe("key-1");
    const fresh = firstFoodKeyFor(draft, "fp-b");
    expect(fresh).not.toBe("key-1");
    expect(fresh.length).toBeGreaterThan(0);
    expect(firstFoodKeyFor({}, "fp-a").length).toBeGreaterThan(0);
  });
});
