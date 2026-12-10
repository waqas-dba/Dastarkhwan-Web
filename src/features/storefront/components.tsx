import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Minus, Plus, ShoppingBasket, Trash2 } from "lucide-react";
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
  if (item.variants.length === 0) return item.price;
  return Math.min(item.price, ...item.variants.map((v) => v.price));
}

export function ItemCard({
  item,
  onSelect,
}: {
  item: PublicMenuItem;
  onSelect: (item: PublicMenuItem) => void;
}) {
  const { t } = useTranslation();
  const hasVariants = item.variants.length > 0;
  return (
    <article className="flex gap-3 rounded-xl border border-line bg-surface p-3">
      {item.imageUrl ? (
        <button
          type="button"
          onClick={() => onSelect(item)}
          className="shrink-0"
          aria-label={item.name}
        >
          <img
            src={item.imageUrl}
            alt=""
            width={96}
            height={96}
            loading="lazy"
            className="aspect-square h-24 w-24 rounded-lg object-cover"
          />
        </button>
      ) : null}
      <div className="min-w-0 flex-1">
        <button type="button" onClick={() => onSelect(item)} className="block w-full text-start">
          <span className="block text-base font-semibold text-ink">{item.name}</span>
          {item.nameUrdu ? (
            <span className="block font-urdu text-sm text-muted">
              <bdi>{item.nameUrdu}</bdi>
            </span>
          ) : null}
          {item.description ? (
            <span className="mt-0.5 line-clamp-2 block text-sm text-muted">{item.description}</span>
          ) : null}
        </button>
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-base font-bold text-brand-deep">
            {hasVariants ? `${t("storefront.from", "From")} ` : ""}
            {pkr(fromPrice(item))}
          </span>
          <Button size="default" onClick={() => onSelect(item)} className="px-4">
            <Plus className="h-5 w-5" aria-hidden /> {t("storefront.addToCart")}
          </Button>
        </div>
      </div>
    </article>
  );
}

interface SheetSelection {
  variantOrderCode: string | null;
  /** group index → selected modifier orderCodes */
  groups: Record<number, string[]>;
  quantity: number;
  notes: string;
}

