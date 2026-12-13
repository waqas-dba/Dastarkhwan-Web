import { useEffect, useMemo, useState } from "react";
import {
  Bike,
  Minus,
  Plus,
  QrCode,
  ShoppingBag,
  ShoppingBasket,
  Trash2,
  ArrowRight,
  UtensilsCrossed,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  buildCartLine,
  mandatoryModifierMinimum,
  publicItemDisplayPrice,
  lineDisplayPrice,
  lineUnitDisplayPrice,
  MAX_LINE_QUANTITY,
  type CartLine,
  type CartModifierSelection,
} from "./cart";
import type { OrderChoice, OrderOption } from "./orderType";
import type { PublicMenuItem } from "./types";

export function QtyStepper({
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
      className="inline-flex items-center gap-0.5 rounded-full bg-brand p-1 text-white shadow-card"
      aria-label={label}
    >
      <button
        type="button"
        onClick={() => onChange(quantity - 1)}
        aria-label="Less"
        className="flex min-h-touchlg min-w-touchlg items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
      >
        <Minus className="h-5 w-5" aria-hidden />
      </button>
      <span className="min-w-8 text-center text-base font-extrabold" aria-live="polite">
        {quantity}
      </span>
      <button
        type="button"
        onClick={() => onChange(quantity + 1)}
        disabled={quantity >= MAX_LINE_QUANTITY || incrementDisabled}
        aria-label="More"
        className="flex min-h-touchlg min-w-touchlg items-center justify-center rounded-full bg-white/15 hover:bg-white/25 disabled:opacity-40"
      >
        <Plus className="h-5 w-5" aria-hidden />
      </button>
    </div>
  );
}

function fromPrice(item: PublicMenuItem): number {
  // Label only (C-2): the display/from price — cheapest size (or base leg)
  // plus the cheapest required extras. Composition uses the leg instead.
  return publicItemDisplayPrice(item);
}

/** A plain item needs no choices: no sizes and no extras at all. It adds
 *  in one tap; anything with sizes or extras (even optional ones — the
 *  customer must be able to reach them) opens the sheet. */
export function itemNeedsChoices(item: PublicMenuItem): boolean {
  return item.variants.length > 0 || item.modifierGroups.length > 0;
}

/**
 * Designed no-photo tile: soft brand wash, dot pattern and a small
 * utensils mark in a white disc. Food-first and quiet — never a giant
 * initial letter dominating the card (the old placeholder read as a
 * broken image). Decorative; the dish name beside it carries meaning.
 */
export function FoodFallback({ large = false }: { large?: boolean }) {
  return (
    <div aria-hidden className="sf-food-fallback">
      <span className={large ? "sf-food-fallback-disc sf-food-fallback-disc-lg" : "sf-food-fallback-disc"}>
        <UtensilsCrossed className={large ? "h-8 w-8" : "h-6 w-6"} aria-hidden />
      </span>
    </div>
  );
}

/**
 * Sold-out truth: the public menu contract (CatalogPublicMenuItemDto)
 * OMITS unavailable items server-side and projects no availability
 * field, so a rendered item is orderable. This defensive read only
 * lights up if the backend later projects `isAvailable` (the staff
 * menu DTO already carries it) — then the card/sheet say so honestly
 * instead of letting the customer add a finished dish.
 */
