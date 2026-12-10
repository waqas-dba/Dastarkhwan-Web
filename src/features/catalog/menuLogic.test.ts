import { describe, expect, it } from "vitest";
import {
  buildOverridePayload,
  isRedundantOverride,
  menuBranchLabel,
  nextDisplayOrder,
  planMove,
  remainingSuggestions,
  sortByDisplayOrder,
} from "./menuLogic";

const item = (id: string, displayOrder: number) => ({ id, displayOrder });

describe("nextDisplayOrder", () => {
  it("starts at 0 for an empty group", () => {
    expect(nextDisplayOrder([])).toBe(0);
  });
  it("appends after the highest existing order, not the count", () => {
    expect(nextDisplayOrder([item("a", 0), item("b", 5), item("c", 2)])).toBe(6);
  });
  it("never repeats 0 when items already exist (the old bug)", () => {
    expect(nextDisplayOrder([item("a", 0)])).toBe(1);
  });
});

describe("planMove", () => {
  it("moves an item down and renumbers the group cleanly", () => {
    const plan = planMove([item("a", 0), item("b", 1), item("c", 2)], "a", 1);
    expect(plan?.orderedIds).toEqual(["b", "a", "c"]);
    expect(plan?.updates).toEqual([
      { id: "b", displayOrder: 0 },
      { id: "a", displayOrder: 1 },
    ]);
  });

  it("heals a legacy all-zero group on the first move", () => {
    // Every item created before the fix has displayOrder 0; swapping two
    // zeros was the bug. The plan must write a full distinct sequence.
    const plan = planMove([item("a", 0), item("b", 0), item("c", 0)], "b", -1);
    expect(plan?.orderedIds).toEqual(["b", "a", "c"]);
    expect(plan?.updates).toEqual([
      { id: "a", displayOrder: 1 },
      { id: "c", displayOrder: 2 },
    ]);
    const orders = new Map([["a", 0], ["b", 0], ["c", 0]]);
    for (const u of plan?.updates ?? []) orders.set(u.id, u.displayOrder);
    expect([...orders.values()].sort()).toEqual([0, 1, 2]);
  });

  it("heals gaps and duplicates from imports/copies", () => {
    const plan = planMove([item("a", 10), item("b", 10), item("c", 40)], "c", -1);
    expect(plan?.orderedIds).toEqual(["a", "c", "b"]);
    expect(plan?.updates).toEqual([
      { id: "a", displayOrder: 0 },
      { id: "c", displayOrder: 1 },
      { id: "b", displayOrder: 2 },
    ]);
  });

  it("refuses moves past the ends and unknown items", () => {
    const siblings = [item("a", 0), item("b", 1)];
    expect(planMove(siblings, "a", -1)).toBeNull();
    expect(planMove(siblings, "b", 1)).toBeNull();
    expect(planMove(siblings, "nope", 1)).toBeNull();
  });
});

describe("sortByDisplayOrder", () => {
  it("keeps server order for ties instead of shuffling", () => {
    const sorted = sortByDisplayOrder([item("b", 0), item("a", 0), item("c", -1)]);
    expect(sorted.map((i) => i.id)).toEqual(["c", "b", "a"]);
  });
});

describe("menuBranchLabel", () => {
  const branches = [
    { id: "1", name: "Main branch" },
    { id: "2", name: "City branch" },
    { id: "3", name: "Airport branch" },
  ];
  it("empty assignment means all branches", () => {
    expect(menuBranchLabel([], branches)).toBe("All branches");
  });
  it("names the assigned branches", () => {
    expect(menuBranchLabel(["2", "3"], branches)).toBe("City branch, Airport branch");
  });
  it("assigning every branch still reads as all branches", () => {
    expect(menuBranchLabel(["1", "2", "3"], branches)).toBe("All branches");
  });
  it("never claims all branches when names are unavailable but assignment is narrowed", () => {
    expect(menuBranchLabel(["2"], [])).toBe("Selected branches");
    expect(menuBranchLabel([], [])).toBe("All branches");
  });
  it("single-branch shops just hear their branch name", () => {
    expect(menuBranchLabel([], [{ id: "1", name: "Main branch" }])).toBe("Main branch");
  });
});

