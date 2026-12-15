import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  CircleSlash,
  Minus,
  Plus,
  ShoppingBasket,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  buildCartLine,
  dealComponentsLine,
  mandatoryModifierMinimum,
  publicItemDisplayPrice,
  publicItemOriginalDisplayPrice,
  lineDisplayPrice,
  lineUnitDisplayPrice,
  MAX_LINE_QUANTITY,
  type CartLine,
  type CartModifierSelection,
} from "./cart";
import type { PublicDealComponent, PublicMenuItem } from "./types";
import { resolveMediaUrl } from "@/lib/mediaUrl";

function QtyStepper({
  quantity,
  onChange,
  label,
  incrementDisabled,
}: {
  quantity: number;
  onChange: (qty: number) => void;
  label: string;
  incrementDisabled?: boolean;
}) {
  return (
    <div
      role="group"
      className="inline-flex items-stretch overflow-hidden rounded-none border border-brand bg-brand text-on-brand"
      aria-label={label}
    >
      <button
        type="button"
        onClick={() => onChange(quantity - 1)}
        aria-label={`Less ${label}`}
        className="flex h-10 w-10 items-center justify-center bg-white/15 transition hover:bg-white/25 active:scale-95"
      >
        <Minus className="h-5 w-5" aria-hidden />
      </button>
      <span className="flex min-w-9 items-center justify-center text-center text-[15px] font-extrabold tabular-nums" aria-live="polite">
        {quantity}
      </span>
      <button
        type="button"
        onClick={() => onChange(quantity + 1)}
        disabled={quantity >= MAX_LINE_QUANTITY || incrementDisabled}
        aria-label={`More ${label}`}
        className="flex h-10 w-10 items-center justify-center bg-white/15 transition hover:bg-white/25 active:scale-95 disabled:opacity-40"
      >
        <Plus className="h-5 w-5" aria-hidden />
      </button>
    </div>
  );
}

/**
 * Card price with the product discount shown honestly: undiscounted
 * from-price struck through, discounted price (already in the DTO)
 * beside it. No discount in the data = just the price, nothing faked.
 */
export function ItemPriceLabel({ item }: { item: PublicMenuItem }) {
  const original = publicItemOriginalDisplayPrice(item);
  return (
    <>
      {original != null ? (
        <span className="me-1.5 align-middle text-[0.72em] font-semibold text-muted line-through">
          {money(original, item.currency)}
        </span>
      ) : null}
      {money(publicItemDisplayPrice(item), item.currency)}
    </>
  );
}

/** A plain item needs no choices: no sizes and no extras at all. It adds
 *  in one tap; anything with sizes or extras (even optional ones — the
 *  customer must be able to reach them) opens the sheet. */
export function itemNeedsChoices(item: PublicMenuItem): boolean {
  return item.variants.length > 0 || item.modifierGroups.length > 0;
}

/** Sold-out truth: the backend projects `isAvailable` on the public menu
 *  item. `=== false` is sold out — never addable. Absent/null means
 *  orderable. */
export function itemSoldOut(item: PublicMenuItem): boolean {
  return item.isAvailable === false;
}

/**
 * Deal contents on a card/popup: "Burger ×1 · Chips ×1" plus a
 * "Save Rs. X" badge ONLY when the backend's savingsAmount is really
 * positive. Nothing is computed or invented on the client.
 */
export function DealInfo({
  item,
  clampClass = "line-clamp-2",
}: {
  item: Pick<PublicMenuItem, "isDeal" | "components" | "savingsAmount" | "currency">;
  clampClass?: string;
}) {
  if (!item.isDeal) return null;
  const line = dealComponentsLine(item.components);
  const savings = item.savingsAmount != null && item.savingsAmount > 0 ? item.savingsAmount : null;
  if (!line && savings == null) return null;
  return (
    <span className="mt-1 block">
      {line ? (
        <span className={cn("block break-words text-xs font-semibold text-brand-deep", clampClass)}>{line}</span>
      ) : null}
      {savings != null ? (
        <span className="mt-1 inline-block rounded-full bg-brand px-2 py-0.5 text-xs font-extrabold text-on-brand">
          Save {money(savings, item.currency)}
        </span>
      ) : null}
    </span>
  );
}

