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

/** Backend bulk endpoints accept at most 200 item ids per request. */
export const BULK_CHUNK_SIZE = 200;

export function chunk<T>(items: readonly T[], size: number = BULK_CHUNK_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Menu status enum: Draft=0, Archived=1 (may arrive as a string). */
export function isArchivedMenu(status: string | number | null | undefined): boolean {
  return status === 1 || (typeof status === "string" && status.toLowerCase() === "archived");
}

export interface MenuServingInfo {
  id: string;
  name: string;
  isDefault: boolean;
  displayOrder: number;
  status: string | number;
  isPublished: boolean;
  hasUnpublishedChanges: boolean;
}

/**
 * Which published menu customers are actually served first. The resolver
 * picks ONE menu: default first, then displayOrder (branch assignment can
 * let a later menu serve branches the earlier one does not cover, so a
 * non-primary published menu is "published", never plainly "live").
 */
export function primaryPublishedMenuId(menus: readonly MenuServingInfo[]): string | null {
  const candidates = menus
    .filter((m) => m.isPublished && !isArchivedMenu(m.status))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.displayOrder - b.displayOrder);
  return candidates[0]?.id ?? null;
}

/** Menus a product-level edit should republish: already live and now stale.
 *  Never-published draft menus are NOT published as a side effect. */
export function menusToRepublish<T extends MenuServingInfo>(menus: readonly T[]): T[] {
  return menus.filter((m) => m.isPublished && m.hasUnpublishedChanges && !isArchivedMenu(m.status));
}

function problemParts(err: unknown): { code: string; detail: string } {
  if (err && typeof err === "object") {
    const e = err as { code?: unknown; detail?: unknown; message?: unknown };
    return {
      code: typeof e.code === "string" ? e.code : "",
      detail: typeof e.detail === "string" ? e.detail : typeof e.message === "string" ? e.message : "",
    };
  }
  return { code: "", detail: "" };
}

/**
 * Plain-words publish failure. The crucial honesty point: when a previous
 * snapshot exists customers STILL see that old menu — the saved change is
 * not live, and retrying cannot help until the blocking problem is fixed
 * (e.g. a menu needs at least one selling, priced food).
 */
export function publishFailureMessage(err: unknown, wasPublished: boolean): string {
  const { code, detail } = problemParts(err);
  const stillSee = wasPublished
    ? "Customers still see the previous menu exactly as it was."
    : "Customers do not see this menu yet.";
  if (code.includes("publish_validation") || /no sellable|has no price|no active choices|requires at least/i.test(detail)) {
    const reason = detail ? ` ${detail}` : "";
    return `Saved, but it could not go live.${reason} A menu needs at least one selling food with a price to go live. ${stillSee} Fix the problem above, then tap “Put live now”.`;
  }
  if (code.includes("menu_archived") || /archived/i.test(detail)) {
    return `This menu is closed, so it cannot go live. ${stillSee}`;
  }
  return `Saved, but it is not live for customers yet.${detail ? ` ${detail}` : ""} ${stillSee} Tap “Put live now” to try again.`;
}

/** Field length caps mirrored from the backend validators. */
export const CATALOG_LIMITS = {
  productName: 160,
  menuName: 160,
  sectionName: 120,
  variantName: 120,
  groupName: 120,
  modifierName: 120,
  description: 2000,
  menuDescription: 1000,
  placementDescription: 1000,
  prepNotes: 1000,
  imageUrl: 500,
} as const;

export function lengthProblem(value: string, max: number, label: string): string | null {
  return value.trim().length > max ? `${label} is too long — please keep it under ${max} characters.` : null;
}

/**
 * Parse a money field the way the backend does: finite, at most 2 decimal
 * places, never silently rounded. Empty is null when allowed.
 */
export function parseMoney(
  text: string,
  opts?: { allowEmpty?: boolean; allowNegative?: boolean; label?: string },
): { value: number | null } | { error: string } {
  const label = opts?.label ?? "price";
  const trimmed = text.trim();
  if (trimmed === "") {
    return opts?.allowEmpty ? { value: null } : { error: `Please write the ${label}, like 450.` };
  }
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return { error: `Write the ${label} as a number, like 450.` };
  }
  const decimals = trimmed.split(".")[1] ?? "";
  if (decimals.length > 2) return { error: `The ${label} can have at most 2 decimal places, like 450.50.` };
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return { error: `Write the ${label} as a number, like 450.` };
  if (!opts?.allowNegative && value < 0) return { error: `The ${label} cannot be below zero.` };
  return { value };
}

