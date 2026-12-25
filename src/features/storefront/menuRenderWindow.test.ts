import { describe, expect, it } from "vitest";
import {
  MENU_RENDER_ALL_THRESHOLD,
  MENU_RENDER_CHUNK,
  MENU_RENDER_INITIAL_BUDGET,
  budgetForSection,
  countMenuItems,
  nextMenuBudget,
  windowMenuSections,
  type IndexedMenuSection,
} from "./menuRenderWindow";

interface TestSection {
  name: string;
  items: string[];
}

/** Sections of the given sizes; foods named `s<section>-<n>` so order
 *  and slicing are assertable. idx defaults to position. */
function makeSections(sizes: number[], idxs?: number[]): IndexedMenuSection<TestSection>[] {
  return sizes.map((size, s) => ({
    idx: idxs?.[s] ?? s,
    section: {
      name: `Cat ${s}`,
      items: Array.from({ length: size }, (_, i) => `s${s}-${i}`),
    },
  }));
}

describe("windowMenuSections — normal menus render exactly as before", () => {
  it("returns the input array by identity at and below the threshold, whatever the budget", () => {
    for (const total of [0, 1, 200, MENU_RENDER_ALL_THRESHOLD]) {
      const sections = makeSections([total]);
      const win = windowMenuSections(sections, MENU_RENDER_INITIAL_BUDGET);
      expect(win.visible).toBe(sections);
      expect(win.totalItems).toBe(total);
      expect(win.shownItems).toBe(total);
      expect(win.remainingItems).toBe(0);
      expect(win.hasMore).toBe(false);
    }
  });

  it("empty menu: no sections, nothing hidden", () => {
    const win = windowMenuSections([], MENU_RENDER_INITIAL_BUDGET);
    expect(win.visible).toEqual([]);
    expect(win.hasMore).toBe(false);
  });
});