function initialSelection(item: PublicMenuItem): SheetSelection {
  const groups: Record<number, string[]> = {};
  item.modifierGroups.forEach((g, gi) => {
    const min = Math.max(g.isRequired ? 1 : 0, g.minSelections);
    if (min > 0 && g.modifiers.length > 0) {
      groups[gi] = g.modifiers.slice(0, min).map((m) => m.orderCode);
    } else {
      groups[gi] = [];
    }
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
  const { t } = useTranslation();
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
    const variant =
      item.variants.find((v) => v.orderCode === sel.variantOrderCode) ?? null;
    const modifiers: CartModifierSelection[] = [];
    item.modifierGroups.forEach((g, gi) => {
      for (const code of sel.groups[gi] ?? []) {
        const mod = g.modifiers.find((m) => m.orderCode === code);
        if (mod) modifiers.push({ orderCode: mod.orderCode, name: mod.name, priceDelta: mod.priceDelta });
      }
    });
    return buildCartLine(item, {
      variant,
      modifiers,
      quantity: sel.quantity,
      notes: sel.notes,
    });
  }, [item, sel]);

  if (!item || !sel || !draft) return null;

  const invalidGroup = item.modifierGroups.findIndex((g, gi) => {
    const count = sel.groups[gi]?.length ?? 0;
    const min = Math.max(g.isRequired ? 1 : 0, g.minSelections);
    return count < min;
  });

  const toggleModifier = (gi: number, code: string, max: number) => {
    setSel((prev) => {
      if (!prev) return prev;
      const current = prev.groups[gi] ?? [];
      let next: string[];
      if (max === 1) {
        next = [code];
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
        {item.nameUrdu ? (
          <p className="font-urdu text-base text-muted">
            <bdi>{item.nameUrdu}</bdi>
          </p>
        ) : null}
        {item.description ? <p className="text-sm text-muted">{item.description}</p> : null}
        <p className="text-lg font-bold text-brand-deep">{pkr(draft.unitPrice)}</p>

        {item.variants.length > 0 ? (
          <fieldset>
            <legend className="mb-2 text-base font-semibold text-ink">
              {t("storefront.chooseSize", "Choose one")}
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
                      className="h-5 w-5 accent-[#145A46]"
                      checked={sel.variantOrderCode === v.orderCode}
                      onChange={() => setSel({ ...sel, variantOrderCode: v.orderCode })}
                    />
                    <span className="text-base text-ink">{v.name}</span>
                    {v.nameUrdu ? (
                      <span className="font-urdu text-sm text-muted">
                        <bdi>{v.nameUrdu}</bdi>
                      </span>
                    ) : null}
                  </span>
                  <span className="font-semibold text-ink">{pkr(v.price)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}

        {item.modifierGroups.map((g, gi) => {
          const single = g.maxSelections === 1;
          const selected = sel.groups[gi] ?? [];
          const min = Math.max(g.isRequired ? 1 : 0, g.minSelections);
          return (
            <fieldset key={`${g.name}-${gi}`}>
              <legend className="mb-1 text-base font-semibold text-ink">
                {g.name}
                {g.nameUrdu ? (
                  <span className="ms-2 font-urdu text-sm font-normal text-muted">
                    <bdi>{g.nameUrdu}</bdi>
                  </span>
                ) : null}
              </legend>
              <p className="mb-2 text-sm text-muted">
                {single
                  ? t("storefront.chooseOne", "Choose one")
                  : min > 0
                    ? t("storefront.chooseAtLeast", "Choose at least {{count}}", { count: min })
                    : t("storefront.chooseAny", "Choose any you like")}
                {g.maxSelections > 1
                  ? ` · ${t("storefront.upTo", "up to {{count}}", { count: g.maxSelections })}`
                  : ""}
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
                          className="h-5 w-5 accent-[#145A46]"
                          checked={checked}
                          disabled={atMax}
                          onChange={() => toggleModifier(gi, m.orderCode, g.maxSelections)}
                        />
                        <span className="text-base text-ink">{m.name}</span>
                        {m.nameUrdu ? (
                          <span className="font-urdu text-sm text-muted">
                            <bdi>{m.nameUrdu}</bdi>
                          </span>
                        ) : null}
                      </span>
                      <span className="font-semibold text-ink">
                        {m.priceDelta === 0 ? t("common.free") : `+ ${pkr(m.priceDelta)}`}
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
            {t("storefront.notes")}
          </label>
          <Textarea
            id="line-note"
            value={sel.notes}
            onChange={(e) => setSel({ ...sel, notes: e.target.value })}
            placeholder={t("storefront.noteExample", "For example: less spicy")}
          />
        </div>

        {showError && invalidGroup >= 0 ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {t("storefront.pickRequired", "Please choose from: {{name}}", {
              name: item.modifierGroups[invalidGroup]?.name ?? "",
            })}
          </p>
        ) : null}

        <div className="flex items-center justify-between gap-3">
          <QtyStepper
            quantity={sel.quantity}
            onChange={(q) => setSel({ ...sel, quantity: Math.max(1, q) })}
            label={item.name}
          />
          <span className="text-lg font-bold text-ink">{pkr(lineDisplayPrice(draft))}</span>
        </div>
        <Button size="lg" className="w-full" onClick={handleAdd}>
          <Plus className="h-5 w-5" aria-hidden /> {t("storefront.addToCart")} ·{" "}
          {pkr(lineDisplayPrice(draft))}
        </Button>
      </div>
    </Dialog>
  );
}

export function CartBar({
  count,
  total,
  onView,
}: {
  count: number;
  total: number;
  onView: () => void;
}) {
  const { t } = useTranslation();
  if (count === 0) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 px-4 py-3 shadow-[0_-2px_10px_rgba(0,0,0,0.08)] backdrop-blur">
      <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-base font-semibold text-ink">
          <ShoppingBasket className="h-5 w-5 text-brand" aria-hidden />
          {count} {count === 1 ? t("storefront.item", "item") : t("storefront.items", "items")}
          <span className="text-muted">·</span> {pkr(total)}
        </span>
        <Button size="lg" onClick={onView}>
          {t("storefront.viewOrder")}
        </Button>
      </div>
    </div>
  );
}

export function CartDrawer({
  open,
  onClose,
  lines,
  onSetQty,
  onRemove,
  onCheckout,
  checkoutLabel,
}: {
  open: boolean;
  onClose: () => void;
  lines: CartLine[];
  onSetQty: (key: string, qty: number) => void;
  onRemove: (key: string) => void;
  onCheckout: () => void;
  checkoutLabel: string;
}) {
  const { t } = useTranslation();
  const total = lines.reduce((sum, l) => sum + lineDisplayPrice(l), 0);
  return (
    <Dialog open={open} onClose={onClose} title={t("storefront.yourOrder")} wide>
      {lines.length === 0 ? (
        <p className="py-4 text-base text-muted">{t("storefront.emptyCart")}</p>
      ) : (
        <div className="space-y-4">
          <ul className="divide-y divide-line">
            {lines.map((line) => (
              <li key={line.key} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-base font-semibold text-ink">{line.name}</p>
                    {line.variantName ? (
                      <p className="text-sm text-muted">{line.variantName}</p>
                    ) : null}
                    {line.modifiers.length > 0 ? (
                      <p className="text-sm text-muted">
                        {line.modifiers.map((m) => m.name).join(", ")}
                      </p>
                    ) : null}
                    {line.notes ? <p className="text-sm text-muted">“{line.notes}”</p> : null}
                    <p className="mt-1 text-sm font-semibold text-brand-deep">
                      {pkr(lineUnitDisplayPrice(line))} × {line.quantity} ={" "}
                      {pkr(lineDisplayPrice(line))}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemove(line.key)}
                    aria-label={`${t("common.remove")} ${line.name}`}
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
            ))}
          </ul>
          <div className="flex items-center justify-between border-t border-line pt-3">
            <span className="text-base font-semibold text-ink">{t("storefront.total")}</span>
            <span className="text-lg font-bold text-ink">{pkr(total)}</span>
          </div>
          <p className="text-sm text-muted">
            {t(
              "storefront.shopConfirmsTotal",
              "The shop checks the prices and confirms your final total.",
            )}
          </p>
          <Button size="lg" className="w-full" onClick={onCheckout}>
            {checkoutLabel}
          </Button>
        </div>
      )}
    </Dialog>
  );
}
