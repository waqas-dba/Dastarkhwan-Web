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
