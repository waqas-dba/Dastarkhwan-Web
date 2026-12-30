import { validatePastedUrl } from "@/features/media/validate";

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

/** WS-11: group items by section in ONE pass, each group in display
 *  order. Menu Builder previously re-filtered + re-sorted the full
 *  item list per section per render/keystroke — O(sections × items).
 *  Callers memoise this map on the items array identity. */
export function groupItemsBySection<T extends { sectionId?: string | null; displayOrder: number }>(
  items: readonly T[],
): Map<string | null, T[]> {
  const groups = new Map<string | null, T[]>();
  for (const item of items) {
    const key = item.sectionId ?? null;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  for (const [key, group] of groups) groups.set(key, sortByDisplayOrder(group));
  return groups;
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

export interface ReorderPayload {
  sectionIds: string[];
  itemsBySection: { sectionId: string | null; itemIds: string[] }[];
  concurrencyStamp?: string | null;
}

export interface ReorderDetail {
  sections: readonly { id: string; displayOrder: number }[];
  items: readonly { id: string; sectionId?: string | null; displayOrder: number }[];
  menu?: { concurrencyStamp?: string | null } | null;
}

export type ReorderMove =
  | { kind: "item"; itemId: string; dir: -1 | 1 }
  | { kind: "section"; sectionId: string; dir: -1 | 1 };

/**
 * C-1: build the FULL permutation the reorder endpoint validates — every
 * section (inactive/hidden included) in order, one items entry per section
 * plus always a sectionId:null entry, and every item (unavailable included)
 * exactly once — with the one move applied. Sending only the touched group
 * (the old item-move) or no item entries at all (the old group-move) is not
 * a permutation of the menu, so the backend rightly refuses / drops rows.
 * Returns null when the move itself is impossible (ends / unknown id).
 */
export function buildReorderPayload(detail: ReorderDetail, move: ReorderMove): ReorderPayload | null {
  const sections = sortByDisplayOrder(detail.sections);
  let sectionIds = sections.map((sec) => sec.id);
  const itemsBySection = new Map<string | null, string[]>();
  for (const sec of sections) itemsBySection.set(sec.id, []);
  itemsBySection.set(null, []);
  // Bucket every item, preserving each group's visual order. An item whose
  // section is missing from the detail still gets its own entry — dropping
  // it would break the permutation.
  for (const item of sortByDisplayOrder(detail.items)) {
    const key = item.sectionId ?? null;
    const bucket = itemsBySection.get(key);
    if (bucket) bucket.push(item.id);
    else itemsBySection.set(key, [item.id]);
  }
  // Items were bucketed in global displayOrder order; re-sort each bucket by
  // its own displayOrder so ties/groups never interleave wrongly.
  const orderOf = new Map(detail.items.map((i, idx) => [i.id, { displayOrder: i.displayOrder, idx }]));
  for (const bucket of itemsBySection.values()) {
    bucket.sort((a, b) => {
      const oa = orderOf.get(a) as { displayOrder: number; idx: number };
      const ob = orderOf.get(b) as { displayOrder: number; idx: number };
      return oa.displayOrder - ob.displayOrder || oa.idx - ob.idx;
    });
  }

  if (move.kind === "section") {
    const plan = planMove(sections, move.sectionId, move.dir);
    if (!plan) return null;
    sectionIds = plan.orderedIds;
  } else {
    const item = detail.items.find((i) => i.id === move.itemId);
    if (!item) return null;
    const bucket = itemsBySection.get(item.sectionId ?? null) ?? [];
    const idx = bucket.indexOf(move.itemId);
    const target = idx + move.dir;
    if (idx < 0 || target < 0 || target >= bucket.length) return null;
    const next = [...bucket];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved as string);
    itemsBySection.set(item.sectionId ?? null, next);
  }

  const entries: ReorderPayload["itemsBySection"] = sectionIds.map((sectionId) => ({
    sectionId,
    itemIds: itemsBySection.get(sectionId) ?? [],
  }));
  // Any orphan-section buckets (not in sectionIds), then always the
  // unsectioned entry last.
  for (const [sectionId, itemIds] of itemsBySection) {
    if (sectionId !== null && !sectionIds.includes(sectionId)) entries.push({ sectionId, itemIds });
  }
  entries.push({ sectionId: null, itemIds: itemsBySection.get(null) ?? [] });
  return {
    sectionIds,
    itemsBySection: entries,
    concurrencyStamp: detail.menu?.concurrencyStamp ?? null,
  };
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

/** Menus a product-level edit should republish: every already-live
 *  menu in scope. Customers only see the publish snapshot, and a
 *  missing hasUnpublishedChanges flag is NOT proof the snapshot
 *  already carries this edit (owner report 2026-12-30: updated
 *  product image never showed while the save claimed customers saw
 *  it) — so republish live menus unconditionally; publishing a
 *  clean live menu only refreshes its snapshot with the edit just
 *  saved. Never-published draft menus are NOT published as a side
 *  effect. */
export function menusToRepublish<T extends MenuServingInfo>(menus: readonly T[]): T[] {
  return menus.filter((m) => m.isPublished && !isArchivedMenu(m.status));
}

export interface PublishProblem {
  code?: string;
  message: string;
  productName?: string | null;
  productId?: string | null;
  menuItemId?: string | null;
  groupId?: string | null;
}

function problemParts(err: unknown): { code: string; detail: string; problems: PublishProblem[] } {
  if (err && typeof err === "object") {
    const e = err as { code?: unknown; detail?: unknown; message?: unknown; problems?: unknown };
    const problems: PublishProblem[] = Array.isArray(e.problems)
      ? e.problems.flatMap((entry): PublishProblem[] => {
          if (typeof entry === "string") return entry ? [{ message: entry }] : [];
          if (entry && typeof entry === "object") {
            const p = entry as {
              code?: unknown; message?: unknown; productName?: unknown;
              productId?: unknown; menuItemId?: unknown; groupId?: unknown;
            };
            if (typeof p.message === "string" && p.message) {
              return [{
                message: p.message,
                ...(typeof p.code === "string" ? { code: p.code } : {}),
                ...(typeof p.productName === "string" ? { productName: p.productName } : {}),
                ...(typeof p.productId === "string" ? { productId: p.productId } : {}),
                ...(typeof p.menuItemId === "string" ? { menuItemId: p.menuItemId } : {}),
                ...(typeof p.groupId === "string" ? { groupId: p.groupId } : {}),
              }];
            }
          }
          return [];
        })
      : [];
    return {
      code: typeof e.code === "string" ? e.code : "",
      detail: typeof e.detail === "string" ? e.detail : typeof e.message === "string" ? e.message : "",
      problems,
    };
  }
  return { code: "", detail: "", problems: [] };
}

/** Full problem list in plain words (M-2): every problem, never "and N more". */
export function publishProblemsText(err: unknown): string {
  const { problems } = problemParts(err);
  return problems
    .map((p) => (p.productName && !p.message.includes(p.productName) ? `${p.productName}: ${p.message}` : p.message))
    .join("; ");
}

/**
 * Plain-words publish failure. The crucial honesty point: when a previous
 * snapshot exists customers STILL see that old menu — the saved change is
 * not live, and retrying cannot help until the blocking problem is fixed
 * (e.g. a menu needs at least one selling, priced food).
 */
export function publishFailureMessage(err: unknown, wasPublished: boolean): string {
  const { code, detail, problems } = problemParts(err);
  const stillSee = wasPublished
    ? "Customers still see the previous menu exactly as it was."
    : "Customers do not see this menu yet.";
  if (problems.length > 0) {
    // M-2: the structured problems[] list is the full truth; the detail
    // string only carries the first few, so never render both.
    return `Saved, but it could not go live. Please fix: ${publishProblemsText(err)}. ${stillSee} Then tap “Put live now”.`;
  }
  if (code.includes("publish_validation") || /no sellable|has no price|no active choices|requires at least/i.test(detail)) {
    const reason = detail ? ` ${detail}` : "";
    return `Saved, but it could not go live.${reason} A menu needs at least one selling food with a price to go live. ${stillSee} Fix the problem above, then tap “Put live now”.`;
  }
  if (code === "catalog.deals_not_entitled") {
    return `Saved, but it is not live for customers yet. Your plan does not include deals, so a new deal cannot be put live. Your existing deals keep working. See Plan & bills for a plan that includes deals, then tap “Put live now”. ${stillSee}`;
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
  description: 100,
  menuDescription: 1000,
  placementDescription: 100,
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

/* ---- Product form: shared validation + product-wise discount ----
 * One validation path for Menu Builder add/edit and the product editor,
 * mirroring the backend validators, so the three surfaces can never
 * accept different foods. Plain inline errors, save blocked. */

export type ProductDiscountType = "Percentage" | "FixedAmount";

export interface DiscountDraft {
  enabled: boolean;
  type: ProductDiscountType | null;
  /** As typed; parsed/validated by validateProductFields. */
  valueText: string;
}

export const NO_DISCOUNT: DiscountDraft = { enabled: false, type: null, valueText: "" };

export function discountDraftOf(p: {
  discountEnabled?: boolean;
  discountType?: ProductDiscountType | null;
  discountValue?: number | null;
} | null | undefined): DiscountDraft {
  if (!p?.discountEnabled) return { ...NO_DISCOUNT };
  return {
    enabled: true,
    type: p.discountType ?? null,
    valueText: p.discountValue == null ? "" : String(p.discountValue),
  };
}

/** Discount fields for a product write body. Disabled sends nulls. */
export function discountWriteFields(draft: DiscountDraft, value: number | null): {
  discountEnabled: boolean;
  discountType: ProductDiscountType | null;
  discountValue: number | null;
} {
  if (!draft.enabled) return { discountEnabled: false, discountType: null, discountValue: null };
  return { discountEnabled: true, discountType: draft.type, discountValue: value };
}

/** Small badge for product rows, from real data only ("-20%" / "-Rs 100"). */
export function discountBadgeLabel(p: {
  discountEnabled?: boolean;
  discountType?: ProductDiscountType | null;
  discountValue?: number | null;
} | null | undefined, currency?: string | null): string | null {
  if (!p?.discountEnabled || p.discountValue == null || !(p.discountValue > 0)) return null;
  if (p.discountType === "Percentage") return `-${trimNumber(p.discountValue)}%`;
  if (p.discountType === "FixedAmount") {
    const label = !currency || currency.trim().toUpperCase() === "PKR" ? "Rs" : currency.trim().toUpperCase();
    return `-${label} ${trimNumber(p.discountValue)}`;
  }
  return null;
}

function trimNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/**
 * Preview of the discounted price (display only — the backend is the
 * pricing authority): discount applies after size, before add-ons,
 * clamped at zero, rounded to paisa.
 */
export function discountedPreview(
  price: number | null | undefined,
  draft: DiscountDraft,
): number | null {
  if (price == null || !Number.isFinite(price) || !draft.enabled || !draft.type) return null;
  const parsed = parseMoney(draft.valueText, { label: "discount" });
  if ("error" in parsed || parsed.value == null || parsed.value <= 0) return null;
  if (draft.type === "Percentage" && parsed.value > 100) return null;
  const off = draft.type === "Percentage" ? (price * parsed.value) / 100 : parsed.value;
  return Math.max(0, Math.round((price - off) * 100) / 100);
}

/* ---- One price (owner directive 2026-12-15) ----
 * Layman view shows ONE price. Decision: the editor's Price shows what
 * customers pay here today (a different price set on this menu wins
 * over the food's own price); saving writes that one price as the
 * food's price everywhere and clears the menu-only price, so no second
 * price survives an edit. When the two differed, the editor warns in
 * plain words before saving that the price becomes the same everywhere
 * (other menus included) — never a silent change. A branch price is
 * the only exception, set on demand per branch. Existing menu-only
 * prices keep resolving for customers until the food is next saved. */
export function shownOnePrice(
  menuPrice: number | null | undefined,
  foodPrice: number | null | undefined,
): number | null {
  return menuPrice ?? foodPrice ?? null;
}

export interface OnePricePlan {
  /** Written to the food (applies everywhere). */
  foodPrice: number | null;
  /** Menu-only price after save: always cleared. */
  menuPrice: null;
  /** True when this menu had a different price — warn before saving. */
  hadDifferentMenuPrice: boolean;
}

export function onePricePlan(opts: {
  menuPrice: number | null | undefined;
  foodPrice: number | null | undefined;
  typedPrice: number | null;
}): OnePricePlan {
  return {
    foodPrice: opts.typedPrice,
    menuPrice: null,
    hadDifferentMenuPrice:
      opts.menuPrice != null && opts.menuPrice !== (opts.foodPrice ?? null),
  };
}

/** The one price label: "Price (Rs.)" / "Deal price (Rs.)". */
export function plainPriceLabel(currency?: string | null, isDeal = false): string {
  const code = (currency ?? "").trim().toUpperCase();
  const unit = !code || code === "PKR" ? "Rs." : code;
  return `${isDeal ? "Deal price" : "Price"} (${unit})`;
}

export interface ProductFieldErrors {
  name?: string;
  description?: string;
  price?: string;
  imageUrl?: string;
  discount?: string;
  dealComponents?: string;
}

/* ---- Deals (bundles) ----
 * A deal is a product made of other standard products: one deal price,
 * no sizes, no add-ons. Components are distinct foods, quantity 1..20
 * each, at least 2 items in total. */

export interface DealComponentDraft {
  componentProductId: string;
  componentName?: string | null;
  quantity: number;
}

export const DEAL_MAX_COMPONENT_QUANTITY = 20;

/** Plain inline error for the component list, or null when it is a real deal. */
export function validateDealComponents(
  components: readonly DealComponentDraft[],
  selfProductId?: string | null,
): string | null {
  const seen = new Set<string>();
  let total = 0;
  for (const c of components) {
    if (!c.componentProductId) return "Please pick the foods in this deal.";
    if (selfProductId && c.componentProductId === selfProductId)
      return "A deal cannot contain itself. Please pick other foods.";
    if (seen.has(c.componentProductId))
      return "The same food is in the deal twice. Keep it once and change how many.";
    seen.add(c.componentProductId);
    if (!Number.isInteger(c.quantity) || c.quantity < 1 || c.quantity > DEAL_MAX_COMPONENT_QUANTITY)
      return `How many of each food must be between 1 and ${DEAL_MAX_COMPONENT_QUANTITY}.`;
    total += c.quantity;
  }
  if (total < 2)
    return "A deal needs at least 2 items. Add another food, or make it 2 of the same food.";
  return null;
}

/** "Burger ×1 · Chips ×1 · Soda ×1" — display only, from real components. */
export function dealComponentsSummary(
  components: readonly { componentName?: string | null; name?: string | null; quantity: number }[] | null | undefined,
): string {
  return (components ?? [])
    .filter((c) => (c.componentName ?? c.name ?? "").trim() !== "")
    .map((c) => `${(c.componentName ?? c.name ?? "").trim()} ×${c.quantity}`)
    .join(" · ");
}

/** The price one component food is known by: what a customer actually
 *  pays buying it alone — the LOWER of its usual price and cheapest
 *  size (a sized food charges the size leg; either leg alone could
 *  overstate), with its own discount taken off, so a deal's
 *  "Save Rs. X" never overstates. Mirrors the backend publish freeze
 *  (FQA-016). Null = honestly unknown. */
export function componentUnitPrice(p: {
  basePrice?: number | null;
  variantFromPrice?: number | null;
  discountEnabled?: boolean;
  discountType?: ProductDiscountType | null;
  discountValue?: number | null;
} | null | undefined): number | null {
  const legs = [p?.basePrice, p?.variantFromPrice].filter(
    (v): v is number => v != null && Number.isFinite(v),
  );
  const leg = legs.length ? Math.min(...legs) : null;
  if (leg == null) return null;
  return discountedPreview(leg, discountDraftOf(p)) ?? leg;
}

export interface DealSavingsPreview {
  /** Sum of component usual/from prices × quantity. */
  componentsTotal: number;
  /** What customers pay for the deal (discount applied when on). */
  dealPayable: number;
  /** componentsTotal - dealPayable; only meaningful when positive. */
  savings: number;
}

/**
 * Live savings preview for the deal editor (display only — the backend
 * computes the real savingsAmount customers see). Null when any
 * component price or the deal price is unknown: never invent a saving.
 */
export function dealSavingsPreview(
  components: readonly { quantity: number; unitPrice: number | null }[],
  dealPrice: number | null | undefined,
  discount?: DiscountDraft | null,
): DealSavingsPreview | null {
  if (dealPrice == null || !Number.isFinite(dealPrice) || components.length === 0) return null;
  let total = 0;
  for (const c of components) {
    if (c.unitPrice == null || !Number.isFinite(c.unitPrice)) return null;
    total += c.unitPrice * c.quantity;
  }
  const componentsTotal = Math.round(total * 100) / 100;
  const dealPayable = discount ? (discountedPreview(dealPrice, discount) ?? dealPrice) : dealPrice;
  return {
    componentsTotal,
    dealPayable,
    savings: Math.round((componentsTotal - dealPayable) * 100) / 100,
  };
}

export interface ValidatedProductFields {
  errors: ProductFieldErrors;
  /** Parsed usual price (null = priced by sizes / not set yet). */
  priceValue: number | null;
  /** Parsed discount value when enabled and valid, else null. */
  discountValue: number | null;
}

/**
 * Validate the product basics every editor shares: name required +
 * length, description length, price >= 0 in money format, picture
 * address by the existing media rules, discount bounds (enabled =>
 * type chosen, value > 0, percentage <= 100).
 */
export function validateProductFields(fields: {
  name: string;
  description: string;
  priceText: string;
  priceLabel?: string;
  imageUrl?: string | null;
  discount: DiscountDraft;
  /** Deal mode: deal price is required and components must form a deal. */
  isDeal?: boolean;
  dealComponents?: readonly DealComponentDraft[];
  dealSelfProductId?: string | null;
  /** Genuine customer price legs (sizes / sold-here branch / menu
   *  prices) the discount also comes off. A free base price with
   *  priced sizes still saves customers money; all-free legs save
   *  nothing and the discount is refused. */
  discountLegPrices?: readonly number[];
}): ValidatedProductFields {
  const errors: ProductFieldErrors = {};
  if (!fields.name.trim())
    errors.name = fields.isDeal ? "Please write the deal's name." : "Please write the food's name.";
  else {
    const problem = lengthProblem(
      fields.name,
      CATALOG_LIMITS.productName,
      fields.isDeal ? "The deal name" : "The food name",
    );
    if (problem) errors.name = problem;
  }
  const descProblem = lengthProblem(fields.description, CATALOG_LIMITS.description, "The description");
  if (descProblem) errors.description = descProblem;
  const parsedPrice = parseMoney(fields.priceText, {
    // A deal has no sizes to price it, so its price is required.
    allowEmpty: !fields.isDeal,
    label: fields.priceLabel ?? (fields.isDeal ? "deal price" : "usual price"),
  });
  let priceValue: number | null = null;
  if ("error" in parsedPrice) errors.price = parsedPrice.error;
  else priceValue = parsedPrice.value;
  if (fields.isDeal) {
    const dealProblem = validateDealComponents(fields.dealComponents ?? [], fields.dealSelfProductId);
    if (dealProblem) errors.dealComponents = dealProblem;
  }
  if (fields.imageUrl != null && fields.imageUrl.trim() !== "") {
    const imageProblem =
      lengthProblem(fields.imageUrl, CATALOG_LIMITS.imageUrl, "The picture address") ??
      validatePastedUrl(fields.imageUrl, "menu-item");
    if (imageProblem) errors.imageUrl = imageProblem;
  }
  let discountValue: number | null = null;
  if (fields.discount.enabled) {
    if (!fields.discount.type) {
      errors.discount = "Please choose % off or Rs off.";
    } else if (fields.discount.valueText.trim() === "") {
      errors.discount =
        fields.discount.type === "Percentage"
          ? "Please write how much % off, like 20."
          : "Please write how many rupees off, like 100.";
    } else {
      const parsed = parseMoney(fields.discount.valueText, { label: "discount" });
      if ("error" in parsed) errors.discount = parsed.error;
      else if (parsed.value == null || parsed.value <= 0)
        errors.discount = "The discount must be more than zero. Turn Discount off if there is no discount.";
      else if (fields.discount.type === "Percentage" && parsed.value > 100)
        errors.discount = "A % discount cannot be more than 100%.";
      else if (
        !(fields.discountLegPrices ?? []).some((leg) => leg > 0) &&
        (priceValue === 0 ||
          (priceValue === null && (fields.discountLegPrices?.length ?? 0) > 0))
      )
        errors.discount =
          "This food is already free, so a discount saves customers nothing. Pick \u201cNo discount\u201d.";
      else discountValue = parsed.value;
    }
  }
  return { errors, priceValue, discountValue };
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
  /** Menu-item price leg (null = use the usual price). */
  price?: number | null;
  /** New contract: the base leg (item ?? product). Old payloads: the
   *  DISPLAY/from price (lowest size + cheapest required extras) — never a
   *  leg to write back. `displayPrice` presence tells the two apart. */
  resolvedPrice?: number | null;
  displayPrice?: number | null;
  hasVariants?: boolean;
  variantFromPrice?: number | null;
}

/**
 * The base price leg a builder write may read/write (H-1): item price,
 * else the product's usual price. On the new contract resolvedPrice IS
 * that leg; on old payloads resolvedPrice is the display/from price, so
 * it must never be written back as a leg (that bakes size/required-extra
 * money into the base price). Null = no leg (variant-only pricing).
 */
export function builderPriceLeg(
  item: { price?: number | null; resolvedPrice?: number | null; displayPrice?: number | null },
  basePrice?: number | null,
): number | null {
  if (item.displayPrice !== undefined) return item.resolvedPrice ?? item.price ?? basePrice ?? null;
  return item.price ?? basePrice ?? null;
}

/** Customer-facing from-price for a builder row (label only, never a leg). */
export function builderDisplayPrice(
  item: {
    price?: number | null;
    resolvedPrice?: number | null;
    displayPrice?: number | null;
    variantFromPrice?: number | null;
  },
  basePrice?: number | null,
): number | null {
  if (item.displayPrice !== undefined) return item.displayPrice ?? item.variantFromPrice ?? null;
  // Old payload: resolvedPrice already is the display/from price.
  return item.resolvedPrice ?? builderPriceLeg(item, basePrice);
}

/**
 * Sized detection (H-2) from the explicit contract fields, not from a null
 * resolvedPrice (an unsized food with no leg yet is not "sized", and a
 * sized food may still carry a base leg). Old payloads have no flags:
 * fall back to a known variant-from price.
 */
export function builderHasVariants(
  item: { hasVariants?: boolean; variantFromPrice?: number | null },
  knownVariantFrom?: number | null,
): boolean {
  if (item.hasVariants !== undefined) return item.hasVariants;
  if (item.variantFromPrice !== undefined) return item.variantFromPrice != null;
  return knownVariantFrom != null;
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
    } else if (builderPriceLeg(item, basePriceByProduct.get(item.productId)) != null) {
      // H-1: SetFixed writes a menu-price LEG, so it is computed from the
      // leg (item ?? usual) only — never from the display/from price.
      const leg = builderPriceLeg(item, basePriceByProduct.get(item.productId)) as number;
      const next = Math.round((leg + delta) * 100) / 100;
      if (next < 0) {
        skipped.push({ name: item.productName, reason: "that would take its price below zero" });
        continue;
      }
      const group = setGroups.get(next) ?? [];
      group.push(item.id);
      setGroups.set(next, group);
    } else {
      skipped.push({ name: item.productName, reason: "it has no price leg to change on this menu (its sizes have their own prices)" });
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
    return `“${group.name}” has no choices customers can pick, so this food's menu cannot go live until you add a choice or turn these choices off.`;
  }
  if (group.minSelections > active) {
    return `“${group.name}” asks customers to pick at least ${group.minSelections}, but only ${active} choice${active === 1 ? " is" : "s are"} on — the menu cannot go live until that is fixed.`;
  }
  return null;
}

/** Soft warning (not a publish blocker): "most choices" above the number
 *  of choices that are on can never be reached, so the rule misleads. */
export function modifierGroupMaxWarning(group: {
  name: string;
  maxSelections: number;
  modifiers: readonly { isActive: boolean }[];
}): string | null {
  const active = group.modifiers.filter((m) => m.isActive).length;
  if (active === 0 || group.maxSelections <= active) return null;
  return `“${group.name}” lets customers pick up to ${group.maxSelections}, but only ${active} choice${active === 1 ? " is" : "s are"} on — they can never pick more than ${active}.`;
}

/** An override row that actually changes something at that branch. */
export function overrideDiffers(override: { price?: number | null; isAvailable: boolean } | undefined): boolean {
  return !!override && !isRedundantOverride({ price: override.price ?? null, isAvailable: override.isAvailable });
}

/**
 * Publication rule (FE-01, owner-approved): a menu that is already live
 * stays live — edits republish it straight away. A menu that is NOT live
 * (draft, or taken offline) is never put live as a side effect of an edit;
 * only the explicit "Put live now" action publishes it.
 */
export function shouldAutoPublish(menu: { isPublished: boolean } | null | undefined): boolean {
  return menu?.isPublished === true;
}

export interface PublishBarState {
  show: boolean;
  /** Plain-words headline; a count is only claimed when this session
   *  actually made that many unpublished edits (the backend reports
   *  hasUnpublishedChanges as a boolean, never a number). */
  headline: string;
  detail: string;
  actionLabel: string;
}

/**
 * Sticky publish bar truth (contract: customers only ever see the frozen
 * publish snapshot, so every draft edit — sold-out included — needs a
 * publish). A live menu auto-republishes each edit (FE-01), so the bar
 * only appears when real unpublished state exists: a never-live /
 * taken-offline menu, or a live menu whose republish did not land
 * (hasUnpublishedChanges). A live, clean menu shows no bar.
 */
export function publishBarState(
  menu: { isPublished: boolean; hasUnpublishedChanges: boolean } | null | undefined,
  sessionChanges = 0,
  archived = false,
): PublishBarState {
  const hidden: PublishBarState = { show: false, headline: "", detail: "", actionLabel: "Put live now" };
  if (!menu || archived) return hidden;
  if (menu.isPublished && !menu.hasUnpublishedChanges) return hidden;
  const count =
    sessionChanges > 0
      ? `${sessionChanges} change${sessionChanges === 1 ? "" : "s"} not live yet`
      : null;
  if (!menu.isPublished) {
    return {
      show: true,
      headline: count ?? "This menu is not live yet",
      detail: "Customers cannot see it. Nothing here goes live until you put it live.",
      actionLabel: "Put live now",
    };
  }
  return {
    show: true,
    headline: count ?? "Changes not live yet",
    detail: "Customers still see the previous menu exactly as it was.",
    actionLabel: "Put changes live",
  };
}

/** Import row resolution may arrive as a number or a string enum (FE-10).
 *  Normalise both to the numeric value the write endpoint expects:
 *  0 decide-for-me, 1 add-new, 2 update-matched, 3 skip. Unknown = 0,
 *  never silently "skip" or "overwrite". */
export function normalizeResolution(resolution: string | number | null | undefined): 0 | 1 | 2 | 3 {
  if (typeof resolution === "number") {
    return resolution === 1 || resolution === 2 || resolution === 3 ? resolution : 0;
  }
  const text = (resolution ?? "").trim().toLowerCase().replace(/[\s_-]/g, "");
  if (text === "1" || text === "addnew" || text === "add") return 1;
  if (text === "2" || text === "updatematched" || text === "update" || text === "updateexisting") return 2;
  if (text === "3" || text === "skip" || text === "skipped") return 3;
  return 0;
}

/**
 * True only for the catalog concurrency refusal (QA-11/M-3). The backend
 * code is exactly "catalog.concurrency_conflict" (verified in
 * CatalogService.ConcurrencyConflictCode). Any other 409 is a different
 * refusal whose real message must be shown, not the reload message.
 */
export function isConcurrencyConflict(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown };
  return e.code === "catalog.concurrency_conflict";
}

export const CONFLICT_MESSAGE =
  "Someone else changed this just now, so your change was not saved over theirs. Tap Reload to see the newest version, then make your change again.";

/**
 * Run chunked bulk batches tracking exactly which batches applied (QA-01).
 * On failure the thrown BulkPartialError carries only the REMAINING
 * batches, so a retry resumes those and never re-applies a price delta
 * to foods that already changed.
 */
export class BulkPartialError<TBatch> extends Error {
  readonly appliedBatches: number;
  readonly remainingBatches: TBatch[];
  readonly cause: unknown;
  constructor(appliedBatches: number, remainingBatches: TBatch[], cause: unknown) {
    super("bulk-partial");
    this.name = "BulkPartialError";
    this.appliedBatches = appliedBatches;
    this.remainingBatches = remainingBatches;
    this.cause = cause;
  }
}

export async function runBulkBatches<TBatch, TResult>(
  batches: readonly TBatch[],
  applyBatch: (batch: TBatch) => Promise<TResult>,
): Promise<TResult[]> {
  const results: TResult[] = [];
  for (let i = 0; i < batches.length; i += 1) {
    try {
      results.push(await applyBatch(batches[i] as TBatch));
    } catch (cause) {
      throw new BulkPartialError(i, batches.slice(i), cause);
    }
  }
  return results;
}

export function isBulkPartialError<TBatch>(err: unknown): err is BulkPartialError<TBatch> {
  return err instanceof BulkPartialError;
}

/* ---- Complete Menu Builder (2026-12-16): filters, drag, shared groups,
 * preview price, publish-check summary. Pure logic, unit-tested. ---- */

export type BuilderFilter = "all" | "selling" | "soldout" | "deals" | "discount" | "noprice";
export type BuilderSort = "menu" | "name" | "priceAsc" | "priceDesc";

export interface BuilderFilterItem {
  productId: string;
  productName: string;
  productIsActive: boolean;
  isAvailable: boolean;
  price?: number | null;
  resolvedPrice?: number | null;
  displayPrice?: number | null;
  hasVariants?: boolean;
  variantFromPrice?: number | null;
}
export interface BuilderFilterProduct {
  isDeal?: boolean;
  discountEnabled?: boolean;
  basePrice?: number | null;
}

/** Does one menu food pass the builder filter chip? Real data only:
 *  a food with no known price (and no size price) is "No price". */
export function builderItemMatches(
  item: BuilderFilterItem,
  product: BuilderFilterProduct | undefined,
  filter: BuilderFilter,
  variantFrom?: number | null,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "selling":
      return item.isAvailable && item.productIsActive;
    case "soldout":
      // "Sold out" is the not-selling bucket: a turned-off food
      // (productIsActive false) is not selling either, so it must show
      // here instead of vanishing from both Selling and Sold out.
      return !item.isAvailable || !item.productIsActive;
    case "deals":
      return !!product?.isDeal;
    case "discount":
      return !!product?.discountEnabled;
    case "noprice":
      return builderDisplayPrice(item, product?.basePrice) == null && variantFrom == null;
  }
}

/** Builder sort. "menu" keeps the owner's order; price sorts put foods
 *  with no price last either way (never treat missing as free). */
export function sortBuilderItems<T extends BuilderFilterItem & { displayOrder: number }>(
  items: readonly T[],
  sort: BuilderSort,
  productById: ReadonlyMap<string, BuilderFilterProduct>,
  variantFromByProduct?: ReadonlyMap<string, number>,
): T[] {
  if (sort === "menu") return sortByDisplayOrder(items);
  const priceOf = (item: T) =>
    builderDisplayPrice(item, productById.get(item.productId)?.basePrice) ??
    variantFromByProduct?.get(item.productId) ??
    null;
  return [...items].sort((a, b) => {
    if (sort === "name") return a.productName.localeCompare(b.productName);
    const pa = priceOf(a);
    const pb = priceOf(b);
    if (pa == null && pb == null) return a.productName.localeCompare(b.productName);
    if (pa == null) return 1;
    if (pb == null) return -1;
    return sort === "priceAsc" ? pa - pb : pb - pa;
  });
}

function reorderBuckets(detail: ReorderDetail): {
  sectionIds: string[];
  itemsBySection: Map<string | null, string[]>;
} {
  const sections = sortByDisplayOrder(detail.sections);
  const sectionIds = sections.map((sec) => sec.id);
  const itemsBySection = new Map<string | null, string[]>();
  for (const sec of sections) itemsBySection.set(sec.id, []);
  itemsBySection.set(null, []);
  const orderOf = new Map(detail.items.map((i, idx) => [i.id, { displayOrder: i.displayOrder, idx }]));
  for (const item of detail.items) {
    const key = item.sectionId ?? null;
    const bucket = itemsBySection.get(key);
    if (bucket) bucket.push(item.id);
    else itemsBySection.set(key, [item.id]);
  }
  for (const bucket of itemsBySection.values()) {
    bucket.sort((a, b) => {
      const oa = orderOf.get(a) as { displayOrder: number; idx: number };
      const ob = orderOf.get(b) as { displayOrder: number; idx: number };
      return oa.displayOrder - ob.displayOrder || oa.idx - ob.idx;
    });
  }
  return { sectionIds, itemsBySection };
}

function reorderPayloadFrom(
  detail: ReorderDetail,
  sectionIds: string[],
  itemsBySection: Map<string | null, string[]>,
): ReorderPayload {
  const entries: ReorderPayload["itemsBySection"] = sectionIds.map((sectionId) => ({
    sectionId,
    itemIds: itemsBySection.get(sectionId) ?? [],
  }));
  for (const [sectionId, itemIds] of itemsBySection) {
    if (sectionId !== null && !sectionIds.includes(sectionId)) entries.push({ sectionId, itemIds });
  }
  entries.push({ sectionId: null, itemIds: itemsBySection.get(null) ?? [] });
  return { sectionIds, itemsBySection: entries, concurrencyStamp: detail.menu?.concurrencyStamp ?? null };
}

/**
 * Drag one food to a place: before `beforeItemId` in `targetSectionId`,
 * or at the end of that group when beforeItemId is null. Same full
 * permutation contract as buildReorderPayload. Null = nothing moves.
 */
export function buildDragReorderPayload(
  detail: ReorderDetail,
  move: { itemId: string; targetSectionId: string | null; beforeItemId?: string | null },
): ReorderPayload | null {
  const item = detail.items.find((i) => i.id === move.itemId);
  if (!item) return null;
  if (move.beforeItemId === move.itemId) return null;
  const { sectionIds, itemsBySection } = reorderBuckets(detail);
  for (const bucket of itemsBySection.values()) {
    const idx = bucket.indexOf(move.itemId);
    if (idx >= 0) bucket.splice(idx, 1);
  }
  let target = itemsBySection.get(move.targetSectionId);
  if (!target) {
    target = [];
    itemsBySection.set(move.targetSectionId, target);
  }
  const beforeIdx = move.beforeItemId ? target.indexOf(move.beforeItemId) : -1;
  if (beforeIdx >= 0) target.splice(beforeIdx, 0, move.itemId);
  else target.push(move.itemId);
  return reorderPayloadFrom(detail, sectionIds, itemsBySection);
}

/** Drag one group heading before another group, or to the very end when
 *  beforeSectionId is null (the drop zone after the last group).
 *  Null = nothing moves. */
export function buildSectionDragReorderPayload(
  detail: ReorderDetail,
  move: { sectionId: string; beforeSectionId: string | null },
): ReorderPayload | null {
  if (move.sectionId === move.beforeSectionId) return null;
  const { sectionIds, itemsBySection } = reorderBuckets(detail);
  const from = sectionIds.indexOf(move.sectionId);
  if (from < 0) return null;
  if (move.beforeSectionId !== null && !sectionIds.includes(move.beforeSectionId)) return null;
  if (move.beforeSectionId === null && from === sectionIds.length - 1) return null;
  sectionIds.splice(from, 1);
  if (move.beforeSectionId === null) sectionIds.push(move.sectionId);
  else sectionIds.splice(sectionIds.indexOf(move.beforeSectionId), 0, move.sectionId);
  return reorderPayloadFrom(detail, sectionIds, itemsBySection);
}

/** Plain word for a branch status (Draft=0, Active=1, Suspended=2,
 *  Closed=3; string names also arrive). Null when open/unknown, so
 *  chips only add a word where the branch is not trading normally. */
export function branchStatusWord(status: string | number | null | undefined): string | null {
  const name =
    typeof status === "number"
      ? (["Draft", "Active", "Suspended", "Closed"][status] ?? "")
      : (status ?? "");
  switch (name) {
    case "Draft":
      return "not open yet";
    case "Suspended":
      return "paused";
    case "Closed":
      return "closed";
    default:
      return null;
  }
}

/* ---- Reusable add-on groups ---- */

export interface AssignedFood {
  productId: string;
  productName: string;
}

/** Names of the foods using a group, in the order the backend sent. */
export function addonGroupUsedByNames(group: {
  assignedProducts?: readonly AssignedFood[] | null;
}): string[] {
  return (group.assignedProducts ?? []).map((p) => p.productName).filter(Boolean);
}

/**
 * Plain warning shown before changing a shared group: editing it changes
 * every food that uses it. Null when no other food is affected.
 * `excludeProductId` is the food the owner is looking at, if any.
 */
export function sharedGroupWarning(
  group: { name: string; assignedProducts?: readonly AssignedFood[] | null },
  excludeProductId?: string | null,
): string | null {
  const others = (group.assignedProducts ?? []).filter((p) => p.productId !== excludeProductId);
  if (others.length === 0) return null;
  const names = others.map((p) => p.productName).join(", ");
  return excludeProductId
    ? `“${group.name}” is also used by: ${names}. Changing it here changes it for those foods too.`
    : `“${group.name}” is used by: ${names}. Changing it changes it for all of those foods.`;
}

export type AddonGroupFilter = "all" | "on" | "off" | "used" | "unused";

/** Add-on groups list search + filter, from real group data only. */
export function filterAddonGroups<
  T extends {
    name: string;
    isActive: boolean;
    assignedProducts?: readonly AssignedFood[] | null;
    modifiers: readonly { name: string }[];
  },
>(groups: readonly T[], search: string, filter: AddonGroupFilter): T[] {
  const needle = search.trim().toLowerCase();
  return groups.filter((g) => {
    if (filter === "on" && !g.isActive) return false;
    if (filter === "off" && g.isActive) return false;
    if (filter === "used" && (g.assignedProducts ?? []).length === 0) return false;
    if (filter === "unused" && (g.assignedProducts ?? []).length > 0) return false;
    if (!needle) return true;
    return (
      g.name.toLowerCase().includes(needle) ||
      g.modifiers.some((m) => m.name.toLowerCase().includes(needle)) ||
      addonGroupUsedByNames(g).some((n) => n.toLowerCase().includes(needle))
    );
  });
}

/** What a customer pays for one add-on choice at a branch: the branch
 *  extra price when one is set, otherwise the usual extra price. */
export function branchChoicePrice(
  usualPriceDelta: number,
  branchOverride: { priceDelta: number } | null | undefined,
): number {
  return branchOverride ? branchOverride.priceDelta : usualPriceDelta;
}

/* ---- Preview (draft menu as a customer sees it, no ordering) ---- */

/**
 * Preview total for one food: size price wins over the one price (a
 * branch food price does not change size prices), discount comes off
 * after size and before add-ons (same rule as discountedPreview), then
 * the picked add-on choices are added. Null when no base price is known
 * — never invent a total.
 */
export function previewFoodPrice(opts: {
  /** One price, already branch-resolved by the caller. */
  basePrice: number | null | undefined;
  variantPrice?: number | null;
  discount?: DiscountDraft | null;
  choicePriceDeltas?: readonly number[];
}): number | null {
  const leg = opts.variantPrice ?? opts.basePrice ?? null;
  if (leg == null || !Number.isFinite(leg)) return null;
  const afterDiscount = opts.discount ? (discountedPreview(leg, opts.discount) ?? leg) : leg;
  const extras = (opts.choicePriceDeltas ?? []).reduce((sum, d) => sum + d, 0);
  return Math.max(0, Math.round((afterDiscount + extras) * 100) / 100);
}

/** Why a preview pick cannot be finished yet, in plain words, or null. */
export function previewGroupProblem(
  group: { name: string; isRequired: boolean; minSelections: number; maxSelections: number },
  pickedCount: number,
): string | null {
  if (pickedCount > group.maxSelections)
    return `Pick at most ${group.maxSelections} from “${group.name}”.`;
  const fewest = Math.max(group.minSelections, group.isRequired ? 1 : 0);
  if (pickedCount < fewest)
    return fewest === 1
      ? `Please pick one from “${group.name}”.`
      : `Please pick at least ${fewest} from “${group.name}”.`;
  return null;
}

export interface PreviewCardPrice {
  /** What the card shows: discount on the leg only, then must-pick extras. */
  total: number;
  /** Undiscounted leg + included must-pick extras (struck through). */
  original: number;
  /** True when sizes or must-pick extras make this a minimum ("from"). */
  isFrom: boolean;
  /** At a branch the must-pick minimum cannot be derived from item data
   *  (branch choice prices differ), so it is left out and the card must
   *  say "+ must-pick extras" instead of showing a wrong total. */
  mustPickExtraAtBranch: boolean;
}

/**
 * Preview card price from the same legs as the popup (F-5): base =
 * branch price ?? leg (or cheapest size), discount on that leg only,
 * then the must-pick minimum (displayPrice - shared leg). At a branch
 * the must-pick minimum is not branch-aware in item data, so it is
 * excluded and flagged for a plain note. Null = no known price.
 */
export function previewCardPrice(opts: {
  legPrice: number | null | undefined;
  variantFromPrice?: number | null;
  sized: boolean;
  branchPrice?: number | null;
  /** A branch is selected (choice prices there may differ). */
  atBranch?: boolean;
  displayPrice?: number | null;
  discount?: DiscountDraft | null;
  /** MVP-12: branch choice-price overrides already loaded. When the
   *  branch has NONE, the usual must-pick minimum is exact there too
   *  and is included; with overrides present it stays a plain note. */
  branchChoiceOverrideCount?: number;
}): PreviewCardPrice | null {
  const sharedLeg = opts.sized ? (opts.variantFromPrice ?? null) : (opts.legPrice ?? null);
  const baseLeg = opts.sized ? sharedLeg : (opts.branchPrice ?? opts.legPrice ?? null);
  if (baseLeg == null || !Number.isFinite(baseLeg)) return null;
  const mustPickMin =
    opts.displayPrice != null && sharedLeg != null && Number.isFinite(opts.displayPrice)
      ? Math.max(0, Math.round((opts.displayPrice - sharedLeg) * 100) / 100)
      : 0;
  const mustPickExtraAtBranch =
    !!opts.atBranch && mustPickMin > 0 && (opts.branchChoiceOverrideCount ?? 1) > 0;
  const includedMustPick = mustPickExtraAtBranch ? 0 : mustPickMin;
  const total = previewFoodPrice({
    basePrice: baseLeg,
    discount: opts.discount ?? null,
    choicePriceDeltas: includedMustPick > 0 ? [includedMustPick] : [],
  });
  if (total == null) return null;
  return {
    total,
    original: Math.round((baseLeg + includedMustPick) * 100) / 100,
    isFrom: opts.sized || mustPickMin > 0,
    mustPickExtraAtBranch,
  };
}

/* ---- Publish check ---- */

export interface PublishCheckLike {
  problems: readonly PublishProblem[];
  warnings: readonly (string | PublishProblem)[];
  sectionCount: number;
  itemCount: number;
  dealCount: number;
  hasUnpublishedChanges: boolean;
  isPublished: boolean;
}

/** Warnings may arrive as plain strings or problem objects. */
export function publishWarningTexts(check: PublishCheckLike): string[] {
  return check.warnings
    .map((w) => (typeof w === "string" ? w : w.message))
    .filter(Boolean);
}

/** One plain summary line for the publish confirmation. itemCount
 *  already includes deals, so deals are named as part of that count —
 *  never added again as if they were extra foods. */
export function publishCheckSummary(check: PublishCheckLike): string {
  const foods = `${check.itemCount} food${check.itemCount === 1 ? "" : "s"} on the menu`;
  const withDeals =
    check.dealCount > 0
      ? `${foods} (including ${check.dealCount} deal${check.dealCount === 1 ? "" : "s"})`
      : foods;
  return `${withDeals} · ${check.sectionCount} group${check.sectionCount === 1 ? "" : "s"}`;
}

/* ---- Publish change-summary + draft age (Phase 4 D5d) ---- */

export interface PublishChangeLike {
  kind: string;
  name: string;
  sectionName?: string | null;
  isSection?: boolean;
  isDeal?: boolean;
  oldPrice?: number | null;
  newPrice?: number | null;
  oldPriceIsFrom?: boolean;
  newPriceIsFrom?: boolean;
  currency?: string;
  details?: readonly string[] | null;
}

export interface PublishChangesLike {
  hasUnpublishedChanges: boolean;
  isPublished: boolean;
  changes?: readonly PublishChangeLike[] | null;
  totalChangeCount?: number;
  draftChangedAtUtc?: string | null;
}

function priceLeg(
  value: number | null | undefined,
  isFrom: boolean | undefined,
  formatMoney: (amount: number, currency?: string) => string,
  currency?: string,
): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  return `${isFrom ? "from " : ""}${formatMoney(value, currency)}`;
}

