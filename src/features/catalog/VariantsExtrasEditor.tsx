import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";
import { ConfirmDialog, ErrorState, InlineField, problemMessage } from "@/components/shared";
import { currencyLabel, money } from "@/lib/format";
import {
  catalogApi,
  publishAffectedMenusForProducts,
  publishOutcomeNote,
  type ModifierDto,
  type ModifierGroupDto,
  type VariantDto,
} from "./api";
import {
  CATALOG_LIMITS,
  addonGroupUsedByNames,
  modifierGroupProblem,
  nextDisplayOrder,
  parseMoney,
  planMove,
  sharedGroupWarning,
  sortByDisplayOrder,
} from "./menuLogic";
import { useZeroPriceConfirm } from "./catalogUi";
import {
  NewExtraChoicesForm,
  PickRuleFields,
  ReuseExtraChoicesPicker,
  isUnfinishedGroup,
  minVsActiveProblem,
  pickRuleProblem,
  pickRuleSummary,
  usedInText,
  type PickRule,
} from "./extraChoices";
import { CONFLICT_MESSAGE, isConcurrencyConflict } from "./menuLogic";

/**
 * Sizes/variants + add-ons (extras) editors for one food — shared by the
 * food editor page and the Menu Builder edit panel, so the owner finds
 * the same full functionality (create, change price, turn on/off, delete)
 * on both paths. Every change calls onChanged, which republishes live
 * menus: customers only ever see the published snapshot.
 */

export type OnChanged = (okText: string) => Promise<void>;