describe("branch override payload shaping", () => {
  it("empty price means the usual price (null), not zero", () => {
    expect(buildOverridePayload("", true)).toEqual({ payload: { price: null, isAvailable: true } });
    expect(buildOverridePayload("  ", false)).toEqual({ payload: { price: null, isAvailable: false } });
  });
  it("parses a branch price and keeps the sold-out leg separate", () => {
    expect(buildOverridePayload("550", false)).toEqual({ payload: { price: 550, isAvailable: false } });
  });
  it("rejects nonsense prices with a plain-words error", () => {
    expect(buildOverridePayload("abc", true)).toHaveProperty("error");
    expect(buildOverridePayload("-5", true)).toHaveProperty("error");
  });
  it("usual price + selling is redundant and should clear the override", () => {
    expect(isRedundantOverride({ price: null, isAvailable: true })).toBe(true);
    expect(isRedundantOverride({ price: null, isAvailable: false })).toBe(false);
    expect(isRedundantOverride({ price: 550, isAvailable: true })).toBe(false);
  });
});

describe("remainingSuggestions", () => {
  it("hides groups the owner already has, ignoring case", () => {
    const left = remainingSuggestions(["burgers", "Drinks"]);
    expect(left).not.toContain("Burgers");
    expect(left).not.toContain("Drinks");
    expect(left).toContain("Pizza");
  });
});

import {
  chunk,
  isArchivedMenu,
  menusToRepublish,
  modifierGroupProblem,
  overrideDiffers,
  parseMoney,
  planBulkPrice,
  priceLegLabel,
  primaryPublishedMenuId,
  publishFailureMessage,
} from "./menuLogic";

describe("chunk", () => {
  it("splits at the backend 200-id bulk cap", () => {
    const ids = Array.from({ length: 450 }, (_, i) => i);
    expect(chunk(ids).map((c) => c.length)).toEqual([200, 200, 50]);
    expect(chunk([])).toEqual([]);
  });
});

describe("menu serving truth", () => {
  const menu = (id: string, over: Partial<Parameters<typeof primaryPublishedMenuId>[0][number]> = {}) => ({
    id,
    name: id,
    isDefault: false,
    displayOrder: 0,
    status: 0,
    isPublished: true,
    hasUnpublishedChanges: false,
    ...over,
  });
  it("the default published menu is the one customers see first", () => {
    expect(primaryPublishedMenuId([menu("breakfast"), menu("main", { isDefault: true })])).toBe("main");
  });
  it("archived menus never serve and are never republished", () => {
    expect(isArchivedMenu(1)).toBe(true);
    expect(isArchivedMenu("Archived")).toBe(true);
    expect(isArchivedMenu(0)).toBe(false);
    expect(primaryPublishedMenuId([menu("old", { status: 1 })])).toBeNull();
  });
  it("republish only already-live menus with stale snapshots, never drafts", () => {
    const menus = [
      menu("live-stale", { hasUnpublishedChanges: true }),
      menu("live-fresh"),
      menu("draft", { isPublished: false, hasUnpublishedChanges: true }),
      menu("closed", { status: 1, hasUnpublishedChanges: true }),
    ];
    expect(menusToRepublish(menus).map((m) => m.id)).toEqual(["live-stale"]);
  });
});

describe("publishFailureMessage", () => {
  it("selling out the last food says customers still see the previous menu", () => {
    const msg = publishFailureMessage(
      { code: "catalog.publish_validation_failed", detail: "The menu has no sellable items." },
      true,
    );
    expect(msg).toMatch(/still see the previous menu/);
    expect(msg).toMatch(/at least one selling food/);
  });
  it("a never-published menu does not claim an old menu is showing", () => {
    const msg = publishFailureMessage({ code: "catalog.publish_validation_failed", detail: "" }, false);
    expect(msg).toMatch(/do not see this menu yet/);
  });
});

