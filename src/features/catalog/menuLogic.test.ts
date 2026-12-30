import { describe, expect, it } from "vitest";
import {
  buildOverridePayload,
  groupItemsBySection,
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

describe("groupItemsBySection (WS-11 memoisation)", () => {
  it("groups by section (null = unsectioned), each in display order", () => {
    const groups = groupItemsBySection([
      { id: "a", sectionId: "s1", displayOrder: 2 },
      { id: "b", sectionId: null, displayOrder: 0 },
      { id: "c", sectionId: "s1", displayOrder: 1 },
      { id: "d", displayOrder: 0 },
    ]);
    expect(groups.get("s1")?.map((i) => i.id)).toEqual(["c", "a"]);
    expect(groups.get(null)?.map((i) => i.id)).toEqual(["b", "d"]);
    expect(groups.get("missing")).toBeUndefined();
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
  it("republish every already-live menu (stale flag or not), never drafts", () => {
    const menus = [
      menu("live-stale", { hasUnpublishedChanges: true }),
      menu("live-fresh"),
      menu("draft", { isPublished: false, hasUnpublishedChanges: true }),
      menu("closed", { status: 1, hasUnpublishedChanges: true }),
    ];
    // live-fresh included: no stale flag is not proof the snapshot
    // carries the edit just saved (updated-photo report 2026-12-30).
    expect(menusToRepublish(menus).map((m) => m.id)).toEqual(["live-stale", "live-fresh"]);
  });
});

describe("publishFailureMessage", () => {
  it("deals not entitled: plain plan words, no pointless retry advice", () => {
    const msg = publishFailureMessage(
      { code: "catalog.deals_not_entitled", detail: "raw" },
      true,
    );
    expect(msg).toMatch(/does not include deals/);
    expect(msg).toMatch(/existing deals keep working/i);
    expect(msg).toMatch(/Plan & bills/);
    expect(msg).toMatch(/Customers still see the previous menu/);
  });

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

import {
  isBulkPartialError,
  isConcurrencyConflict,
  normalizeResolution,
  runBulkBatches,
  shouldAutoPublish,
} from "./menuLogic";

describe("publication rule (FE-01)", () => {
  it("only already-live menus auto-publish", () => {
    expect(shouldAutoPublish({ isPublished: true })).toBe(true);
    expect(shouldAutoPublish({ isPublished: false })).toBe(false);
    expect(shouldAutoPublish(null)).toBe(false);
  });
  it("republish sweep excludes draft and archived menus", () => {
    const menus = [
      { id: "live", name: "Live", isDefault: true, displayOrder: 0, status: 0, isPublished: true, hasUnpublishedChanges: true },
      { id: "draft", name: "Draft", isDefault: false, displayOrder: 1, status: 0, isPublished: false, hasUnpublishedChanges: true },
      { id: "arch", name: "Arch", isDefault: false, displayOrder: 2, status: 1, isPublished: true, hasUnpublishedChanges: true },
      { id: "clean", name: "Clean", isDefault: false, displayOrder: 3, status: 0, isPublished: true, hasUnpublishedChanges: false },
    ];
    expect(menusToRepublish(menus).map((m) => m.id)).toEqual(["live", "clean"]);
  });
});

describe("bulk partial retry (QA-01)", () => {
  it("tracks applied batches and a retry resumes only the remaining ones", async () => {
    const applied: string[] = [];
    let failSecond = true;
    const apply = async (batch: string) => {
      if (batch === "b" && failSecond) throw new Error("boom");
      applied.push(batch);
      return batch;
    };
    let remaining: string[] = [];
    try {
      await runBulkBatches(["a", "b", "c"], apply);
      expect.unreachable();
    } catch (e) {
      expect(isBulkPartialError<string>(e)).toBe(true);
      if (isBulkPartialError<string>(e)) {
        expect(e.appliedBatches).toBe(1);
        remaining = e.remainingBatches;
      }
    }
    expect(applied).toEqual(["a"]);
    expect(remaining).toEqual(["b", "c"]);
    failSecond = false;
    await runBulkBatches(remaining, apply);
    // "a" applied exactly once — the delta is never re-applied.
    expect(applied).toEqual(["a", "b", "c"]);
  });
});

describe("import resolution normalisation (FE-10)", () => {
  it("accepts numeric and string enums, unknown means decide-for-me", () => {
    expect(normalizeResolution(3)).toBe(3);
    expect(normalizeResolution("Skip")).toBe(3);
    expect(normalizeResolution("UpdateMatched")).toBe(2);
    expect(normalizeResolution("add_new")).toBe(1);
    expect(normalizeResolution("something-else")).toBe(0);
    expect(normalizeResolution(null)).toBe(0);
  });
});

describe("concurrency conflict (QA-11/M-3)", () => {
  it("recognises only the exact catalog concurrency code", () => {
    expect(isConcurrencyConflict({ status: 409, code: "catalog.concurrency_conflict" })).toBe(true);
    // Other 409s keep their real message — not the reload message.
    expect(isConcurrencyConflict({ status: 409 })).toBe(false);
    expect(isConcurrencyConflict({ status: 409, code: "catalog.menu_archived" })).toBe(false);
    expect(isConcurrencyConflict({ status: 409, code: "orders.concurrency_conflict" })).toBe(false);
    expect(isConcurrencyConflict({ status: 422, code: "catalog.validation" })).toBe(false);
    expect(isConcurrencyConflict(new Error("x"))).toBe(false);
  });
});

import { buildReorderPayload, builderHasVariants, builderPriceLeg } from "./menuLogic";

describe("buildReorderPayload (C-1 full permutation)", () => {
  const detail = {
    menu: { concurrencyStamp: "menu-stamp" },
    sections: [
      { id: "s2", displayOrder: 1, isActive: false },
      { id: "s1", displayOrder: 0, isActive: true },
      { id: "s3", displayOrder: 2, isActive: true },
    ],
    items: [
      { id: "b", sectionId: "s1", displayOrder: 1, isAvailable: true },
      { id: "a", sectionId: "s1", displayOrder: 0, isAvailable: true },
      { id: "c", sectionId: "s2", displayOrder: 0, isAvailable: false },
      { id: "d", sectionId: null, displayOrder: 0, isAvailable: true },
      { id: "e", sectionId: null, displayOrder: 1, isAvailable: false },
    ],
  };
  it("item move sends every section, the unsectioned entry, and every item", () => {
    expect(buildReorderPayload(detail, { kind: "item", itemId: "a", dir: 1 })).toEqual({
      sectionIds: ["s1", "s2", "s3"],
      itemsBySection: [
        { sectionId: "s1", itemIds: ["b", "a"] },
        { sectionId: "s2", itemIds: ["c"] },
        { sectionId: "s3", itemIds: [] },
        { sectionId: null, itemIds: ["d", "e"] },
      ],
      concurrencyStamp: "menu-stamp",
    });
  });
  it("group move sends the same full permutation with sections swapped", () => {
    expect(buildReorderPayload(detail, { kind: "section", sectionId: "s2", dir: -1 })).toEqual({
      sectionIds: ["s2", "s1", "s3"],
      itemsBySection: [
        { sectionId: "s2", itemIds: ["c"] },
        { sectionId: "s1", itemIds: ["a", "b"] },
        { sectionId: "s3", itemIds: [] },
        { sectionId: null, itemIds: ["d", "e"] },
      ],
      concurrencyStamp: "menu-stamp",
    });
  });
  it("unsectioned item move and impossible moves", () => {
    expect(
      buildReorderPayload(detail, { kind: "item", itemId: "e", dir: -1 })?.itemsBySection.at(-1),
    ).toEqual({ sectionId: null, itemIds: ["e", "d"] });
    expect(buildReorderPayload(detail, { kind: "item", itemId: "a", dir: -1 })).toBeNull();
    expect(buildReorderPayload(detail, { kind: "section", sectionId: "s1", dir: -1 })).toBeNull();
    expect(buildReorderPayload(detail, { kind: "item", itemId: "nope", dir: 1 })).toBeNull();
  });
});

describe("price legs (H-1/H-2)", () => {
  it("leg is item ?? usual; old display resolvedPrice is never a leg", () => {
    expect(builderPriceLeg({ price: 500, resolvedPrice: 500, displayPrice: 550 }, 450)).toBe(500);
    expect(builderPriceLeg({ price: null, resolvedPrice: 450, displayPrice: 500 }, 450)).toBe(450);
    expect(builderPriceLeg({ price: null, resolvedPrice: 500 }, 450)).toBe(450);
    expect(builderPriceLeg({ price: null, resolvedPrice: 500 }, null)).toBeNull();
    expect(builderPriceLeg({ price: null, resolvedPrice: null, displayPrice: 550 }, null)).toBeNull();
  });
  it("sized detection uses hasVariants/variantFromPrice, not a null leg", () => {
    expect(builderHasVariants({ hasVariants: true, variantFromPrice: 300 })).toBe(true);
    expect(builderHasVariants({ hasVariants: false, variantFromPrice: null })).toBe(false);
    expect(builderHasVariants({ variantFromPrice: 300 })).toBe(true);
    expect(builderHasVariants({}, 300)).toBe(true);
    expect(builderHasVariants({})).toBe(false);
  });
  it("bulk menu scope skips and names variant-only items (leg null)", () => {
    const plan = planBulkPrice(
      [
        { id: "i1", productId: "p1", productName: "Sized only", price: null, resolvedPrice: null, displayPrice: 550, hasVariants: true, variantFromPrice: 550 },
        { id: "i2", productId: "p2", productName: "Burger", price: null, resolvedPrice: 450, displayPrice: 500 },
      ],
      new Map([["p1", null], ["p2", 450]]),
      20,
      "menu",
    );
    // Burger's new menu leg is leg+20, never displayPrice+20.
    expect(plan.batches).toEqual([{ target: 0, mode: 2, value: 470, menuItemIds: ["i2"] }]);
    expect(plan.skipped.map((x) => x.name)).toEqual(["Sized only"]);
  });
  it("bulk menu scope on an old payload writes from the leg, not the display price", () => {
    const plan = planBulkPrice(
      [{ id: "i1", productId: "p1", productName: "Burger", price: null, resolvedPrice: 500 }],
      new Map([["p1", 450]]),
      20,
      "menu",
    );
    expect(plan.batches).toEqual([{ target: 0, mode: 2, value: 470, menuItemIds: ["i1"] }]);
  });
});

describe("publish problems list (M-2)", () => {
  it("renders every problem, not the truncated detail", () => {
    const problems = Array.from({ length: 7 }, (_, i) => ({
      code: "catalog.publish_validation_failed",
      message: `Problem ${i + 1} needs fixing.`,
      productName: `Food ${i + 1}`,
    }));
    const msg = publishFailureMessage(
      { code: "catalog.publish_validation_failed", detail: "truncated… (+2 more)", problems },
      true,
    );
    for (let i = 1; i <= 7; i += 1) expect(msg).toContain(`Problem ${i} needs fixing.`);
    expect(msg).not.toContain("truncated");
    expect(msg).toMatch(/still see the previous menu/);
  });
});