export function VariantsEditor({ productId, variants, currency, canManage, onChanged }: { productId: string; variants: VariantDto[]; currency?: string; canManage: boolean; onChanged: OnChanged }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const sorted = sortByDisplayOrder(variants);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();

  /** FE-02/FE-06: guarded, and reports success so forms only clear/close
   *  when the change actually saved — typed input survives a failure.
   *  VER-FE-001: change/delete buttons are disabled while busy (like
   *  move/turn-off already were), so a tap during an in-flight
   *  save/publish cannot open a confirm whose act() then silently
   *  drops the confirmed change. */
  const act = async (fn: () => Promise<unknown>, ok: string): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      await fn();
      await onChanged(ok);
      return true;
    } catch (e) {
      setErr(isConcurrencyConflict(e) ? CONFLICT_MESSAGE : problemMessage(e));
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const move = (variant: VariantDto, dir: -1 | 1) => {
    const plan = planMove(sorted, variant.id, dir);
    if (!plan) return;
    const byId = new Map(sorted.map((v) => [v.id, v]));
    void act(async () => {
      for (const u of plan.updates) {
        const target = byId.get(u.id);
        if (target)
          await catalogApi.updateVariant(productId, u.id, {
            name: target.name,
            price: target.price,
            displayOrder: u.displayOrder,
            concurrencyStamp: target.concurrencyStamp ?? null,
          });
      }
    }, "Size order changed.");
  };

  return (
    <section id="sizes" className="mb-4 scroll-mt-24 rounded-card border border-line bg-surface p-3.5 sm:p-4">
      <h2 className="mb-1 text-base font-bold sm:text-base">Sizes</h2>
      <p className="mb-2.5 text-sm text-muted">Customer pays the size price. Sizes save with their own buttons here — saving the food above does not save a size you have only typed.</p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      <ul className="mb-4 space-y-2">
        {sorted.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line px-3 py-1.5 text-sm">
            <span>
              {v.name} — <bdi className="font-semibold">{money(v.price, currency)}</bdi> {v.isActive ? "" : <span className="text-muted">(off)</span>}
            </span>
            {canManage ? (
              editingId === v.id ? (
                <span className="flex flex-wrap items-center gap-2">
                  <InlineField label="Size name" htmlFor={`size-edit-name-${v.id}`}><Input id={`size-edit-name-${v.id}`} maxLength={CATALOG_LIMITS.variantName} value={editName} onChange={(e) => setEditName(e.target.value)} className="max-w-[180px]" autoFocus /></InlineField>
                  <InlineField label={`Price (${currencyLabel(currency)})`} htmlFor={`size-edit-price-${v.id}`}><Input id={`size-edit-price-${v.id}`} type="number" inputMode="decimal" min={0} step="0.01" value={editPrice} onChange={(e) => setEditPrice(e.target.value)} className="max-w-[160px]" /></InlineField>
                  <Button
                    disabled={!editName.trim() || busy}
                    onClick={() => {
                      const parsed = parseMoney(editPrice, { label: "size price" });
                      if ("error" in parsed || parsed.value == null) {
                        setErr("error" in parsed ? parsed.error : "Write the size price.");
                        return;
                      }
                      if (variants.some((x) => x.id !== v.id && x.name.trim().toLowerCase() === editName.trim().toLowerCase())) {
                        setErr(`This food already has a size called “${editName.trim()}”. Use a different name.`);
                        return;
                      }
                      const saveSize = () =>
                        void act(
                          () => catalogApi.updateVariant(productId, v.id, { name: editName.trim(), price: parsed.value as number, displayOrder: v.displayOrder, concurrencyStamp: v.concurrencyStamp ?? null }),
                          `Size “${editName.trim()}” saved.`,
                        ).then((ok) => {
                          if (ok) setEditingId(null);
                        });
                      if (parsed.value === 0) {
                        confirmZero(`${editName.trim()} will be free for customers. Is that right?`, saveSize);
                        return;
                      }
                      saveSize();
                    }}
                  >
                    Save size
                  </Button>
                  <Button size="compact" variant="ghost" onClick={() => setEditingId(null)}>
                    Go back
                  </Button>
                </span>
              ) : (
                <span className="flex flex-wrap gap-2">
                  <Button size="compact" variant="ghost" disabled={busy} aria-label={`Move size ${v.name} up`} onClick={() => move(v, -1)}>
                    <ArrowUp className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button size="compact" variant="ghost" disabled={busy} aria-label={`Move size ${v.name} down`} onClick={() => move(v, 1)}>
                    <ArrowDown className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button size="compact" variant="outline" disabled={busy} onClick={() => void act(() => catalogApi.toggleVariant(productId, v.id, !v.isActive), v.isActive ? `Size “${v.name}” turned off.` : `Size “${v.name}” turned on.`)}>
                    {v.isActive ? "Turn off" : "Turn on"}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={busy}
                    aria-label={`Change size ${v.name}`}
                    onClick={() => {
                      setErr(null);
                      setEditName(v.name);
                      setEditPrice(String(v.price));
                      setEditingId(v.id);
                    }}
                  >
                    Change
                  </Button>
                  <Button size="compact" variant="ghost" disabled={busy} aria-label={`Delete size ${v.name}`} onClick={() => setDeleteId(v.id)}>
                    <Trash2 className="h-4 w-4" aria-hidden /> Delete
                  </Button>
                </span>
              )
            ) : null}
          </li>
        ))}
      </ul>
      {canManage ? (
        <div className="flex flex-wrap items-end gap-2">
          <InlineField label="Size name" htmlFor="size-new-name" example="Large"><Input id="size-new-name" maxLength={CATALOG_LIMITS.variantName} value={name} onChange={(e) => setName(e.target.value)} className="max-w-[240px]" /></InlineField>
          <InlineField label={`Price (${currencyLabel(currency)})`} htmlFor="size-new-price" example="450"><Input id="size-new-price" type="number" inputMode="decimal" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} className="max-w-[180px]" /></InlineField>
          <Button
            disabled={!name.trim() || price.trim() === "" || busy}
            onClick={() => {
              const parsed = parseMoney(price, { label: "size price" });
              if ("error" in parsed || parsed.value == null) {
                setErr("error" in parsed ? parsed.error : "Write the size price.");
                return;
              }
              if (variants.some((v) => v.name.trim().toLowerCase() === name.trim().toLowerCase())) {
                setErr(`This food already has a size called “${name.trim()}”. Use a different name.`);
                return;
              }
              const addSize = () =>
                void act(
                  () => catalogApi.createVariant(productId, { name: name.trim(), price: parsed.value as number, displayOrder: nextDisplayOrder(variants) }),
                  `Size “${name.trim()}” added.`,
                ).then((ok) => {
                  if (ok) {
                    setName("");
                    setPrice("");
                  }
                });
              if (parsed.value === 0) {
                confirmZero(`${name.trim()} will be free for customers. Is that right?`, addSize);
                return;
              }
              addSize();
            }}
          >
            <Plus className="h-5 w-5" aria-hidden /> Add size
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={deleteId !== null}
        title="Delete this size?"
        body="Customers will no longer see this size."
        confirmLabel="Yes, delete size"
        destructive
        onClose={() => setDeleteId(null)}
        onConfirm={() => {
          const target = variants.find((x) => x.id === deleteId);
          setDeleteId(null);
          if (target) void act(() => catalogApi.deleteVariant(productId, target.id), `Size “${target.name}” deleted.`);
        }}
      />
      {zeroDialog}
    </section>
  );
}

