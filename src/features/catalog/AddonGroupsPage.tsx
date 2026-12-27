import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Copy, Plus, Search, Trash2 } from "lucide-react";
import { PERM } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { ConfirmDialog, EmptyState, ErrorState, Field, InlineField, PageHeader, SuccessNote, problemMessage, SaveStatus } from "@/components/shared";
import { currencyLabel, money } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import {
  catalogApi,
  publishAffectedMenusForProducts,
  publishOutcomeNote,
  type ModifierDto,
  type ModifierGroupDto,
  type ProductDto,
} from "./api";
import {
  CATALOG_LIMITS,
  addonGroupUsedByNames,
  filterAddonGroups,
  modifierGroupMaxWarning,
  modifierGroupProblem,
  nextDisplayOrder,
  parseMoney,
  planMove,
  sharedGroupWarning,
  sortByDisplayOrder,
  type AddonGroupFilter,
} from "./menuLogic";
import { PlanMenuNote, useMenuPlanBlocked } from "./PlanMenuNote";
import {
  PickRuleFields,
  groupStateSuffix,
  isUnfinishedGroup,
  minVsActiveProblem,
  pickRuleProblem,
  pickRuleSummary,
  usedInText,
  type PickRule,
} from "./extraChoices";
import { invalidateCatalogAndStorefront, useUnsavedGuard, useZeroPriceConfirm } from "./catalogUi";

/**
 * Add-on groups (2026-12-16): one group of choices (like "Drink choice"
 * or "Extra cheese") can be used by many foods. Changing a group here
 * changes it for every food that uses it — the screen says so, with the
 * food names, before the owner saves. Deleting here deletes the group
 * for every food; removing it from one food is done on that food.
 */
