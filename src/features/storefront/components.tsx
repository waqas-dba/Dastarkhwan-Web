import { useEffect, useMemo, useState } from "react";
import {
  Bike,
  Check,
  ChevronDown,
  MessageCircle,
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
import { pkr } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  buildCartLine,
  lineDisplayPrice,
  lineUnitDisplayPrice,
  type CartLine,
  type CartModifierSelection,
} from "./cart";
import { choiceLabel, type OrderChoice, type OrderOption } from "./orderType";
import type { PublicMenuItem } from "./types";

export function QtyStepper({
  quantity,
  onChange,
  label,
}: {
  quantity: number;
  onChange: (qty: number) => void;
  label: string;
}) {
  return (
    <div className="inline-flex items-center gap-1" aria-label={label}>
      <button
        type="button"
        onClick={() => onChange(quantity - 1)}
        aria-label="Less"
        className="flex min-h-touch min-w-touch items-center justify-center rounded-lg border border-strong bg-surface text-ink"
      >
        <Minus className="h-5 w-5" aria-hidden />
      </button>
      <span className="min-w-8 text-center text-base font-semibold text-ink" aria-live="polite">
        {quantity}
      </span>
      <button
        type="button"
        onClick={() => onChange(quantity + 1)}
        aria-label="More"
        className="flex min-h-touch min-w-touch items-center justify-center rounded-lg border border-strong bg-surface text-ink"
      >
        <Plus className="h-5 w-5" aria-hidden />
      </button>
    </div>
  );
}

function fromPrice(item: PublicMenuItem): number {
  // Backend rule: a food WITH sizes requires one, and the size price
  // replaces the usual/menu price entirely. The "from" price is therefore
  // the cheapest size — never the (unpayable) base price.
  if (item.variants.length === 0) return item.price;
  return Math.min(...item.variants.map((v) => v.price));
}

/** A plain item needs no choices: no sizes and no extras at all. It adds
 *  in one tap; anything with sizes or extras (even optional ones — the
 *  customer must be able to reach them) opens the sheet. */