describe("windowMenuSections — progressive rendering above the threshold", () => {
  it("one food over the threshold engages the initial budget", () => {
    const sections = makeSections([MENU_RENDER_ALL_THRESHOLD + 1]);
    const win = windowMenuSections(sections, MENU_RENDER_INITIAL_BUDGET);
    expect(win.shownItems).toBe(MENU_RENDER_INITIAL_BUDGET);
    expect(win.remainingItems).toBe(MENU_RENDER_ALL_THRESHOLD + 1 - MENU_RENDER_INITIAL_BUDGET);
    expect(win.hasMore).toBe(true);
    expect(win.visible).toHaveLength(1);
    expect(win.visible[0]!.section.items[0]).toBe("s0-0");
    expect(win.visible[0]!.section.items.at(-1)).toBe(`s0-${MENU_RENDER_INITIAL_BUDGET - 1}`);
  });

  it("5,000 foods: first render is the initial budget only", () => {
    const sections = makeSections(Array.from({ length: 50 }, () => 100));
    const win = windowMenuSections(sections, MENU_RENDER_INITIAL_BUDGET);
    expect(win.totalItems).toBe(5000);
    expect(win.shownItems).toBe(120);
    expect(win.remainingItems).toBe(4880);
    // Section 0 whole, section 1 cut at 20, sections 2+ omitted.
    expect(win.visible.map((v) => v.idx)).toEqual([0, 1]);
    expect(win.visible[0]!.section.items).toHaveLength(100);
    expect(win.visible[1]!.section.items).toHaveLength(20);
  });

  it("budget landing exactly on a section boundary omits later sections whole", () => {
    const sections = makeSections([120, 120, 120]);
    const win = windowMenuSections(sections, 120);
    expect(win.visible.map((v) => v.idx)).toEqual([0]);
    expect(win.shownItems).toBe(120);
    expect(win.hasMore).toBe(true);
  });

  it("fully-included sections keep object identity; the cut section is a copy, input unmutated", () => {
    const sections = makeSections([100, 100, 100]);
    const win = windowMenuSections(sections, 150);
    expect(win.visible[0]).toBe(sections[0]);
    expect(win.visible[1]).not.toBe(sections[1]);
    expect(win.visible[1]!.section).not.toBe(sections[1]!.section);
    expect(win.visible[1]!.section.name).toBe("Cat 1");
    expect(win.visible[1]!.section.items).toHaveLength(50);
    expect(sections[1]!.section.items).toHaveLength(100);
  });

  it("preserves non-contiguous anchor indexes (search-filtered sections)", () => {
    const sections = makeSections([100, 100, 100], [2, 5, 9]);
    const win = windowMenuSections(sections, 250);
    expect(win.visible.map((v) => v.idx)).toEqual([2, 5, 9]);
    expect(win.visible[2]!.section.items).toHaveLength(50);
  });

  it("budget at or beyond the total shows everything, hasMore false", () => {
    const sections = makeSections([300, 300]);
    for (const budget of [600, 601, 100_000]) {
      const win = windowMenuSections(sections, budget);
      expect(win.shownItems).toBe(600);
      expect(win.remainingItems).toBe(0);
      expect(win.hasMore).toBe(false);
      expect(win.visible).toHaveLength(2);
    }
  });

  it("degenerate budgets are clamped, never an empty menu", () => {
    const sections = makeSections([300]);
    for (const budget of [0, -50, 0.5]) {
      const win = windowMenuSections(sections, budget);
      expect(win.shownItems).toBe(1);
      expect(win.hasMore).toBe(true);
    }
    expect(windowMenuSections(sections, 120.9).shownItems).toBe(120);
  });

  it("zero-item sections inside the budget are kept; past it they are omitted", () => {
    const sections = makeSections([0, 300, 0]);
    const win = windowMenuSections(sections, 120);
    expect(win.visible.map((v) => v.idx)).toEqual([0, 1]);
    expect(win.shownItems).toBe(120);
  });

  it("revealing in chunks walks the whole menu in order with no gaps or repeats", () => {
    const sections = makeSections([90, 90, 90, 90]); // 360 total
    let budget = MENU_RENDER_INITIAL_BUDGET;
    const seen: string[] = [];
    for (let guard = 0; guard < 10; guard++) {
      const win = windowMenuSections(sections, budget);
      const flat = win.visible.flatMap((v) => v.section.items);
      // Each window extends the previous one (prefix property), so
      // already-rendered cards never move or remount on reveal.
      expect(flat.slice(0, seen.length)).toEqual(seen);
      seen.length = 0;
      seen.push(...flat);
      if (!win.hasMore) break;
      budget = nextMenuBudget(budget, win.totalItems);
    }
    expect(seen).toHaveLength(360);
    expect(new Set(seen).size).toBe(360);
    expect(seen[0]).toBe("s0-0");
    expect(seen.at(-1)).toBe("s3-89");
  });
});

describe("budgetForSection — category tap reveal target", () => {
  const sections = makeSections([100, 100, 100], [0, 3, 7]);

  it("cumulative foods up to and including the target section", () => {
    expect(budgetForSection(sections, 0)).toBe(100);
    expect(budgetForSection(sections, 3)).toBe(200);
    expect(budgetForSection(sections, 7)).toBe(300);
  });

  it("window at that budget contains the whole target section", () => {
    const win = windowMenuSections(sections, budgetForSection(sections, 3));
    expect(win.visible.map((v) => v.idx)).toEqual([0, 3]);
    expect(win.visible[1]!.section.items).toHaveLength(100);
  });

  it("unknown index reveals everything instead of a dead tap", () => {
    expect(budgetForSection(sections, 99)).toBe(300);
    expect(budgetForSection([], 0)).toBe(0);
  });
});

describe("nextMenuBudget / countMenuItems", () => {
  it("adds one chunk, capped at the total", () => {
    expect(nextMenuBudget(120, 5000)).toBe(120 + MENU_RENDER_CHUNK);
    expect(nextMenuBudget(4900, 5000)).toBe(5000);
    expect(nextMenuBudget(5000, 5000)).toBe(5000);
  });

  it("counts across sections", () => {
    expect(countMenuItems(makeSections([3, 0, 7]))).toBe(10);
    expect(countMenuItems([])).toBe(0);
  });
});
