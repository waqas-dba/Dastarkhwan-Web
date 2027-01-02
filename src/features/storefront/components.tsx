import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  CircleSlash,
  Minus,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { fitDealItems } from "./dealFit";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { money } from "@/lib/format";
import { useTimers } from "@/lib/useTimers";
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
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";

/** Moderate group spacing (owner M, 2026-12-31): before group
 *  34 phone / 36 tablet / 40 desktop (first 16 / 20 desktop),
 *  title->foods 11 / 12, card gap 12 / 13 / 14, title 19 / 20
 *  desktop, as written, 600, saffron marker, quiet count. One
 *  shared header for storefront menu + table-QR menu. */
export const MENU_GROUP_SECTION_CLASS = "mt-[34px] first:mt-4 sm:mt-9 lg:mt-10 lg:first:mt-5";
export const MENU_GROUP_GRID_GAP_CLASS = "gap-3 sm:gap-[13px] lg:gap-3.5";
export function MenuGroupHeader({ name, count, headingLevel = 3 }: { name: string; count: number; headingLevel?: 2 | 3 }) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <div className="mb-[11px] flex items-center gap-2.5 sm:mb-3">
      <span aria-hidden className="h-[17px] w-1 shrink-0 rounded-control bg-accent" />
      <Heading className="sf-section-title min-w-0 break-words text-[19px] font-semibold leading-tight text-brand-deep lg:text-[20px]">
        {name}
      </Heading>
      <span className="shrink-0 text-xs text-muted">
        {count} {count === 1 ? "item" : "items"}
      </span>
    </div>
  );
}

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
      className="inline-flex items-stretch overflow-hidden rounded-control border border-brand bg-brand text-on-brand"
      aria-label={label}
    >
      <button
        type="button"
        onClick={() => onChange(quantity - 1)}
        aria-label={`Less ${label}`}
        className="flex h-11 w-11 items-center justify-center bg-white/15 transition hover:bg-white/25 active:scale-95"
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
        className="flex h-11 w-11 items-center justify-center bg-white/15 transition hover:bg-white/25 active:scale-95 disabled:opacity-40"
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
// Q-15c (L10-07): memoized menu rows — search keystrokes and cart
// updates do not re-render every card's price/deal/chips.
export const ItemPriceLabel = memo(function ItemPriceLabel({ item }: { item: PublicMenuItem }) {
  const original = publicItemOriginalDisplayPrice(item);
  const now = publicItemDisplayPrice(item);
  if (original == null) return <>{money(now, item.currency)}</>;
  // Q-12d (L9-05): strikethrough alone is visual-only — name was/now.
  return (
    <>
      <span className="sr-only">
        Was {money(original, item.currency)}, now {money(now, item.currency)}
      </span>
      <span aria-hidden>
        <span className="me-1.5 align-middle text-[0.72em] font-semibold text-muted line-through">
          {money(original, item.currency)}
        </span>
        {money(now, item.currency)}
      </span>
    </>
  );
});