export function itemNeedsChoices(item: PublicMenuItem): boolean {
  return item.variants.length > 0 || item.modifierGroups.length > 0;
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
  const soldOut = item.isAvailable === false;
  const needsChoices = itemNeedsChoices(item);
  const addDisabled = soldOut || !!disabledReason;
  return (
    <article
      className={cn(
        "flex gap-3 rounded-2xl border border-line bg-surface p-3 shadow-sm transition-shadow hover:shadow-md sm:p-4",
        soldOut && "opacity-60",
      )}
    >
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={() => onSelect(item)}
          disabled={addDisabled}
          className="block w-full text-start disabled:cursor-not-allowed"
        >
          <span className="block text-base font-semibold text-ink">{item.name}</span>
          {item.description ? (
            <span className="mt-0.5 line-clamp-2 block text-sm text-muted">
              {item.description}
            </span>
          ) : null}
        </button>
        <p className="mt-2 text-lg font-extrabold tracking-tight text-brand-deep">
          {item.variants.length > 0 ? "From " : ""}
          {pkr(fromPrice(item))}
        </p>
        {needsChoices && !soldOut ? (
          <p className="mt-1 flex flex-wrap gap-1.5 text-xs font-semibold text-muted">
            {item.variants.length > 0 ? (
              <span className="rounded-full bg-brand-soft px-2 py-0.5 text-brand-deep">
                {item.variants.length} sizes
              </span>
            ) : null}
            {item.modifierGroups.length > 0 ? (
              <span className="rounded-full bg-brand-soft px-2 py-0.5 text-brand-deep">
                Extras you can add
              </span>
            ) : null}
          </p>
        ) : null}
        {soldOut ? (
          <p className="mt-1 inline-block rounded-full bg-line/70 px-2.5 py-1 text-xs font-semibold text-ink">
            Finished
          </p>
        ) : disabledReason ? (
          <p className="mt-1 text-sm font-medium text-muted">{disabledReason}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2">
        {item.imageUrl ? (
          <img
            src={item.imageUrl}
            alt=""
            width={88}
            height={88}
            loading="lazy"
            className="aspect-square h-24 w-24 rounded-xl object-cover"
          />
        ) : (
          <div
            aria-hidden
            className="flex aspect-square h-24 w-24 items-center justify-center rounded-xl bg-brand-soft text-4xl font-bold text-brand-deep"
          >
            {item.name.trim().charAt(0).toUpperCase() || "?"}
          </div>
        )}
        {soldOut ? null : plainQty > 0 && !needsChoices ? (
          <QtyStepper
            quantity={plainQty}
            onChange={(q) => onPlainQty?.(item, q)}
            label={item.name}
          />
        ) : (
          <Button
            onClick={() => (needsChoices || !onQuickAdd ? onSelect(item) : onQuickAdd(item))}
            disabled={addDisabled}
            className="min-w-24 px-4"
            aria-label={needsChoices ? `Choose options for ${item.name}` : `Add ${item.name}`}
          >
            <Plus className="h-5 w-5" aria-hidden /> {needsChoices ? "Choose" : "Add"}
          </Button>
        )}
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
  return {
    variantOrderCode: item.variants[0]?.orderCode ?? null,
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
}: {
  item: PublicMenuItem | null;
  open: boolean;
  onClose: () => void;
  onAdd: (line: CartLine) => void;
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
            className="aspect-video w-full rounded-lg object-cover"
          />
        ) : null}
        {item.description ? <p className="text-sm text-muted">{item.description}</p> : null}
        <p className="text-lg font-bold text-brand-deep">{pkr(draft.unitPrice)}</p>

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
                    "flex min-h-touch cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2",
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
                  <span className="font-semibold text-ink">{pkr(v.price)}</span>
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
                {single
                  ? min > 0
                    ? "Choose one — must pick one"
                    : "Choose one"
                  : min > 0
                    ? `Choose at least ${min} — must pick`
                    : "Choose any you like"}
                {g.maxSelections > 1 ? ` · up to ${g.maxSelections}` : ""}
              </p>
              <div className="space-y-2">
                {g.modifiers.map((m) => {
                  const checked = selected.includes(m.orderCode);
                  const atMax = !single && !checked && selected.length >= g.maxSelections;
                  return (
                    <label
                      key={m.orderCode}
                      className={cn(
                        "flex min-h-touch items-center justify-between gap-3 rounded-lg border px-3 py-2",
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
                        {m.priceDelta === 0 ? "Free" : `+ ${pkr(m.priceDelta)}`}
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
            <span className="text-lg font-bold text-ink">{pkr(lineDisplayPrice(draft))}</span>
          </div>
          <Button size="lg" className="w-full" onClick={handleAdd}>
            <Plus className="h-5 w-5" aria-hidden /> Add · {pkr(lineDisplayPrice(draft))}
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
  onView,
}: {
  count: number;
  total: number;
  onView: () => void;
}) {
  if (count === 0) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
      <button
        type="button"
        onClick={onView}
        className="mx-auto flex min-h-touchlg w-full max-w-3xl items-center justify-between gap-3 rounded-xl bg-brand px-4 py-3 text-white shadow-lg hover:bg-brand-deep"
      >
        <span className="flex items-center gap-2 text-base font-semibold">
          <ShoppingBasket className="h-5 w-5" aria-hidden />
          {count} {count === 1 ? "item" : "items"}
        </span>
        <span className="text-base font-bold">
          View order · {pkr(total)}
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
                  {pkr(lineUnitDisplayPrice(line))} × {line.quantity} ={" "}
                  {pkr(lineDisplayPrice(line))}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onRemove(line.key)}
                aria-label={`Remove ${line.name}`}
                className="flex min-h-touch min-w-touch items-center justify-center rounded-lg text-danger hover:bg-danger/10"
              >
                <Trash2 className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <div className="mt-2">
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
          <div className="flex items-center justify-between border-t border-line pt-3">
            <span className="text-base font-semibold text-ink">Total</span>
            <span className="text-lg font-bold text-ink">{pkr(total)}</span>
          </div>
          <p className="text-sm text-muted">
            {totalNote ?? "The shop checks the prices and confirms your final total."}
          </p>
          {checkoutBlockedReason ? (
            <p role="alert" className="text-sm font-medium text-danger">
              {checkoutBlockedReason}
            </p>
          ) : null}
          <Button
            size="lg"
            className="w-full"
            onClick={onCheckout}
            disabled={!!checkoutBlockedReason}
          >
            {checkoutLabel}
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

export function OrderTypeSheet({
  open,
  shopName,
  options,
  current,
  deliveryFee,
  dineInHint,
  whatsAppHref,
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
  whatsAppHref?: string | null;
  onChoose: (choice: OrderChoice) => void;
  onJustBrowse: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={shopName}>
      <div className="space-y-3">
        <p className="text-xl font-bold text-ink">How do you want your food?</p>
        {options.length === 0 ? (
          <p className="text-base text-muted">
            This shop does not take online orders for delivery or pickup. Please call the shop or
            message on WhatsApp.
          </p>
        ) : (
          options.map((opt) => {
            const meta = CHOICE_META[opt.choice];
            const Icon = opt.choice === "delivery" ? Bike : ShoppingBag;
            const selected = current === opt.choice;
            return (
              <button
                key={opt.choice}
                type="button"
                disabled={!opt.available}
                onClick={() => onChoose(opt.choice)}
                aria-pressed={selected}
                className={cn(
                  "flex w-full items-center gap-4 rounded-xl border-2 p-4 text-start",
                  selected ? "border-brand bg-brand-soft" : "border-strong bg-surface",
                  !opt.available && "cursor-not-allowed opacity-50",
                )}
              >
                <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-brand text-white">
                  <Icon className="h-7 w-7" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-lg font-bold text-ink">
                    {meta.title}
                    {selected ? <Check className="h-5 w-5 text-brand" aria-hidden /> : null}
                  </span>
                  <span className="block text-sm text-muted">
                    {opt.available ? meta.line : opt.reason}
                  </span>
                  {opt.available && opt.choice === "delivery" && deliveryFee != null ? (
                    <span className="block text-sm font-semibold text-brand-deep">
                      {deliveryFee === 0 ? "Free delivery" : `Delivery fee ${pkr(deliveryFee)}`}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          })
        )}
        {dineInHint ? (
          <p className="flex items-center gap-2 rounded-lg bg-warm px-3 py-2 text-sm text-ink">
            <QrCode className="h-5 w-5 shrink-0 text-brand" aria-hidden />
            Eating here? Scan the QR code on your table to order.
          </p>
        ) : null}
        {whatsAppHref ? (
          <a
            href={whatsAppHref}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-touch items-center justify-center gap-2 rounded-lg border border-strong bg-surface px-4 text-base font-semibold text-ink"
          >
            <MessageCircle className="h-5 w-5" aria-hidden /> Order on WhatsApp instead
          </a>
        ) : null}
        <button
          type="button"
          onClick={onJustBrowse}
          className="min-h-touch w-full text-center text-base font-semibold text-brand-deep underline"
        >
          Just see the menu
        </button>
      </div>
    </Dialog>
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
        "flex min-h-touch shrink-0 items-center gap-2 rounded-full px-4 text-sm font-bold",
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
