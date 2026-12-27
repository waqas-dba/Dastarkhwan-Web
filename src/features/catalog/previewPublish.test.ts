import { describe, expect, it } from "vitest";
import {
  NO_DISCOUNT,
  branchChoicePrice,
  buildDragReorderPayload,
  buildSectionDragReorderPayload,
  builderItemMatches,
  componentUnitPrice,
  modifierGroupMaxWarning,
  previewCardPrice,
  previewFoodPrice,
  previewGroupProblem,
  draftAgeWords,
  publishChangeSummary,
  publishCheckSummary,
  publishWarningTexts,
  sortBuilderItems,
  type BuilderFilterItem,
} from "./menuLogic";

const item = (patch: Partial<BuilderFilterItem & { id: string; displayOrder: number; sectionId: string | null }>) => ({
  id: "i1",
  productId: "p1",
  productName: "Burger",
  productIsActive: true,
  isAvailable: true,
  price: null,
  resolvedPrice: 450,
  displayPrice: 450,
  displayOrder: 0,
  sectionId: "s1",
  ...patch,
});

describe("builder filters and sort", () => {
  it("selling / sold out / deals / discount / no price use real data only", () => {
    expect(builderItemMatches(item({}), { basePrice: 450 }, "selling")).toBe(true);
    expect(builderItemMatches(item({ isAvailable: false }), { basePrice: 450 }, "selling")).toBe(false);
    expect(builderItemMatches(item({ isAvailable: false }), { basePrice: 450 }, "soldout")).toBe(true);
    expect(builderItemMatches(item({ productIsActive: false }), { basePrice: 450 }, "selling")).toBe(false);
    // A turned-off food is in the Sold out (not selling) bucket, not neither.
    expect(builderItemMatches(item({ productIsActive: false }), { basePrice: 450 }, "soldout")).toBe(true);
    expect(builderItemMatches(item({}), { isDeal: true, basePrice: 450 }, "deals")).toBe(true);
    expect(builderItemMatches(item({}), { basePrice: 450 }, "deals")).toBe(false);
    expect(builderItemMatches(item({}), { discountEnabled: true, basePrice: 450 }, "discount")).toBe(true);
    const noPrice = item({ resolvedPrice: null, displayPrice: null });
    expect(builderItemMatches(noPrice, { basePrice: null }, "noprice")).toBe(true);
    // A size price means the food does have a price.
    expect(builderItemMatches(noPrice, { basePrice: null }, "noprice", 300)).toBe(false);
    expect(builderItemMatches(item({}), undefined, "all")).toBe(true);
  });

  it("sort by name and price, no-price foods last either way", () => {
    const items = [
      item({ id: "a", productId: "a", productName: "Zinger", resolvedPrice: 600, displayPrice: 600, displayOrder: 0 }),
      item({ id: "b", productId: "b", productName: "Burger", resolvedPrice: 450, displayPrice: 450, displayOrder: 1 }),
      item({ id: "c", productId: "c", productName: "Mystery", resolvedPrice: null, displayPrice: null, displayOrder: 2 }),
    ];
    const byId = new Map(items.map((i) => [i.productId, { basePrice: i.resolvedPrice }]));
    expect(sortBuilderItems(items, "menu", byId).map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(sortBuilderItems(items, "name", byId).map((i) => i.id)).toEqual(["b", "c", "a"]);
    expect(sortBuilderItems(items, "priceAsc", byId).map((i) => i.id)).toEqual(["b", "a", "c"]);
    expect(sortBuilderItems(items, "priceDesc", byId).map((i) => i.id)).toEqual(["a", "b", "c"]);
  });
});

describe("drag reorder payloads", () => {
  const detail = {
    menu: { concurrencyStamp: "stamp" },
    sections: [
      { id: "s1", displayOrder: 0 },
      { id: "s2", displayOrder: 1 },
    ],
    items: [
      { id: "i1", sectionId: "s1", displayOrder: 0 },
      { id: "i2", sectionId: "s1", displayOrder: 1 },
      { id: "i3", sectionId: "s2", displayOrder: 0 },
      { id: "i4", sectionId: null, displayOrder: 0 },
    ],
  };

  it("drag a food before another food in a different group: full permutation", () => {
    const payload = buildDragReorderPayload(detail, {
      itemId: "i2",
      targetSectionId: "s2",
      beforeItemId: "i3",
    });
    expect(payload?.sectionIds).toEqual(["s1", "s2"]);
    expect(payload?.itemsBySection).toEqual([
      { sectionId: "s1", itemIds: ["i1"] },
      { sectionId: "s2", itemIds: ["i2", "i3"] },
      { sectionId: null, itemIds: ["i4"] },
    ]);
    expect(payload?.concurrencyStamp).toBe("stamp");
  });

  it("drag a food to the end of Other foods; dropping on itself moves nothing", () => {
    const payload = buildDragReorderPayload(detail, { itemId: "i1", targetSectionId: null });
    expect(payload?.itemsBySection.at(-1)).toEqual({ sectionId: null, itemIds: ["i4", "i1"] });
    expect(
      buildDragReorderPayload(detail, { itemId: "i1", targetSectionId: "s1", beforeItemId: "i1" }),
    ).toBeNull();
    expect(buildDragReorderPayload(detail, { itemId: "nope", targetSectionId: null })).toBeNull();
  });

  it("drag a group before another group keeps every food exactly once", () => {
    const payload = buildSectionDragReorderPayload(detail, {
      sectionId: "s2",
      beforeSectionId: "s1",
    });
    expect(payload?.sectionIds).toEqual(["s2", "s1"]);
    const all = payload?.itemsBySection.flatMap((e) => e.itemIds).sort();
    expect(all).toEqual(["i1", "i2", "i3", "i4"]);
    expect(
      buildSectionDragReorderPayload(detail, { sectionId: "s1", beforeSectionId: "s1" }),
    ).toBeNull();
  });

  it("drag a group to the end drop zone; already-last moves nothing", () => {
    const payload = buildSectionDragReorderPayload(detail, {
      sectionId: "s1",
      beforeSectionId: null,
    });
    expect(payload?.sectionIds).toEqual(["s2", "s1"]);
    expect(
      buildSectionDragReorderPayload(detail, { sectionId: "s2", beforeSectionId: null }),
    ).toBeNull();
  });
});

describe("preview price", () => {
  it("one price plus picked choices", () => {
    expect(previewFoodPrice({ basePrice: 450, choicePriceDeltas: [50, 0] })).toBe(500);
  });

  it("size price wins over the one price; discount after size, before add-ons", () => {
    expect(
      previewFoodPrice({
        basePrice: 450,
        variantPrice: 600,
        discount: { enabled: true, type: "Percentage", valueText: "10" },
        choicePriceDeltas: [50],
      }),
    ).toBe(590);
  });

  it("no known price is null, never invented; fixed discount clamps at zero", () => {
    expect(previewFoodPrice({ basePrice: null })).toBeNull();
    expect(
      previewFoodPrice({
        basePrice: 100,
        discount: { enabled: true, type: "FixedAmount", valueText: "500" },
        choicePriceDeltas: [50],
      }),
    ).toBe(50);
    expect(previewFoodPrice({ basePrice: 450, discount: { ...NO_DISCOUNT } })).toBe(450);
  });

  it("branch choice price wins over the usual extra price", () => {
    expect(branchChoicePrice(50, { priceDelta: 80 })).toBe(80);
    expect(branchChoicePrice(50, null)).toBe(50);
    expect(branchChoicePrice(50, { priceDelta: 0 })).toBe(0);
  });

  it("card price: discount on the leg only, then must-pick minimum", () => {
    const discount = { enabled: true, type: "Percentage" as const, valueText: "10" };
    // Leg 450, display 500 (must-pick 50): 405 + 50 = 455, original 500.
    expect(
      previewCardPrice({ legPrice: 450, sized: false, displayPrice: 500, discount }),
    ).toEqual({ total: 455, original: 500, isFrom: true, mustPickExtraAtBranch: false });
    // At a branch the must-pick minimum is left out with a note flag:
    // branch leg 500 discounted to 450, no invented extras total.
    expect(
      previewCardPrice({
        legPrice: 450,
        sized: false,
        branchPrice: 500,
        atBranch: true,
        displayPrice: 500,
        discount,
      }),
    ).toEqual({ total: 450, original: 500, isFrom: true, mustPickExtraAtBranch: true });
    // Sized: discount applies to the cheapest size, labelled from.
    expect(
      previewCardPrice({
        legPrice: null,
        variantFromPrice: 300,
        sized: true,
        displayPrice: 350,
        discount,
      }),
    ).toEqual({ total: 320, original: 350, isFrom: true, mustPickExtraAtBranch: false });
    expect(previewCardPrice({ legPrice: null, sized: false })).toBeNull();
  });

  it("component price for deal savings is the discounted price", () => {
    expect(
      componentUnitPrice({
        basePrice: 450,
        discountEnabled: true,
        discountType: "Percentage",
        discountValue: 10,
      }),
    ).toBe(405);
    expect(componentUnitPrice({ basePrice: 450 })).toBe(450);
    expect(componentUnitPrice({ variantFromPrice: 300 })).toBe(300);
    // Lower of base/cheapest size, mirroring the backend freeze:
    // base 700 / Small 500 must preview 500, never overstate.
    expect(componentUnitPrice({ basePrice: 700, variantFromPrice: 500 })).toBe(500);
    expect(componentUnitPrice({ basePrice: 500, variantFromPrice: 700 })).toBe(500);
    expect(componentUnitPrice(null)).toBeNull();
  });

  it("max above the choice count warns in plain words", () => {
    const choices = [{ isActive: true }, { isActive: true }, { isActive: false }];
    expect(
      modifierGroupMaxWarning({ name: "Extras", maxSelections: 5, modifiers: choices }),
    ).toMatch(/can never pick more than 2/);
    expect(
      modifierGroupMaxWarning({ name: "Extras", maxSelections: 2, modifiers: choices }),
    ).toBeNull();
  });

  it("must-pick groups explain themselves in plain words", () => {
    const drink = { name: "Drink choice", isRequired: true, minSelections: 1, maxSelections: 1 };
    expect(previewGroupProblem(drink, 0)).toMatch(/pick one/i);
    expect(previewGroupProblem(drink, 1)).toBeNull();
    expect(previewGroupProblem(drink, 2)).toMatch(/at most 1/i);
    const extras = { name: "Extras", isRequired: false, minSelections: 0, maxSelections: 3 };
    expect(previewGroupProblem(extras, 0)).toBeNull();
  });
});

describe("publish check summary", () => {
  const check = {
    problems: [{ message: "Burger has no price", productId: "p1" }],
    warnings: ["Chips is priced at 0", { message: "Soda group is hidden" }],
    sectionCount: 3,
    itemCount: 12,
    dealCount: 2,
    hasUnpublishedChanges: true,
    isPublished: true,
  };

  it("summary counts foods (including deals) and groups, without double-counting", () => {
    expect(publishCheckSummary(check)).toBe(
      "12 foods on the menu (including 2 deals) · 3 groups",
    );
    expect(publishCheckSummary({ ...check, itemCount: 1, sectionCount: 1, dealCount: 0 })).toBe(
      "1 food on the menu · 1 group",
    );
    expect(publishCheckSummary({ ...check, itemCount: 2, sectionCount: 1, dealCount: 1 })).toBe(
      "2 foods on the menu (including 1 deal) · 1 group",
    );
  });

  it("warnings read the same as strings or problem objects", () => {
    expect(publishWarningTexts(check)).toEqual(["Chips is priced at 0", "Soda group is hidden"]);
  });
});

describe("publish change-summary + draft age (D5d)", () => {
  const fmt = (n: number) => `Rs ${n}`;
  const base = { hasUnpublishedChanges: true, isPublished: true };

  it("words added/removed/changed with price legs, from-prices and details", () => {
    const s = publishChangeSummary(
      {
        ...base,
        totalChangeCount: 6,
        changes: [
          { kind: "Added", name: "Chicken Karahi", sectionName: "Mains", newPrice: 1450 },
          { kind: "Removed", name: "Roti", oldPrice: 30 },
          {
            kind: "Changed", name: "Mint Raita", oldPrice: 100, newPrice: 120,
            details: ["moved group"],
          },
          { kind: "Added", name: "Family Deal", isDeal: true, newPrice: 3199, newPriceIsFrom: true },
          { kind: "Added", name: "Mains", isSection: true },
          { kind: "Added", name: "Mystery", newPrice: null },
        ],
      },
      fmt,
    );
    expect(s.lines).toEqual([
      "New: Chicken Karahi in Mains — Rs 1450",
      "Removed: Roti — was Rs 30",
      "Changed: Mint Raita — Rs 100 → Rs 120 (moved group)",
      "New: Family Deal (deal) — from Rs 3199",
      "New: Mains (group)",
      "New: Mystery — no price yet",
    ]);
    expect(s.headline).toBe("6 changes will go live for customers:");
  });

  it("bounded list states the exact total and how many more", () => {
    const s = publishChangeSummary(
      { ...base, totalChangeCount: 105, changes: [{ kind: "Added", name: "A", newPrice: 1 }] },
      fmt,
    );
    expect(s.total).toBe(105);
    expect(s.moreCount).toBe(104);
  });

  it("older backend (no changes field) is unknown, never 'nothing changed'", () => {
    const s = publishChangeSummary({ ...base }, fmt);
    expect(s.known).toBe(false);
    expect(s.headline).toBeNull();
  });

  it("empty list with unpublished changes says menu details changed", () => {
    const s = publishChangeSummary({ ...base, changes: [], totalChangeCount: 0 }, fmt);
    expect(s.headline).toContain("Menu details changed");
  });

  it("draft age is honest: null/invalid/future = no age claimed", () => {
    const now = Date.parse("2026-12-27T12:00:00Z");
    expect(draftAgeWords(null, true, now)).toBeNull();
    expect(draftAgeWords(undefined, false, now)).toBeNull();
    expect(draftAgeWords("not-a-date", true, now)).toBeNull();
    expect(draftAgeWords("2026-12-28T12:00:00Z", true, now)).toBeNull();
    expect(draftAgeWords("2026-12-27T11:59:30Z", true, now)).toContain("just now");
    expect(draftAgeWords("2026-12-27T11:30:00Z", true, now)).toContain("30 minutes ago");
    expect(draftAgeWords("2026-12-26T12:00:00Z", false, now)).toContain("yesterday");
    expect(draftAgeWords("2026-12-20T12:00:00Z", true, now)).toContain("7 days ago");
  });
});