/** One plain-words line per change, e.g. "New: Chicken Karahi (Mains)
 *  — Rs 1,450", "Removed: Roti — was Rs 30", "Changed: Mint Raita —
 *  Rs 100 → Rs 120". A missing price leg is said plainly, never zero. */
export function publishChangeLine(
  change: PublishChangeLike,
  formatMoney: (amount: number, currency?: string) => string,
): string {
  const what = change.isSection ? "group" : change.isDeal ? "deal" : null;
  const name = what ? `${change.name} (${what})` : change.name;
  const where =
    !change.isSection && change.sectionName ? ` in ${change.sectionName}` : "";
  const oldLeg = priceLeg(change.oldPrice, change.oldPriceIsFrom, formatMoney, change.currency);
  const newLeg = priceLeg(change.newPrice, change.newPriceIsFrom, formatMoney, change.currency);
  if (change.kind === "Added")
    return `New: ${name}${where}${newLeg ? ` — ${newLeg}` : change.isSection ? "" : " — no price yet"}`;
  if (change.kind === "Removed")
    return `Removed: ${name}${where}${oldLeg ? ` — was ${oldLeg}` : ""}`;
  const price =
    oldLeg && newLeg && oldLeg !== newLeg
      ? ` — ${oldLeg} → ${newLeg}`
      : newLeg
        ? ` — ${newLeg}`
        : "";
  const details = (change.details ?? []).filter(Boolean);
  return `Changed: ${name}${where}${price}${details.length ? ` (${details.join("; ")})` : ""}`;
}