/** Was/now for sheet prices (Q-12d), same pattern as the card. */
function WasNow({ original, now, currency }: { original: number; now: number; currency?: string | null }) {
  return (
    <>
      <span className="sr-only">Was {money(original, currency)}, now {money(now, currency)}</span>
      <span aria-hidden>
        <span className="me-1.5 text-sm font-semibold text-muted line-through">{money(original, currency)}</span>
        {money(now, currency)}
      </span>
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
export const DealInfo = memo(function DealInfo({
  item,
  onViewDeal,
}: {
  item: Pick<PublicMenuItem, "isDeal" | "components" | "savingsAmount" | "currency" | "price" | "displayPrice" | "variants" | "modifierGroups" | "name">;
  /** Opens the full deal popup. Absent = plain text (cart/receipt). */
  onViewDeal?: () => void;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [width, setWidth] = useState(320);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth || 320);
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  if (!item.isDeal) return null;
  const fit = fitDealItems(item.components, width);
  const savings = item.savingsAmount != null && item.savingsAmount > 0 ? item.savingsAmount : null;
  if (fit.shown.length === 0 && savings == null) return null;
  // Genuine separate total: deal price + the backend's real saving.
  const separateTotal =
    savings != null ? publicItemDisplayPrice(item as PublicMenuItem) + savings : null;
  const requiredChoices =
    (item.modifierGroups ?? []).filter((g) => g.isRequired || g.minSelections > 0).length +
    ((item.variants?.length ?? 0) > 1 ? 1 : 0);
  const hasAddons = (item.modifierGroups ?? []).some(
    (g) => !g.isRequired && g.minSelections === 0,
  );
  return (
    <span ref={ref} className="mt-1 block">
      <span className="block text-xs font-semibold uppercase tracking-[0.14em] text-brand-deep">
        ◆ Deal
      </span>
      {fit.shown.length > 0 ? (
        <span className="mt-0.5 line-clamp-2 min-h-[2.5em] break-words text-xs font-semibold leading-snug text-brand-deep">
          {fit.shown.join(" · ")}
          {fit.truncated ? (
            <>
              {" … "}
              {onViewDeal ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onViewDeal();
                  }}
                  aria-label={`View deal — ${item.name}, all ${fit.totalItems} items`}
                  className="font-extrabold text-brand-deep underline underline-offset-2"
                >
                  View deal ›
                </button>
              ) : (
                <span className="font-extrabold">View deal ›</span>
              )}
            </>
          ) : null}
        </span>
      ) : null}
      <span className="mt-1 flex flex-wrap items-center gap-1.5">
        {fit.totalItems > 0 ? (
          <span className="rounded-badge bg-brand-soft px-2 py-0.5 text-xs font-bold text-brand-deep">
            {fit.totalItems} {fit.totalItems === 1 ? "item" : "items"}
          </span>
        ) : null}
        {requiredChoices > 0 ? (
          <span className="rounded-badge bg-brand-soft px-2 py-0.5 text-xs font-bold text-brand-deep">
            {requiredChoices} {requiredChoices === 1 ? "choice" : "choices"} to make
          </span>
        ) : fit.totalItems > 0 && !hasAddons ? (
          <span className="rounded-badge bg-brand-soft px-2 py-0.5 text-xs font-bold text-brand-deep">
            No choices
          </span>
        ) : null}
        {hasAddons ? (
          <span className="rounded-badge bg-brand-soft px-2 py-0.5 text-xs font-bold text-brand-deep">
            Add-ons available
          </span>
        ) : null}
        {separateTotal != null ? (
          <span className="text-sm font-semibold text-muted line-through">
            <span className="sr-only">If bought separately </span>
            {money(separateTotal, item.currency)}
          </span>
        ) : null}
        {savings != null ? (
          <span className="inline-block rounded-badge bg-brand px-2 py-0.5 text-xs font-semibold text-on-brand">
            Save {money(savings, item.currency)}
          </span>
        ) : null}
      </span>
    </span>
  );
});

