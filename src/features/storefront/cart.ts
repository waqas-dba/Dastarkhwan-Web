import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { haversineKm } from "@/lib/geolocation";
import type { PublicDealComponent, PublicMenu, PublicMenuItem, PublicMenuVariant, PublicOrderLineRequest } from "./types";

export interface CartModifierSelection {
  orderCode: string;
  name: string;
  priceDelta: number;
}

export interface CartLine {
  /** Stable identity: item + variant + modifiers + note. Same key merges. */
  key: string;
  orderCode: string;
  name: string;
  imageUrl?: string | null;
  /** DISPLAY unit price with the variant already resolved: a chosen variant's
   *  price REPLACES the item base price (it is never added to it). */
  unitPrice: number;
  quantity: number;
  variantOrderCode?: string | null;
  variantName?: string | null;
  modifiers: CartModifierSelection[];
  notes?: string;
  currency?: string | null;
  /** Deal contents copied from the public item, for display in the
   *  cart/checkout. Display only — the server prices the deal itself. */
  isDeal?: boolean;
  components?: PublicDealComponent[];
}

/** "Burger ×1 · Chips ×1 · Soda ×1" from deal components. */
export function dealComponentsLine(
  components: readonly PublicDealComponent[] | null | undefined,
): string {
  return (components ?? [])
    .filter((c) => c.name?.trim())
    .map((c) => `${c.name.trim()} ×${c.quantity}`)
    .join(" · ");
}

export function cartLineKey(
  orderCode: string,
  variantOrderCode: string | null | undefined,
  modifiers: CartModifierSelection[],
  notes?: string,
): string {
  const mods = modifiers
    .map((m) => m.orderCode)
    .sort()
    .join(",");
  return [orderCode, variantOrderCode ?? "", mods, notes?.trim() ?? ""].join("|");
}

/** Cheapest required-extra addition (backend display-price rule: per
 *  group, the minSelections cheapest deltas). */
export function mandatoryModifierMinimum(
  groups: readonly { minSelections: number; modifiers: readonly { priceDelta: number }[] }[],
): number {
  let total = 0;
  for (const g of groups) {
    if (g.minSelections <= 0) continue;
    total += g.modifiers.map((m) => m.priceDelta).sort((a, b) => a - b).slice(0, g.minSelections)
      .reduce((sum, d) => sum + d, 0);
  }
  return Math.round(total * 100) / 100;
}

/**
 * Base leg composition starts from (C-2) — never the display/from price,
 * or required extras would be charged twice (once inside displayPrice,
 * once as the chosen modifiers). New contract: price is the leg. Old
 * payload (no displayPrice): price is the display price, so strip the
 * required-extra minimum back off. Null = variant-only (a size leg
 * replaces it) or no leg at all.
 */
export function publicItemBaseLeg(item: PublicMenuItem): number | null {
  if (item.displayPrice !== undefined) return item.price ?? null;
  if (item.price == null) return null;
  // Sized items compose from the chosen size leg; this fallback only
  // covers a no-size line, which the server refuses for sized foods.
  if (item.variants.length > 0) return item.price;
  return Math.round((item.price - mandatoryModifierMinimum(item.modifierGroups)) * 100) / 100;
}

/** Customer-facing from-price (label only): displayPrice when present,
 *  else the old payload's price, else leg/size-from + required minimum. */
export function publicItemDisplayPrice(item: PublicMenuItem): number {
  if (item.displayPrice != null) return item.displayPrice;
  // Sized: the from-price is the cheapest size + required minimum, never
  // the base leg (which a sized order cannot pay).
  if (item.variants.length > 0) {
    return Math.round(
      (Math.min(...item.variants.map((v) => v.price)) + mandatoryModifierMinimum(item.modifierGroups)) * 100,
    ) / 100;
  }
  if (item.displayPrice === undefined && item.price != null) return item.price;
  const leg = publicItemBaseLeg(item) ?? 0;
  return Math.round((leg + mandatoryModifierMinimum(item.modifierGroups)) * 100) / 100;
}

/**
 * Undiscounted from-price to strike through on cards, or null when no
 * discount is really showing. The DTO price/displayPrice legs are
 * ALREADY discounted by the backend — composition (buildCartLine) and
 * labels use them as-is and never apply the discount a second time.
 */
export function publicItemOriginalDisplayPrice(item: PublicMenuItem): number | null {
  if (!item.discountEnabled) return null;
  const original = item.originalDisplayPrice;
  if (original == null || !Number.isFinite(original)) return null;
  return original > publicItemDisplayPrice(item) ? original : null;
}

