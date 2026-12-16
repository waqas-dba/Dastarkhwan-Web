import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, Switch } from "@/components/ui/misc";
import { ConfirmDialog, ErrorState, problemMessage } from "@/components/shared";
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
  filterAddonGroups,
  modifierGroupProblem,
  nextDisplayOrder,
  parseMoney,
  planMove,
  sharedGroupWarning,
  sortByDisplayOrder,
} from "./menuLogic";
import { useZeroPriceConfirm } from "./catalogUi";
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
   *  when the change actually saved — typed input survives a failure. */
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
    <section id="sizes" className="mb-6 scroll-mt-24 rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <h2 className="mb-1 text-lg font-bold">Sizes</h2>
      <p className="mb-4 text-sm text-muted">Customer pays the size price. Sizes have their own full price — for example Small {money(300, currency)} and Large {money(500, currency)}. If this food is on a live menu, changes go live straight away. A food only on a draft menu stays not live until that menu is put live.</p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      <ul className="mb-4 space-y-2">
        {sorted.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-base">
            <span>
              {v.name} — <bdi className="font-semibold">{money(v.price, currency)}</bdi> {v.isActive ? "" : <span className="text-muted">(off)</span>}
            </span>
            {canManage ? (
              editingId === v.id ? (
                <span className="flex flex-wrap items-center gap-2">
                  <Input aria-label="Size name" maxLength={CATALOG_LIMITS.variantName} value={editName} onChange={(e) => setEditName(e.target.value)} className="min-h-touchlg max-w-[180px] text-base" autoFocus />
                  <Input aria-label={`New price for ${v.name}`} type="number" inputMode="decimal" min={0} step="0.01" value={editPrice} onChange={(e) => setEditPrice(e.target.value)} className="min-h-touchlg max-w-[160px] text-base" />
                  <Button
                    className="min-h-touchlg"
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
                  <Button className="min-h-touchlg" variant="ghost" onClick={() => setEditingId(null)}>
                    Go back
                  </Button>
                </span>
              ) : (
                <span className="flex flex-wrap gap-2">
                  <Button className="min-h-touchlg" variant="ghost" aria-label={`Move size ${v.name} up`} onClick={() => move(v, -1)}>
                    <ArrowUp className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button className="min-h-touchlg" variant="ghost" aria-label={`Move size ${v.name} down`} onClick={() => move(v, 1)}>
                    <ArrowDown className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button className="min-h-touchlg" variant="outline" onClick={() => void act(() => catalogApi.toggleVariant(productId, v.id, !v.isActive), v.isActive ? `Size “${v.name}” turned off.` : `Size “${v.name}” turned on.`)}>
                    {v.isActive ? "Turn off" : "Turn on"}
                  </Button>
                  <Button
                    className="min-h-touchlg"
                    variant="ghost"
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
                  <Button className="min-h-touchlg" variant="ghost" aria-label={`Delete size ${v.name}`} onClick={() => setDeleteId(v.id)}>
                    <Trash2 className="h-4 w-4" aria-hidden /> Delete
                  </Button>
                </span>
              )
            ) : null}
          </li>
        ))}
      </ul>
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <Input aria-label="Size name" maxLength={CATALOG_LIMITS.variantName} placeholder="Size name, e.g. Large" value={name} onChange={(e) => setName(e.target.value)} className="min-h-touchlg max-w-[240px] text-base" />
          <Input aria-label="Size price" type="number" inputMode="decimal" min={0} step="0.01" placeholder={`Price (${currencyLabel(currency)})`} value={price} onChange={(e) => setPrice(e.target.value)} className="min-h-touchlg max-w-[180px] text-base" />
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
        body="Customers will no longer see this size once the menu updates. Old orders keep the size name and price they were sold at."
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
  const [gName, setGName] = useState("");
  const [gRequired, setGRequired] = useState(false);
  // Must-choose starts OFF, so fewest starts at 0: defaulting it to 1 made
  // an "optional" group behave as must-pick-1 (backend enforces min).
  const [gMin, setGMin] = useState("0");
  const [gMax, setGMax] = useState("1");
  const [modInputs, setModInputs] = useState<Record<string, { name: string; price: string }>>({});
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [deleteGroupId, setDeleteGroupId] = useState<string | null>(null);
  const [deleteMod, setDeleteMod] = useState<{ groupId: string; modId: string; name: string } | null>(null);
  const [groupDraft, setGroupDraft] = useState({ name: "", required: false, min: "0", max: "1" });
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

  const parseCount = (text: string, label: string): number | null => {
    if (!/^\d+$/.test(text.trim())) {
      setErr(`${label} must be a whole number, like 1 or 2.`);
      return null;
    }
    return Number(text.trim());
  };

  const moveGroup = (group: ModifierGroupDto, dir: -1 | 1) => {
    // Order is per food (assignment order): moving a shared group here
    // must not reorder it on every other food that uses it.
    const plan = planMove(orderedGroups, group.id, dir);
    if (!plan) return;
    void act(
      () => catalogApi.setProductModifierGroups(productId, plan.orderedIds),
      "Group order changed for this food.",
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
    <section id="add-ons" className="mb-6 scroll-mt-24 rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <h2 className="mb-1 text-lg font-bold">Add-ons (extras)</h2>
      <p className="mb-4 text-sm text-muted">For example: “Extra cheese +Rs 50”, or a choice of drink. Extras add their price on top. A group can be used by many foods: use a group you already made below, or make a new one here and reuse it on other foods later. Changing a shared group changes it for every food that uses it — each group below says which foods those are. If this food is on a live menu, changes go live straight away. A food only on a draft menu stays not live until that menu is put live.</p>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      {orderedGroups.map((g) => {
        const problem = modifierGroupProblem(g);
        return (
          <div key={g.id} className="mb-4 rounded-lg border border-line p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {g.name}{" "}
                <span className="text-sm font-normal text-muted">
                  {g.isRequired || g.minSelections > 0
                    ? `· customer must pick at least ${g.minSelections}, at most ${g.maxSelections}`
                    : `· optional, pick up to ${g.maxSelections}`}
                  {!g.isActive ? " · off" : ""}
                </span>
              </span>
              {canManage ? (
                <span className="flex flex-wrap gap-2">
                  <Button className="min-h-touchlg" variant="ghost" aria-label={`Move group ${g.name} up`} onClick={() => moveGroup(g, -1)}>
                    <ArrowUp className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button className="min-h-touchlg" variant="ghost" aria-label={`Move group ${g.name} down`} onClick={() => moveGroup(g, 1)}>
                    <ArrowDown className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button
                    className="min-h-touchlg"
                    variant="ghost"
                    onClick={() => {
                      setGroupDraft({ name: g.name, required: g.isRequired, min: String(g.minSelections), max: String(g.maxSelections) });
                      setEditingGroupId(editingGroupId === g.id ? null : g.id);
                    }}
                  >
                    Change rules
                  </Button>
                  <Button className="min-h-touchlg" variant="outline" onClick={() => void act(() => catalogApi.toggleModifierGroup(productId, g.id, !g.isActive), g.isActive ? `Group “${g.name}” turned off.` : `Group “${g.name}” turned on.`, g.id)}>
                    {g.isActive ? "Turn off" : "Turn on"}
                  </Button>
                  <Button className="min-h-touchlg" variant="ghost" aria-label={`Remove group ${g.name} from this food`} onClick={() => setDeleteGroupId(g.id)}>
                    <Trash2 className="h-4 w-4" aria-hidden /> Remove from this food
                  </Button>
                </span>
              ) : null}
            </div>
            {problem ? (
              <p className="mb-2" role="alert">
                <Badge tone="danger">Needs fixing</Badge> <span className="text-sm font-medium text-danger">{problem}</span>
              </p>
            ) : null}
            {addonGroupUsedByNames(g).length > 0 ? (
              <p className="mb-2 text-sm font-medium text-brand-deep">
                Used by: {addonGroupUsedByNames(g).join(", ")}
              </p>
            ) : null}
            {sharedGroupWarning(g, productId) ? (
              <p className="mb-2 rounded-lg border border-warning/50 bg-warning/10 p-2 text-sm font-medium" role="status">
                {sharedGroupWarning(g, productId)}
              </p>
            ) : null}
            {editingGroupId === g.id && canManage ? (
              <div className="mb-3 flex flex-wrap items-end gap-2 rounded-lg bg-brand-soft/50 p-3">
                <Input aria-label="Group name" maxLength={CATALOG_LIMITS.groupName} value={groupDraft.name} onChange={(e) => setGroupDraft((d) => ({ ...d, name: e.target.value }))} className="min-h-touchlg max-w-[220px] text-base" />
                <label className="block">
                  <span className="mb-1 block text-sm font-medium">Fewest choices</span>
                  <Input aria-label="Fewest choices" type="number" inputMode="numeric" min={0} step={1} value={groupDraft.min} onChange={(e) => setGroupDraft((d) => ({ ...d, min: e.target.value }))} className="min-h-touchlg max-w-[120px] text-base" />
                </label>
                <label className="block">
                  <span className="mb-1 block text-sm font-medium">Most choices</span>
                  <Input aria-label="Most choices allowed" type="number" inputMode="numeric" min={1} step={1} value={groupDraft.max} onChange={(e) => setGroupDraft((d) => ({ ...d, max: e.target.value }))} className="min-h-touchlg max-w-[120px] text-base" />
                </label>
                <div className="min-w-[200px]">
                  <Switch checked={groupDraft.required} onChange={(v) => setGroupDraft((d) => ({ ...d, required: v, min: v ? (d.min === "0" ? "1" : d.min) : "0" }))} label="Customer must choose" />
                </div>
                <Button
                  className="min-h-touchlg"
                  disabled={!groupDraft.name.trim() || busy}
                  onClick={() => {
                    const min = parseCount(groupDraft.min, "Fewest choices");
                    const max = parseCount(groupDraft.max, "Most choices");
                    if (min == null || max == null) return;
                    if (max < 1 || min > max || (groupDraft.required && min < 1)) {
                      setErr("Check the choices: most must be at least 1, fewest cannot be more than most, and a must-choose group needs fewest of at least 1.");
                      return;
                    }
                    if (groups.some((x) => x.id !== g.id && x.name.trim().toLowerCase() === groupDraft.name.trim().toLowerCase())) {
                      setErr(`This food already has a group called “${groupDraft.name.trim()}”. Use a different name.`);
                      return;
                    }
                    void act(
                      () =>
                        catalogApi.updateModifierGroup(productId, g.id, {
                          name: groupDraft.name.trim(),
                          isRequired: groupDraft.required,
                          minSelections: min,
                          maxSelections: max,
                          displayOrder: g.displayOrder,
                          concurrencyStamp: g.concurrencyStamp ?? null,
                        }),
                      `Group “${groupDraft.name.trim()}” saved.`,
                      g.id,
                    ).then((ok) => {
                      if (ok) setEditingGroupId(null);
                    });
                  }}
                >
                  Save group
                </Button>
              </div>
            ) : null}
            <ul className="mb-2 space-y-1">
              {sortByDisplayOrder(g.modifiers).map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-base">
                  <span>
                    {m.name} — {m.priceDelta > 0 ? `+${money(m.priceDelta, currency)}` : "free"} {m.isActive ? "" : "(off)"}
                  </span>
                  {canManage ? (
                    editingModId === m.id ? (
                      <span className="flex flex-wrap items-center gap-2">
                        <Input aria-label="Choice name" maxLength={CATALOG_LIMITS.modifierName} value={modDraft.name} onChange={(e) => setModDraft((d) => ({ ...d, name: e.target.value }))} className="min-h-touchlg max-w-[200px] text-base" autoFocus />
                        <Input aria-label="Extra price" type="number" inputMode="decimal" min={0} step="0.01" value={modDraft.price} onChange={(e) => setModDraft((d) => ({ ...d, price: e.target.value }))} className="min-h-touchlg max-w-[140px] text-base" />
                        <Button
                          className="min-h-touchlg"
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
                        <Button className="min-h-touchlg" variant="ghost" onClick={() => setEditingModId(null)}>
                          Go back
                        </Button>
                      </span>
                    ) : (
                      <span className="flex flex-wrap gap-1">
                        <Button className="min-h-touchlg" variant="ghost" aria-label={`Move choice ${m.name} up`} onClick={() => moveModifier(g, m, -1)}>
                          <ArrowUp className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button className="min-h-touchlg" variant="ghost" aria-label={`Move choice ${m.name} down`} onClick={() => moveModifier(g, m, 1)}>
                          <ArrowDown className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button
                          className="min-h-touchlg"
                          variant="ghost"
                          onClick={() => {
                            setModDraft({ name: m.name, price: String(m.priceDelta) });
                            setEditingModId(m.id);
                          }}
                        >
                          Change
                        </Button>
                        <Button className="min-h-touchlg" variant="ghost" onClick={() => void act(() => catalogApi.toggleModifier(productId, g.id, m.id, !m.isActive), m.isActive ? `Choice “${m.name}” turned off.` : `Choice “${m.name}” turned on.`, g.id)}>
                          {m.isActive ? "Turn off" : "Turn on"}
                        </Button>
                        <Button className="min-h-touchlg" variant="ghost" aria-label={`Delete choice ${m.name}`} onClick={() => setDeleteMod({ groupId: g.id, modId: m.id, name: m.name })}>
                          <Trash2 className="h-4 w-4" aria-hidden /> Delete
                        </Button>
                      </span>
                    )
                  ) : null}
                </li>
              ))}
            </ul>
            {canManage ? (
              <div className="flex flex-wrap gap-2">
                <Input
                  aria-label={`New choice in ${g.name}`}
                  maxLength={CATALOG_LIMITS.modifierName}
                  placeholder="Choice name, e.g. Extra cheese"
                  value={modInputs[g.id]?.name ?? ""}
                  onChange={(e) => setModInputs((s) => ({ ...s, [g.id]: { name: e.target.value, price: s[g.id]?.price ?? "" } }))}
                  className="min-h-touchlg max-w-[240px] text-base"
                />
                <Input
                  aria-label="Extra price"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  placeholder={`Extra ${currencyLabel(currency)} (0 = free)`}
                  value={modInputs[g.id]?.price ?? ""}
                  onChange={(e) => setModInputs((s) => ({ ...s, [g.id]: { name: s[g.id]?.name ?? "", price: e.target.value } }))}
                  className="min-h-touchlg max-w-[160px] text-base"
                />
                <Button
                  className="min-h-touchlg"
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
        <ExistingGroupPicker
          productId={productId}
          currentGroupIds={orderedGroups.map((g) => g.id)}
          busy={busy}
          act={act}
        />
      ) : null}
      {canManage ? (
        <div className="rounded-lg bg-brand-soft/60 p-3">
          <p className="mb-2 font-semibold">Make a new group of choices</p>
          <p className="mb-2 text-sm text-muted">The new group starts on this food. Afterwards you can use it on other foods too — from those foods, or from the Add-on groups screen.</p>
          <div className="flex flex-wrap items-end gap-2">
            <Input aria-label="Group name" maxLength={CATALOG_LIMITS.groupName} placeholder="e.g. Drink choice" value={gName} onChange={(e) => setGName(e.target.value)} className="min-h-touchlg max-w-[240px] text-base" />
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Fewest choices</span>
              <Input aria-label="Fewest choices" type="number" inputMode="numeric" min={0} step={1} value={gMin} onChange={(e) => setGMin(e.target.value)} className="min-h-touchlg max-w-[120px] text-base" />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Most choices</span>
              <Input aria-label="Most choices allowed" type="number" inputMode="numeric" min={1} step={1} value={gMax} onChange={(e) => setGMax(e.target.value)} className="min-h-touchlg max-w-[120px] text-base" />
            </label>
            <div className="min-w-[220px]">
              <Switch
                checked={gRequired}
                onChange={(v) => {
                  setGRequired(v);
                  // Backend: must-choose needs fewest >= 1; optional with
                  // fewest >= 1 still forces a pick, so turning must-choose
                  // off resets fewest to 0 (owner can raise it again).
                  if (v && gMin === "0") setGMin("1");
                  if (!v) setGMin("0");
                }}
                label="Customer must choose"
              />
            </div>
            <Button
              disabled={!gName.trim() || busy}
              onClick={() => {
                if (groups.some((g) => g.name.trim().toLowerCase() === gName.trim().toLowerCase())) {
                  setErr(`This food already has a group called “${gName.trim()}”. Use a different name.`);
                  return;
                }
                const min = parseCount(gMin, "Fewest choices");
                const max = parseCount(gMax, "Most choices");
                if (min == null || max == null) return;
                if (max < 1 || min > max || (gRequired && min < 1)) {
                  setErr("Check the choices: most must be at least 1, fewest cannot be more than most, and a must-choose group needs fewest of at least 1.");
                  return;
                }
                void act(
                  () =>
                    catalogApi.createModifierGroup(productId, {
                      name: gName.trim(),
                      isRequired: gRequired,
                      minSelections: min,
                      maxSelections: max,
                      // Global group order starts at 0 for a new
                      // group; assignment order is what customers see
                      // on this food, and it is appended there.
                      displayOrder: 0,
                    }),
                  `Group “${gName.trim()}” added. Now add its choices — until it has a choice customers can pick, this food's menu cannot go live.`,
                ).then((ok) => {
                  if (!ok) return;
                  setGName("");
                  setGRequired(false);
                  setGMin("0");
                  setGMax("1");
                });
              }}
            >
              <Plus className="h-5 w-5" aria-hidden /> Add group
            </Button>
          </div>
          <p className="mt-1 flex items-center gap-1 text-xs text-muted">
            <Trash2 className="h-3 w-3" aria-hidden /> Deleting a size, group or choice is safe: old orders keep the name and price they were sold at.
          </p>
        </div>
      ) : null}
      <ConfirmDialog
        open={deleteGroupId !== null}
        title="Remove this group from this food?"
        body="Only this food loses the group. The group and its choices stay for every other food that uses them, and you can add it back here any time. To delete the group for every food, use the Add-on groups screen. Old orders stay correct."
        confirmLabel="Yes, remove from this food"
        destructive
        onClose={() => setDeleteGroupId(null)}
        onConfirm={() => {
          const target = groups.find((x) => x.id === deleteGroupId);
          setDeleteGroupId(null);
          if (target) void act(() => catalogApi.deleteModifierGroup(productId, target.id), `Group “${target.name}” removed from this food.`);
        }}
      />
      <ConfirmDialog
        open={deleteMod !== null}
        title="Delete this choice?"
        body="Customers will no longer see this choice once the menu updates. Old orders stay correct."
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


/**
 * Use a group you already made on this food (food → groups entry point).
 * Collapsed until opened, so the editor stays short on a phone and the
 * group list is only loaded when the owner asks for it.
 */
function ExistingGroupPicker({
  productId,
  currentGroupIds,
  busy,
  act,
}: {
  productId: string;
  currentGroupIds: string[];
  busy: boolean;
  act: (fn: () => Promise<unknown>, ok: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const allGroups = useQuery({
    queryKey: ["catalog", "modifier-groups"],
    queryFn: catalogApi.listModifierGroups,
    enabled: open,
  });
  const available = filterAddonGroups(
    sortByDisplayOrder(allGroups.data ?? []).filter((g) => !currentGroupIds.includes(g.id)),
    search,
    "all",
  );
  return (
    <div className="mb-4 rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 basis-48 font-semibold">Use a group you already made</p>
        <Button
          size="compact"
          variant="outline"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "Hide groups" : "Pick a group"}
        </Button>
        <Link to="/app/menu/addons" className="text-sm font-semibold text-brand underline">
          All add-on groups
        </Link>
      </div>
      {open ? (
        <div className="mt-3">
          <div className="relative mb-2">
            <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
            <Input
              aria-label="Find an add-on group"
              placeholder="Find a group, choice or food…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="min-h-touchlg max-w-[360px] ps-10 text-base"
            />
          </div>
          {allGroups.isLoading ? <p className="text-sm text-muted">Loading your groups…</p> : null}
          {allGroups.isError ? (
            <ErrorState message="Your add-on groups could not be loaded." onRetry={() => void allGroups.refetch()} />
          ) : null}
          {allGroups.data && available.length === 0 ? (
            <p className="text-sm text-muted">
              {search.trim()
                ? "No group with that name that is not already on this food."
                : "Every group you have made is already on this food. Make a new group below."}
            </p>
          ) : null}
          <ul className="max-h-64 space-y-1 overflow-auto">
            {available.map((g) => (
              <li key={g.id}>
                <label className="flex min-h-touch items-center gap-2 rounded-lg px-2 text-base">
                  <input
                    type="checkbox"
                    className="h-5 w-5 shrink-0"
                    checked={selected.includes(g.id)}
                    onChange={(e) =>
                      setSelected((s) => (e.target.checked ? [...s, g.id] : s.filter((x) => x !== g.id)))
                    }
                  />
                  <span className="min-w-0 break-words">
                    <span className="font-semibold">{g.name}</span>
                    {!g.isActive ? <span className="text-sm text-muted"> (off)</span> : null}
                    <span className="block text-sm text-muted">
                      {sortByDisplayOrder(g.modifiers)
                        .map((m) => `${m.name}${m.priceDelta > 0 ? ` +${money(m.priceDelta)}` : " free"}`)
                        .join(" · ") || "No choices yet"}
                      {addonGroupUsedByNames(g).length > 0
                        ? ` · used by ${addonGroupUsedByNames(g).join(", ")}`
                        : " · not used yet"}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Button
            size="compact"
            className="mt-2"
            disabled={busy || selected.length === 0}
            onClick={() =>
              void act(
                () => catalogApi.setProductModifierGroups(productId, [...currentGroupIds, ...selected]),
                selected.length === 1
                  ? "Group added to this food."
                  : `${selected.length} groups added to this food.`,
              ).then((ok) => {
                if (ok) {
                  setSelected([]);
                  setOpen(false);
                }
              })
            }
          >
            Add ticked group{selected.length === 1 ? "" : "s"} to this food
          </Button>
        </div>
      ) : null}
    </div>
  );
}