export function ItemCard({
  item,
  plainQty = 0,
  disabledReason,
  onSelect,
  onQuickAdd,
  onPlainQty,
}: {
  item: PublicMenuItem;
  /** Quantity of this item (no choices) already in the order. */
  plainQty?: number;
  /** When set, ordering is off (shop closed / no online ordering): Add is
   *  disabled and the reason is shown in plain words on the row. */
  disabledReason?: string | null;
  onSelect: (item: PublicMenuItem) => void;
  onQuickAdd?: (item: PublicMenuItem) => void;
  onPlainQty?: (item: PublicMenuItem, qty: number) => void;
}) {
  const soldOut = itemSoldOut(item);
  const needsChoices = itemNeedsChoices(item);
  const addDisabled = soldOut || !!disabledReason;
  return (
    <article className={cn(
      "flex items-center justify-between gap-2 rounded-[14px] bg-surface p-2 shadow-sm ring-1 ring-line transition hover:shadow-card",
      soldOut && "opacity-70 saturate-50",
    )}>
      <div className="min-w-0 flex-1">
        {/* The name always opens the detail sheet — a closed shop's menu
            is still browsable; only Add (and the sheet's Add) is gated. */}
        <button
          type="button"
          onClick={() => onSelect(item)}
          className="block w-full text-start"
        >
          <span className="block text-sm font-bold tracking-tight text-ink">
            {item.name}
          </span>
          {item.description ? (
            <span className="mt-0.5 line-clamp-2 break-words text-xs text-muted">
              {item.description}
            </span>
          ) : null}
          <DealInfo item={item} />
          {needsChoices && !soldOut ? (
            <p className="mt-1.5 flex flex-wrap gap-1 text-xs font-bold text-brand-deep">
              {item.variants.length > 0 ? (
                <span className="rounded-full bg-brand-soft px-2 py-0.5">
                  {item.variants.length} sizes
                </span>
              ) : null}
              {item.modifierGroups.length > 0 ? (
                <span className="rounded-full bg-brand-soft px-2 py-0.5">
                  Extras
                </span>
              ) : null}
            </p>
          ) : null}
          {disabledReason && !soldOut ? (
            <p className="mt-1 text-xs text-muted">{disabledReason}</p>
          ) : null}
        </button>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <span className="text-xs font-bold uppercase tracking-wide text-muted">
          From
        </span>
        <span className="text-sm font-extrabold tracking-tight text-brand-deep">
          <ItemPriceLabel item={item} />
        </span>
        {soldOut ? (
          <button
            type="button"
            disabled
            aria-label={`${item.name} is finished`}
            className="flex min-h-touch shrink-0 cursor-not-allowed items-center gap-1 rounded-full bg-muted/20 px-3 text-xs font-bold text-muted"
          >
            <CircleSlash className="h-4 w-4" aria-hidden /> Finished
          </button>
        ) : plainQty > 0 && !needsChoices ? (
          <QtyStepper
            quantity={plainQty}
            onChange={(q) => onPlainQty?.(item, q)}
            label={item.name}
            incrementDisabled={!!disabledReason}
          />
        ) : (
          <button
            type="button"
            onClick={() => (needsChoices || !onQuickAdd ? onSelect(item) : onQuickAdd(item))}
            disabled={addDisabled}
            aria-label={needsChoices ? `Choose options for ${item.name}` : `Add ${item.name}`}
            className="flex min-h-touch shrink-0 items-center gap-1 rounded-full bg-brand px-4 text-sm font-extrabold text-on-brand shadow-card transition hover:bg-brand-deep active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-5 w-5" aria-hidden /> {needsChoices ? "Choose" : "Add"}
          </button>
        )}
      </div>
      {item.imageUrl ? (
        <img
          src={resolveMediaUrl(item.imageUrl) ?? undefined}
          alt=""
          width={64}
          height={64}
          loading="lazy"
          className={cn("h-16 w-16 shrink-0 rounded-lg object-cover", soldOut && "grayscale")}
         referrerPolicy="no-referrer"/>
      ) : null}
    </article>
  );
}

interface SheetSelection {
  variantOrderCode: string | null;
  /** group index (original order) → selected modifier orderCodes */
  groups: Record<number, string[]>;
  quantity: number;
  notes: string;
}