export interface PublishChangeSummary {
  /** False when the backend did not send the additive summary (older
   *  backend): the dialog must say the list is unavailable, never
   *  claim nothing changed. */
  known: boolean;
  lines: string[];
  /** Exact total from the backend; lines may be a bounded first page. */
  total: number;
  /** Lines not shown because the backend list is bounded. */
  moreCount: number;
  /** Plain headline, or null when there is nothing to summarise. */
  headline: string | null;
}

export function publishChangeSummary(
  check: PublishChangesLike,
  formatMoney: (amount: number, currency?: string) => string,
): PublishChangeSummary {
  if (check.changes == null)
    return { known: false, lines: [], total: 0, moreCount: 0, headline: null };
  const lines = check.changes.map((c) => publishChangeLine(c, formatMoney));
  const total = Math.max(check.totalChangeCount ?? lines.length, lines.length);
  const moreCount = Math.max(0, total - lines.length);
  let headline: string | null = null;
  if (total > 0)
    headline = check.isPublished
      ? `${total} change${total === 1 ? "" : "s"} will go live for customers:`
      : "When you put this live, customers will see:";
  else if (check.hasUnpublishedChanges)
    // Contract: empty list + unpublished changes = menu details moved.
    headline = "Menu details changed (name or order) — no food or price changes.";
  return { known: true, lines, total, moreCount, headline };
}