/** Build a cart line from a menu item and the customer's choices. */
export function buildCartLine(
  item: PublicMenuItem,
  opts: {
    variant?: PublicMenuVariant | null;
    modifiers?: CartModifierSelection[];
    quantity: number;
    notes?: string;
  },
): CartLine {
  const modifiers = opts.modifiers ?? [];
  const variant = opts.variant ?? null;
  return {
    key: cartLineKey(item.orderCode, variant?.orderCode, modifiers, opts.notes),
    orderCode: item.orderCode,
    name: item.name,
    imageUrl: item.imageUrl,
    // Variant price replaces the base leg; modifiers add separately.
    // The leg (never displayPrice) is the composition base (C-2).
    unitPrice: variant ? variant.price : (publicItemBaseLeg(item) ?? 0),
    quantity: Math.max(1, Math.floor(opts.quantity) || 1),
    variantOrderCode: variant?.orderCode ?? null,
    variantName: variant?.name ?? null,
    modifiers,
    notes: opts.notes?.trim() ? opts.notes.trim() : undefined,
    currency: item.currency ?? null,
    ...(item.isDeal
      ? {
          isDeal: true,
          components: (item.components ?? []).map((c) => ({ name: c.name, quantity: c.quantity })),
        }
      : {}),
  };
}

/** DISPLAY math only. The server recalculates every price from the orderCodes
 *  at placement and is the only authority — this total is an estimate the
 *  customer sees, never a payable amount computed by the client. */
export function lineUnitDisplayPrice(line: CartLine): number {
  return round2(line.unitPrice + line.modifiers.reduce((sum, m) => sum + m.priceDelta, 0));
}

export function lineDisplayPrice(line: CartLine): number {
  return round2(lineUnitDisplayPrice(line) * line.quantity);
}

/** Prices carry 2dp; float sums (0.1 + 0.2) must not leak into display. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Backend cap (OrderService.MaxLineQuantity): a line over this is refused
 *  at placement, so the cart never builds one. */
export const MAX_LINE_QUANTITY = 1000;

export function addLine(lines: CartLine[], line: CartLine): CartLine[] {
  const existing = lines.find((l) => l.key === line.key);
  if (!existing)
    return [...lines, { ...line, quantity: Math.min(line.quantity, MAX_LINE_QUANTITY) }];
  return lines.map((l) =>
    l.key === line.key
      ? { ...l, quantity: Math.min(l.quantity + line.quantity, MAX_LINE_QUANTITY) }
      : l,
  );
}

export function setQty(lines: CartLine[], key: string, quantity: number): CartLine[] {
  if (quantity <= 0) return lines.filter((l) => l.key !== key);
  const capped = Math.min(quantity, MAX_LINE_QUANTITY);
  return lines.map((l) => (l.key === key ? { ...l, quantity: capped } : l));
}

export function removeLine(lines: CartLine[], key: string): CartLine[] {
  return lines.filter((l) => l.key !== key);
}

/** Replace one line with an edited version (cart "Change" flow). If the
 *  edited line now matches another line exactly, quantities merge into
 *  that line instead of duplicating it. */
export function replaceCartLine(lines: CartLine[], oldKey: string, next: CartLine): CartLine[] {
  const withoutOld = lines.filter((l) => l.key !== oldKey);
  return addLine(withoutOld, next);
}

export function cartCount(lines: CartLine[]): number {
  return lines.reduce((sum, l) => sum + l.quantity, 0);
}

/** DISPLAY total only — the server recalculates at placement. */
export function cartDisplayTotal(lines: CartLine[]): number {
  return round2(lines.reduce((sum, l) => sum + lineDisplayPrice(l), 0));
}

export interface EstimatedTotals {
  tax: number;
  serviceCharge: number;
  total: number;
}

/**
 * The checkout estimate in INTEGER PAISA, mirroring the backend's decimal
 * composition exactly (OrderService.CreateOrderAsync): tax and service
 * charge each round half-up (AwayFromZero) to 2dp on the same subtotal
 * base, delivery fee untaxed. Float math diverged by a paisa on real
 * combinations (e.g. Rs 1.90 at 15%: float 0.28, backend 0.29), and since
 * the estimate is sent as expectedTotal, every such order bounced with
 * orders.price_changed and resubmitting the same wrong total looped
 * forever. Rates carry at most 2dp (Store validators), prices 2dp, so
 * paisa integers are exact.
 */
