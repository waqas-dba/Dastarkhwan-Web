import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Banknote,
  Bike,
  Check,
  ChevronDown,
  CircleSlash,
  Minus,
  Plus,
  QrCode,
  ShoppingBag,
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
  cartDisplayTotal,
  estimateTotals,
  mandatoryModifierMinimum,
  publicItemDisplayPrice,
  lineDisplayPrice,
  lineUnitDisplayPrice,
  MAX_LINE_QUANTITY,
  type CartLine,
  type CartModifierSelection,
} from "./cart";
import { choiceLabel } from "./orderType";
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
        aria-label={`Less ${label}`}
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
        aria-label={`More ${label}`}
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

/** Sold-out truth: the backend projects `isAvailable` on the public menu
 *  item. `=== false` is sold out — never addable. Absent/null means
 *  orderable. */
export function itemSoldOut(item: PublicMenuItem): boolean {
  return item.isAvailable === false;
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
            <span className="mt-0.5 line-clamp-1 text-xs text-muted">
              {item.description}
            </span>
          ) : null}
          {needsChoices && !soldOut ? (
            <p className="mt-1 flex flex-wrap gap-1 text-[10px] font-bold text-brand-deep">
              {item.variants.length > 0 ? (
                <span className="rounded-full bg-brand-soft px-1.5 py-0.5">
                  {item.variants.length} sizes
                </span>
              ) : null}
              {item.modifierGroups.length > 0 ? (
                <span className="rounded-full bg-brand-soft px-1.5 py-0.5">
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
          {money(fromPrice(item), item.currency)}
        </span>
        {soldOut ? (
          <button
            type="button"
            disabled
            aria-label={`${item.name} is finished`}
            className="flex min-h-touch shrink-0 cursor-not-allowed items-center gap-1 rounded-full bg-muted/20 px-2 text-[10px] font-bold text-muted"
          >
            <CircleSlash className="h-3.5 w-3.5" aria-hidden /> Finished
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
            className="flex min-h-touch shrink-0 items-center gap-1 rounded-full bg-brand px-2.5 text-[10px] font-bold text-white shadow-card transition hover:bg-brand-deep active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden /> {needsChoices ? "Choose" : "Add"}
          </button>
        )}
      </div>
      {item.imageUrl ? (
        <img
          src={item.imageUrl}
          alt=""
          width={64}
          height={64}
          loading="lazy"
          className={cn("h-16 w-16 shrink-0 rounded-lg object-cover", soldOut && "grayscale")}
        />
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
    <Dialog open={open} onClose={onClose} title={item.name} wide>
      <div className="space-y-5">
        {item.imageUrl ? (
          <img
            src={item.imageUrl}
            alt=""
            width={640}
            height={360}
            loading="lazy"
            decoding="async"
            className="aspect-video w-full rounded-[20px] object-cover shadow-card"
          />
        ) : null}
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
  /* Popup matching the reference design: overlay, white rounded-2xl panel,
   * delivery/pickup tiles, city/area dropdowns, confirm button. */

  const deliveryOpt = options.find((o) => o.choice === "delivery");
  const pickupOpt = options.find((o) => o.choice === "pickup");
  const deliverySelected = current === "delivery";
  const pickupSelected = current === "pickup";

  const [city, setCity] = useState<string>("");
  const [area, setArea] = useState<string>("");
  const [confirmDisabled, setConfirmDisabled] = useState(true);

  useEffect(() => {
    setConfirmDisabled(!current || !city);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, city]);

  const handleChoose = (choice: OrderChoice) => {
    setCity("");
    setArea("");
    setConfirmDisabled(true);
    onChoose(choice);
  };

  return (
    <Dialog open={open} onClose={onClose} title={shopName} initialFocusClose>
      <div className="fixed inset-0 flex items-center justify-center overflow-y-auto bg-stone-950/50 p-4 py-8 backdrop-blur-sm z-[100]">
        <div className="relative my-auto w-full max-w-md overflow-visible rounded-2xl bg-white p-6 shadow-2xl ring-1 ring-black/5">
          <div className="mb-5 text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl bg-stone-50 ring-1 ring-stone-200">
              {shopName ? (
                <span
                  className="flex h-full w-full items-center justify-center rounded-full bg-brand text-[14px] font-extrabold"
                >
                  {shopName.trim().charAt(0).toUpperCase() || "?"}
                </span>
              ) : null}
            </div>
            <h2 className="mx-auto max-w-[20rem] px-2 text-center text-base font-bold leading-snug tracking-tight text-stone-900 sm:text-lg">
              Choose delivery or pickup, then select your location.
            </h2>
          </div>
          <div
            className="mb-4 grid grid-cols-2 gap-1 rounded-xl border border-stone-200 bg-stone-50 p-1"
            role="group"
            aria-label="Order type"
          >
            <button
              type="button"
              disabled={!deliveryOpt?.available}
              onClick={() => handleChoose("delivery")}
              aria-pressed={deliverySelected}
              className={cn(
                "flex min-h-touch items-center justify-center gap-1.5 rounded-lg px-3 py-2.5 text-xs font-semibold transition-colors active:scale-[0.99]",
                deliverySelected
                  ? "bg-[#d93832] text-white shadow-sm"
                  : deliveryOpt?.available
                    ? "bg-white text-stone-600 hover:bg-white/70"
                    : "bg-stone-100 text-stone-400 cursor-not-allowed",
              )}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="lucide lucide-bike h-3.5 w-3.5"
                aria-hidden
              >
                <circle cx={18.5} cy={17.5} r={3.5} />
                <circle cx={5.5} cy={17.5} r={3.5} />
                <circle cx={15} cy={5} r={1} />
                <path d="M12 17.5V14l-3-3 4-3 2 3h2" />
              </svg>
              Delivery
            </button>
            <button
              type="button"
              disabled={!pickupOpt?.available}
              onClick={() => handleChoose("pickup")}
              aria-pressed={pickupSelected}
              className={cn(
                "flex min-h-touch items-center justify-center gap-1.5 rounded-lg px-3 py-2.5 text-xs font-semibold transition-colors active:scale-[0.99]",
                pickupSelected
                  ? "bg-[#d93832] text-white shadow-sm"
                  : pickupOpt?.available
                    ? "bg-white text-stone-600 hover:bg-white/70"
                    : "bg-stone-100 text-stone-400 cursor-not-allowed",
              )}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="lucide lucide-shopping-bag h-3.5 w-3.5"
                aria-hidden
              >
                <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
                <path d="M3 6h18" />
                <path d="M16 10a4 4 0 0 1-8 0" />
              </svg>
              Pickup
            </button>
          </div>
          {current ? (
            <div className="space-y-4">
              <div className="relative">
                <label className="mb-1.5 block text-xs font-semibold text-stone-700">
                  City / Region
                </label>
                <div className="flex w-full items-center gap-2 rounded-xl border bg-white px-3 py-3 text-left text-sm transition border-stone-200 hover:border-stone-300">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="lucide lucide-search h-4 w-4 shrink-0 text-stone-400"
                    aria-hidden
                  >
                    <circle cx={11} cy={11} r={8} />
                    <path d="m21 21-4.3-4.3" />
                  </svg>
                  <input
                    role="combobox"
                    aria-expanded={false}
                    aria-haspopup="listbox"
                    placeholder="Bharakhau"
                    className="min-w-0 flex-1 bg-transparent text-stone-900 outline-none placeholder:text-stone-400 disabled:cursor-not-allowed"
                    aria-autocomplete="list"
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    className="shrink-0 text-stone-400"
                    aria-label="Toggle options"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="24"
                      height="24"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="lucide lucide-chevron-down h-4 w-4 transition"
                      aria-hidden
                    >
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>
                </div>
              </div>
              <div className="relative">
                <label className="mb-1.5 block text-xs font-semibold text-stone-700">
                  Area / Sub-region
                </label>
                <div className="flex w-full items-center gap-2 rounded-xl border bg-white px-3 py-3 text-left text-sm transition border-stone-200 hover:border-stone-300">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="lucide lucide-search h-4 w-4 shrink-0 text-stone-400"
                    aria-hidden
                  >
                    <circle cx={11} cy={11} r={8} />
                    <path d="m21 21-4.3-4.3" />
                  </svg>
                  <input
                    role="combobox"
                    aria-expanded={false}
                    aria-haspopup="listbox"
                    placeholder="Search your area…"
                    className="min-w-0 flex-1 bg-transparent text-stone-900 outline-none placeholder:text-stone-400 disabled:cursor-not-allowed"
                    aria-autocomplete="list"
                    type="text"
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    className="shrink-0 text-stone-400"
                    aria-label="Toggle options"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="24"
                      height="24"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="lucide lucide-chevron-down h-4 w-4 transition"
                      aria-hidden
                    >
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>
                </div>
              </div>
              <button
                type="button"
                disabled={confirmDisabled}
                onClick={() => {
                  onClose();
                }}
                className={cn(
                  "mt-5 w-full rounded-xl py-3.5 text-sm font-bold text-white transition hover:brightness-[1.03] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50",
                  confirmDisabled
                    ? "bg-stone-300"
                    : "bg-[#d93832]",
                )}
              >
                Confirm location
              </button>
            </div>
          ) : null}
          {options.length === 0 && !current ? (
            <>
              <p className="text-base text-muted">
                This shop does not take online orders for delivery or pickup. Please
                call the shop to order.
              </p>
              <button
                type="button"
                onClick={onJustBrowse}
                className="mt-4 w-full rounded-xl py-3 text-sm font-semibold text-brand-deep underline"
              >
                Just see the menu
              </button>
            </>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

/* ---- Browse-first order-type segmented control ---------------------------
 * Sticky at the top of the menu: Delivery | Pickup, only the channels
 * this branch actually offers (closed = both, disabled, with the closed
 * reason). One source of truth — the same choice state drives the
 * ordering card above the menu and checkout. Dine-in is never a segment:
 * it exists only through the table QR (hint text lives in the ordering
 * card / hours section). No sheet interrupts browsing; the sheet is
 * only a prompt at cart/checkout when no valid choice exists yet. */
export function OrderTypeSegmented({
  options,
  current,
  onChoose,
}: {
  options: OrderOption[];
  current: OrderChoice | null;
  onChoose: (choice: OrderChoice) => void;
}) {
  if (options.length === 0) return null;
  return (
    <div
      role="group"
      aria-label="Delivery or pickup"
      className="grid gap-1 rounded-full border border-line bg-warm p-1"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((opt) => {
        const selected = current === opt.choice;
        const Icon = opt.choice === "delivery" ? Bike : ShoppingBag;
        return (
          <button
            key={opt.choice}
            type="button"
            disabled={!opt.available}
            aria-pressed={selected}
            aria-label={
              opt.available
                ? `${CHOICE_META[opt.choice].title} — ${CHOICE_META[opt.choice].line}`
                : `${CHOICE_META[opt.choice].title}${opt.reason ? ` — ${opt.reason}` : ""}`
            }
            onClick={() => onChoose(opt.choice)}
            className={cn(
              "flex min-h-[52px] items-center justify-center gap-2 rounded-full px-3 py-1.5 text-start transition focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 active:scale-[0.98]",
              selected ? "bg-brand text-white shadow-card" : "text-ink hover:bg-brand-soft",
              !opt.available && "cursor-not-allowed opacity-55",
            )}
          >
            <Icon className="h-6 w-6 shrink-0" aria-hidden />
            <span className="min-w-0">
              <span className="block text-base font-extrabold leading-tight">
                {CHOICE_META[opt.choice].title}
              </span>
              <span
                className={cn(
                  // Plain-language caption wraps instead of truncating:
                  // at 360px "We bring it to y…" helped nobody, least of
                  // all low-literacy customers. 13px floor, never cut.
                  "block text-[13px] font-semibold leading-tight",
                  selected ? "text-white/85" : "text-muted",
                )}
              >
                {opt.available ? CHOICE_META[opt.choice].line : (opt.reason ?? "Not available")}
              </span>
            </span>
            {selected ? (
              <span aria-hidden className="ms-auto hidden h-2.5 w-2.5 shrink-0 rounded-full bg-white sm:block" />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** The chosen type stays visible and switchable at all times. */
export function OrderTypePill({
  choice,
  onClick,
}: {
  choice: OrderChoice | null;
  onClick: () => void;
}) {
  const Icon = choice === "pickup" ? ShoppingBag : Bike;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex min-h-touch shrink-0 items-center gap-2 rounded-full px-4 text-sm font-extrabold shadow-card transition active:scale-95",
        choice ? "bg-brand text-white" : "border-2 border-brand bg-surface text-brand-deep",
      )}
      aria-label={
        choice
          ? `Order type: ${choiceLabel(choice)}. Tap to change`
          : "Choose delivery or pickup"
      }
    >
      <Icon className="h-5 w-5" aria-hidden />
      {choice ? choiceLabel(choice) : "Delivery or pickup?"}
      <ChevronDown className="h-4 w-4" aria-hidden />
    </button>
  );
}

/* ---- Checkout stepper -------------------------------------------------------
 * Three big numbered steps (address → payment → confirm) so the form reads
 * as a short path, not a wall of fields. Back/next are always one thumb away. */

export function Stepper({ current }: { current: number }) {
  const steps = ["Address", "Payment", "Confirm"];
  return (
    <ol className="mb-4 flex items-center gap-2" aria-label="Order progress">
      {steps.map((label, i) => {
        const state = i < current ? "done" : i === current ? "now" : "todo";
        return (
          <li key={label} className="flex flex-1 items-center gap-2">
            <span
              aria-current={state === "now" ? "step" : undefined}
              className={cn(
                "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-base font-extrabold",
                state === "done" && "bg-brand text-white",
                state === "now" && "bg-accent text-accent-foreground ring-2 ring-brand",
                state === "todo" && "border-2 border-strong bg-surface text-muted",
              )}
            >
              {state === "done" ? <Check className="h-5 w-5" aria-hidden /> : i + 1}
            </span>
            <span
              className={cn(
                "hidden text-sm font-bold sm:block",
                state === "todo" ? "text-muted" : "text-ink",
              )}
            >
              {label}
            </span>
            {i < steps.length - 1 ? <span aria-hidden className="h-0.5 flex-1 rounded bg-line" /> : null}
          </li>
        );
      })}
    </ol>
  );
}

/** A large radio card: whole row is tappable, thick border when picked. */
export function BigRadioCard({
  checked,
  onSelect,
  icon,
  title,
  hint,
}: {
  checked: boolean;
  onSelect: () => void;
  icon: ReactNode;
  title: string;
  hint?: string;
}) {
  return (
    <label
      className={cn(
        "flex min-h-[64px] cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 py-3 transition active:scale-[0.99]",
        checked ? "border-brand bg-brand-soft shadow-card" : "border-strong bg-surface",
      )}
    >
      <input
        type="radio"
        className="sr-only"
        checked={checked}
        onChange={onSelect}
      />
      {icon ? (
        <span
          aria-hidden
          className={cn(
            "flex h-11 w-11 shrink-0 items-center justify-center rounded-full",
            checked ? "bg-brand text-white" : "bg-brand-soft text-brand-deep",
          )}
        >
          {icon}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block text-[17px] font-extrabold leading-tight text-ink">{title}</span>
        {hint ? <span className="mt-0.5 block text-sm font-medium text-muted">{hint}</span> : null}
      </span>
      <span
        aria-hidden
        className={cn(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2",
          checked ? "border-brand bg-brand text-white" : "border-strong",
        )}
      >
        {checked ? <Check className="h-4 w-4" /> : null}
      </span>
    </label>
  );
}

/* ---- WhatsApp floating button ---------------------------------------------
 * Bottom-right WhatsApp chat button matching the reference design.
 */
export function WhatsAppFloatingButton({
  phone,
  position,
}: {
  phone: string | null | undefined;
  position?: { mobile?: string; desktop?: string };
}) {
  if (!phone) return null;
  const waUrl = `https://wa.me/${phone.replace(/[^0-9+]/g, "")}`;
  return (
    <a
      href={waUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat on WhatsApp"
      className={cn(
        "fixed bottom-4 right-4 z-50 w-14 h-14 rounded-full bg-[#25D366] text-white p-4 shadow-lg hover:shadow-2xl hover:bg-[#20bd5a] transition-all duration-300 transform hover:scale-110 flex items-center justify-center",
        position?.mobile && `bottom-[${position.mobile}]`,
        !position?.mobile && "bottom-4",
      )}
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

/* ---- Desktop cart rail ---------------------------------------------------
 * Persistent order panel at >=lg beside the menu (GloriaFood desktop
 * pattern). Same cart state and same integer-paisa estimateTotals as
 * checkout — no duplicate cart logic. Totals are an ESTIMATE: the
 * backend total is authoritative (expectedTotal guards placement).
 * Discount is staff-only, so no discount row can appear here; tax /
 * service / delivery rows show only as the shop actually configures
 * them. Mobile keeps the sticky cart bar + drawer, unchanged. */
export function CartRail({
  lines,
  choice,
  deliveryFee,
  taxRatePercent,
  serviceChargeRatePercent,
  currency,
  unavailableKeys,
  unavailableReasons,
  checkoutBlockedReason,
  onSetQty,
  onRemove,
  onEdit,
  onCheckout,
}: {
  lines: CartLine[];
  choice: OrderChoice | null;
  deliveryFee: number | null;
  taxRatePercent: number;
  serviceChargeRatePercent: number;
  currency?: string | null;
  unavailableKeys?: ReadonlySet<string>;
  unavailableReasons?: ReadonlyMap<string, string>;
  checkoutBlockedReason?: string | null;
  onSetQty: (key: string, qty: number) => void;
  onRemove: (key: string) => void;
  onEdit?: (line: CartLine) => void;
  onCheckout: () => void;
}) {
  const subtotal = cartDisplayTotal(lines);
  const fee = choice === "delivery" ? (deliveryFee ?? 0) : 0;
  const estimate = estimateTotals(subtotal, fee, taxRatePercent, serviceChargeRatePercent);
  const count = lines.reduce((sum, l) => sum + l.quantity, 0);
  return (
    <section
      aria-label="Your order"
      className="rounded-[24px] border border-line bg-surface p-5 shadow-card"
    >
      <div className="mb-1 flex items-center justify-between gap-3">
        <h2 className="text-xl font-extrabold tracking-tight text-ink">Your order</h2>
        {count > 0 ? (
          <span className="rounded-full bg-brand-soft px-3 py-1 text-sm font-extrabold text-brand-deep">
            {count} {count === 1 ? "item" : "items"}
          </span>
        ) : null}
      </div>
      {choice ? (
        <p className="mb-2 flex items-center gap-1.5 text-sm font-bold text-brand-deep">
          {choice === "delivery" ? (
            <Bike className="h-4 w-4" aria-hidden />
          ) : (
            <ShoppingBag className="h-4 w-4" aria-hidden />
          )}
          {CHOICE_META[choice].title} — {CHOICE_META[choice].line}
        </p>
      ) : (
        <p className="mb-2 text-sm font-semibold text-muted">
          Pick Delivery or Pickup above the menu when you are ready — you can
          look at the food first.
        </p>
      )}
      {lines.length === 0 ? (
        <div className="py-6 text-center">
          <span className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-full bg-brand-soft text-brand-deep">
            <ShoppingBasket className="h-7 w-7" aria-hidden />
          </span>
          <p className="text-base font-bold text-ink">Your order is empty.</p>
          <p className="mt-1 text-sm text-muted">Tap Add on any food you like.</p>
          <a
            href="#menu"
            className="mt-4 inline-flex min-h-touchlg items-center justify-center rounded-full bg-brand px-6 text-base font-extrabold text-white transition hover:bg-brand-deep active:scale-95"
          >
            See menu
          </a>
        </div>
      ) : (
        <>
          <CartLinesList
            lines={lines}
            unavailableKeys={unavailableKeys}
            unavailableReasons={unavailableReasons}
            onSetQty={onSetQty}
            onRemove={onRemove}
            onEdit={onEdit}
          />
          <dl className="mt-2 space-y-1.5 border-t border-line pt-3 text-base">
            <div className="flex justify-between">
              <dt className="text-muted">Food total</dt>
              <dd className="font-semibold text-ink">{money(subtotal, currency)}</dd>
            </div>
            {choice === "delivery" ? (
              <div className="flex justify-between">
                <dt className="text-muted">Delivery fee</dt>
                <dd className="font-semibold text-ink">
                  {/* Unknown (null) fee is never "Free" — say where the
                      customer will see it instead of inventing zero. */}
                  {deliveryFee == null
                    ? "Delivery fee shown at checkout"
                    : fee === 0
                      ? "Free"
                      : money(fee, currency)}
                </dd>
              </div>
            ) : null}
            {serviceChargeRatePercent > 0 ? (
              <div className="flex justify-between">
                <dt className="text-muted">Service charge ({serviceChargeRatePercent}%)</dt>
                <dd className="font-semibold text-ink">{money(estimate.serviceCharge, currency)}</dd>
              </div>
            ) : null}
            {taxRatePercent > 0 ? (
              <div className="flex justify-between">
                <dt className="text-muted">Tax ({taxRatePercent}%)</dt>
                <dd className="font-semibold text-ink">{money(estimate.tax, currency)}</dd>
              </div>
            ) : null}
            <div className="flex items-baseline justify-between border-t-2 border-dashed border-line pt-3">
              <dt className="text-lg font-extrabold text-ink">Total (estimate)</dt>
              <dd className="text-2xl font-extrabold tracking-tight text-brand-deep">
                {money(estimate.total, currency)}
              </dd>
            </div>
          </dl>
          <p className="mt-2 text-sm text-muted">
            This is an estimate — the shop checks the prices and confirms your
            final total.
          </p>
          {choice === "delivery" ? (
            <p className="mt-2 flex items-center gap-2 text-base font-semibold text-ink">
              <Banknote className="h-5 w-5 shrink-0 text-brand-deep" aria-hidden />
              Cash on delivery — pay the rider when your order arrives.
            </p>
          ) : null}
          {checkoutBlockedReason ? (
            <p role="alert" className="mt-3 text-sm font-medium text-danger">
              {checkoutBlockedReason}
            </p>
          ) : null}
          <Button
            size="lg"
            className="mt-4 min-h-[56px] w-full rounded-full text-lg font-extrabold shadow-bar"
            onClick={onCheckout}
            disabled={!!checkoutBlockedReason}
          >
            Continue to checkout <ArrowRight className="h-5 w-5" aria-hidden />
          </Button>
        </>
      )}
    </section>
  );
}