/** Honest draft-age words. Null/invalid stamp = unknown age: say the
 *  changes are waiting without inventing when they started. A future
 *  stamp (clock skew) also reads as unknown, never "in 2 hours". */
export function draftAgeWords(
  draftChangedAtUtc: string | null | undefined,
  isPublished: boolean,
  now: number = Date.now(),
): string | null {
  const waiting = isPublished
    ? "Changes are waiting to go live"
    : "This menu is waiting to go live";
  if (!draftChangedAtUtc) return null;
  const at = new Date(draftChangedAtUtc).getTime();
  if (Number.isNaN(at) || at > now + 5 * 60_000) return null;
  const mins = Math.floor((now - at) / 60_000);
  if (mins < 2) return `${waiting} — changed just now.`;
  if (mins < 60) return `${waiting} — first changed ${mins} minutes ago.`;
  const hours = Math.floor(mins / 60);
  if (hours < 24)
    return `${waiting} — first changed ${hours} hour${hours === 1 ? "" : "s"} ago.`;
  const days = Math.floor(hours / 24);
  if (days === 1) return `${waiting} — first changed yesterday.`;
  if (days < 30) return `${waiting} — first changed ${days} days ago.`;
  const date = new Intl.DateTimeFormat("en-PK", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(at));
  return `${waiting} — first changed on ${date}.`;
}