describe("parseMoney", () => {
  it("mirrors the backend: no negatives, at most 2dp, never rounded", () => {
    expect(parseMoney("450.50")).toEqual({ value: 450.5 });
    expect(parseMoney("450.555")).toHaveProperty("error");
    expect(parseMoney("-5")).toHaveProperty("error");
    expect(parseMoney("abc")).toHaveProperty("error");
    expect(parseMoney("", { allowEmpty: true })).toEqual({ value: null });
    expect(parseMoney("-20", { allowNegative: true })).toEqual({ value: -20 });
  });
});

describe("planBulkPrice", () => {
  const items = [
    { id: "i1", productId: "p1", productName: "Burger", price: null, resolvedPrice: 450 },
    { id: "i2", productId: "p2", productName: "Pizza", price: 900, resolvedPrice: 900 },
    { id: "i3", productId: "p3", productName: "Sizes only", price: null, resolvedPrice: null },
  ];
  const base = new Map<string, number | null>([
    ["p1", 450],
    ["p2", 800],
    ["p3", null],
  ]);
  it("usual-price scope deltas the product base leg (the normal creation shape)", () => {
    const plan = planBulkPrice(items, base, 20, "usual");
    expect(plan.batches).toEqual([{ target: 1, mode: 0, value: 20, menuItemIds: ["i1", "i2"] }]);
    expect(plan.shadowedCount).toBe(1); // Pizza's menu price shadows its usual price here
    expect(plan.skipped.map((x) => x.name)).toEqual(["Sizes only"]);
  });
  it("menu scope sets a menu price where the leg is null instead of failing the batch", () => {
    const plan = planBulkPrice(items, base, 20, "menu");
    expect(plan.batches).toContainEqual({ target: 0, mode: 0, value: 20, menuItemIds: ["i2"] });
    expect(plan.batches).toContainEqual({ target: 0, mode: 2, value: 470, menuItemIds: ["i1"] });
    expect(plan.skipped.map((x) => x.name)).toEqual(["Sizes only"]);
  });
  it("never plans a price below zero", () => {
    const plan = planBulkPrice(items, base, -1000, "usual");
    expect(plan.batches).toEqual([]);
    expect(plan.skipped).toHaveLength(3);
  });
  it("chunks large selections at 200", () => {
    const many = Array.from({ length: 250 }, (_, i) => ({
      id: `i${i}`,
      productId: `p${i}`,
      productName: `Food ${i}`,
      price: 100,
      resolvedPrice: 100,
    }));
    const plan = planBulkPrice(many, new Map(), 10, "menu");
    expect(plan.batches.map((b) => b.menuItemIds.length)).toEqual([200, 50]);
  });
});

describe("modifierGroupProblem", () => {
  it("warns when an active group has no pickable choices", () => {
    expect(
      modifierGroupProblem({ name: "Drink", isActive: true, isRequired: true, minSelections: 1, modifiers: [{ isActive: false }] }),
    ).toMatch(/cannot go live/);
    expect(
      modifierGroupProblem({ name: "Drink", isActive: true, isRequired: false, minSelections: 0, modifiers: [{ isActive: true }] }),
    ).toBeNull();
    expect(
      modifierGroupProblem({ name: "Drink", isActive: false, isRequired: true, minSelections: 1, modifiers: [] }),
    ).toBeNull();
  });
});

describe("price legs and overrides", () => {
  it("names the leg that prices a placement", () => {
    expect(priceLegLabel(500, 450)).toBe("price on this menu");
    expect(priceLegLabel(null, 450)).toBe("usual price");
    expect(priceLegLabel(null, null)).toBe("no price yet");
  });
  it("a redundant override row does not count as different", () => {
    expect(overrideDiffers({ price: null, isAvailable: true })).toBe(false);
    expect(overrideDiffers({ price: 500, isAvailable: true })).toBe(true);
    expect(overrideDiffers({ price: null, isAvailable: false })).toBe(true);
    expect(overrideDiffers(undefined)).toBe(false);
  });
});