export function itemSoldOut(item: PublicMenuItem): boolean {
  return (item as PublicMenuItem & { isAvailable?: boolean }).isAvailable === false;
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
  /* Food card: one list row at every width (the menu grid supplies the
   * columns on desktop) — copy first, photo tile on the end side. The
   * layout is owned here with utilities, NOT the .sf-food-card rules in
   * index.css: those set grid-template-columns 1fr/112px while this
   * markup rendered photo-first, which squeezed the copy into the 112px
   * column, hid the price and clipped Add (screenshot 08). Their
   * descendant rules also forced the footer button to 42px and clamped
   * every <p> in the copy. Price and the one action share a wrapping
   * footer row so the eye lands name -> price -> Add and nothing clips
   * at 360px. No-photo items get a designed brand tile (pattern +
   * utensils mark), never a bare letter box. */
  return (
    <article
      className={cn(
        "sf-item-card group flex min-h-[128px] overflow-hidden rounded-[20px] border border-line bg-surface shadow-card transition hover:border-brand sm:min-h-[142px]",
        soldOut && "opacity-60",
      )}
    >
      <div className="sf-item-copy flex min-w-0 flex-1 flex-col p-3.5 sm:p-4">
        {/* The name always opens the detail sheet — a closed shop's menu
            is still browsable; only Add (and the sheet's Add) is gated. */}
        <button
          type="button"
          onClick={() => onSelect(item)}
          className="block min-h-touchlg w-full text-start"
        >
          <span className="block text-[17px] font-extrabold leading-snug tracking-tight text-ink">
            {item.name}
          </span>
          {item.description ? (
            <span className="mt-1 line-clamp-2 block text-sm leading-relaxed text-muted">
              {item.description}
            </span>
          ) : null}
        </button>
        {needsChoices && !soldOut ? (
          <p className="mt-2 flex flex-wrap gap-1.5 text-xs font-bold text-brand-deep">
            {item.variants.length > 0 ? (
              <span className="rounded-full bg-brand-soft px-2.5 py-1">
                {item.variants.length} sizes
              </span>
            ) : null}
            {item.modifierGroups.length > 0 ? (
              <span className="rounded-full bg-brand-soft px-2.5 py-1">
                Extras you can add
              </span>
            ) : null}
          </p>
        ) : null}
        {soldOut ? (
          <p className="mt-2 text-sm font-bold text-muted">Finished for today — please pick another dish.</p>
        ) : null}
        {disabledReason && !soldOut ? (
          <p className="mt-2 text-sm font-semibold text-muted">{disabledReason}</p>
        ) : null}
        <div className="mt-auto flex flex-wrap items-end justify-between gap-x-2 gap-y-2 pt-3">
          <p className="min-w-0 leading-none">
            {item.variants.length > 0 || mandatoryModifierMinimum(item.modifierGroups) !== 0 ? (
              <span className="mb-1 block text-xs font-bold uppercase tracking-wide text-muted">
                From
              </span>
            ) : null}
            <span className="whitespace-nowrap text-xl font-extrabold tracking-tight text-brand-deep">
              {money(fromPrice(item), item.currency)}
            </span>
          </p>
          {soldOut ? null : plainQty > 0 && !needsChoices ? (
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
              className="inline-flex min-h-touchlg shrink-0 items-center gap-1 rounded-full bg-brand px-5 text-[15px] font-extrabold text-white shadow-card transition hover:bg-brand-deep active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-5 w-5" aria-hidden /> {needsChoices ? "Choose" : "Add"}
            </button>
          )}
        </div>
      </div>
      {/* Photo / placeholder tile: fixed sensible width, never dominating
          the copy; stretches to the card height. Decorative (alt="") —
          the name beside it carries the meaning. */}
      <div className="sf-item-media relative w-24 shrink-0 self-stretch sm:w-28">
        {item.imageUrl ? (
          <img
            src={item.imageUrl}
            alt=""
            width={480}
            height={300}
            loading="lazy"
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : (
          <FoodFallback />
        )}
        {soldOut ? (
          <span className="absolute start-2 top-2 rounded-full bg-ink/85 px-2.5 py-1 text-xs font-bold text-white">
            Finished for today
          </span>
        ) : null}
      </div>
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
}: {
  item: PublicMenuItem | null;
  open: boolean;
  onClose: () => void;
  onAdd: (line: CartLine) => void;
  /** When set (shop closed, bill asked for), the sheet is browse-only:
   *  Add is disabled and the reason is shown in plain words. */
  disabledReason?: string | null;
}) {
  const [sel, setSel] = useState<SheetSelection | null>(null);
  const [showError, setShowError] = useState(false);

  useEffect(() => {
    if (open && item) {
      setSel(initialSelection(item));
      setShowError(false);
    }
  }, [open, item]);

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
    ? "Finished for today — please pick another dish."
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
    <Dialog open={open} onClose={onClose} title={item.name} wide>
      <div className="space-y-5">
        {item.imageUrl ? (
          <img
            src={item.imageUrl}
            alt=""
            width={640}
            height={360}
            loading="lazy"
            className="aspect-video w-full rounded-[20px] object-cover shadow-card"
          />
        ) : (
          <div className="aspect-[21/9] w-full overflow-hidden rounded-[20px] shadow-card">
            <FoodFallback large />
          </div>
        )}
        {item.description ? <p className="text-sm text-muted">{item.description}</p> : null}
        {/* No top price (PS-10): it went stale/double-counted once
            extras were picked. The sticky footer + Add button carry
            the one live total. */}

        {item.variants.length > 0 ? (
          <fieldset>
            <legend className="mb-2 text-base font-semibold text-ink">
              Choose size — must pick one
            </legend>
            <div className="space-y-2">
              {item.variants.map((v) => (
                <label
                  key={v.orderCode}
                  className={cn(
                    "flex min-h-touchlg cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2",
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
                    <span className="text-base text-ink">{v.name}</span>
                  </span>
                  <span className="text-end font-semibold text-ink">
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
              <legend className="mb-1 text-base font-semibold text-ink">{g.name}</legend>
              <p className="mb-2 text-sm text-muted">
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
                        "flex min-h-touchlg items-center justify-between gap-3 rounded-lg border px-3 py-2",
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
                        <span className="text-base text-ink">{m.name}</span>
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

        <div className="sticky bottom-0 -mx-5 space-y-3 border-t border-line bg-surface px-5 pb-1 pt-3">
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
          <Button size="lg" data-dialog-initial className="min-h-[56px] w-full rounded-full text-lg font-extrabold shadow-bar" onClick={handleAdd} disabled={!!effectiveDisabledReason}>
            <Plus className="h-5 w-5" aria-hidden /> Add · {money(lineDisplayPrice(draft), draft.currency)}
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
        className="mx-auto flex min-h-[60px] w-full max-w-3xl items-center justify-between gap-3 rounded-full bg-brand py-2 pe-2 ps-5 text-white shadow-bar transition hover:bg-brand-deep active:scale-[0.99]"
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

export function CartLinesList({
  lines,
  unavailableKeys,
  onSetQty,
  onRemove,
}: {
  lines: CartLine[];
  unavailableKeys?: ReadonlySet<string>;
  onSetQty: (key: string, qty: number) => void;
  onRemove: (key: string) => void;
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
                {line.variantName ? <p className="text-sm text-muted">{line.variantName}</p> : null}
                {line.modifiers.length > 0 ? (
                  <p className="text-sm text-muted">
                    {line.modifiers.map((m) => m.name).join(", ")}
                  </p>
                ) : null}
                {line.notes ? <p className="text-sm text-muted">“{line.notes}”</p> : null}
                {unavailable ? (
                  <p className="mt-1 text-sm font-semibold text-danger">
                    Not available for this order type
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
            <div className="mt-2 flex justify-end">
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
  checkoutBlockedReason,
  onSetQty,
  onRemove,
  onCheckout,
  checkoutLabel,
  totalNote,
}: {
  open: boolean;
  onClose: () => void;
  lines: CartLine[];
  unavailableKeys?: ReadonlySet<string>;
  checkoutBlockedReason?: string | null;
  onSetQty: (key: string, qty: number) => void;
  onRemove: (key: string) => void;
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
            onSetQty={onSetQty}
            onRemove={onRemove}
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
            className="min-h-[56px] w-full rounded-full text-lg font-extrabold shadow-bar"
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

/* ---- Order-type popup + pill -------------------------------------------- */

const CHOICE_META: Record<OrderChoice, { title: string; line: string }> = {
  delivery: { title: "Delivery", line: "We bring it to your home" },
  pickup: { title: "Pickup", line: "You come and take it" },
};

/** Big icon-only tap target for one order type (≥56px — usable with one
 *  thumb, readable by someone who cannot read). The full label lives in
 *  the caption row below both tiles. */
function ChoiceTile({
  choice,
  selected,
  disabled,
  disabledReason,
  onClick,
}: {
  choice: OrderChoice;
  selected: boolean;
  disabled?: boolean;
  disabledReason?: string | null;
  onClick: () => void;
}) {
  const Icon = choice === "delivery" ? Bike : ShoppingBag;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={`${CHOICE_META[choice].title} ${CHOICE_META[choice].line}${disabledReason ? `, ${disabledReason}` : ""}`}
      aria-pressed={selected}
      className={cn(
        "flex min-h-[92px] flex-col items-center justify-center gap-1.5 rounded-[20px] border-2 transition active:scale-[0.98]",
        selected
          ? "border-brand bg-brand text-white shadow-bar"
          : "border-strong bg-surface text-ink hover:border-brand",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex h-14 w-14 items-center justify-center rounded-full",
          selected ? "bg-white/20" : "bg-brand-soft text-brand-deep",
        )}
      >
        <Icon className="h-7 w-7" />
      </span>
      <span className="text-lg font-extrabold leading-none">{CHOICE_META[choice].title}</span>
    </button>
  );
}

export function OrderTypeSheet({
  open,
  shopName,
  options,
  current,
  deliveryFee: _deliveryFee,
  dineInHint,
  onChoose,
  onJustBrowse,
  onClose,
}: {
  open: boolean;
  shopName: string;
  options: OrderOption[];
  current: OrderChoice | null;
  deliveryFee?: number | null;
  /** Shop has table ordering — hint only, never a dine-in card. */
  dineInHint: boolean;
  onChoose: (choice: OrderChoice) => void;
  onJustBrowse: () => void;
  onClose: () => void;
}) {
  /* Choosing a picture completes the action. A second confirmation step
   * would slow down repeat customers, especially during quick mobile orders. */

  const unavailableReason =
    options.length > 0 && options.every((o) => !o.available) ? (options[0]?.reason ?? null) : null;

  return (
    <Dialog open={open} onClose={onClose} title={shopName} initialFocusClose>
      <div className="space-y-3 pb-1">
        <p className="text-2xl font-extrabold tracking-tight text-ink">How do you want your food?</p>

        {options.length === 0 ? (
          <>
            {/* Nothing to pick — go straight to the ways that DO work. */}
            <p className="text-base text-muted">
              This shop does not take online orders for delivery or pickup. Please
              call the shop to order.
            </p>
            <Button variant="outline" size="lg" className="min-h-[56px] w-full rounded-full text-lg font-extrabold" onClick={onJustBrowse}>
              Just see the menu
            </Button>
          </>
        ) : (
          <>
            {unavailableReason ? (
              <p role="status" className="rounded-xl bg-warning/10 px-3 py-2 text-base font-semibold text-ink">
                {unavailableReason} — you can look at the menu now and order when we open.
              </p>
            ) : null}
            <div className="grid grid-cols-2 gap-3" role="group" aria-label="Order type">
              {(["delivery", "pickup"] as const).map((c) => {
                const opt = options.find((o) => o.choice === c);
                if (!opt) return null;
                return (
                  <ChoiceTile
                    key={c}
                    choice={c}
                    selected={current === c}
                    disabled={!opt.available}
                    disabledReason={opt.reason}
                    onClick={() => onChoose(c)}
                  />
                );
              })}
            </div>
            {/* Plain-language caption for the highlighted tile — icons stay
                the primary cue for non-readers. */}
            <p className="min-h-6 text-center text-base font-semibold text-ink">
              {current ? CHOICE_META[current].line : "Tap the picture that matches your order"}
            </p>
            {dineInHint ? (
              <p className="flex items-center gap-2 rounded-lg bg-warm px-3 py-2 text-sm text-ink">
                <QrCode className="h-5 w-5 shrink-0 text-brand" aria-hidden />
                Eating here? Scan the QR code on your table to order.
              </p>
            ) : null}
            <button
              type="button"
              onClick={onJustBrowse}
              className="min-h-touchlg w-full text-center text-base font-semibold text-brand-deep underline"
            >
              Just see the menu
            </button>
          </>
        )}
      </div>
    </Dialog>
  );
}