export const ItemCard = memo(function ItemCard({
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
      "sf-item-card flex items-center justify-between gap-2 rounded-card border border-line bg-surface p-2 shadow-sm transition hover:shadow-card",
      item.isDeal && "sf-deal-card",
      // Q-12c (L9-04): no whole-card opacity — name/Finished/reason stay AA; only the photo greys.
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
            <span className="mt-1.5 flex flex-wrap gap-1 text-xs font-bold text-brand-deep">
              {item.variants.length > 0 ? (
                <span className="rounded-badge bg-brand-soft px-2 py-0.5">
                  {item.variants.length} sizes
                </span>
              ) : null}
              {item.modifierGroups.length > 0 ? (
                <span className="rounded-badge bg-brand-soft px-2 py-0.5">
                  Extras
                </span>
              ) : null}
            </span>
          ) : null}
          {disabledReason && !soldOut ? (
            <span className="mt-1 block text-xs text-muted">{disabledReason}</span>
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
            aria-label={`Finished — ${item.name} is finished`}
            className="flex min-h-touch shrink-0 cursor-not-allowed items-center gap-1 rounded-control bg-muted/20 px-3 text-xs font-bold text-muted"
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
            aria-label={needsChoices ? `Choose — options for ${item.name}` : `Add — ${item.name}`}
            className="flex min-h-touch shrink-0 items-center gap-1 rounded-control bg-brand px-4 text-sm font-extrabold text-on-brand shadow-card transition hover:bg-brand-deep active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-5 w-5" aria-hidden /> {needsChoices ? "Choose" : "Add"}
          </button>
        )}
      </div>
      {item.imageUrl ? (
        <img
          src={resolveMediaUrl(item.imageUrl) ?? undefined}
          srcSet={mediaSrcSet(item.imageUrl)}
          sizes="64px"
          alt=""
          width={64}
          height={64}
          loading="lazy"
          decoding="async"
          onError={(e) => { e.currentTarget.style.display = "none"; }}
          className={cn("h-16 w-16 shrink-0 rounded-control object-cover", soldOut && "grayscale")}
         referrerPolicy="no-referrer"/>
      ) : null}
    </article>
  );
});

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
  // v7 compact choose popup: maximum items visible, minimum
  // scrolling — 2-column options, completed sections auto-collapse
  // to a summary line (tap head to reopen), search when many
  // choices, required first / optional last, sticky footer with
  // progress + live total.
  const [query, setQuery] = useState("");
  const [includedQuery, setIncludedQuery] = useState("");
  const [includedOpen, setIncludedOpen] = useState<boolean | null>(null);
  const [override, setOverride] = useState<Record<string, "open" | "closed">>({});
  const [variantTouched, setVariantTouched] = useState(false);
  const groupRefs = useRef<(HTMLFieldSetElement | null)[]>([]);
  const headRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  // Auto-collapse must not drop keyboard focus to <body>: move it to
  // the section head that replaces the options.
  const focusHead = (key: string) =>
    window.setTimeout(() => headRefs.current[key]?.focus({ preventScroll: true }), 0);

  useEffect(() => {
    if (open && item) {
      setSel(initialLine ? selectionFromLine(item, initialLine) : initialSelection(item));
      setShowError(false);
      setQuery("");
      setIncludedQuery("");
      setIncludedOpen(null);
      setOverride(
        initialLine
          ? {
              size: "open",
              ...Object.fromEntries(
                item.modifierGroups.map((_, gi) => [`g${gi}`, "open" as const]),
              ),
            }
          : {},
      );
      setVariantTouched(!!initialLine);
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

  const invalidGroups = item.modifierGroups
    .map((g, gi) => {
      const count = sel.groups[gi]?.length ?? 0;
      const min = Math.max(g.isRequired ? 1 : 0, g.minSelections);
      return count < min ? gi : -1;
    })
    .filter((gi) => gi >= 0);
  const invalidGroup = invalidGroups[0] ?? -1;
  const requiredGroups = item.modifierGroups.filter(
    (g) => g.isRequired || g.minSelections > 0,
  );
  const requiredDone = requiredGroups.length - invalidGroups.length;

  const groupOrder = item.modifierGroups
    .map((g, gi) => ({ g, gi }))
    .sort((a, b) => {
      const req = (x: typeof a) => (x.g.isRequired || x.g.minSelections > 0 ? 0 : 1);
      return req(a) - req(b) || a.gi - b.gi;
    });

  const totalOptions =
    item.variants.length +
    item.modifierGroups.reduce((s, g) => s + g.modifiers.length, 0);
  const showSearch = totalOptions > 8;
  const q = query.trim().toLowerCase();
  const matches = (name: string) => !q || name.toLowerCase().includes(q);

  const toggleModifier = (gi: number, code: string, max: number, min: number) => {
    const currentCount = sel?.groups[gi]?.length ?? 0;
    const adding = !(sel?.groups[gi] ?? []).includes(code);
    if (min > 0 && adding && currentCount + 1 >= min && !override[`g${gi}`] && !q) {
      focusHead(`g${gi}`);
    }
    setSel((prev) => {
      if (!prev) return prev;
      const current = prev.groups[gi] ?? [];
      let next: string[];
      if (max === 1) {
        next = min === 0 && current.includes(code) ? [] : [code];
      } else if (current.includes(code)) {
        next = current.filter((c) => c !== code);
      } else {
        if (current.length >= max) return prev;
        next = [...current, code];
      }
      return { ...prev, groups: { ...prev.groups, [gi]: next } };
    });
  };

  const soldOut = itemSoldOut(item);
  const effectiveDisabledReason = soldOut
    ? "Finished — this dish is finished for today. Please pick another dish."
    : disabledReason;

  const sectionOpen = (key: string, complete: boolean) => {
    if (q) return true; // searching reopens everything with matches
    const o = override[key];
    if (o) return o === "open";
    return !complete;
  };
  const toggleSection = (key: string, complete: boolean) =>
    setOverride((prev) => ({
      ...prev,
      [key]: sectionOpen(key, complete) ? "closed" : "open",
    }));

  const handleAdd = () => {
    if (invalidGroup >= 0) {
      setShowError(true);
      setQuery("");
      setOverride((prev) => ({ ...prev, [`g${invalidGroup}`]: "open" }));
      const fieldset = groupRefs.current[invalidGroup];
      fieldset?.scrollIntoView?.({
        behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "center",
      });
      window.setTimeout(() => {
        groupRefs.current[invalidGroup]
          ?.querySelector<HTMLInputElement>("input")
          ?.focus({ preventScroll: true });
      }, 60);
      return;
    }
    onAdd(draft);
    onClose();
  };

  const components = item.components ?? [];
  const totalComponentItems = components.reduce(
    (s, c) => s + Math.max(1, c.quantity || 1),
    0,
  );
  const includedShown = includedOpen ?? totalComponentItems <= 8;
  const includedList = includedQuery.trim()
    ? components.filter((c) =>
        c.name.toLowerCase().includes(includedQuery.trim().toLowerCase()),
      )
    : components;

  const sectionHead = (
    key: string,
    number: number,
    title: string,
    status: string,
    complete: boolean,
    summary?: string,
  ) => {
    const isOpen = sectionOpen(key, complete);
    return (
      <button
        type="button"
        ref={(el) => {
          headRefs.current[key] = el;
        }}
        aria-expanded={isOpen}
        onClick={() => toggleSection(key, complete)}
        className="flex min-h-[44px] w-full items-center gap-2 text-start"
      >
        <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand text-xs font-extrabold text-on-brand">
          {complete ? <Check className="h-3.5 w-3.5" /> : number}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold text-ink">{title}</span>
          {!isOpen && summary ? (
            <span className="block truncate text-xs font-semibold text-muted">{summary}</span>
          ) : null}
        </span>
        <span className={cn(
          "shrink-0 rounded-badge px-2 py-0.5 text-xs font-extrabold",
          complete ? "bg-brand text-on-brand" : "bg-brand-soft text-brand-deep",
        )}>
          {status}
        </span>
        <ChevronDown aria-hidden className={cn("h-4 w-4 shrink-0 text-muted transition-transform duration-150", isOpen && "rotate-180")} />
      </button>
    );
  };

  let sectionNumber = 0;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={item.name}
      size="xl"
      mobileSheet
      compact
      initialFocusContainer={item.variants.length === 0 && item.modifierGroups.length === 0}
    >
      <div className="space-y-2">
        {item.imageUrl && totalOptions <= 8 ? (
          <img
            src={resolveMediaUrl(item.imageUrl) ?? undefined}
            srcSet={mediaSrcSet(item.imageUrl)}
            sizes="(min-width: 640px) 640px, 100vw"
            alt=""
            width={640}
            height={360}
            loading="lazy"
            decoding="async"
            onError={(e) => { e.currentTarget.style.display = "none"; }}
            className="aspect-[21/9] max-h-36 w-full rounded-control object-cover"
           referrerPolicy="no-referrer"/>
        ) : null}
        {item.description ? <p className="whitespace-pre-line break-words text-sm text-muted">{item.description}</p> : null}

        {showSearch ? (
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              type="search"
              autoComplete="off"
              enterKeyHint="search"
              placeholder="Find a choice…"
              aria-label="Find a choice"
              className="min-h-[48px] w-full rounded-control border border-line bg-surface ps-10 pe-11 text-base text-ink"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery("")}
                className="absolute end-1 top-1/2 flex min-h-touch min-w-touch -translate-y-1/2 items-center justify-center rounded-control text-muted"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            ) : null}
          </div>
        ) : null}

        {item.isDeal && components.length > 0 ? (
          <div className="rounded-control border border-line bg-warm/60 px-2.5 py-1">
            <button
              type="button"
              aria-expanded={includedShown}
              onClick={() => setIncludedOpen(!includedShown)}
              className="flex min-h-[44px] w-full items-center gap-2 text-start"
            >
              <span className="min-w-0 flex-1 text-sm font-bold text-ink">
                In this deal
                <span className="ms-2 text-xs font-semibold text-muted">
                  {totalComponentItems} {totalComponentItems === 1 ? "item" : "items"}
                  {includedShown ? "" : " · tap to see"}
                </span>
              </span>
              {item.savingsAmount != null && item.savingsAmount > 0 ? (
                <span className="shrink-0 rounded-badge bg-brand px-2 py-0.5 text-xs font-extrabold text-on-brand">
                  Save {money(item.savingsAmount, item.currency)}
                </span>
              ) : null}
              <ChevronDown aria-hidden className={cn("h-4 w-4 shrink-0 text-muted transition-transform duration-150", includedShown && "rotate-180")} />
            </button>
            {includedShown ? (
              <>
                {totalComponentItems > 8 ? (
                  <div className="relative mb-2">
                    <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
                    <input
                      value={includedQuery}
                      onChange={(e) => setIncludedQuery(e.target.value)}
                      type="search"
                      autoComplete="off"
                      placeholder="Find an item in this deal…"
                      aria-label="Find an item in this deal"
                      className="min-h-[44px] w-full rounded-control border border-line bg-surface ps-10 pe-3 text-base text-ink"
                    />
                  </div>
                ) : null}
                {includedList.length === 0 ? (
                  <p className="pb-2 text-sm text-muted">No item found in this deal.</p>
                ) : (
                  <ul className="grid grid-cols-1 gap-x-4 pb-2 sm:grid-cols-2">
                    {includedList.map((c: PublicDealComponent, i: number) => (
                      <li key={`${c.name}-${i}`} className="flex items-center justify-between gap-2 py-1 text-sm text-ink">
                        <span className="min-w-0 truncate">{c.name}</span>
                        <span className="shrink-0 rounded-badge bg-brand-soft px-2 py-0.5 text-xs font-extrabold text-brand-deep">
                          ×{Math.max(1, c.quantity || 1)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : null}
          </div>
        ) : null}

        {item.variants.length === 0 &&
        item.discountEnabled &&
        item.originalPrice != null &&
        item.price != null &&
        item.originalPrice > item.price ? (
          <p className="text-base font-bold text-brand-deep">
            <WasNow original={item.originalPrice} now={item.price} currency={item.currency} />
          </p>
        ) : null}

        {item.variants.length > 0 && item.variants.some((v) => matches(v.name)) ? (
          <fieldset>
            <legend className="sr-only">Choose size — must pick one</legend>
            {sectionHead(
              "size",
              ++sectionNumber,
              "Choose size",
              variantTouched ? "Done ✓" : "Must pick",
              variantTouched,
              item.variants.find((v) => v.orderCode === sel.variantOrderCode)?.name,
            )}
            {sectionOpen("size", variantTouched) ? (
              <div className="grid grid-cols-2 gap-2 pb-1">
                {item.variants.filter((v) => matches(v.name)).map((v) => (
                  <label
                    key={v.orderCode}
                    className={cn(
                      "flex min-h-[52px] cursor-pointer items-center justify-between gap-2 rounded-control border px-2.5 py-1.5 transition-colors duration-150",
                      sel.variantOrderCode === v.orderCode
                        ? "border-brand bg-brand-soft"
                        : "border-strong bg-surface",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <input
                        type="radio"
                        name="variant"
                        className="h-5 w-5 shrink-0 accent-brand"
                        checked={sel.variantOrderCode === v.orderCode}
                        onChange={() => {
                          setSel({ ...sel, variantOrderCode: v.orderCode });
                          setVariantTouched(true);
                          if (!override["size"] && !q) focusHead("size");
                        }}
                      />
                      <span className="min-w-0 truncate text-[13px] text-ink sm:text-sm">{v.name}</span>
                    </span>
                    <span className="shrink-0 text-end text-sm font-semibold text-ink">
                      {item.discountEnabled && v.originalPrice != null && v.originalPrice > v.price ? (
                        <WasNow original={v.originalPrice} now={v.price} currency={item.currency} />
                      ) : (
                        money(v.price, item.currency)
                      )}
                    </span>
                  </label>
                ))}
              </div>
            ) : null}
            {mandatoryModifierMinimum(item.modifierGroups) !== 0 ? (
              <p className="text-xs font-semibold text-muted">+ required choices below</p>
            ) : null}
          </fieldset>
        ) : null}

        {groupOrder.map(({ g, gi }) => {
          const single = g.maxSelections === 1;
          const selected = sel.groups[gi] ?? [];
          const min = Math.max(g.isRequired ? 1 : 0, g.minSelections);
          const groupInvalid = showError && invalidGroups.includes(gi);
          const complete = min > 0 && selected.length >= min;
          const visibleMods = g.modifiers.filter((m) => matches(m.name));
          if (q && visibleMods.length === 0 && !matches(g.name)) return null;
          const status =
            min > 0
              ? complete
                ? "Done ✓"
                : `${selected.length} of ${min} picked`
              : selected.length > 0
                ? `${selected.length} picked`
                : "Optional";
          const summary = selected
            .map((code) => g.modifiers.find((m) => m.orderCode === code)?.name)
            .filter(Boolean)
            .join(" · ");
          return (
            <fieldset
              key={`${g.name}-${gi}`}
              ref={(el) => {
                groupRefs.current[gi] = el;
              }}
              aria-invalid={groupInvalid || undefined}
              aria-describedby={groupInvalid ? "item-sheet-required-error" : undefined}
              className={groupInvalid ? "rounded-control ring-2 ring-danger/60 ring-offset-2" : undefined}
            >
              <legend className="sr-only">{g.name}</legend>
              {sectionHead(`g${gi}`, ++sectionNumber, g.name, status, complete, summary || undefined)}
              {sectionOpen(`g${gi}`, complete) ? (
                <>
                  <p className="mb-1.5 text-xs text-muted">
                    {min > 0 ? <span className="me-2 rounded-badge bg-brand-soft px-2 py-0.5 text-xs font-extrabold text-brand-deep">Must pick</span> : null}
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
                  <div className="grid grid-cols-2 gap-2 pb-1">
                    {visibleMods.map((m) => {
                      const checked = selected.includes(m.orderCode);
                      const atMax = !single && !checked && selected.length >= g.maxSelections;
                      return (
                        <label
                          key={m.orderCode}
                          className={cn(
                            "flex min-h-[52px] items-center justify-between gap-2 rounded-control border px-2.5 py-1.5 transition-colors duration-150",
                            checked ? "border-brand bg-brand-soft" : "border-strong bg-surface",
                            atMax ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <input
                              type={single ? "radio" : "checkbox"}
                              name={`modgroup-${gi}`}
                              className="h-5 w-5 shrink-0 accent-brand"
                              aria-invalid={groupInvalid || undefined}
                              checked={checked}
                              disabled={atMax}
                              onChange={() => toggleModifier(gi, m.orderCode, g.maxSelections, min)}
                              onClick={() => {
                                if (single && checked && min === 0)
                                  toggleModifier(gi, m.orderCode, g.maxSelections, min);
                              }}
                            />
                            <span className="min-w-0 truncate text-[13px] text-ink sm:text-sm">{m.name}</span>
                          </span>
                          <span className="shrink-0 text-sm font-semibold text-ink">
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
                </>
              ) : null}
            </fieldset>
          );
        })}

        {q && totalOptions > 0 &&
        !item.variants.some((v) => matches(v.name)) &&
        !item.modifierGroups.some((g) => g.modifiers.some((m) => matches(m.name))) ? (
          <p className="py-2 text-center text-sm text-muted">No choice found. Try another word.</p>
        ) : null}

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

        {showError && invalidGroups.length > 0 ? (
          <p id="item-sheet-required-error" role="alert" className="text-sm font-medium text-danger">
            Still to choose: {invalidGroups.map((gi) => item.modifierGroups[gi]?.name ?? "").join(", ")}
          </p>
        ) : null}

        <div className="sticky bottom-0 -mx-3 space-y-2 border-t border-line bg-surface px-3 pb-[max(0.25rem,env(safe-area-inset-bottom))] pt-2 sm:-mx-4 sm:px-4">
          {requiredGroups.length > 0 ? (
            <div>
              <p role="status" className="text-xs font-bold text-muted">
                {invalidGroups.length === 0
                  ? "All choices done ✓"
                  : `${requiredDone} of ${requiredGroups.length} choices done`}
              </p>
              <div aria-hidden className="mt-1 h-1.5 overflow-hidden rounded-full bg-brand-soft">
                <div
                  className="h-full bg-brand transition-all duration-200"
                  style={{ width: `${Math.round((requiredDone / requiredGroups.length) * 100)}%` }}
                />
              </div>
            </div>
          ) : null}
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
          <Button size="lg" className="min-h-[52px] w-full rounded-control text-base font-extrabold" onClick={handleAdd} disabled={!!effectiveDisabledReason}>
            <Plus className="h-5 w-5" aria-hidden />{" "}
            {invalidGroups.length > 0
              ? `Choose ${invalidGroups.length} more · ${money(lineDisplayPrice(draft), draft.currency)}`
              : `${initialLine ? "Update order" : "Add"} · ${money(lineDisplayPrice(draft), draft.currency)}`}
          </Button>
        </div>
      </div>
    </Dialog>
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
  const [announcement, setAnnouncement] = useState("");
  const listRef = useRef<HTMLUListElement>(null);
  // Q-12e (L9-09): removing the focused line must not drop focus to
  // <body> — move to the next line's Remove, else the previous, else
  // the dialog itself; and say what happened (Q-13c).
  const schedule = useTimers();
  const removeWithFocus = (line: CartLine, index: number) => {
    onRemove(line.key);
    setAnnouncement(`${line.name} removed from your order.`);
    schedule(() => {
      const items = listRef.current?.querySelectorAll<HTMLElement>("[data-cart-line]");
      const target =
        items?.[Math.min(index, (items?.length ?? 1) - 1)]?.querySelector<HTMLElement>(
          "[data-remove-line]",
        ) ??
        listRef.current
          ?.closest('[role="dialog"]')
          ?.querySelector<HTMLElement>("[data-dialog-close]");
      target?.focus();
    }, 0);
  };
  const setQtyWithFocus = (line: CartLine, qty: number, index: number) => {
    if (qty <= 0) removeWithFocus(line, index);
    else onSetQty(line.key, qty);
  };
  return (
    <>
    <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
    <ul ref={listRef} className="divide-y divide-line">
      {lines.map((line, index) => {
        const unavailable = unavailableKeys?.has(line.key) ?? false;
        return (
          <li key={line.key} data-cart-line className="py-3">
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
                data-remove-line
                onClick={() => removeWithFocus(line, index)}
                aria-label={`Remove ${line.name}`}
                className="flex min-h-touch lg:min-h-10 min-w-touch lg:min-w-10 items-center justify-center rounded-control text-danger hover:bg-danger/10"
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
                  className="min-h-touch lg:min-h-10 px-2 text-sm font-bold text-brand-deep underline"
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
                  className="min-h-touch lg:min-h-10 cursor-not-allowed px-2 text-sm font-bold text-muted underline opacity-60"
                >
                  Change
                </button>
              ) : (
                <span />
              )}
              <QtyStepper
                quantity={line.quantity}
                onChange={(q) => setQtyWithFocus(line, q, index)}
                label={line.name}
              />
            </div>
          </li>
        );
      })}
    </ul>
    </>
  );
}

/** v6 plain checkout steps, shared by the cart drawer and checkout:
 *  1 Check food → 2 Your details → 3 Pay cash. Words only — the
 *  sections and flow underneath are unchanged. */
export function CheckoutSteps({ current = 1 }: { current?: 1 | 2 | 3 }) {
  const steps = ["Check food", "Your details", "Pay cash"] as const;
  return (
    <ol aria-label="Order steps" className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] sm:text-sm">
      {steps.map((label, i) => {
        const n = (i + 1) as 1 | 2 | 3;
        return (
          <li key={label} className="flex items-center gap-2">
            {i > 0 ? <span aria-hidden className="text-muted">→</span> : null}
            <span
              aria-current={n === current ? "step" : undefined}
              className={cn(
                "inline-flex min-h-6 items-center gap-1.5 rounded-badge px-2 py-0.5",
                n === current
                  ? "bg-brand font-semibold text-on-brand"
                  : "bg-brand-soft font-semibold text-brand-deep",
              )}
            >
              {n} {label}
            </span>
          </li>
        );
      })}
    </ol>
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
  identityLabel,
  identityDetail,
  note,
  footer,
  showSteps = false,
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
  /** Where this order goes, shown at the top of the cart — the table
   *  flow passes "Dine-in · Table 4" so the guest always sees which
   *  table the food is for before sending. */
  identityLabel?: string;
  identityDetail?: string | null;
  /** Plain in-drawer note (E-14: why a line cannot be changed). */
  note?: string | null;
  /** Extra block directly above the send action (table flow:
   *  Ordering Terms consent). Absent = drawer unchanged. */
  footer?: ReactNode;
  /** v6 steps line (shop cart only; the table cart pays the waiter). */
  showSteps?: boolean;
}) {
  const total = lines.reduce((sum, l) => sum + lineDisplayPrice(l), 0);
  const currency = lines.find((l) => l.currency)?.currency ?? null;
  return (
    <Dialog open={open} onClose={onClose} title="Your order" wide compact mobileSheet initialFocusContainer>
      {showSteps ? (
        <div className="mb-3">
          <CheckoutSteps current={1} />
        </div>
      ) : null}
      {identityLabel ? (
        <p className="mb-3 rounded-control bg-brand-soft px-3 py-2.5 text-base font-extrabold text-brand-deep">
          {identityLabel}
          {identityDetail ? (
            <span className="block text-sm font-semibold">{identityDetail}</span>
          ) : null}
        </p>
      ) : null}
      {note ? (
        <p role="alert" className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-semibold text-ink">
          {note}
        </p>
      ) : null}
      {lines.length === 0 ? (
        <div className="py-4">
          <p className="mb-3 text-base text-muted">Your order is empty. Tap Add on any food you like.</p>
          <Button size="lg" className="min-h-touch w-full rounded-control text-base font-extrabold" onClick={onClose}>
            See the menu
          </Button>
        </div>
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
            {/* E-13: lines only — never a grand total the checkout
                will contradict with tax/service/delivery. */}
            <span className="text-base font-bold text-ink">Food total</span>
            <span className="text-2xl font-extrabold tracking-tight text-brand-deep" aria-live="polite">
              {money(total, currency)}
            </span>
          </div>
          <p className="text-sm text-muted">
            {totalNote ??
              "Tax, service charge and the delivery fee (for delivery) are added at checkout, where you see the full total before you place the order. The shop checks the prices and confirms your final total."}
          </p>
          {footer}
          {checkoutBlockedReason ? (
            <p role="alert" className="text-sm font-medium text-danger">
              {checkoutBlockedReason}
            </p>
          ) : null}
          <Button
            size="lg"
            className="min-h-touch w-full rounded-control text-base font-extrabold"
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