export default function AddonGroupsPage() {
  const queryClient = useQueryClient();
  const { canTenant } = usePermissions();
  const planBlocked = useMenuPlanBlocked();
  const canManage = canTenant(PERM.catalogManage) && !planBlocked;
  const groups = useQuery({ queryKey: ["catalog", "modifier-groups"], queryFn: catalogApi.listModifierGroups });
  const products = useQuery({ queryKey: ["catalog", "products", "all"], queryFn: () => catalogApi.listAllProducts() });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<AddonGroupFilter>("all");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  // "Finish it" links land here with ?group=<id>: open that group ready
  // to add the choice it is missing.
  const [searchParams] = useSearchParams();
  const resumeGroupId = searchParams.get("group");
  // First load only: once the named group has been opened (or the
  // list has answered without it), later refetches — e.g. after
  // saving and closing it — must never reopen it.
  const resumeConsumed = useRef(false);
  useEffect(() => {
    if (resumeConsumed.current || !groups.data) return;
    resumeConsumed.current = true;
    if (resumeGroupId && groups.data.some((g) => g.id === resumeGroupId)) {
      setEditingId(resumeGroupId);
      setCreating(false);
    }
  }, [resumeGroupId, groups.data]);
  const [deleteTarget, setDeleteTarget] = useState<ModifierGroupDto | null>(null);

  const foods = useMemo(
    () => (products.data ?? []).filter((p) => !p.isDeal),
    [products.data],
  );
  const visible = useMemo(
    () => filterAddonGroups(sortByDisplayOrder(groups.data ?? []), search, filter),
    [groups.data, search, filter],
  );

  /** Run a change, put live menus right, and say plainly what happened. */
  const act = async (
    fn: () => Promise<unknown>,
    ok: string,
    affectedProductIds: readonly string[] = [],
  ): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const extra = await fn();
      const okText = typeof extra === "string" && extra ? extra : ok;
      if (affectedProductIds.length > 0) {
        const outcome = await publishAffectedMenusForProducts(affectedProductIds);
        const note = `${okText} ${publishOutcomeNote(outcome)}`;
        if (outcome.failed.length > 0) setErr(note);
        else setMsg(note);
      } else {
        setMsg(okText);
      }
      await invalidateCatalogAndStorefront(queryClient);
      return true;
    } catch (e) {
      setErr(problemMessage(e));
      await invalidateCatalogAndStorefront(queryClient);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const assignedIds = (g: ModifierGroupDto) => (g.assignedProducts ?? []).map((p) => p.productId);

  // MVP-13: the owner controls the global group order (the order groups
  // appear in). Only offered on the unfiltered list, so a move always
  // swaps with the real neighbour.
  const orderedGroups = sortByDisplayOrder(groups.data ?? []);
  const canReorderGroups = canManage && search.trim() === "" && filter === "all";
  const moveGroupGlobal = (group: ModifierGroupDto, dir: -1 | 1) => {
    const plan = planMove(orderedGroups, group.id, dir);
    if (!plan) return;
    const byId = new Map(orderedGroups.map((g) => [g.id, g]));
    const affected = [...new Set(plan.updates.flatMap((u) => assignedIds(byId.get(u.id) as ModifierGroupDto)))];
    void act(
      async () => {
        for (const u of plan.updates) {
          const target = byId.get(u.id);
          if (target)
            await catalogApi.updateModifierGroupStore(u.id, {
              name: target.name,
              isRequired: target.isRequired,
              minSelections: target.minSelections,
              maxSelections: target.maxSelections,
              displayOrder: u.displayOrder,
              concurrencyStamp: target.concurrencyStamp ?? null,
            });
        }
      },
      "Extra choices order changed.",
      affected,
    );
  };

  return (
    <div>
      <PageHeader
        title="Extra choices"
        scope="Whole shop — one menu, branch prices can differ"
        subtitle="Choices customers can add, shared by many foods — like sauces or drink choice."
        action={
          canManage ? (
            <Button size="compact" onClick={() => { setCreating((v) => !v); setEditingId(null); }}>
              <Plus className="h-5 w-5 shrink-0" aria-hidden /> Add extra choices
            </Button>
          ) : undefined
        }
      />
      <PlanMenuNote />
      {!canManage && !planBlocked ? (
        <p className="mb-2 rounded-card border border-line bg-surface px-3 py-2 text-sm text-muted">
          You can look here. Changing needs menu permission.
        </p>
      ) : null}
      {msg ? <div className="mb-4"><SuccessNote>{msg}</SuccessNote></div> : null}
      {err ? <div className="mb-4"><ErrorState message={err} /></div> : null}

      {creating && canManage ? (
        <CreateGroupPanel
          foods={foods}
          existingGroups={groups.data ?? []}
          onUseExisting={(existing) => { setCreating(false); setEditingId(existing.id); }}
          nextOrder={nextDisplayOrder(groups.data ?? [])}
          busy={busy}
          act={act}
          onClose={() => setCreating(false)}
        />
      ) : null}

      <div className="relative mb-3">
        <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
        <Input
          aria-label="Find extra choices"
          placeholder="Find extra choices, a choice or a food…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="ps-10"
        />
      </div>
      <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Show extra choices">
        {(
          [
            { value: "all", label: "All" },
            { value: "on", label: "On" },
            { value: "off", label: "Off" },
            { value: "used", label: "Used by foods" },
            { value: "unused", label: "Not used yet" },
          ] as { value: AddonGroupFilter; label: string }[]
        ).map((chip) => (
          <button
            key={chip.value}
            type="button"
            aria-pressed={filter === chip.value}
            onClick={() => setFilter(chip.value)}
            className={`min-h-touch rounded-control border px-3 text-sm font-bold transition active:scale-95 lg:min-h-button sm:px-3.5 sm:text-sm ${
              filter === chip.value ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink"
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {groups.isLoading ? <SkeletonPage /> : null}
      {groups.isError ? (
        <ErrorState message={problemMessage(groups.error)} onRetry={() => void groups.refetch()} />
      ) : null}
      {products.isError ? (
        <div className="mb-4">
          <ErrorState
            message="Your foods list could not be loaded, so choosing which foods use these choices may be missing. The choices below are still correct."
            onRetry={() => void products.refetch()}
          />
        </div>
      ) : null}
      {groups.data && groups.data.length === 0 && !creating ? (
        <EmptyState
          kind="first-run"
          title="No extra choices yet"
          body="Make your first extra choices — for example “Drink choice” with Coke, Sprite and Water — then tick the foods that use it."
          action={
            canManage ? (
              <Button size="compact" onClick={() => setCreating(true)}>
                <Plus className="h-4 w-4" aria-hidden /> Add extra choices
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {groups.data && groups.data.length > 0 && visible.length === 0 ? (
        <p className="text-sm text-muted">Nothing matches. Clear the search or pick “All”.</p>
      ) : null}

      <ul className="space-y-3">
        {visible.map((g) => {
          const usedBy = addonGroupUsedByNames(g);
          const problem = modifierGroupProblem(g);
          return (
            <li key={g.id} className={`rounded-card border border-line bg-surface p-3 sm:p-4 ${g.isActive ? "" : "opacity-75"}`}>
              <div className="flex flex-wrap items-start gap-2">
                <span className="min-w-0 flex-1 basis-48">
                  <span className="text-sm font-bold">{g.name}</span>{" "}
                  {!g.isActive ? <Badge tone="neutral">Off</Badge> : null}{" "}
                  {isUnfinishedGroup(g) ? <Badge tone="warning">Not finished</Badge> : null}{" "}
                  {problem && !isUnfinishedGroup(g) ? <Badge tone="danger">Needs fixing</Badge> : null}
                  <span className="block text-sm text-muted">{pickRuleSummary(g)}</span>
                  {isUnfinishedGroup(g) ? (
                    <span className="block text-sm font-medium text-warning" role="status">
                      {g.isActive
                        ? "Not finished — no choice customers can pick yet. Until a choice is added, a selling food using it cannot go live on the menu."
                        : "Off and not finished — customers will not see it until it is turned on and a choice is added."}
                    </span>
                  ) : null}
                  <span className="block text-sm text-muted">
                    {sortByDisplayOrder(g.modifiers).length === 0
                      ? "No choices yet"
                      : sortByDisplayOrder(g.modifiers)
                          .map((m) => `${m.name}${m.priceDelta > 0 ? ` +${money(m.priceDelta)}` : " free"}${m.isActive ? "" : " (off)"}`)
                          .join(" · ")}
                  </span>
                  <span className="block text-sm font-medium text-brand-deep">
                    {usedBy.length === 0 ? "Not used by any food yet" : `${usedInText(g)}: ${usedBy.join(", ")}`}
                  </span>
                  {problem && !isUnfinishedGroup(g) ? <span className="block text-sm font-medium text-danger" role="alert">{problem}</span> : null}
                  {modifierGroupMaxWarning(g) ? (
                    <span className="block text-sm font-medium text-warning" role="status">{modifierGroupMaxWarning(g)}</span>
                  ) : null}
                </span>
                {canManage ? (
                  <span className="flex flex-wrap gap-1.5">
                    {canReorderGroups ? (
                      <>
                        <Button size="compact" variant="ghost" className="min-w-touch sm:min-w-10" disabled={busy || orderedGroups[0]?.id === g.id} aria-label={`Move ${g.name} up`} onClick={() => moveGroupGlobal(g, -1)}>
                          <ArrowUp className="h-4 w-4" aria-hidden />
                        </Button>
                        <Button size="compact" variant="ghost" className="min-w-touch sm:min-w-10" disabled={busy || orderedGroups[orderedGroups.length - 1]?.id === g.id} aria-label={`Move ${g.name} down`} onClick={() => moveGroupGlobal(g, 1)}>
                          <ArrowDown className="h-4 w-4" aria-hidden />
                        </Button>
                      </>
                    ) : null}
                    <Button
                      size="compact"
                      variant="outline"
                      className="whitespace-nowrap"
                      aria-expanded={editingId === g.id}
                      onClick={() => { setEditingId(editingId === g.id ? null : g.id); setCreating(false); }}
                    >
                      {isUnfinishedGroup(g) ? `Finish “${g.name}”` : "Change"}
                    </Button>
                    <Button
                      size="compact"
                      variant="ghost"
                      className="whitespace-nowrap"
                      disabled={busy}
                      aria-label={`Copy ${g.name}`}
                      onClick={() =>
                        void act(
                          () => catalogApi.copyModifierGroup(g.id),
                          `Copy of “${g.name}” made. It is not used by any food yet — tap Change on the copy to pick its foods.`,
                        )
                      }
                    >
                      <Copy className="h-4 w-4 shrink-0" aria-hidden /> Copy
                    </Button>
                    <Button
                      size="compact"
                      variant="ghost"
                      className="whitespace-nowrap"
                      disabled={busy}
                      onClick={() =>
                        void act(
                          () => catalogApi.toggleModifierGroupStore(g.id, !g.isActive),
                          g.isActive
                            ? `“${g.name}” turned off for every food that uses it.`
                            : `“${g.name}” turned on again.`,
                          assignedIds(g),
                        )
                      }
                    >
                      {g.isActive ? "Turn off" : "Turn on"}
                    </Button>
                    <Button
                      size="compact"
                      variant="ghost"
                      className="whitespace-nowrap text-danger"
                      disabled={busy}
                      aria-label={`Delete ${g.name}`}
                      onClick={() => setDeleteTarget(g)}
                    >
                      <Trash2 className="h-4 w-4 shrink-0" aria-hidden /> Delete
                    </Button>
                  </span>
                ) : null}
              </div>
              {editingId === g.id && canManage ? (
                <EditGroupPanel
                  group={g}
                  foods={foods}
                  existingNames={(groups.data ?? []).filter((x) => x.id !== g.id).map((x) => x.name)}
                  busy={busy}
                  act={act}
                  onClose={() => setEditingId(null)}
                />
              ) : null}
            </li>
          );
        })}
      </ul>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={deleteTarget ? `Delete “${deleteTarget.name}” for every food?` : "Delete these extra choices?"}
        body={
          deleteTarget
            ? addonGroupUsedByNames(deleteTarget).length > 0
              ? `These extra choices are used by: ${addonGroupUsedByNames(deleteTarget).join(", ")}. Deleting removes it and all its choices from every one of those foods. Old orders stay correct. To take it off one food only, remove it on that food instead.`
              : "These extra choices will be deleted. No food uses them yet. Old orders stay correct."
            : ""
        }
        confirmLabel="Yes, delete"
        destructive
        busy={busy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (target)
            void act(
              () => catalogApi.deleteModifierGroupStore(target.id),
              `“${target.name}” deleted.`,
              assignedIds(target),
            );
        }}
      />
    </div>
  );
}

type ActFn = (
  fn: () => Promise<unknown>,
  ok: string,
  affectedProductIds?: readonly string[],
) => Promise<boolean>;

/** Tick which foods use a group. Deals are never offered (no add-ons). */
function FoodPicker({
  foods,
  selected,
  onChange,
  idPrefix,
}: {
  foods: ProductDto[];
  selected: string[];
  onChange: (next: string[]) => void;
  idPrefix: string;
}) {
  const [search, setSearch] = useState("");
  const matching = foods.filter((f) => f.name.toLowerCase().includes(search.trim().toLowerCase()));
  const shown = matching.slice(0, 60);
  const tickedHidden = foods.filter((f) => selected.includes(f.id) && !shown.some((s) => s.id === f.id));
  return (
    <div className="mb-4">
      <p className="mb-1 text-sm font-semibold text-ink">
        Which foods use these choices?{" "}
        <span className="font-normal text-muted">
          ({selected.length} ticked)
        </span>
      </p>
      <Input
        id={`${idPrefix}-food-search`}
        aria-label="Find a food"
        placeholder="Find a food…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="mb-2 max-w-[320px]"
      />
      {foods.length === 0 ? (
        <p className="text-sm text-muted">No foods yet. Add foods first, then come back and tick them here.</p>
      ) : (
        <ul className="max-h-64 space-y-1 overflow-auto rounded-card border border-line p-2">
          {shown.map((f) => (
            <li key={f.id}>
              <label className="flex min-h-touch items-center gap-2 rounded-control px-2">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0"
                  checked={selected.includes(f.id)}
                  onChange={(e) =>
                    onChange(e.target.checked ? [...selected, f.id] : selected.filter((x) => x !== f.id))
                  }
                />
                <span className="min-w-0 break-words">
                  {f.name}
                  {!f.isActive ? <span className="text-sm text-muted"> (not selling)</span> : null}
                </span>
              </label>
            </li>
          ))}
          {shown.length === 0 ? <li className="px-2 py-1 text-sm text-muted">No food with that name.</li> : null}
        </ul>
      )}
      {matching.length > shown.length ? (
        <p className="mt-1 text-sm text-muted" role="status">
          Showing the first {shown.length} of {matching.length} foods — search to find more.
        </p>
      ) : null}
      {tickedHidden.length > 0 ? (
        <p className="mt-1 text-sm font-medium text-brand-deep" role="status">
          Also ticked, not shown above: {tickedHidden.map((f) => f.name).join(", ")}.
        </p>
      ) : null}
    </div>
  );
}

function RulesFields({
  idPrefix,
  name,
  setName,
  rule,
  setRule,
}: {
  idPrefix: string;
  name: string;
  setName: (v: string) => void;
  rule: PickRule;
  setRule: (rule: PickRule) => void;
}) {
  return (
    <>
      <Field label="Name" htmlFor={`${idPrefix}-name`} helper="For example: Drink choice, Extra cheese, Sauce.">
        <Input
          id={`${idPrefix}-name`}
          maxLength={CATALOG_LIMITS.groupName}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Drink choice"
          className="max-w-[320px]"
        />
      </Field>
      <PickRuleFields idPrefix={idPrefix} rule={rule} onChange={setRule} />
    </>
  );
}

function rulesProblem(name: string, rule: PickRule): string | null {
  if (!name.trim()) return "Please write a name, like Drink choice.";
  return pickRuleProblem(rule);
}

function CreateGroupPanel({
  foods,
  existingGroups,
  onUseExisting,
  nextOrder,
  busy,
  act,
  onClose,
}: {
  foods: ProductDto[];
  existingGroups: ModifierGroupDto[];
  onUseExisting: (group: ModifierGroupDto) => void;
  nextOrder: number;
  busy: boolean;
  act: ActFn;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [rule, setRule] = useState<PickRule>({ isRequired: false, minSelections: 0, maxSelections: 1 });
  const [duplicate, setDuplicate] = useState<ModifierGroupDto | null>(null);
  const [choices, setChoices] = useState<{ name: string; price: string }[]>([{ name: "", price: "" }]);
  const [selectedFoods, setSelectedFoods] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  // Create is two calls (make group, then tick foods). Remember the
  // made group's id so a failed assign retries only the assign instead
  // of hitting the duplicate-name refusal on a second create.
  const createdGroupId = useRef<string | null>(null);
  const dirty =
    name.trim() !== "" || rule.isRequired || rule.minSelections !== 0 || rule.maxSelections !== 1 ||
    selectedFoods.length > 0 ||
    choices.some((c) => c.name.trim() !== "" || c.price.trim() !== "");
  const unsavedDialog = useUnsavedGuard(dirty);
  const maxWarning = modifierGroupMaxWarning({
    name: name.trim() || "These choices",
    maxSelections: rule.maxSelections,
    modifiers: choices.filter((c) => c.name.trim() !== "").map(() => ({ isActive: true })),
  });

  const save = () => {
    const problem = rulesProblem(name, rule);
    if (problem) { setError(problem); return; }
    setDuplicate(null);
    const knownDuplicate = existingGroups.find(
      (g) => g.name.trim().toLowerCase() === name.trim().toLowerCase(),
    );
    if (!createdGroupId.current && knownDuplicate) {
      setDuplicate(knownDuplicate);
      setError(`You already have extra choices called “${knownDuplicate.name}”.`);
      return;
    }
    const cleanChoices: { name: string; priceDelta: number; displayOrder: number }[] = [];
    const seen = new Set<string>();
    for (const [index, choice] of choices.entries()) {
      if (!choice.name.trim() && choice.price.trim() === "") continue;
      if (!choice.name.trim()) { setError("Every choice needs a name, like Coke."); return; }
      if (seen.has(choice.name.trim().toLowerCase())) {
        setError(`“${choice.name.trim()}” is in the list twice. Keep it once.`);
        return;
      }
      seen.add(choice.name.trim().toLowerCase());
      const parsed = parseMoney(choice.price, { allowEmpty: true, label: `extra price for ${choice.name.trim()}` });
      if ("error" in parsed) { setError(parsed.error); return; }
      cleanChoices.push({ name: choice.name.trim(), priceDelta: parsed.value ?? 0, displayOrder: index });
    }
    if (cleanChoices.length === 0) {
      setError("Add at least one choice customers can pick, like Coke.");
      return;
    }
    if (cleanChoices.length < rule.minSelections) {
      setError(
        `Customers must pick at least ${rule.minSelections}, so add at least ${rule.minSelections} choices — or change how many they must pick.`,
      );
      return;
    }
    setError(null);
    const doSave = () =>
      void act(
        async () => {
          if (!createdGroupId.current) {
            const created = await catalogApi.createModifierGroupStore({
              name: name.trim(),
              isRequired: rule.isRequired,
              minSelections: rule.minSelections,
              maxSelections: rule.maxSelections,
              displayOrder: nextOrder,
              choices: cleanChoices,
            });
            createdGroupId.current = created.id;
          }
          if (selectedFoods.length > 0) {
            try {
              await catalogApi.setModifierGroupProducts(createdGroupId.current, selectedFoods);
            } catch (e) {
              setError(
                "The extra choices were made, but putting them on the ticked foods failed. Tap “Save extra choices” again to retry only that step — they will not be made twice. Changes to the name, rules or choices above are not saved by that retry; use Change on them for those.",
              );
              throw e;
            }
          }
          return selectedFoods.length > 0
            ? `“${name.trim()}” added and put on ${selectedFoods.length} food${selectedFoods.length === 1 ? "" : "s"}.`
            : `“${name.trim()}” added. No food uses it yet — tap Change on it to pick foods.`;
        },
        `“${name.trim()}” added.`,
        selectedFoods,
      ).then((ok) => { if (ok) onClose(); });
    if (cleanChoices.some((c) => c.priceDelta === 0)) {
      confirmZero("One or more choices will be free for customers. Is that right?", doSave);
      return;
    }
    doSave();
  };

  return (
    <div className="mb-5 rounded-card border-2 border-brand/40 bg-surface p-4">
      <h2 className="mb-3 text-base font-semibold">Add extra choices</h2>
      {error ? (
        <div className="mb-3">
          <ErrorState message={error} />
          {duplicate ? (
            <Button variant="outline" className="mt-2" onClick={() => onUseExisting(duplicate)}>
              Use the existing “{duplicate.name}”{groupStateSuffix(duplicate)}
            </Button>
          ) : null}
        </div>
      ) : null}
      <RulesFields idPrefix="new-group" name={name} setName={setName} rule={rule} setRule={setRule} />
      <p className="mb-2 text-sm font-semibold text-ink">Choices</p>
      <ul className="mb-2 space-y-2">
        {choices.map((choice, index) => (
          <li key={index} className="flex flex-wrap items-end gap-2">
            <InlineField label={`Choice ${index + 1} name`} htmlFor={`new-group-choice-name-${index}`}>
              <Input
                id={`new-group-choice-name-${index}`}
                maxLength={CATALOG_LIMITS.modifierName}
                placeholder="Choice name, e.g. Coke"
                value={choice.name}
                onChange={(e) => setChoices((cs) => cs.map((c, i) => (i === index ? { ...c, name: e.target.value } : c)))}
                className="max-w-[240px]"
              />
            </InlineField>
            <InlineField label={`Extra price for choice ${index + 1} (${currencyLabel()})`} htmlFor={`new-group-choice-price-${index}`}>
              <Input
                id={`new-group-choice-price-${index}`}
                type="number" inputMode="decimal" min={0} step="0.01"
                placeholder={`Extra ${currencyLabel()} (0 = free)`}
                value={choice.price}
                onChange={(e) => setChoices((cs) => cs.map((c, i) => (i === index ? { ...c, price: e.target.value } : c)))}
                className="max-w-[170px]"
              />
            </InlineField>
            {choices.length > 1 ? (
              <Button
                size="compact" variant="ghost" className="text-danger"
                aria-label={`Remove choice ${index + 1}`}
                onClick={() => setChoices((cs) => cs.filter((_, i) => i !== index))}
              >
                Remove
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <Button
        size="compact" variant="outline" className="mb-4"
        onClick={() => setChoices((cs) => [...cs, { name: "", price: "" }])}
      >
        <Plus className="h-4 w-4" aria-hidden /> Add another choice
      </Button>
      {maxWarning ? (
        <p className="mb-3 text-sm font-medium text-warning" role="status">{maxWarning}</p>
      ) : null}
      <FoodPicker foods={foods} selected={selectedFoods} onChange={setSelectedFoods} idPrefix="new-group" />
      <div className="flex flex-wrap gap-2">
        <Button size="compact" disabled={busy || !name.trim()} onClick={save}>
          {busy ? "Saving…" : "Save extra choices"}
        </Button>
        <Button size="compact" variant="ghost" onClick={() => (dirty ? setConfirmClose(true) : onClose())}>Go back</Button>
        {/* A new group is not persisted until save succeeds (then this
            panel closes), so it must never read "saved" here: pristine
            shows no status, typed work shows unsaved, saving shows saving. */}
        {busy || dirty ? (
          <SaveStatus state={busy ? "saving" : "unsaved"} what="Extra choices" />
        ) : null}
      </div>
      {unsavedDialog}
      <ConfirmDialog
        open={confirmClose}
        title="Leave without saving?"
        body="These new extra choices are not saved yet. If you go back now, what you typed will be lost."
        confirmLabel="Yes, go back"
        destructive
        onClose={() => setConfirmClose(false)}
        onConfirm={() => { setConfirmClose(false); onClose(); }}
      />
      {zeroDialog}
    </div>
  );
}

function EditGroupPanel({
  group,
  foods,
  existingNames,
  busy,
  act,
  onClose,
}: {
  group: ModifierGroupDto;
  foods: ProductDto[];
  existingNames: string[];
  busy: boolean;
  act: ActFn;
  onClose: () => void;
}) {
  const [name, setName] = useState(group.name);
  const [rule, setRule] = useState<PickRule>({
    isRequired: group.isRequired,
    minSelections: group.minSelections,
    maxSelections: group.maxSelections,
  });
  const [selectedFoods, setSelectedFoods] = useState<string[]>(
    (group.assignedProducts ?? []).map((p) => p.productId),
  );
  const [error, setError] = useState<string | null>(null);
  const [newChoice, setNewChoice] = useState({ name: "", price: "" });
  const [editingChoiceId, setEditingChoiceId] = useState<string | null>(null);
  const [choiceDraft, setChoiceDraft] = useState({ name: "", price: "" });
  const [deleteChoice, setDeleteChoice] = useState<ModifierDto | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const dirty =
    name !== group.name ||
    rule.isRequired !== group.isRequired ||
    rule.minSelections !== group.minSelections ||
    rule.maxSelections !== group.maxSelections ||
    [...selectedFoods].sort().join(",") !==
      (group.assignedProducts ?? []).map((p) => p.productId).sort().join(",") ||
    newChoice.name.trim() !== "" ||
    newChoice.price.trim() !== "" ||
    editingChoiceId !== null;
  const unsavedDialog = useUnsavedGuard(dirty);
  const maxWarning = modifierGroupMaxWarning({
    name: name.trim() || group.name,
    maxSelections: rule.maxSelections,
    modifiers: group.modifiers,
  });
  const warning = sharedGroupWarning(group);
  // Choice edits affect only foods already using the group. The group
  // save also affects foods being ticked/unticked in this panel.
  const affected = useMemo(
    () => (group.assignedProducts ?? []).map((p) => p.productId),
    [group.assignedProducts],
  );
  const saveAffected = useMemo(
    () => [...new Set([...affected, ...selectedFoods])],
    [affected, selectedFoods],
  );
  const choices = sortByDisplayOrder(group.modifiers);

  const saveGroup = () => {
    const problem = rulesProblem(name, rule) ?? minVsActiveProblem(rule, group.modifiers);
    if (problem) { setError(problem); return; }
    if (existingNames.some((n) => n.trim().toLowerCase() === name.trim().toLowerCase())) {
      setError(`You already have extra choices called “${name.trim()}”. Pick a different name.`);
      return;
    }
    setError(null);
    void act(
      async () => {
        await catalogApi.updateModifierGroupStore(group.id, {
          name: name.trim(),
          isRequired: rule.isRequired,
          minSelections: rule.minSelections,
          maxSelections: rule.maxSelections,
          displayOrder: group.displayOrder,
          concurrencyStamp: group.concurrencyStamp ?? null,
        });
        const before = (group.assignedProducts ?? []).map((p) => p.productId).sort().join(",");
        if (before !== [...selectedFoods].sort().join(","))
          await catalogApi.setModifierGroupProducts(group.id, selectedFoods);
      },
      `“${name.trim()}” saved.`,
      saveAffected,
    ).then((ok) => { if (ok) onClose(); });
  };

  const moveChoice = (choice: ModifierDto, dir: -1 | 1) => {
    const plan = planMove(choices, choice.id, dir);
    if (!plan) return;
    const byId = new Map(choices.map((c) => [c.id, c]));
    void act(
      async () => {
        for (const u of plan.updates) {
          const target = byId.get(u.id);
          if (target)
            await catalogApi.updateModifierStore(group.id, u.id, {
              name: target.name,
              priceDelta: target.priceDelta,
              displayOrder: u.displayOrder,
              concurrencyStamp: target.concurrencyStamp ?? null,
            });
        }
      },
      "Choice order changed.",
      affected,
    );
  };

  return (
    <div className="mt-3 border-t border-line pt-3">
      <h3 className="mb-2 font-semibold">Change “{group.name}”</h3>
      {warning ? (
        <p className="mb-3 rounded-card border border-warning/50 bg-warning/10 p-3" role="status">
          {warning}
        </p>
      ) : (
        <p className="mb-3 text-sm text-muted">No food uses these choices yet, so changing them affects no food.</p>
      )}
      {error ? <div className="mb-3"><ErrorState message={error} /></div> : null}
      <p className="mb-2 text-sm font-medium">{usedInText(group)}</p>
      <RulesFields idPrefix={`group-${group.id}`} name={name} setName={setName} rule={rule} setRule={setRule} />
      {maxWarning ? (
        <p className="mb-3 text-sm font-medium text-warning" role="status">{maxWarning}</p>
      ) : null}
      <FoodPicker foods={foods} selected={selectedFoods} onChange={setSelectedFoods} idPrefix={`group-${group.id}`} />
      <div className="mb-5 flex flex-wrap gap-2">
        <Button size="compact" disabled={busy || !name.trim()} onClick={saveGroup}>
          {busy ? "Saving…" : "Save extra choices"}
        </Button>
        <Button size="compact" variant="ghost" onClick={() => (dirty ? setConfirmClose(true) : onClose())}>Go back</Button>
        <SaveStatus state={busy ? "saving" : dirty ? "unsaved" : "saved"} what="Extra choices" />
      </div>
      {unsavedDialog}
      <ConfirmDialog
        open={confirmClose}
        title="Leave without saving?"
        body="Your changes to these extra choices are not saved yet. If you go back now, they will be lost."
        confirmLabel="Yes, go back"
        destructive
        onClose={() => setConfirmClose(false)}
        onConfirm={() => { setConfirmClose(false); onClose(); }}
      />

      <p className="mb-2 text-sm font-semibold text-ink">Choices customers pick</p>
      {isUnfinishedGroup(group) ? (
        <p className="mb-3 rounded-card border border-warning/50 bg-warning/10 p-3" role="alert">
          {group.isActive
            ? "Not finished — no choice customers can pick yet. Add a choice below to finish it. Until then, a selling food using it cannot go live on the menu."
            : "Off and not finished — customers will not see it until it is turned on and a choice is added below."}
        </p>
      ) : null}
      <ul className="mb-3 space-y-2">
        {choices.map((choice) => (
          <li key={choice.id} className="flex flex-wrap items-center gap-2 rounded-card border border-line px-3 py-2">
            {editingChoiceId === choice.id ? (
              <>
                <InlineField label="Choice name" htmlFor={`choice-edit-name-${choice.id}`}>
                  <Input
                    id={`choice-edit-name-${choice.id}`} maxLength={CATALOG_LIMITS.modifierName}
                    value={choiceDraft.name}
                    onChange={(e) => setChoiceDraft((d) => ({ ...d, name: e.target.value }))}
                    className="max-w-[200px]" autoFocus
                  />
                </InlineField>
                <InlineField label={`Extra price (${currencyLabel()})`} htmlFor={`choice-edit-price-${choice.id}`} helper="0 means free.">
                  <Input
                    id={`choice-edit-price-${choice.id}`} type="number" inputMode="decimal" min={0} step="0.01"
                    value={choiceDraft.price}
                    onChange={(e) => setChoiceDraft((d) => ({ ...d, price: e.target.value }))}
                    className="max-w-[140px]"
                  />
                </InlineField>
                <Button
                  size="compact" disabled={busy || !choiceDraft.name.trim()}
                  onClick={() => {
                    const parsed = parseMoney(choiceDraft.price, { allowEmpty: true, label: "extra price" });
                    if ("error" in parsed) { setError(parsed.error); return; }
                    if (choices.some((c) => c.id !== choice.id && c.name.trim().toLowerCase() === choiceDraft.name.trim().toLowerCase())) {
                      setError(`“${group.name}” already has a choice called “${choiceDraft.name.trim()}”. Use a different name.`);
                      return;
                    }
                    const saveChoice = () =>
                      void act(
                        () =>
                          catalogApi.updateModifierStore(group.id, choice.id, {
                            name: choiceDraft.name.trim(),
                            priceDelta: parsed.value ?? 0,
                            displayOrder: choice.displayOrder,
                            concurrencyStamp: choice.concurrencyStamp ?? null,
                          }),
                        `Choice “${choiceDraft.name.trim()}” saved.`,
                        affected,
                      ).then((ok) => { if (ok) setEditingChoiceId(null); });
                    if ((parsed.value ?? 0) === 0) {
                      confirmZero(`${choiceDraft.name.trim()} will be free for customers. Is that right?`, saveChoice);
                      return;
                    }
                    saveChoice();
                  }}
                >
                  Save choice
                </Button>
                <Button size="compact" variant="ghost" onClick={() => setEditingChoiceId(null)}>Go back</Button>
              </>
            ) : (
              <>
                <span className="min-w-0 flex-1 basis-40">
                  {choice.name} — {choice.priceDelta > 0 ? `+${money(choice.priceDelta)}` : "free"}
                  {!choice.isActive ? <span className="text-muted"> (off)</span> : null}
                </span>
                <span className="flex flex-wrap gap-1">
                  <Button size="compact" variant="ghost" className="min-w-touch px-1" aria-label={`Move choice ${choice.name} up`} disabled={busy} onClick={() => moveChoice(choice, -1)}>
                    <ArrowUp className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button size="compact" variant="ghost" className="min-w-touch px-1" aria-label={`Move choice ${choice.name} down`} disabled={busy} onClick={() => moveChoice(choice, 1)}>
                    <ArrowDown className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button
                    size="compact" variant="ghost" disabled={busy}
                    onClick={() => { setChoiceDraft({ name: choice.name, price: String(choice.priceDelta) }); setEditingChoiceId(choice.id); }}
                  >
                    Change
                  </Button>
                  <Button
                    size="compact" variant="ghost" disabled={busy}
                    onClick={() =>
                      void act(
                        () => catalogApi.toggleModifierStore(group.id, choice.id, !choice.isActive),
                        choice.isActive ? `Choice “${choice.name}” turned off.` : `Choice “${choice.name}” turned on.`,
                        affected,
                      )
                    }
                  >
                    {choice.isActive ? "Turn off" : "Turn on"}
                  </Button>
                  <Button
                    size="compact" variant="ghost" className="text-danger" disabled={busy}
                    aria-label={`Delete choice ${choice.name}`}
                    onClick={() => setDeleteChoice(choice)}
                  >
                    Delete
                  </Button>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-end gap-2">
        <InlineField label="New choice name" htmlFor={`new-choice-name-${group.id}`}>
          <Input
            id={`new-choice-name-${group.id}`}
            maxLength={CATALOG_LIMITS.modifierName}
            placeholder="Choice name, e.g. Extra cheese"
            value={newChoice.name}
            onChange={(e) => setNewChoice((c) => ({ ...c, name: e.target.value }))}
            className="max-w-[240px]"
          />
        </InlineField>
        <InlineField label={`Extra price (${currencyLabel()})`} htmlFor={`new-choice-price-${group.id}`}>
          <Input
            id={`new-choice-price-${group.id}`}
            type="number" inputMode="decimal" min={0} step="0.01"
            placeholder={`Extra ${currencyLabel()} (0 = free)`}
            value={newChoice.price}
            onChange={(e) => setNewChoice((c) => ({ ...c, price: e.target.value }))}
            className="max-w-[170px]"
          />
        </InlineField>
        <Button
          size="compact" disabled={busy || !newChoice.name.trim()}
          onClick={() => {
            const parsed = parseMoney(newChoice.price, { allowEmpty: true, label: "extra price" });
            if ("error" in parsed) { setError(parsed.error); return; }
            const choiceName = newChoice.name.trim();
            if (choices.some((c) => c.name.trim().toLowerCase() === choiceName.toLowerCase())) {
              setError(`“${group.name}” already has a choice called “${choiceName}”. Use a different name.`);
              return;
            }
            const addChoice = () =>
              void act(
                () =>
                  catalogApi.createModifierStore(group.id, {
                    name: choiceName,
                    priceDelta: parsed.value ?? 0,
                    displayOrder: nextDisplayOrder(choices),
                  }),
                `Choice “${choiceName}” added.`,
                affected,
              ).then((ok) => { if (ok) setNewChoice({ name: "", price: "" }); });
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
      <ConfirmDialog
        open={deleteChoice !== null}
        title="Delete this choice?"
        body={
          deleteChoice
            ? warning
              ? `“${deleteChoice.name}” will be removed for every food that uses “${group.name}”. Old orders stay correct.`
              : `“${deleteChoice.name}” will be removed. Old orders stay correct.`
            : ""
        }
        confirmLabel="Yes, delete choice"
        destructive
        busy={busy}
        onClose={() => setDeleteChoice(null)}
        onConfirm={() => {
          const target = deleteChoice;
          setDeleteChoice(null);
          if (target)
            void act(
              () => catalogApi.deleteModifierStore(group.id, target.id),
              `Choice “${target.name}” deleted.`,
              affected,
            );
        }}
      />
      {zeroDialog}
    </div>
  );
}
