/**
 * Pure menu-builder logic: ordering, branch wording, per-branch override
 * payload shaping. Kept separate from the page so the reorder root fix is
 * unit-testable.
 *
 * Reorder history: every item used to be created with displayOrder 0, so
 * swapping neighbours swapped 0 with 0 and nothing moved. New items now get
 * max+1 in their group, and a move renumbers the whole group to a clean
 * 0..n-1 sequence, which heals pre-existing all-zero menus on first move.
 */

export interface Ordered {
  id: string;
  displayOrder: number;
}

/** Stable sort by displayOrder; ties keep their incoming (server) order. */
export function sortByDisplayOrder<T extends { displayOrder: number }>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.displayOrder - b.item.displayOrder || a.index - b.index)
    .map(({ item }) => item);
}

/** Display order for a new item appended to a group: max + 1 (0 if empty). */
export function nextDisplayOrder(items: readonly { displayOrder: number }[]): number {
  if (items.length === 0) return 0;
  return Math.max(...items.map((i) => i.displayOrder)) + 1;
}

export interface MovePlan {
  /** Item ids in their new visual order (for the optimistic update). */
  orderedIds: string[];
  /** Only the items whose displayOrder actually changes and must be saved. */
  updates: { id: string; displayOrder: number }[];
}

/**
 * Plan moving one item up (-1) or down (+1) within its group.
 * `siblings` must already be in visual order. The group is renumbered to a
 * clean 0..n-1 sequence, so an all-zero legacy group heals on first move.
 * Returns null when the move is impossible (already first/last, unknown id).
 */
export function planMove(siblings: readonly Ordered[], itemId: string, dir: -1 | 1): MovePlan | null {
  const idx = siblings.findIndex((i) => i.id === itemId);
  const target = idx + dir;
  if (idx < 0 || target < 0 || target >= siblings.length) return null;
  const reordered = [...siblings];
  const moved = reordered[idx] as Ordered;
  reordered.splice(idx, 1);
  reordered.splice(target, 0, moved);
  const updates = reordered
    .map((item, displayOrder) => ({ id: item.id, displayOrder, before: item.displayOrder }))
    .filter((u) => u.displayOrder !== u.before)
    .map(({ id, displayOrder }) => ({ id, displayOrder }));
  return { orderedIds: reordered.map((i) => i.id), updates };
}

/** Common Pakistani menu groups offered as one-tap starting points. */
export const SUGGESTED_GROUPS = [
  "Burgers",
  "Pizza",
  "Karahi & BBQ",
  "Biryani & Rice",
  "Rolls",
  "Drinks",
  "Sweets",
] as const;

/** Suggestions not already present (case-insensitive) among existing groups. */
export function remainingSuggestions(existingNames: readonly string[]): string[] {
  const have = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  return SUGGESTED_GROUPS.filter((g) => !have.has(g.toLowerCase()));
}

/**
 * Plain-words answer to "which branch is this menu for?".
 * An empty assignment means every branch (backend rule); a single-branch
 * shop just hears its branch name.
 */
export function menuBranchLabel(
  assignedBranchIds: readonly string[],
  branches: readonly { id: string; name: string }[],
): string {
  if (branches.length === 1) return branches[0]?.name ?? "All branches";
  if (assignedBranchIds.length === 0) return "All branches";
  const names = branches.filter((b) => assignedBranchIds.includes(b.id)).map((b) => b.name);
  // Branch names unavailable (e.g. a manager who cannot list branches):
  // never claim "all branches" when the menu is in fact narrowed.
  if (names.length === 0) return "Selected branches";
  if (names.length === branches.length) return "All branches";
  return names.join(", ");
}

export interface BranchOverridePayload {
  price: number | null;
  isAvailable: boolean;
}

/**
 * Shape one branch row of the override editor into the PUT body.
 * Empty price text = "same price as everywhere else" (null), never 0.
 * Returns an error string for a price that is not a usable number.
 */
export function buildOverridePayload(
  priceText: string,
  isAvailable: boolean,
): { payload: BranchOverridePayload } | { error: string } {
  const text = priceText.trim();
  if (text === "") return { payload: { price: null, isAvailable } };
  const price = Number(text);
  if (!Number.isFinite(price) || price < 0) {
    return { error: "Write the price as a number, like 450 — or leave it empty for the usual price." };
  }
  return { payload: { price, isAvailable } };
}

/**
 * An override that says "usual price, selling" changes nothing, so saving it
 * should clear any stored override instead of writing a redundant row.
 */
export function isRedundantOverride(payload: BranchOverridePayload): boolean {
  return payload.price === null && payload.isAvailable;
}