function selectionFromLine(item: PublicMenuItem, line: CartLine): SheetSelection {
  const groups: Record<number, string[]> = {};
  item.modifierGroups.forEach((g, gi) => {
    const codes = new Set(g.modifiers.map((m) => m.orderCode));
    groups[gi] = line.modifiers.filter((m) => codes.has(m.orderCode)).map((m) => m.orderCode);
  });
  return {
    variantOrderCode: line.variantOrderCode ?? initialSelection(item).variantOrderCode,
    groups,
    quantity: line.quantity,
    notes: line.notes ?? "",
  };
}

function initialSelection(item: PublicMenuItem): SheetSelection {
  const groups: Record<number, string[]> = {};
  // Never preselect extras: a must-pick group may carry paid choices, and
  // silently adding one charges the customer for something they did not
  // choose. The sheet asks until the minimum is picked.
  item.modifierGroups.forEach((_g, gi) => {
    groups[gi] = [];
  });
  // Preselect the cheapest size: the card's "From" price is the
  // cheapest, so the sheet must open on that same price (PS-10).
  const cheapest = item.variants.reduce<(typeof item.variants)[number] | null>(
    (best, v) => (best === null || v.price < best.price ? v : best),
    null,
  );
  return {
    variantOrderCode: cheapest?.orderCode ?? null,
    groups,
    quantity: 1,
    notes: "",
  };
}