export function ModifierGroupsEditor({ productId, groups, currency, canManage, onChanged }: { productId: string; groups: ModifierGroupDto[]; currency?: string; canManage: boolean; onChanged: OnChanged }) {
  const [err, setErr] = useState<string | null>(null);
  // Groups already in the shop, for the duplicate-name "use existing" offer.
  const allGroups = useQuery({
    queryKey: ["catalog", "modifier-groups"],
    queryFn: catalogApi.listModifierGroups,
    enabled: canManage,
  });
  const [modInputs, setModInputs] = useState<Record<string, { name: string; price: string }>>({});
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [deleteGroupId, setDeleteGroupId] = useState<string | null>(null);
  const [deleteMod, setDeleteMod] = useState<{ groupId: string; modId: string; name: string } | null>(null);
  const [groupDraft, setGroupDraft] = useState<{ name: string; rule: PickRule }>({ name: "", rule: { isRequired: false, minSelections: 0, maxSelections: 1 } });
  const [editingModId, setEditingModId] = useState<string | null>(null);
  const [modDraft, setModDraft] = useState({ name: "", price: "" });
  // Assignment order is this food's customer order. The DTO
  // displayOrder is each group's GLOBAL order — resorting by it would
  // destroy the per-food order on move/picker-add, so groups stay in
  // the order the backend sent them.
  const orderedGroups = groups;
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();

  // sharedGroupId: set only when the change alters that shared group
  // itself (rules, choice add/change/toggle/delete/order, group
  // on/off). Per-food-only actions (move group, remove from this food,
  // picker add, make new group) pass nothing, so other foods' live
  // menus are never republished for a change that did not touch them.
  const act = async (
    fn: () => Promise<unknown>,
    ok: string,
    sharedGroupId?: string | null,
  ): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      await fn();
      const sharedGroup = sharedGroupId ? groups.find((g) => g.id === sharedGroupId) : undefined;
      const otherFoodIds = sharedGroup
        ? [
            ...new Set(
              (sharedGroup.assignedProducts ?? [])
                .map((p) => p.productId)
                .filter((id) => id !== productId),
            ),
          ]
        : [];
      if (otherFoodIds.length > 0) {
        const outcome = await publishAffectedMenusForProducts(otherFoodIds);
        if (outcome.failed.length > 0)
          setErr(`${ok} ${publishOutcomeNote(outcome)}`);
      }
      await onChanged(ok);
      return true;
    } catch (e) {
      setErr(isConcurrencyConflict(e) ? CONFLICT_MESSAGE : problemMessage(e));
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const moveGroup = (group: ModifierGroupDto, dir: -1 | 1) => {
    // Order is per food (assignment order): moving a shared group here
    // must not reorder it on every other food that uses it.
    const plan = planMove(orderedGroups, group.id, dir);
    if (!plan) return;
    void act(
      () => catalogApi.setProductModifierGroups(productId, plan.orderedIds),
      "Extra choices order changed for this food.",
    );
  };

  const moveModifier = (group: ModifierGroupDto, modifier: ModifierDto, dir: -1 | 1) => {
    const siblings = sortByDisplayOrder(group.modifiers);
    const plan = planMove(siblings, modifier.id, dir);
    if (!plan) return;
    const byId = new Map(siblings.map((m) => [m.id, m]));
    void act(async () => {
      for (const u of plan.updates) {
        const target = byId.get(u.id);
        if (target)
          await catalogApi.updateModifier(productId, group.id, u.id, {
            name: target.name,
            priceDelta: target.priceDelta,
            displayOrder: u.displayOrder,
            concurrencyStamp: target.concurrencyStamp ?? null,
          });
      }
    }, "Choice order changed.", group.id);
  };

  return (
    <section id="add-ons" className="mb-4 scroll-mt-24 rounded-card border border-line bg-surface p-3.5 sm:p-4">
      <h2 className="mb-1 text-base font-bold sm:text-base">Extra choices</h2>
      <p className="mb-2.5 text-sm text-muted">Choices add their price on top. The same choices can be used by many foods — changing them changes every food using them. Extra choices save with their own buttons here — saving the food above does not save choices you have only typed.</p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      {orderedGroups.map((g) => {
        const problem = modifierGroupProblem(g);
        return (
          <div key={g.id} className="mb-2.5 rounded-control border border-line p-2.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {g.name}{" "}
                <span className="text-sm font-normal text-muted">
                  · {pickRuleSummary(g).charAt(0).toLowerCase() + pickRuleSummary(g).slice(1)}
                  {!g.isActive ? " · off" : ""}
                </span>
              </span>
              {canManage ? (
                <span className="flex flex-wrap gap-2">
                  <Button size="compact" variant="ghost" disabled={busy} aria-label={`Move ${g.name} up`} onClick={() => moveGroup(g, -1)}>
                    <ArrowUp className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button size="compact" variant="ghost" disabled={busy} aria-label={`Move ${g.name} down`} onClick={() => moveGroup(g, 1)}>
                    <ArrowDown className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setGroupDraft({ name: g.name, rule: { isRequired: g.isRequired, minSelections: g.minSelections, maxSelections: g.maxSelections } });
                      setEditingGroupId(editingGroupId === g.id ? null : g.id);
                    }}
                  >
                    Change rules
                  </Button>
                  <Button size="compact" variant="outline" disabled={busy} onClick={() => void act(() => catalogApi.toggleModifierGroup(productId, g.id, !g.isActive), g.isActive ? `“${g.name}” turned off.` : `“${g.name}” turned on.`, g.id)}>
                    {g.isActive ? "Turn off" : "Turn on"}
                  </Button>
                  <Button size="compact" variant="ghost" disabled={busy} aria-label={`Remove ${g.name} from this food`} onClick={() => setDeleteGroupId(g.id)}>
                    <Trash2 className="h-4 w-4" aria-hidden /> Remove from this food
                  </Button>
                </span>
              ) : null}
            </div>
            {isUnfinishedGroup(g) ? (
              <p className="mb-2" role="alert">
                <Badge tone="warning">Not finished</Badge>{" "}
                <span className="text-sm font-medium">
                  {g.isActive
                    ? "No choice customers can pick yet — add a choice below to finish it. Until then, this food cannot go live on the menu while it is selling."
                    : "Turned off, and no choice customers can pick yet — customers will not see it until it is turned on and a choice is added."}
                </span>
              </p>
            ) : problem ? (
              <p className="mb-2" role="alert">
                <Badge tone="danger">Needs fixing</Badge> <span className="text-sm font-medium text-danger">{problem}</span>
              </p>
            ) : null}
            <p className="mb-2 text-sm font-medium text-brand-deep">{usedInText(g)}</p>
            {addonGroupUsedByNames(g).length > 0 ? (
              <p className="mb-2 text-sm font-medium text-brand-deep">
                Used by: {addonGroupUsedByNames(g).join(", ")}
              </p>
            ) : null}
            {sharedGroupWarning(g, productId) ? (
              <p className="mb-2 rounded-control border border-warning/50 bg-warning/10 p-2 text-sm font-medium" role="status">
                {sharedGroupWarning(g, productId)}
              </p>
            ) : null}
            {editingGroupId === g.id && canManage ? (
              <div className="mb-3 rounded-control bg-brand-soft/50 p-3">
                <p className="mb-2 text-sm font-medium">{usedInText(g)}{addonGroupUsedByNames(g).length > 0 ? `: ${addonGroupUsedByNames(g).join(", ")}` : ""}</p>
                <InlineField label="Extra choices name" htmlFor={`group-edit-name-${g.id}`}><Input id={`group-edit-name-${g.id}`} maxLength={CATALOG_LIMITS.groupName} value={groupDraft.name} onChange={(e) => setGroupDraft((d) => ({ ...d, name: e.target.value }))} className="max-w-[220px]" /></InlineField>
                <PickRuleFields
                  idPrefix={`group-edit-${g.id}`}
                  rule={groupDraft.rule}
                  onChange={(rule) => setGroupDraft((d) => ({ ...d, rule }))}
                />
                <Button
                  disabled={!groupDraft.name.trim() || busy}
                  onClick={() => {
                    const problem =
                      pickRuleProblem(groupDraft.rule) ??
                      minVsActiveProblem(groupDraft.rule, g.modifiers);
                    if (problem) {
                      setErr(problem);
                      return;
                    }
                    if (groups.some((x) => x.id !== g.id && x.name.trim().toLowerCase() === groupDraft.name.trim().toLowerCase())) {
                      setErr(`This food already has extra choices called “${groupDraft.name.trim()}”. Use a different name.`);
                      return;
                    }
                    void act(
                      () =>
                        catalogApi.updateModifierGroup(productId, g.id, {
                          name: groupDraft.name.trim(),
                          isRequired: groupDraft.rule.isRequired,
                          minSelections: groupDraft.rule.minSelections,
                          maxSelections: groupDraft.rule.maxSelections,
                          displayOrder: g.displayOrder,
                          concurrencyStamp: g.concurrencyStamp ?? null,
                        }),
                      `“${groupDraft.name.trim()}” saved.`,
                      g.id,
                    ).then((ok) => {
                      if (ok) setEditingGroupId(null);
                    });
                  }}
                >
                  Save extra choices
                </Button>
              </div>
            ) : null}
            <ul className="mb-2 space-y-1">
              {sortByDisplayOrder(g.modifiers).map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line px-3 py-1.5 text-sm">
                  <span>
                    {m.name} — {m.priceDelta > 0 ? `+${money(m.priceDelta, currency)}` : "free"} {m.isActive ? "" : "(off)"}
                  </span>
                  {canManage ? (
                    editingModId === m.id ? (
                      <span className="flex flex-wrap items-center gap-2">
                        <InlineField label="Choice name" htmlFor={`choice-edit-name-${m.id}`}><Input id={`choice-edit-name-${m.id}`} maxLength={CATALOG_LIMITS.modifierName} value={modDraft.name} onChange={(e) => setModDraft((d) => ({ ...d, name: e.target.value }))} className="max-w-[200px]" autoFocus /></InlineField>
                        <InlineField label={`Extra price (${currencyLabel(currency)})`} htmlFor={`choice-edit-price-${m.id}`} helper="0 means free."><Input id={`choice-edit-price-${m.id}`} type="number" inputMode="decimal" min={0} step="0.01" value={modDraft.price} onChange={(e) => setModDraft((d) => ({ ...d, price: e.target.value }))} className="max-w-[140px]" /></InlineField>
                        <Button
                          disabled={!modDraft.name.trim() || busy}
                          onClick={() => {
                            const parsed = parseMoney(modDraft.price, { allowEmpty: true, label: "extra price" });
                            if ("error" in parsed) {
                              setErr(parsed.error);
                              return;
                            }
                            if (g.modifiers.some((x) => x.id !== m.id && x.name.trim().toLowerCase() === modDraft.name.trim().toLowerCase())) {
                              setErr(`“${g.name}” already has a choice called “${modDraft.name.trim()}”. Use a different name.`);
                              return;
                            }
                            const saveChoice = () =>
                              void act(
                                () =>
                                  catalogApi.updateModifier(productId, g.id, m.id, {
                                    name: modDraft.name.trim(),
                                    priceDelta: parsed.value ?? 0,
                                    displayOrder: m.displayOrder,
                                    concurrencyStamp: m.concurrencyStamp ?? null,
                                  }),
                                `Choice “${modDraft.name.trim()}” saved.`,
                                g.id,
                              ).then((ok) => {
                                if (ok) setEditingModId(null);
                              });
                            // Empty price used to save as silently free.
                            if ((parsed.value ?? 0) === 0) {
                              confirmZero(`${modDraft.name.trim()} will be free for customers. Is that right?`, saveChoice);
                              return;
                            }
                            saveChoice();
                          }}
                        >
                          Save choice
                        </Button>
                        <Button size="compact" variant="ghost" onClick={() => setEditingModId(null)}>
                          Go back
                        </Button>
                      </span>
                    ) : (
                      <span className="flex flex-wrap gap-1">
                        <Button size="compact" variant="ghost" disabled={busy} aria-label={`Move choice ${m.name} up`} onClick={() => moveModifier(g, m, -1)}>
                          <ArrowUp className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button size="compact" variant="ghost" disabled={busy} aria-label={`Move choice ${m.name} down`} onClick={() => moveModifier(g, m, 1)}>
                          <ArrowDown className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() => {
                            setModDraft({ name: m.name, price: String(m.priceDelta) });
                            setEditingModId(m.id);
                          }}
                        >
                          Change
                        </Button>
                        <Button size="compact" variant="ghost" disabled={busy} onClick={() => void act(() => catalogApi.toggleModifier(productId, g.id, m.id, !m.isActive), m.isActive ? `Choice “${m.name}” turned off.` : `Choice “${m.name}” turned on.`, g.id)}>
                          {m.isActive ? "Turn off" : "Turn on"}
                        </Button>
                        <Button size="compact" variant="ghost" disabled={busy} aria-label={`Delete choice ${m.name}`} onClick={() => setDeleteMod({ groupId: g.id, modId: m.id, name: m.name })}>
                          <Trash2 className="h-4 w-4" aria-hidden /> Delete
                        </Button>
                      </span>
                    )
                  ) : null}
                </li>
              ))}
            </ul>
            {canManage ? (
              <div className="flex flex-wrap items-end gap-2">
                <InlineField label="Choice name" htmlFor={`choice-new-name-${g.id}`} example="Extra cheese">
                <Input
                  id={`choice-new-name-${g.id}`}
                  maxLength={CATALOG_LIMITS.modifierName}
                  value={modInputs[g.id]?.name ?? ""}
                  onChange={(e) => setModInputs((s) => ({ ...s, [g.id]: { name: e.target.value, price: s[g.id]?.price ?? "" } }))}
                  className="max-w-[240px]"
                />
                </InlineField>
                <InlineField label={`Extra price (${currencyLabel(currency)})`} htmlFor={`choice-new-price-${g.id}`} helper="0 means free.">
                <Input
                  id={`choice-new-price-${g.id}`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={modInputs[g.id]?.price ?? ""}
                  onChange={(e) => setModInputs((s) => ({ ...s, [g.id]: { name: s[g.id]?.name ?? "", price: e.target.value } }))}
                  className="max-w-[160px]"
                />
                </InlineField>
                <Button
                  disabled={!(modInputs[g.id]?.name ?? "").trim() || busy}
                  onClick={() => {
                    const parsed = parseMoney(modInputs[g.id]?.price ?? "", { allowEmpty: true, label: "extra price" });
                    if ("error" in parsed) {
                      setErr(parsed.error);
                      return;
                    }
                    const choiceName = (modInputs[g.id]?.name ?? "").trim();
                    if (g.modifiers.some((m) => m.name.trim().toLowerCase() === choiceName.toLowerCase())) {
                      setErr(`“${g.name}” already has a choice called “${choiceName}”. Use a different name.`);
                      return;
                    }
                    const addChoice = () =>
                      void act(
                        () =>
                          catalogApi.createModifier(productId, g.id, {
                            name: choiceName,
                            priceDelta: parsed.value ?? 0,
                            displayOrder: nextDisplayOrder(g.modifiers),
                          }),
                        `Choice “${choiceName}” added.`,
                        g.id,
                      ).then((ok) => {
                        if (ok) setModInputs((s) => ({ ...s, [g.id]: { name: "", price: "" } }));
                      });
                    // Empty price used to save as silently free.
                    if ((parsed.value ?? 0) === 0) {
                      confirmZero(`${choiceName} will be free for customers. Is that right?`, addChoice);
                      return;
                    }
                    addChoice();
                  }}
                >
                  <Plus className="h-4 w-4" aria-hidden /> Add choice
                </Button>
              </div>
            ) : null}
          </div>
        );
      })}
      {canManage ? (
        <ReuseExtraChoicesPicker
          excludeIds={orderedGroups.map((g) => g.id)}
          actionLabel="Add ticked choices to this food"
          busy={busy}
          onConfirm={(picked) =>
            act(
              () =>
                catalogApi.setProductModifierGroups(productId, [
                  ...orderedGroups.map((g) => g.id),
                  ...picked.map((g) => g.id),
                ]),
              picked.length === 1
                ? "Extra choices added to this food."
                : `${picked.length} sets of extra choices added to this food.`,
            )
          }
        />
      ) : null}
      {canManage ? (
        <div className="rounded-control bg-brand-soft/60 p-3">
          <p className="mb-2 font-semibold">Make new extra choices</p>
          <p className="mb-3 text-sm text-muted">
            The name, pick rule and choices save together in one go, then go on this food.
          </p>
          <NewExtraChoicesForm
            idPrefix="group-new"
            submitLabel="Add extra choices to this food"
            displayOrder={nextDisplayOrder(allGroups.data ?? [])}
            existingGroups={allGroups.data ?? []}
            onAttach={async (group) => {
              await catalogApi.setProductModifierGroups(productId, [
                ...orderedGroups.map((g) => g.id),
                group.id,
              ]);
            }}
            onDone={(group) => {
              void act(async () => undefined, `“${group.name}” added to this food.`);
            }}
            onUseExisting={(existing) => {
              if (orderedGroups.some((g) => g.id === existing.id)) {
                setErr(`“${existing.name}” is already on this food.`);
                return;
              }
              void act(
                () =>
                  catalogApi.setProductModifierGroups(productId, [
                    ...orderedGroups.map((g) => g.id),
                    existing.id,
                  ]),
                `“${existing.name}” added to this food.`,
              );
            }}
          />
        </div>
      ) : null}
      <ConfirmDialog
        open={deleteGroupId !== null}
        title="Remove these choices from this food?"
        body="Only this food loses these choices. Other foods keep them."
        confirmLabel="Yes, remove from this food"
        destructive
        onClose={() => setDeleteGroupId(null)}
        onConfirm={() => {
          const target = groups.find((x) => x.id === deleteGroupId);
          setDeleteGroupId(null);
          if (target) void act(() => catalogApi.deleteModifierGroup(productId, target.id), `“${target.name}” removed from this food.`);
        }}
      />
      <ConfirmDialog
        open={deleteMod !== null}
        title="Delete this choice?"
        body="Customers will no longer see this choice."
        confirmLabel="Yes, delete choice"
        destructive
        onClose={() => setDeleteMod(null)}
        onConfirm={() => {
          const target = deleteMod;
          setDeleteMod(null);
          if (target) void act(() => catalogApi.deleteModifier(productId, target.groupId, target.modId), `Choice “${target.name}” deleted.`, target.groupId);
        }}
      />
      {zeroDialog}
    </section>
  );
}