/** Which price leg currently prices a placement, in plain words. */
export function priceLegLabel(itemPrice: number | null | undefined, basePrice: number | null | undefined): string {
  if (itemPrice != null) return "price on this menu";
  if (basePrice != null) return "usual price";
  return "no price yet";
}

export interface BulkPriceItem {
  id: string;
  productId: string;
  productName: string;
  price?: number | null;
  resolvedPrice?: number | null;
}
export interface BulkPriceBatch {
  target: 0 | 1;
  mode: 0 | 2;
  value: number;
  menuItemIds: string[];
}
export interface BulkPricePlan {
  batches: BulkPriceBatch[];
  /** Foods the change cannot reach, named so nothing is silently skipped. */
  skipped: { name: string; reason: string }[];
  /** Usual-price scope only: foods whose menu price shadows the usual price. */
  shadowedCount: number;
}

/**
 * Plan a bulk "+/- Rs" change so it works for the normal way foods are
 * created (price on the product, menu-item leg null — a delta against a
 * null leg fails the whole backend batch).
 *
 * scope "usual": delta the product base price (target 1); reprices every
 *   menu. Foods with no usual price are skipped by name; foods with a
 *   menu price keep showing that price (counted as shadowed).
 * scope "menu": delta this menu's placements (target 0); placements with
 *   no menu price get one set to (current price + delta) via SetFixed,
 *   which is the only mode the backend allows on a null leg.
 */
export function planBulkPrice(
  items: readonly BulkPriceItem[],
  basePriceByProduct: ReadonlyMap<string, number | null | undefined>,
  delta: number,
  scope: "usual" | "menu",
): BulkPricePlan {
  const skipped: BulkPricePlan["skipped"] = [];
  let shadowedCount = 0;
  if (scope === "usual") {
    const ids: string[] = [];
    const seenProducts = new Set<string>();
    for (const item of items) {
      const base = basePriceByProduct.get(item.productId);
      if (base == null) {
        skipped.push({ name: item.productName, reason: "it has no usual price to change" });
        continue;
      }
      if (base + delta < 0) {
        skipped.push({ name: item.productName, reason: "that would take its price below zero" });
        continue;
      }
      if (item.price != null) shadowedCount += 1;
      if (!seenProducts.has(item.productId)) {
        seenProducts.add(item.productId);
        ids.push(item.id);
      }
    }
    return {
      batches: chunk(ids).map((menuItemIds) => ({ target: 1 as const, mode: 0 as const, value: delta, menuItemIds })),
      skipped,
      shadowedCount,
    };
  }
  const deltaIds: string[] = [];
  const setGroups = new Map<number, string[]>();
  for (const item of items) {
    if (item.price != null) {
      if (item.price + delta < 0) {
        skipped.push({ name: item.productName, reason: "that would take its price below zero" });
        continue;
      }
      deltaIds.push(item.id);
    } else if (item.resolvedPrice != null) {
      const next = Math.round((item.resolvedPrice + delta) * 100) / 100;
      if (next < 0) {
        skipped.push({ name: item.productName, reason: "that would take its price below zero" });
        continue;
      }
      const group = setGroups.get(next) ?? [];
      group.push(item.id);
      setGroups.set(next, group);
    } else {
      skipped.push({ name: item.productName, reason: "it has no price on this menu yet (sizes have their own prices)" });
    }
  }
  const batches: BulkPriceBatch[] = [
    ...chunk(deltaIds).map((menuItemIds) => ({ target: 0 as const, mode: 0 as const, value: delta, menuItemIds })),
    ...[...setGroups.entries()].flatMap(([value, ids]) =>
      chunk(ids).map((menuItemIds) => ({ target: 0 as const, mode: 2 as const, value, menuItemIds })),
    ),
  ];
  return { batches, skipped, shadowedCount };
}

/** Why an extras group would block the next publish, or null when fine. */
export function modifierGroupProblem(group: {
  name: string;
  isActive: boolean;
  isRequired: boolean;
  minSelections: number;
  modifiers: readonly { isActive: boolean }[];
}): string | null {
  if (!group.isActive) return null;
  const active = group.modifiers.filter((m) => m.isActive).length;
  if (active === 0) {
    return `“${group.name}” has no choices customers can pick, so this food's menu cannot go live until you add a choice or turn the group off.`;
  }
  if (group.minSelections > active) {
    return `“${group.name}” asks customers to pick at least ${group.minSelections}, but only ${active} choice${active === 1 ? " is" : "s are"} on — the menu cannot go live until that is fixed.`;
  }
  return null;
}

/** An override row that actually changes something at that branch. */
export function overrideDiffers(override: { price?: number | null; isAvailable: boolean } | undefined): boolean {
  return !!override && !isRedundantOverride({ price: override.price ?? null, isAvailable: override.isAvailable });
}