export function ItemSheet({
  item,
  open,
  onClose,
  onAdd,
  disabledReason,
  initialLine,
}: {
  item: PublicMenuItem | null;
  open: boolean;
  onClose: () => void;
  onAdd: (line: CartLine) => void;
  /** Cart "Change" flow: prefill from this line; button says Update. */
  initialLine?: CartLine | null;
  /** When set (shop closed, bill asked for), the sheet is browse-only:
   *  Add is disabled and the reason is shown in plain words. */
  disabledReason?: string | null;
}) {
  const [sel, setSel] = useState<SheetSelection | null>(null);
  const [showError, setShowError] = useState(false);

  useEffect(() => {
    if (open && item) {
      setSel(initialLine ? selectionFromLine(item, initialLine) : initialSelection(item));
      setShowError(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item, initialLine?.key]);

  const draft = useMemo<CartLine | null>(() => {
    if (!item || !sel) return null;
    const variant = item.variants.find((v) => v.orderCode === sel.variantOrderCode) ?? null;
    const modifiers: CartModifierSelection[] = [];
    item.modifierGroups.forEach((g, gi) => {
      for (const code of sel.groups[gi] ?? []) {
        const mod = g.modifiers.find((m) => m.orderCode === code);
        if (mod)
          modifiers.push({ orderCode: mod.orderCode, name: mod.name, priceDelta: mod.priceDelta });
      }
    });
    return buildCartLine(item, { variant, modifiers, quantity: sel.quantity, notes: sel.notes });
  }, [item, sel]);

  if (!item || !sel || !draft) return null;

  const invalidGroup = item.modifierGroups.findIndex((g, gi) => {
    const count = sel.groups[gi]?.length ?? 0;
    const min = Math.max(g.isRequired ? 1 : 0, g.minSelections);
    return count < min;
  });

  // Required choices first; original indices are kept because modifier
  // orderCodes (and the selection state) are addressed by them.
  const groupOrder = item.modifierGroups
    .map((g, gi) => ({ g, gi }))
    .sort((a, b) => {
      const req = (x: typeof a) => (x.g.isRequired || x.g.minSelections > 0 ? 0 : 1);
      return req(a) - req(b) || a.gi - b.gi;
    });

  const toggleModifier = (gi: number, code: string, max: number, min: number) => {
    setSel((prev) => {
      if (!prev) return prev;
      const current = prev.groups[gi] ?? [];
      let next: string[];
      if (max === 1) {
        // Optional single-choice group: tapping the chosen one again
        // clears it (backend allows zero picks when min is 0).
        next = min === 0 && current.includes(code) ? [] : [code];
      } else if (current.includes(code)) {
        next = current.filter((c) => c !== code);
      } else {
        if (current.length >= max) return prev; // at the limit — plain stop, no silent swap
        next = [...current, code];
      }
      return { ...prev, groups: { ...prev.groups, [gi]: next } };
    });
  };

  const soldOut = itemSoldOut(item);
  const effectiveDisabledReason = soldOut
    ? "Finished — this dish is finished for today. Please pick another dish."
    : disabledReason;

  const handleAdd = () => {
    if (invalidGroup >= 0) {
      setShowError(true);
      return;
    }
    onAdd(draft);
    onClose();
  };

  return (
    <Dialog open={open} onClose={onClose} title={item.name} compact>
      <div className="space-y-2.5">
        {item.imageUrl ? (
          <img
            src={resolveMediaUrl(item.imageUrl) ?? undefined}
            alt=""
            width={640}
            height={360}
            loading="lazy"
            decoding="async"
            className="aspect-[21/9] w-full rounded-none object-cover"
           referrerPolicy="no-referrer"/>
        ) : null}
        {item.description ? <p className="whitespace-pre-line break-words text-sm text-muted">{item.description}</p> : null}
        {item.isDeal && (item.components?.length ?? 0) > 0 ? (
          <div>
            <p className="mb-1 text-sm font-bold text-ink">In this deal</p>
            <ul className="space-y-0.5 text-sm text-muted">
              {(item.components ?? []).map((c: PublicDealComponent, i: number) => (
                <li key={`${c.name}-${i}`}>{c.name} ×{c.quantity}</li>
              ))}
            </ul>
            {item.savingsAmount != null && item.savingsAmount > 0 ? (
              <p className="mt-1.5">
                <span className="inline-block rounded-full bg-brand px-2 py-0.5 text-xs font-extrabold text-on-brand">
                  Save {money(item.savingsAmount, item.currency)}
                </span>
              </p>
            ) : null}
          </div>
        ) : null}
        {item.variants.length === 0 &&
        item.discountEnabled &&
        item.originalPrice != null &&
        item.price != null &&
        item.originalPrice > item.price ? (
          <p className="text-base font-bold text-brand-deep">
            <span className="me-1.5 text-sm font-semibold text-muted line-through">
              {money(item.originalPrice, item.currency)}
            </span>
            {money(item.price, item.currency)}
          </p>
        ) : null}
        {/* No top price (PS-10): it went stale/double-counted once
            extras were picked. The sticky footer + Add button carry
            the one live total. */}

        {item.variants.length > 0 ? (
          <fieldset>
            <legend className="mb-1.5 text-sm font-bold text-ink">
              Choose size — must pick one
            </legend>
            <div className="space-y-2">
              {item.variants.map((v) => (
                <label
                  key={v.orderCode}
                  className={cn(
                    "flex min-h-touch cursor-pointer items-center justify-between gap-3 rounded-none border px-2.5 py-1",
                    sel.variantOrderCode === v.orderCode
                      ? "border-brand bg-brand-soft"
                      : "border-strong bg-surface",
                  )}
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="variant"
                      className="h-5 w-5 accent-brand"
                      checked={sel.variantOrderCode === v.orderCode}
                      onChange={() => setSel({ ...sel, variantOrderCode: v.orderCode })}
                    />
                    <span className="text-sm text-ink">{v.name}</span>
                  </span>
                  <span className="text-end font-semibold text-ink">
                    {item.discountEnabled && v.originalPrice != null && v.originalPrice > v.price ? (
                      <span className="me-1.5 text-sm font-semibold text-muted line-through">
                        {money(v.originalPrice, item.currency)}
                      </span>
                    ) : null}
                    {money(v.price, item.currency)}
                    {mandatoryModifierMinimum(item.modifierGroups) !== 0 ? (
                      <span className="block text-xs font-semibold text-muted">+ required choices below</span>
                    ) : null}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}

        {groupOrder.map(({ g, gi }) => {
          const single = g.maxSelections === 1;
          const selected = sel.groups[gi] ?? [];
          const min = Math.max(g.isRequired ? 1 : 0, g.minSelections);
          return (
            <fieldset key={`${g.name}-${gi}`}>
              <legend className="mb-0.5 text-sm font-bold text-ink">{g.name}</legend>
              <p className="mb-1.5 text-xs text-muted">
                {min > 0 ? <span className="me-2 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-extrabold text-brand-deep">Must pick</span> : null}
                {single
                  ? min > 0
                    ? "Choose one — must pick one"
                    : "Choose one"
                  : min > 0
                    ? `Choose at least ${min} — must pick`
                    : "Choose any you like"}
                {g.maxSelections > 1 ? ` · up to ${g.maxSelections}` : ""}
                {selected.length > 0 ? ` · ${selected.length} picked` : ""}
              </p>
              <div className="space-y-2">
                {g.modifiers.map((m) => {
                  const checked = selected.includes(m.orderCode);
                  const atMax = !single && !checked && selected.length >= g.maxSelections;
                  return (
                    <label
                      key={m.orderCode}
                      className={cn(
                        "flex min-h-touch items-center justify-between gap-3 rounded-none border px-2.5 py-1",
                        checked ? "border-brand bg-brand-soft" : "border-strong bg-surface",
                        atMax ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type={single ? "radio" : "checkbox"}
                          name={`modgroup-${gi}`}
                          className="h-5 w-5 accent-brand"
                          checked={checked}
                          disabled={atMax}
                          onChange={() => toggleModifier(gi, m.orderCode, g.maxSelections, min)}
                          onClick={() => {
                            // A checked radio fires no change event; the
                            // click is what lets an optional pick clear.
                            if (single && checked && min === 0)
                              toggleModifier(gi, m.orderCode, g.maxSelections, min);
                          }}
                        />
                        <span className="text-sm text-ink">{m.name}</span>
                      </span>
                      <span className="font-semibold text-ink">
                        {m.priceDelta === 0
                          ? "Free"
                          : m.priceDelta > 0
                            ? `+ ${money(m.priceDelta, item.currency)}`
                            : `\u2212 ${money(-m.priceDelta, item.currency)}`}
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          );
        })}

        <div>
          <label htmlFor="line-note" className="mb-1 block text-sm font-medium text-ink">
            Anything we should know? (optional)
          </label>
          <Textarea
            id="line-note"
            maxLength={500}
            value={sel.notes}
            onChange={(e) => setSel({ ...sel, notes: e.target.value })}
            placeholder="For example: less spicy"
          />
        </div>

        {showError && invalidGroup >= 0 ? (
          <p role="alert" className="text-sm font-medium text-danger">
            Please choose from: {item.modifierGroups[invalidGroup]?.name ?? ""}
          </p>
        ) : null}

        <div className="sticky bottom-0 -mx-3 space-y-2 border-t border-line bg-surface px-3 pb-1 pt-2 sm:-mx-4 sm:px-4">
          <div className="flex items-center justify-between gap-3">
            <QtyStepper
              quantity={sel.quantity}
              onChange={(q) => setSel({ ...sel, quantity: Math.max(1, q) })}
              label={item.name}
            />
            <span className="text-lg font-bold text-ink" aria-live="polite">{money(lineDisplayPrice(draft), draft.currency)}</span>
          </div>
          {effectiveDisabledReason ? (
            <p role="status" className="text-center text-base font-semibold text-muted">
              {effectiveDisabledReason}
            </p>
          ) : null}
          <Button size="lg" data-dialog-initial className="min-h-touch w-full rounded-none text-base font-extrabold" onClick={handleAdd} disabled={!!effectiveDisabledReason}>
            <Plus className="h-5 w-5" aria-hidden /> {initialLine ? "Update order" : "Add"} · {money(lineDisplayPrice(draft), draft.currency)}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Sticky cart bar: one full-width primary action — count, total, view. */
export function CartBar({
  count,
  total,
  currency,
  onView,
}: {
  count: number;
  total: number;
  currency?: string | null;
  onView: () => void;
}) {
  if (count === 0) return null;
  return (
    <div className="sf-cart-dock fixed inset-x-0 bottom-0 z-40 px-4 pb-[max(0.85rem,env(safe-area-inset-bottom))] pt-2">
      <button
        type="button"
        onClick={onView}
        aria-label={`View order, ${count} ${count === 1 ? "item" : "items"}, ${money(total, currency)}`}
        className="mx-auto flex min-h-[60px] w-full max-w-3xl items-center justify-between gap-3 rounded-full bg-brand py-2 pe-2 ps-5 text-on-brand shadow-bar transition hover:bg-brand-deep active:scale-[0.99]"
      >
        <span className="flex items-center gap-2.5 text-base font-bold">
          <span className="relative">
            <ShoppingBasket className="h-6 w-6" aria-hidden />
            <span className="absolute -end-2.5 -top-2.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[11px] font-extrabold text-accent-foreground">
              {count}
            </span>
          </span>
          {count} {count === 1 ? "item" : "items"}
        </span>
        <span className="flex items-center gap-2 rounded-full bg-white/15 py-2.5 pe-4 ps-5 text-base font-extrabold">
          View order · {money(total, currency)}
          <ArrowRight className="h-5 w-5" aria-hidden />
        </span>
      </button>
    </div>
  );
}

function CartLinesList({
  lines,
  unavailableKeys,
  unavailableReasons,
  onSetQty,
  onRemove,
  onEdit,
}: {
  lines: CartLine[];
  unavailableKeys?: ReadonlySet<string>;
  /** Plain per-line reason (e.g. "Sold out") overriding the generic text. */
  unavailableReasons?: ReadonlyMap<string, string>;
  onSetQty: (key: string, qty: number) => void;
  onRemove: (key: string) => void;
  /** Reopen the item sheet prefilled ("Change"). Absent = no edit path. */
  onEdit?: (line: CartLine) => void;
}) {
  return (
    <ul className="divide-y divide-line">
      {lines.map((line) => {
        const unavailable = unavailableKeys?.has(line.key) ?? false;
        return (
          <li key={line.key} className={cn("py-3", unavailable && "opacity-60")}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-base font-semibold text-ink">{line.name}</p>
                {line.isDeal && dealComponentsLine(line.components) ? (
                  <p className="text-sm font-semibold text-brand-deep">{dealComponentsLine(line.components)}</p>
                ) : null}
                {line.variantName ? <p className="text-sm text-muted">{line.variantName}</p> : null}
                {line.modifiers.length > 0 ? (
                  <p className="text-sm text-muted">
                    {line.modifiers.map((m) => m.name).join(", ")}
                  </p>
                ) : null}
                {line.notes ? <p className="text-sm text-muted">“{line.notes}”</p> : null}
                {unavailable ? (
                  <p className="mt-1 inline-flex items-center gap-1 text-sm font-semibold text-danger">
                    <CircleSlash className="h-4 w-4 shrink-0" aria-hidden />
                    {unavailableReasons?.get(line.key) ?? "Not available for this order type"}
                  </p>
                ) : null}
                <p className="mt-1 text-sm font-semibold text-brand-deep">
                  {money(lineUnitDisplayPrice(line), line.currency)} × {line.quantity} ={" "}
                  {money(lineDisplayPrice(line), line.currency)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onRemove(line.key)}
                aria-label={`Remove ${line.name}`}
                className="flex min-h-touchlg min-w-touchlg items-center justify-center rounded-lg text-danger hover:bg-danger/10"
              >
                <Trash2 className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              {onEdit && !unavailable ? (
                <button
                  type="button"
                  onClick={() => onEdit(line)}
                  aria-label={`Change ${line.name}`}
                  className="min-h-touchlg px-2 text-sm font-bold text-brand-deep underline"
                >
                  Change
                </button>
              ) : onEdit ? (
                /* Unavailable (e.g. sold out): Change stays visible but
                   disabled with the plain reason shown on the line above
                   — never a dead tap that silently does nothing. */
                <button
                  type="button"
                  disabled
                  aria-label={`Change ${line.name} — ${unavailableReasons?.get(line.key) ?? "not available"}`}
                  className="min-h-touchlg cursor-not-allowed px-2 text-sm font-bold text-muted underline opacity-60"
                >
                  Change
                </button>
              ) : (
                <span />
              )}
              <QtyStepper
                quantity={line.quantity}
                onChange={(q) => onSetQty(line.key, q)}
                label={line.name}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function CartDrawer({
  open,
  onClose,
  lines,
  unavailableKeys,
  unavailableReasons,
  checkoutBlockedReason,
  onSetQty,
  onRemove,
  onEdit,
  onCheckout,
  checkoutLabel,
  totalNote,
}: {
  open: boolean;
  onClose: () => void;
  lines: CartLine[];
  unavailableKeys?: ReadonlySet<string>;
  unavailableReasons?: ReadonlyMap<string, string>;
  checkoutBlockedReason?: string | null;
  onSetQty: (key: string, qty: number) => void;
  onRemove: (key: string) => void;
  onEdit?: (line: CartLine) => void;
  onCheckout: () => void;
  checkoutLabel: string;
  /** e.g. table flow: tax/service are added on the bill (S-9). */
  totalNote?: string;
}) {
  const total = lines.reduce((sum, l) => sum + lineDisplayPrice(l), 0);
  const currency = lines.find((l) => l.currency)?.currency ?? null;
  return (
    <Dialog open={open} onClose={onClose} title="Your order" wide>
      {lines.length === 0 ? (
        <p className="py-4 text-base text-muted">
          Your order is empty. Tap Add on any food you like.
        </p>
      ) : (
        <div className="space-y-4">
          <CartLinesList
            lines={lines}
            unavailableKeys={unavailableKeys}
            unavailableReasons={unavailableReasons}
            onSetQty={onSetQty}
            onRemove={onRemove}
            onEdit={onEdit}
          />
          <div className="flex items-center justify-between border-t-2 border-dashed border-line pt-3">
            <span className="text-base font-bold text-ink">Total</span>
            <span className="text-2xl font-extrabold tracking-tight text-brand-deep">
              {money(total, currency)}
            </span>
          </div>
          <p className="text-sm text-muted">
            {totalNote ??
              "The shop checks the prices and confirms your final total. You place the order here on this page — after that you can send it to the shop on WhatsApp. Nothing is sent automatically."}
          </p>
          {checkoutBlockedReason ? (
            <p role="alert" className="text-sm font-medium text-danger">
              {checkoutBlockedReason}
            </p>
          ) : null}
          <Button
            size="lg"
            data-dialog-initial
            className="min-h-touch w-full rounded-none text-base font-extrabold"
            onClick={onCheckout}
            disabled={!!checkoutBlockedReason}
          >
            {checkoutLabel} <ArrowRight className="h-5 w-5" aria-hidden />
          </Button>
        </div>
      )}
    </Dialog>
  );
}

/* ---- WhatsApp floating button ---------------------------------------------
 * Bottom-right WhatsApp chat button matching the reference design.
 */
export function WhatsAppFloatingButton({
  phone,
}: {
  phone: string | null | undefined;
}) {
  if (!phone) return null;
  const waUrl = `https://wa.me/${phone.replace(/[^0-9]/g, "")}`;
  return (
    <a
      href={waUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat on WhatsApp"
className="fixed bottom-24 right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-[#25D366] p-4 text-white shadow-lg transition hover:bg-[#20bd5a] lg:bottom-4"
    >
      <svg
        stroke="currentColor"
        fill="currentColor"
        strokeWidth={0}
        viewBox="0 0 448 512"
        className="w-6 h-6 sm:w-7 sm:h-7"
        height="1em"
        width="1em"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d="M380.9 97.1C339 55.1 283.2 32 223.9 32c-122.4 0-222 99.6-222 222 0 39.1 10.2 77.3 29.6 111L0 480l117.7-30.9c32.4 17.7 68.9 27 106.1 27h.1c122.3 0 224.1-99.6 224.1-222 0-59.3-25.2-115-67.1-157zm-157 341.6c-33.2 0-65.7-8.9-94-25.7l-6.7-4-69.8 18.3L72 359.2l-4.4-7c-18.5-29.4-28.2-63.3-28.2-98.2 0-101.7 82.8-184.5 184.6-184.5 49.3 0 95.6 19.2 130.4 54.1 34.8 34.9 56.2 81.2 56.1 130.5 0 101.8-84.9 184.6-186.6 184.6zm101.2-138.2c-5.5-2.8-32.8-16.2-37.9-18-5.1-1.9-8.8-2.8-12.5 2.8-3.7 5.6-14.3 18-17.6 21.8-3.2 3.7-6.5 4.2-12 1.4-32.6-16.3-54-29.1-75.5-66-5.7-9.8 5.7-9.1 16.3-30.3 1.8-3.7.9-6.9-.5-9.7-1.4-2.8-12.5-30.1-17.1-41.2-4.5-10.8-9.1-9.3-12.5-9.5-3.2-.2-6.9-.2-10.6-.2-3.7 0-9.7 1.4-14.8 6.9-5.1 5.6-19.4 19-19.4 46.3 0 27.3 19.9 53.7 22.6 57.4 2.8 3.7 39.1 59.7 94.8 83.8 35.2 15.2 49 16.5 66.6 13.9 10.7-1.6 32.8-13.4 37.4-26.4 4.6-13 4.6-24.1 3.2-26.4-1.3-2.5-5-3.9-10.5-6.6z" />
      </svg>
    </a>
  );
}