export function estimateTotals(
  subtotal: number,
  deliveryFee: number,
  taxRatePercent: number,
  serviceChargeRatePercent: number,
): EstimatedTotals {
  const subtotalPaisa = Math.round(subtotal * 100);
  const ratePaisa = (ratePercent: number) => {
    const rateBasis = Math.round(ratePercent * 100); // hundredths of a percent
    return Math.floor((subtotalPaisa * rateBasis + 5000) / 10000);
  };
  const taxPaisa = ratePaisa(taxRatePercent);
  const servicePaisa = ratePaisa(serviceChargeRatePercent);
  const totalPaisa = subtotalPaisa + Math.round(deliveryFee * 100) + taxPaisa + servicePaisa;
  return { tax: taxPaisa / 100, serviceCharge: servicePaisa / 100, total: totalPaisa / 100 };
}

/**
 * The one per-shop storage key shape: dk.<kind>.<slug>.<branch>.
 * Cart (sessionStorage) and remembered order type (localStorage)
 * share it so the two can never drift into different key schemes.
 */
export function shopStorageKey(
  kind: "cart" | "orderType",
  slug: string,
  branchCode?: string | null,
): string {
  return `dk.${kind}.${slug}.${branchCode || "default"}`;
}

function storageKey(slug: string, branchCode?: string | null): string {
  return shopStorageKey("cart", slug, branchCode);
}

/** Public order lines carry no Guids: the backend contract fields are
 *  always the empty Guid / null and identity is the orderCode. One
 *  mapper for checkout and table ordering so the two placements can
 *  never send different line shapes. */
export const EMPTY_GUID = "00000000-0000-0000-0000-000000000000";

export function toPublicOrderLines(lines: CartLine[]): PublicOrderLineRequest[] {
  return lines.map((line) => ({
    menuItemId: EMPTY_GUID,
    variantId: null,
    modifierIds: [],
    quantity: line.quantity,
    notes: line.notes ?? null,
    orderCode: line.orderCode,
    variantOrderCode: line.variantOrderCode ?? null,
    modifierOrderCodes: line.modifiers.map((m) => m.orderCode),
  }));
}

function loadLines(slug: string, branchCode?: string | null): CartLine[] {
  try {
    const raw = sessionStorage.getItem(storageKey(slug, branchCode));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (l): l is CartLine =>
        !!l &&
        typeof l === "object" &&
        typeof (l as CartLine).orderCode === "string" &&
        typeof (l as CartLine).quantity === "number",
    );
  } catch {
    return [];
  }
}

/* ---- Table (dine-in) cart ------------------------------------------------
 * The table page keeps its own cart, bound to the table's QR token. It is
 * saved in sessionStorage (this tab only, never localStorage) so a phone
 * that reloads the tab, or reclaims it in the background, does not lose a
 * half-built order. One slot: {token, lines}. A different table's token
 * never reads another table's lines, and the secret token is a value, not
 * part of a storage key name. */

const TABLE_CART_KEY = "dk.tableCart";

