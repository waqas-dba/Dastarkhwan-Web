import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { PublicMenu, PublicMenuItem, PublicMenuVariant } from "./types";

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
  nameUrdu?: string | null;
  imageUrl?: string | null;
  /** DISPLAY unit price with the variant already resolved: a chosen variant's
   *  price REPLACES the item base price (it is never added to it). */
  unitPrice: number;
  quantity: number;
  variantOrderCode?: string | null;
  variantName?: string | null;
  modifiers: CartModifierSelection[];
  notes?: string;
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
    nameUrdu: item.nameUrdu,
    imageUrl: item.imageUrl,
    // Variant price replaces the base price; modifiers are priced separately.
    unitPrice: variant ? variant.price : item.price,
    quantity: Math.max(1, Math.floor(opts.quantity) || 1),
    variantOrderCode: variant?.orderCode ?? null,
    variantName: variant?.name ?? null,
    modifiers,
    notes: opts.notes?.trim() ? opts.notes.trim() : undefined,
  };
}

/** DISPLAY math only. The server recalculates every price from the orderCodes
 *  at placement and is the only authority — this total is an estimate the
 *  customer sees, never a payable amount computed by the client. */
export function lineUnitDisplayPrice(line: CartLine): number {
  return line.unitPrice + line.modifiers.reduce((sum, m) => sum + m.priceDelta, 0);
}

export function lineDisplayPrice(line: CartLine): number {
  return lineUnitDisplayPrice(line) * line.quantity;
}

export function addLine(lines: CartLine[], line: CartLine): CartLine[] {
  const existing = lines.find((l) => l.key === line.key);
  if (!existing) return [...lines, line];
  return lines.map((l) =>
    l.key === line.key ? { ...l, quantity: l.quantity + line.quantity } : l,
  );
}

export function setQty(lines: CartLine[], key: string, quantity: number): CartLine[] {
  if (quantity <= 0) return lines.filter((l) => l.key !== key);
  return lines.map((l) => (l.key === key ? { ...l, quantity } : l));
}

export function removeLine(lines: CartLine[], key: string): CartLine[] {
  return lines.filter((l) => l.key !== key);
}

export function cartCount(lines: CartLine[]): number {
  return lines.reduce((sum, l) => sum + l.quantity, 0);
}

/** DISPLAY total only — the server recalculates at placement. */
export function cartDisplayTotal(lines: CartLine[]): number {
  return lines.reduce((sum, l) => sum + lineDisplayPrice(l), 0);
}

function storageKey(slug: string, branchCode?: string | null): string {
  return `dk.cart.${slug}.${branchCode || "default"}`;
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
  const [lines, setLines] = useState<CartLine[]>(() => loadLines(slug, branchCode));

  useEffect(() => {
    setLines(loadLines(slug, branchCode));
  }, [slug, branchCode]);

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey(slug, branchCode), JSON.stringify(lines));
    } catch {
      /* storage full/blocked — the cart still works in memory */
    }
  }, [lines, slug, branchCode]);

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
    [lines],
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
  for (const section of menu.sections)
    for (const item of section.items) if (item.isAvailable !== false) items.set(item.orderCode, item);
  const missing: CartLine[] = [];
  let changed = false;
  const next = lines.map((line) => {
    const item = items.get(line.orderCode);
    if (!item) { missing.push(line); return line; }
    let variant: PublicMenuVariant | null = null;
    if (line.variantOrderCode) {
      variant = item.variants.find((v) => v.orderCode === line.variantOrderCode) ?? null;
      if (!variant) { missing.push(line); return line; }
    }
    const modifiers: CartModifierSelection[] = [];
    for (const m of line.modifiers) {
      let found: CartModifierSelection | null = null;
      for (const g of item.modifierGroups) {
        const hit = g.modifiers.find((x) => x.orderCode === m.orderCode);
        if (hit) { found = { orderCode: hit.orderCode, name: hit.name, priceDelta: hit.priceDelta }; break; }
      }
      if (!found) { missing.push(line); return line; }
      modifiers.push(found);
    }
    const rebuilt = buildCartLine(item, { variant, modifiers, quantity: line.quantity, notes: line.notes });
    if (lineDisplayPrice(rebuilt) !== lineDisplayPrice(line) || rebuilt.name !== line.name) changed = true;
    return rebuilt;
  });
  return {
    lines: next,
    missing,
    changed,
    oldTotal: cartDisplayTotal(lines),
    newTotal: cartDisplayTotal(next.filter((l) => !missing.includes(l))),
  };
}
