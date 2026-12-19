import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, Field, problemMessage } from "@/components/shared";
import { pkr } from "@/lib/format";
import { catalogApi, mandatoryModifierMinimum, type MenuItemDto } from "@/features/catalog/api";
import type { ChannelFlags } from "./model";

/** One staff-entered order line, with the size/extras/note the backend line
 *  contract supports (variantId / modifierIds / notes). */
export interface StaffLine extends ChannelFlags {
  menuItemId: string;
  name: string;
  variantId: string | null;
  variantName: string | null;
  modifierIds: string[];
  modifierNames: string[];
  quantity: number;
  notes: string | null;
  /** Menu price for guidance only — the server prices the order, and a
   *  branch price may differ. */
  unitPrice: number | null;
}

export function staffLineKey(l: StaffLine): string {
  return [l.menuItemId, l.variantId ?? "", [...l.modifierIds].sort().join(","), l.notes ?? ""].join("|");
}

/**
 * Size / extras / quantity / note picker for staff order entry (counter,
 * phone, WhatsApp and table add-food). Variants and modifier groups come
 * from the catalog product detail read; the chosen ids are sent on the
 * order line exactly as the backend contract expects.
 */
export function StaffLineDialog({
  item,
  confirmLabel = "Add to order",
  onClose,
  onAdd,
}: {
  item: MenuItemDto;
  confirmLabel?: string;
  onClose: () => void;
  onAdd: (line: StaffLine) => void;
}) {
  // B7: items from the staff published menu carry their frozen variants/
  // groups — use those (what checkout charges), never draft detail.
  const hasStaffLegs = item.staffVariants !== undefined || item.staffModifierGroups !== undefined;
  const detail = useQuery({
    queryKey: ["catalog", "product", item.productId, "detail"],
    queryFn: () => catalogApi.getProductDetail(item.productId),
    enabled: !hasStaffLegs,
  });
  const variants = useMemo(
    () =>
      hasStaffLegs
        ? (item.staffVariants ?? []).map((v) => ({ id: v.variantId, name: v.name, price: v.price }))
        : (detail.data?.variants ?? [])
            .filter((v) => v.isActive)
            .sort((a, b) => a.displayOrder - b.displayOrder)
            .map((v) => ({ id: v.id, name: v.name, price: v.price })),
    [detail.data, hasStaffLegs, item.staffVariants],
  );
  const groups = useMemo(
    () =>
      hasStaffLegs
        ? (item.staffModifierGroups ?? [])
            .map((g) => ({
              id: g.groupId, name: g.name, isRequired: g.isRequired,
              minSelections: g.minSelections, maxSelections: g.maxSelections,
              modifiers: g.modifiers.map((m) => ({ id: m.modifierId, name: m.name, priceDelta: m.priceDelta })),
            }))
            .filter((g) => g.modifiers.length > 0)
        : (detail.data?.modifierGroups ?? [])
            .filter((g) => g.isActive)
            .sort((a, b) => a.displayOrder - b.displayOrder)
            .map((g) => ({
              id: g.id, name: g.name, isRequired: g.isRequired,
              minSelections: g.minSelections, maxSelections: g.maxSelections,
              modifiers: g.modifiers.filter((m) => m.isActive)
                .map((m) => ({ id: m.id, name: m.name, priceDelta: m.priceDelta })),
            }))
            .filter((g) => g.modifiers.length > 0),
    [detail.data, hasStaffLegs, item.staffModifierGroups],
  );
  const [variantId, setVariantId] = useState<string | null>(null);
  const [modifierIds, setModifierIds] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState("");

  const chosenVariant = variants.find((v) => v.id === variantId) ?? variants[0] ?? null;
  const chosenModifiers = groups.flatMap((g) => g.modifiers).filter((m) => modifierIds.includes(m.id));
  // C-2: compose from the base leg (resolvedPrice on the new contract /
  // staff-normalised leg), never displayPrice — required extras are added
  // once, as the chosen modifiers. Old payloads without displayPrice
  // carry the display price in resolvedPrice/price, so strip the
  // required-extra minimum back off (unsized only; a size leg replaces).
  const baseLeg =
    item.displayPrice !== undefined
      ? (item.resolvedPrice ?? item.price ?? null)
      : item.resolvedPrice == null && item.price == null
        ? null
        : variants.length > 0
          ? null
          : Math.round(
              (((item.resolvedPrice ?? item.price) as number) - mandatoryModifierMinimum(groups)) * 100,
            ) / 100;
  const basePrice = chosenVariant?.price ?? baseLeg;
  const unitPrice =
    basePrice == null ? null : basePrice + chosenModifiers.reduce((s, m) => s + m.priceDelta, 0);

  const groupProblem = groups
    .map((g) => {
      const count = g.modifiers.filter((m) => modifierIds.includes(m.id)).length;
      const min = g.isRequired ? Math.max(1, g.minSelections) : g.minSelections;
      if (count < min) return `Choose at least ${min} from “${g.name}”.`;
      return null;
    })
    .find(Boolean);

  const toggleModifier = (groupId: string, modifierId: string, max: number) => {
    setModifierIds((ids) => {
      if (ids.includes(modifierId)) return ids.filter((i) => i !== modifierId);
      const group = groups.find((g) => g.id === groupId);
      const inGroup = group ? group.modifiers.filter((m) => ids.includes(m.id)).length : 0;
      if (max > 0 && inGroup >= max) return ids;
      return [...ids, modifierId];
    });
  };

  const submit = () => {
    onAdd({
      menuItemId: item.id,
      name: item.productName,
      variantId: chosenVariant?.id ?? null,
      variantName: chosenVariant?.name ?? null,
      modifierIds,
      modifierNames: chosenModifiers.map((m) => m.name),
      quantity,
      notes: notes.trim() || null,
      unitPrice,
      takeaway: item.takeaway,
      delivery: item.delivery,
      whatsAppOrdering: item.whatsAppOrdering,
      dineIn: item.dineIn,
    });
    onClose();
  };

  return (
    <Dialog open onClose={onClose} title={item.productName}
        footer={
      <Button className="min-h-touchxl w-full text-base" size="lg" disabled={detail.isLoading || !!groupProblem} onClick={submit}>
        {confirmLabel}
        {unitPrice != null ? ` · about ${pkr(unitPrice * quantity)}` : ""}
      </Button>
        }
      >
      {detail.isLoading ? <p role="status" className="text-sm text-muted">Loading sizes and extras…</p> : null}
      {detail.isError ? (
        <div className="mb-3">
          <ErrorState message={problemMessage(detail.error)} onRetry={() => void detail.refetch()} />
          <p className="mt-2 text-sm text-muted">
            Sizes and extras could not load. You can still add the item as it is — if it needs a
            size, the shop system will say so when you save.
          </p>
        </div>
      ) : null}

      {variants.length > 0 ? (
        <fieldset className="mb-3">
          <legend className="mb-1 font-semibold">Size</legend>
          <div className="space-y-1">
            {variants.map((v) => (
              <label key={v.id} className="flex min-h-touch lg:min-h-control cursor-pointer items-center gap-2 rounded-control border border-line px-3 py-2">
                <input
                  type="radio"
                  name="staff-line-variant"
                  checked={(chosenVariant?.id ?? "") === v.id}
                  onChange={() => setVariantId(v.id)}
                />
                <span className="flex-1">{v.name}</span>
                <bdi className="font-semibold">{pkr(v.price)}</bdi>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {groups.map((g) => (
        <fieldset key={g.id} className="mb-3">
          <legend className="mb-1 font-semibold">
            {g.name}
            {g.isRequired || g.minSelections > 0 ? (
              <span className="ms-1 text-sm font-normal text-muted">(choose at least {Math.max(1, g.minSelections)})</span>
            ) : g.maxSelections > 0 ? (
              <span className="ms-1 text-sm font-normal text-muted">(up to {g.maxSelections})</span>
            ) : null}
          </legend>
          <div className="space-y-1">
            {g.modifiers.map((m) => (
              <label key={m.id} className="flex min-h-touch lg:min-h-control cursor-pointer items-center gap-2 rounded-control border border-line px-3 py-2">
                <input
                  type="checkbox"
                  checked={modifierIds.includes(m.id)}
                  onChange={() => toggleModifier(g.id, m.id, g.maxSelections)}
                />
                <span className="flex-1">{m.name}</span>
                {m.priceDelta !== 0 ? <bdi className="text-sm text-muted">{m.priceDelta > 0 ? `+${pkr(m.priceDelta)}` : `−${pkr(-m.priceDelta)}`}</bdi> : null}
              </label>
            ))}
          </div>
        </fieldset>
      ))}

      <div className="mb-3 flex items-center justify-between">
        <span className="font-semibold">How many?</span>
        <span className="flex items-center gap-1">
          <Button size="lg" className="min-h-touch lg:min-h-control min-w-touch sm:min-w-10" variant="outline" aria-label="One less" disabled={quantity <= 1} onClick={() => setQuantity((q) => Math.max(1, q - 1))}>
            <Minus className="h-4 w-4" aria-hidden />
          </Button>
          <span className="min-w-[3ch] text-center font-bold">{quantity}</span>
          <Button size="lg" className="min-h-touch lg:min-h-control min-w-touch sm:min-w-10" variant="outline" aria-label="One more" disabled={quantity >= 1000} onClick={() => setQuantity((q) => Math.min(1000, q + 1))}>
            <Plus className="h-4 w-4" aria-hidden />
          </Button>
        </span>
      </div>

      <Field label="Note for this item" htmlFor="staffLineNote" optional helper="For example: less spicy.">
        <Input id="staffLineNote" value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
      </Field>

      {groupProblem ? <p className="mb-2 text-sm font-medium text-warning">{groupProblem}</p> : null}
      <p className="mt-2 text-sm text-muted">{hasStaffLegs ? "Published menu price for this branch — the final total is set when saved." : "Menu price for guidance — a branch price may differ; the final total is set when saved."}</p>
    </Dialog>
  );
}