export function loadTableLines(token: string): CartLine[] {
  if (!token) return [];
  try {
    const raw = sessionStorage.getItem(TABLE_CART_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { token?: unknown; lines?: unknown };
    if (parsed.token !== token || !Array.isArray(parsed.lines)) return [];
    return parsed.lines.filter(
      (l): l is CartLine =>
        !!l &&
        typeof l === "object" &&
        typeof (l as CartLine).orderCode === "string" &&
        typeof (l as CartLine).quantity === "number",
    );
  } catch {
    return [];
  }
}

export function saveTableLines(token: string, lines: CartLine[]): void {
  if (!token) return;
  try {
    if (lines.length === 0) sessionStorage.removeItem(TABLE_CART_KEY);
    else sessionStorage.setItem(TABLE_CART_KEY, JSON.stringify({ token, lines }));
  } catch {
    /* storage full/blocked — the cart still works in memory */
  }
}

/** Menu item a cart line can still be edited against (E-14): the exact
 *  item + variant + modifier combination must still exist and not be
 *  sold out. Null = Change cannot honestly reopen it (the line is
 *  flagged unavailable for the customer to remove — never silently
 *  edited into a different configuration). */
export function menuItemForCartLine(
  menu: PublicMenu | null | undefined,
  line: CartLine,
): PublicMenuItem | null {
  if (!menu) return null;
  for (const section of menu.sections) {
    const item = section.items.find((i) => i.orderCode === line.orderCode);
    if (!item) continue;
    if (item.isAvailable === false) return null;
    if (line.variantOrderCode && !item.variants.some((v) => v.orderCode === line.variantOrderCode))
      return null;
    const modifierCodes = new Set(
      item.modifierGroups.flatMap((g) => g.modifiers.map((m) => m.orderCode)),
    );
    if (line.modifiers.some((m) => !modifierCodes.has(m.orderCode))) return null;
    return item;
  }
  return null;
}

export interface CartContextValue {
  lines: CartLine[];
  count: number;
  displayTotal: number;
  add: (line: CartLine) => void;
  setQty: (key: string, quantity: number) => void;
  remove: (key: string) => void;
  clear: () => void;
  /** Replace all lines at once (reprice from a fresh menu, S-3). */
  replace: (lines: CartLine[]) => void;
}

const CartContext = createContext<CartContextValue | null>(null);

/** Cart state for one store + branch, kept in sessionStorage (never
 *  localStorage) so a shared phone does not leak one customer's order to the
 *  next, and so it survives the storefront → checkout navigation. */
export function CartProvider({
  slug,
  branchCode,
  children,
}: {
  slug: string;
  branchCode?: string | null;
  children: ReactNode;
}) {
  // E-06 write race (L9-25): lines are bound to the storage key they
  // were loaded for. A branch switch swaps the whole state during
  // render (React's derived-state pattern), so the old branch's lines
  // can never render — or be written — under the new branch's key,
  // and each branch's cart survives a switch away and back intact.
  const key = storageKey(slug, branchCode);
  const [state, setState] = useState<{ key: string; lines: CartLine[] }>(() => ({
    key,
    lines: loadLines(slug, branchCode),
  }));
  if (state.key !== key) {
    setState({ key, lines: loadLines(slug, branchCode) });
  }
  const lines = state.key === key ? state.lines : loadLines(slug, branchCode);
  const setLines = useCallback(
    (update: CartLine[] | ((prev: CartLine[]) => CartLine[])) =>
      setState((prev) => {
        const base = prev.key === key ? prev.lines : loadLines(slug, branchCode);
        return {
          key,
          lines: typeof update === "function" ? update(base) : update,
        };
      }),
    [key, slug, branchCode],
  );

  useEffect(() => {
    try {
      sessionStorage.setItem(state.key, JSON.stringify(state.lines));
    } catch {
      /* storage full/blocked — the cart still works in memory */
    }
  }, [state]);

  const value = useMemo<CartContextValue>(
    () => ({
      lines,
      count: cartCount(lines),
      displayTotal: cartDisplayTotal(lines),
      add: (line) => setLines((prev) => addLine(prev, line)),
      setQty: (key, quantity) => setLines((prev) => setQty(prev, key, quantity)),
      remove: (key) => setLines((prev) => removeLine(prev, key)),
      clear: () => setLines([]),
      replace: (next) => setLines(next),
    }),
    [lines, setLines],
  );

  return createElement(CartContext.Provider, { value }, children);
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used inside CartProvider");
  return ctx;
}

export interface RepriceResult {
  lines: CartLine[];
  /** Lines whose item/variant/modifier no longer exists on the fresh menu. */
  missing: CartLine[];
  /** True when any surviving line's price/name changed. */
  changed: boolean;
  oldTotal: number;
  newTotal: number;
}

/**
 * S-3: rebuild cart lines from a fresh menu by orderCode + variant +
 * modifiers, so a price_changed (or a republish) never resubmits the stale
 * snapshot total. Lines that no longer exist are reported, not dropped —
 * the customer decides. Quantity and notes are preserved.
 */
export function repriceLines(lines: CartLine[], menu: PublicMenu): RepriceResult {
  const items = new Map<string, PublicMenuItem>();
  const allItems: PublicMenuItem[] = [];
  for (const section of menu.sections)
    for (const item of section.items) {
      items.set(item.orderCode, item);
      allItems.push(item);
    }
  const missing: CartLine[] = [];
  let changed = false;
  const next = lines.map((line) => {
    // Order codes embed the published version, so ANY republish (even a
    // price tweak elsewhere) changes every code. When the code is gone,
    // rematch by exact item + variant + modifier names — unique match
    // only — so the customer reviews a repriced cart instead of
    // remove-and-re-add. Ambiguous or absent stays missing, never guessed.
    let item = items.get(line.orderCode);
    let rematched = false;
    if (!item) {
      const byName = allItems.filter(
        (i) => i.name === line.name && i.isAvailable !== false,
      );
      if (byName.length === 1) {
        item = byName[0];
        rematched = true;
      }
    }
    if (!item) { missing.push(line); return line; }
    let variant: PublicMenuVariant | null = null;
    if (line.variantOrderCode || line.variantName) {
      variant =
        item.variants.find((v) => v.orderCode === line.variantOrderCode) ??
        (rematched
          ? item.variants.find((v) => v.name === line.variantName) ?? null
          : null);
      if (!variant) { missing.push(line); return line; }
    }
    const modifiers: CartModifierSelection[] = [];
    for (const m of line.modifiers) {
      let found: CartModifierSelection | null = null;
      for (const g of item.modifierGroups) {
        const hit =
          g.modifiers.find((x) => x.orderCode === m.orderCode) ??
          (rematched ? g.modifiers.find((x) => x.name === m.name) : undefined);
        if (hit) { found = { orderCode: hit.orderCode, name: hit.name, priceDelta: hit.priceDelta }; break; }
      }
      if (!found) { missing.push(line); return line; }
      modifiers.push(found);
    }
    if (rematched) changed = true;
    const rebuilt = buildCartLine(item, { variant, modifiers, quantity: line.quantity, notes: line.notes });
    if (lineDisplayPrice(rebuilt) !== lineDisplayPrice(line) || rebuilt.name !== line.name) changed = true;
    return rebuilt;
  });
  return {
    lines: next,
    missing,
    changed,
    oldTotal: cartDisplayTotal(lines),
    // Same lines the cart total includes (missing lines keep their
    // old price in `next` until the customer removes them) — the
    // reprice note must never quote a smaller total than the cart.
    newTotal: cartDisplayTotal(next),
  };
}

/** Great-circle distance in km — the checkout radius hint (the server
 *  re-checks at placement and its verdict wins). Maths lives in the
 *  shared geolocation helper (§19); this keeps the cart-side name. */
export function distanceKm(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
): number {
  return haversineKm({ lat: aLat, lng: aLng }, { lat: bLat, lng: bLng });
}

/** B9 checkout validate-first: ray-casting point-in-polygon over the
 *  branch's published delivery ring ([lat, lng] pairs — the one wire
 *  shape, E-05 — no closing duplicate). Display-side only — the
 *  server re-checks at placement and its verdict wins. */
export function pointInPolygon(
  lat: number,
  lng: number,
  polygon: readonly (readonly [number, number])[] | null | undefined,
): boolean {
  if (!polygon || polygon.length < 3) return false;
  // On an edge or corner counts as inside — the server's boundary rule,
  // so the hint never warns a customer the server would serve.
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const ay = polygon[j]![0], ax = polygon[j]![1];
    const by = polygon[i]![0], bx = polygon[i]![1];
    const cross = (lng - ax) * (by - ay) - (lat - ay) * (bx - ax);
    if (
      Math.abs(cross) <= 1e-9 &&
      lng >= Math.min(ax, bx) - 1e-9 && lng <= Math.max(ax, bx) + 1e-9 &&
      lat >= Math.min(ay, by) - 1e-9 && lat <= Math.max(ay, by) + 1e-9
    )
      return true;
  }
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const yi = polygon[i]![0];
    const xi = polygon[i]![1];
    const yj = polygon[j]![0];
    const xj = polygon[j]![1];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Stored cart item count for header badges on pages outside the cart
 *  provider (Hours/Contact/Branches) — same storage the provider uses. */
export function storedCartCount(slug: string, branchCode?: string | null): number {
  return loadLines(slug, branchCode).reduce((sum, line) => sum + (line.quantity || 0), 0);
}

/** Stored lines for one slug+branch (E-06 branch-switch warning on
 *  pages outside the cart provider). */
export function storedCartLines(slug: string, branchCode?: string | null): CartLine[] {
  return loadLines(slug, branchCode);
}

/** Explicit "start fresh" only (E-06): clears ONE branch's saved cart
 *  after the customer chose it in plain words. Never called silently. */
export function clearStoredCart(slug: string, branchCode?: string | null): void {
  try {
    sessionStorage.removeItem(storageKey(slug, branchCode));
  } catch {
    /* storage blocked — nothing saved to clear */
  }
}

/** Active delivery areas (zones) from the public profile. */
export interface PublicDeliveryZone {
  name: string;
  shapeType: string;
  polygon?: [number, number][] | null;
  radiusKm?: number | null;
}

/** Inside ANY active delivery area = served: drawn shape contains the
 *  pin, or the pin is within a circle area's distance of the branch.
 *  Display-side only — the server re-checks at placement. */
export function insideAnyDeliveryZone(
  lat: number,
  lng: number,
  zones: PublicDeliveryZone[] | null | undefined,
  branchLat: number | null | undefined,
  branchLng: number | null | undefined,
): boolean {
  if (!zones || zones.length === 0) return false;
  return zones.some((zone) =>
    zone.shapeType === "polygon"
      ? pointInPolygon(lat, lng, zone.polygon ?? [])
      : zone.radiusKm != null &&
        branchLat != null &&
        branchLng != null &&
        distanceKm(branchLat, branchLng, lat, lng) <= zone.radiusKm,
  );
}
