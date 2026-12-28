import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, Switch } from "@/components/ui/misc";
import { ErrorState, InlineField, problemMessage } from "@/components/shared";
import { currencyLabel, money } from "@/lib/format";
import { catalogApi, type ModifierGroupDto } from "./api";
import { CATALOG_LIMITS, addonGroupUsedByNames, filterAddonGroups, parseMoney, sortByDisplayOrder } from "./menuLogic";
import { useZeroPriceConfirm } from "./catalogUi";
import type { TypedExtraChoicesDraft } from "./productDraft";

/**
 * Extra choices (modifier groups) shared building blocks — Phase 2
 * food → extra-choices chain.
 *
 * Contract truth (verified against the backend): a group is store-scoped
 * and reusable, group + choices save in ONE store-level call, and a group
 * attaches to a food by replace-set. So extra choices can be built before
 * a new food is first saved, carried in form state, and attached right
 * after the food is created. A group left unassigned is simply reusable
 * later; on its own it never stops a menu going live. Only an active
 * group with no pickable choice, attached to a selling food on the menu,
 * blocks publishing.
 */

export interface PickRule {
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
}

export type PickPreset = "must-one" | "must-up-to" | "may-up-to" | "exactly" | "other";

/**
 * Which plain-words preset a saved rule reads as. Order-time enforcement
 * uses fewest/most only, so the triple is always set consistently —
 * "must pick" is never the required flag alone. A triple no preset can
 * say (e.g. fewest 2, most 3) reads as Other, so no saved state becomes
 * unrepresentable.
 */
export function presetOfRule(rule: PickRule): { preset: PickPreset; n: number } {
  const { isRequired, minSelections: min, maxSelections: max } = rule;
  if (isRequired && min === 1 && max === 1) return { preset: "must-one", n: 1 };
  if (!isRequired && min === 0 && max >= 1) return { preset: "may-up-to", n: max };
  if (isRequired && min === 1 && max >= 2) return { preset: "must-up-to", n: max };
  if (isRequired && min >= 2 && min === max) return { preset: "exactly", n: min };
  return { preset: "other", n: Math.max(max, 1) };
}

/** The consistent isRequired/fewest/most triple a preset stands for. */
export function ruleForPreset(preset: PickPreset, n: number, other: PickRule): PickRule {
  const count = Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
  switch (preset) {
    case "must-one":
      return { isRequired: true, minSelections: 1, maxSelections: 1 };
    case "must-up-to":
      return { isRequired: true, minSelections: 1, maxSelections: Math.max(count, 2) };
    case "may-up-to":
      return { isRequired: false, minSelections: 0, maxSelections: count };
    case "exactly":
      return { isRequired: true, minSelections: count, maxSelections: count };
    case "other":
      return other;
  }
}

/** Plain-words problem with a pick rule, mirroring backend validation. */
export function pickRuleProblem(rule: PickRule): string | null {
  if (!Number.isInteger(rule.minSelections) || !Number.isInteger(rule.maxSelections))
    return "Fewest and most choices must be whole numbers, like 1 or 2.";
  if (rule.maxSelections < 1 || rule.minSelections < 0 || rule.minSelections > rule.maxSelections)
    return "Check the choices: most must be at least 1, and fewest cannot be more than most.";
  if (rule.isRequired && rule.minSelections < 1)
    return "“Customer must choose” needs fewest choices of at least 1.";
  return null;
}

/** How the rule reads to the owner, in the preset words. */
export function pickRuleSummary(rule: PickRule): string {
  const { preset, n } = presetOfRule(rule);
  switch (preset) {
    case "must-one":
      return "Customer must pick one";
    case "must-up-to":
      return `Customer must pick at least one, up to ${n}`;
    case "may-up-to":
      return n === 1 ? "Customer may pick one, or skip" : `Customer may pick up to ${n}, or skip`;
    case "exactly":
      return `Customer must pick exactly ${n}`;
    case "other":
      return rule.minSelections > 0
        ? `Customer must pick at least ${rule.minSelections}, at most ${rule.maxSelections}`
        : `Customer may pick up to ${rule.maxSelections}`;
  }
}

/** Plain state suffix for a group named in a button/label, so an
 *  off or unfinished group is never offered as if it were ready. */
export function groupStateSuffix(group: {
  isActive: boolean;
  modifiers: readonly { isActive: boolean }[];
}): string {
  const parts: string[] = [];
  if (!group.isActive) parts.push("off");
  if (isUnfinishedGroup(group)) parts.push("not finished");
  return parts.length > 0 ? ` (${parts.join(", ")})` : "";
}

/** Mirror check for editing a group's rule: customers cannot be
 *  asked to pick more choices than are on (the publish blocker, and
 *  the same check the make-new forms run). Null when pickable. */
export function minVsActiveProblem(
  rule: PickRule,
  modifiers: readonly { isActive: boolean }[],
): string | null {
  const active = modifiers.filter((m) => m.isActive).length;
  if (rule.minSelections <= active) return null;
  return `Customers must pick at least ${rule.minSelections}, but only ${active} choice${active === 1 ? " is" : "s are"} on — turn more choices on, add a choice, or change how many they must pick.`;
}

/** A group with no choice a customer can pick is not finished yet. */
export function isUnfinishedGroup(group: { modifiers: readonly { isActive: boolean }[] }): boolean {
  return !group.modifiers.some((m) => m.isActive);
}

/** Reuse made visible at the edit point: how many foods a change touches. */
export function usedInText(group: { assignedProducts?: readonly { productId: string; productName: string }[] | null }): string {
  const count = (group.assignedProducts ?? []).length;
  if (count === 0) return "Not used by any food yet";
  if (count === 1) return "Used in 1 food — changing it changes that food";
  return `Used in ${count} foods — changing it changes all ${count}`;
}

/** Extra-choices names per food, for showing under a food in a list. */
export function extraChoiceNamesByProduct(
  groups: readonly ModifierGroupDto[],
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const group of sortByDisplayOrder(groups)) {
    const label = `${group.name}${group.isActive ? "" : " (off)"}${isUnfinishedGroup(group) ? " (not finished)" : ""}`;
    for (const assigned of group.assignedProducts ?? []) {
      const names = map.get(assigned.productId) ?? [];
      names.push(label);
      map.set(assigned.productId, names);
    }
  }
  return map;
}

const PRESET_OPTIONS: { value: PickPreset; label: string; needsN: boolean; nLabel: string }[] = [
  { value: "must-one", label: "Must pick one", needsN: false, nLabel: "" },
  { value: "must-up-to", label: "Must pick up to", needsN: true, nLabel: "Most they can pick" },
  { value: "may-up-to", label: "May pick up to", needsN: true, nLabel: "Most they can pick" },
  { value: "exactly", label: "Pick exactly", needsN: true, nLabel: "How many they must pick" },
  { value: "other", label: "Other (fewest/most)", needsN: false, nLabel: "" },
];

/**
 * Must-pick / may-pick presets replacing the raw fewest/most boxes, with a
 * worked dish example. Other keeps fewest/most for saved rules no preset
 * can say. Every change reports the whole consistent triple.
 */
export function PickRuleFields({
  idPrefix,
  rule,
  onChange,
  disabled = false,
}: {
  idPrefix: string;
  rule: PickRule;
  onChange: (rule: PickRule) => void;
  disabled?: boolean;
}) {
  const initial = presetOfRule(rule);
  const [preset, setPreset] = useState<PickPreset>(initial.preset);
  const [nText, setNText] = useState(String(initial.n));
  const [other, setOther] = useState<PickRule>(rule);

  const emit = (nextPreset: PickPreset, nextN: string, nextOther: PickRule) => {
    const n = /^\d+$/.test(nextN.trim()) ? Number(nextN.trim()) : 1;
    onChange(ruleForPreset(nextPreset, n, nextOther));
  };

  const current = ruleForPreset(preset, /^\d+$/.test(nText.trim()) ? Number(nText.trim()) : 1, other);
  const example =
    preset === "must-one"
      ? "Example: Chicken Karahi with “Drink choice” (Coke, Sprite, Water) — the customer must pick exactly one drink before ordering."
      : preset === "exactly"
        ? `Example: a deal with “Drink choice” — the customer must pick exactly ${current.maxSelections} choices, no more and no fewer.`
        : preset === "must-up-to"
          ? `Example: Chicken Karahi with “Extra with karahi” (Mint Raita, Fresh Salad, Drink) — the customer must pick at least one, and may pick up to ${current.maxSelections}. Picking more than one is allowed: each picked choice adds its own price.`
          : preset === "may-up-to"
            ? current.maxSelections > 1
              ? `Example: Chicken Karahi with “Extra with karahi” (Mint Raita, Fresh Salad, Drink) — the customer may skip, or pick up to ${current.maxSelections}. Picking more than one is allowed: each picked choice adds its own price.`
              : "Example: a burger with “Extra cheese” — the customer may add it, or skip it."
            : `Example: the customer must pick at least ${current.minSelections} and at most ${current.maxSelections} choices${current.maxSelections > 1 ? " — picking more than one is allowed, and each picked choice adds its own price" : ""}.`;

  return (
    <fieldset className="mb-3" disabled={disabled}>
      <legend className="mb-1 text-sm font-semibold text-ink">How many choices can the customer pick?</legend>
      <div className="space-y-1">
        {PRESET_OPTIONS.map((option) => (
          <label key={option.value} className="flex min-h-touch flex-wrap items-center gap-2 rounded-control px-2">
            <input
              type="radio"
              name={`${idPrefix}-pick-rule`}
              className="h-5 w-5 shrink-0"
              checked={preset === option.value}
              onChange={() => {
                setPreset(option.value);
                // Sensible starting numbers per preset, so the owner is
                // never left with a rule the preset words would misstate.
                const nextN =
                  option.value === "must-up-to" && Number(nText) < 2
                    ? "2"
                    : option.value === "exactly" && Number(nText) < 2
                      ? "2"
                      : nText;
                setNText(nextN);
                emit(option.value, nextN, other);
              }}
            />
            <span className="font-medium">{option.label}</span>
            {option.needsN && preset === option.value ? (
              <span className="flex items-center gap-2">
                <Input
                  id={`${idPrefix}-pick-n`}
                  aria-label={option.nLabel}
                  type="number"
                  inputMode="numeric"
                  min={option.value === "may-up-to" ? 1 : 2}
                  step={1}
                  value={nText}
                  onChange={(e) => {
                    setNText(e.target.value);
                    emit(preset, e.target.value, other);
                  }}
                  className="max-w-[90px]"
                />
                <span className="text-sm text-muted">{option.value === "exactly" ? "choices" : "choices"}</span>
              </span>
            ) : null}
          </label>
        ))}
      </div>
      {preset === "other" ? (
        <div className="mt-2 flex flex-wrap items-end gap-3 px-2">
          <InlineField label="Fewest choices" htmlFor={`${idPrefix}-min`} helper="0 means the customer may skip.">
            <Input
              id={`${idPrefix}-min`}
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={String(other.minSelections)}
              onChange={(e) => {
                const next = { ...other, minSelections: /^\d+$/.test(e.target.value.trim()) ? Number(e.target.value.trim()) : 0 };
                setOther(next);
                emit("other", nText, next);
              }}
              className="max-w-[120px]"
            />
          </InlineField>
          <InlineField label="Most choices" htmlFor={`${idPrefix}-max`} helper="The most a customer can pick.">
            <Input
              id={`${idPrefix}-max`}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={String(other.maxSelections)}
              onChange={(e) => {
                const next = { ...other, maxSelections: /^\d+$/.test(e.target.value.trim()) ? Number(e.target.value.trim()) : 1 };
                setOther(next);
                emit("other", nText, next);
              }}
              className="max-w-[120px]"
            />
          </InlineField>
          <div className="min-w-[200px]">
            <Switch
              checked={other.isRequired}
              onChange={(v) => {
                const next = { ...other, isRequired: v, minSelections: v && other.minSelections < 1 ? 1 : other.minSelections };
                setOther(next);
                emit("other", nText, next);
              }}
              label="Customer must choose"
            />
          </div>
        </div>
      ) : null}
      <p className="mt-1 px-2 text-sm text-muted">{example}</p>
    </fieldset>
  );
}

interface ChoiceDraft {
  name: string;
  price: string;
}

/**
 * Make new extra choices as one save: name + pick rule + choices go in a
 * single store-level call (at least one choice, and at least as many
 * choices as the rule makes the customer pick). When onAttach is given
 * the group is attached straight after; if attaching fails, retrying
 * retries only the attach — the group is never made twice. A name that
 * is already taken offers the existing extra choices instead.
 */
export function NewExtraChoicesForm({
  idPrefix,
  submitLabel,
  displayOrder = 0,
  existingGroups,
  onAttach,
  onDone,
  onUseExisting,
  onDirtyChange,
  initial,
  onDraftChange,
}: {
  idPrefix: string;
  submitLabel: string;
  displayOrder?: number;
  /** Groups already in the shop, for the duplicate-name offer. */
  existingGroups?: readonly ModifierGroupDto[];
  /** Attach the made group (e.g. to this food). Throwing keeps the form
   *  open with an attach-only retry. Omit to just carry the group. */
  onAttach?: (group: ModifierGroupDto) => Promise<void>;
  onDone: (group: ModifierGroupDto) => void;
  onUseExisting?: (group: ModifierGroupDto) => void;
  onDirtyChange?: (dirty: boolean) => void;
  /** Typed-but-unsaved choices restored from a kept draft (D3):
   *  shown typed again, still unsaved — saving stays the owner's
   *  explicit tap, never automatic. */
  initial?: TypedExtraChoicesDraft | null;
  /** Reports typed state for draft-keeping; null when pristine. */
  onDraftChange?: (draft: TypedExtraChoicesDraft | null) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [rule, setRule] = useState<PickRule>(
    initial?.rule ?? { isRequired: false, minSelections: 0, maxSelections: 1 },
  );
  const [choices, setChoices] = useState<ChoiceDraft[]>(
    initial && initial.choices.length > 0 ? initial.choices : [{ name: "", price: "" }],
  );
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<ModifierGroupDto | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // The group this form already made, remembered across an attach
  // failure so a retry attaches it instead of making a second one.
  const createdRef = useRef<ModifierGroupDto | null>(null);
  const [attachFailed, setAttachFailed] = useState(false);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  // Remount the preset fields when the form resets after a save.
  const [formRound, setFormRound] = useState(0);

  const dirty =
    name.trim() !== "" ||
    choices.some((c) => c.name.trim() !== "" || c.price.trim() !== "") ||
    rule.isRequired ||
    rule.minSelections !== 0 ||
    rule.maxSelections !== 1;
  const dirtyCallback = useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;
  useEffect(() => {
    dirtyCallback.current?.(dirty);
    return () => dirtyCallback.current?.(false);
  }, [dirty]);
  const draftCallback = useRef(onDraftChange);
  draftCallback.current = onDraftChange;
  useEffect(() => {
    draftCallback.current?.(dirty ? { name, rule, choices } : null);
  }, [dirty, name, rule, choices]);

  const reset = () => {
    setName("");
    setRule({ isRequired: false, minSelections: 0, maxSelections: 1 });
    setChoices([{ name: "", price: "" }]);
    setDuplicate(null);
    setAttachFailed(false);
    createdRef.current = null;
    setFormRound((r) => r + 1);
  };

  const findDuplicate = async (groupName: string): Promise<ModifierGroupDto | null> => {
    const known = (existingGroups ?? []).find(
      (g) => g.name.trim().toLowerCase() === groupName.trim().toLowerCase(),
    );
    if (known) return known;
    try {
      const all = await catalogApi.listModifierGroups();
      return all.find((g) => g.name.trim().toLowerCase() === groupName.trim().toLowerCase()) ?? null;
    } catch {
      return null;
    }
  };

  const submit = () => {
    if (busyRef.current) return;
    setError(null);
    setDuplicate(null);
    if (!createdRef.current) {
      if (!name.trim()) {
        setError("Please write a name, like Drink choice.");
        return;
      }
      const problem = pickRuleProblem(rule);
      if (problem) {
        setError(problem);
        return;
      }
    }
    const cleanChoices: { name: string; priceDelta: number; displayOrder: number }[] = [];
    const seen = new Set<string>();
    for (const [index, choice] of choices.entries()) {
      if (!choice.name.trim() && choice.price.trim() === "") continue;
      if (!choice.name.trim()) {
        setError("Every choice needs a name, like Coke.");
        return;
      }
      if (seen.has(choice.name.trim().toLowerCase())) {
        setError(`“${choice.name.trim()}” is in the list twice. Keep it once.`);
        return;
      }
      seen.add(choice.name.trim().toLowerCase());
      const parsed = parseMoney(choice.price, {
        allowEmpty: true,
        label: `extra price for ${choice.name.trim()}`,
      });
      if ("error" in parsed) {
        setError(parsed.error);
        return;
      }
      cleanChoices.push({ name: choice.name.trim(), priceDelta: parsed.value ?? 0, displayOrder: index });
    }
    if (!createdRef.current) {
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
    }
    const doSave = async () => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setError(null);
      try {
        if (!createdRef.current) {
          const knownDuplicate = await findDuplicate(name);
          if (knownDuplicate) {
            setDuplicate(knownDuplicate);
            setError(`You already have extra choices called “${knownDuplicate.name}”.`);
            return;
          }
          createdRef.current = await catalogApi.createModifierGroupStore({
            name: name.trim(),
            isRequired: rule.isRequired,
            minSelections: rule.minSelections,
            maxSelections: rule.maxSelections,
            displayOrder,
            choices: cleanChoices,
          });
        }
        const group = createdRef.current;
        if (onAttach) {
          try {
            await onAttach(group);
          } catch (e) {
            setAttachFailed(true);
            setError(
              `“${group.name}” was made and saved, but adding it here failed: ${problemMessage(e)} Tap “Try adding it again” — only that step is retried, and it will not be made twice.`,
            );
            return;
          }
        }
        reset();
        onDone(group);
      } catch (e) {
        const code = (e as { code?: unknown })?.code;
        if (code === "catalog.duplicate_modifier_group_name") {
          const existing = await findDuplicate(name);
          if (existing) {
            setDuplicate(existing);
            setError(`You already have extra choices called “${existing.name}”.`);
            return;
          }
        }
        setError(problemMessage(e));
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    };
    if (!createdRef.current && cleanChoices.some((c) => c.priceDelta === 0)) {
      confirmZero("One or more choices will be free for customers. Is that right?", () => void doSave());
      return;
    }
    void doSave();
  };

  return (
    <div>
      {error ? (
        <div className="mb-3">
          <ErrorState message={error} />
          {duplicate && onUseExisting ? (
            <Button
              variant="outline"
              className="mt-2"
              disabled={busy}
              onClick={() => {
                const existing = duplicate;
                reset();
                onUseExisting(existing);
              }}
            >
              Use the existing “{duplicate.name}”{groupStateSuffix(duplicate)}
            </Button>
          ) : null}
        </div>
      ) : null}
      <InlineField label="Extra choices name" htmlFor={`${idPrefix}-name`} example="Drink choice">
        <Input
          id={`${idPrefix}-name`}
          maxLength={CATALOG_LIMITS.groupName}
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={busy || attachFailed}
          className="max-w-[280px]"
        />
      </InlineField>
      <PickRuleFields
        key={formRound}
        idPrefix={idPrefix}
        rule={rule}
        onChange={setRule}
        disabled={busy || attachFailed}
      />
      <p className="mb-2 text-sm font-semibold text-ink">Choices customers pick</p>
      <ul className="mb-2 space-y-2">
        {choices.map((choice, index) => (
          <li key={index} className="flex flex-wrap items-end gap-2">
            <InlineField label={`Choice ${index + 1} name`} htmlFor={`${idPrefix}-choice-name-${index}`}>
              <Input
                id={`${idPrefix}-choice-name-${index}`}
                maxLength={CATALOG_LIMITS.modifierName}
                placeholder="Choice name, e.g. Coke"
                value={choice.name}
                disabled={busy || attachFailed}
                onChange={(e) =>
                  setChoices((cs) => cs.map((c, i) => (i === index ? { ...c, name: e.target.value } : c)))
                }
                className="max-w-[240px]"
              />
            </InlineField>
            <InlineField
              label={`Extra price for choice ${index + 1} (${currencyLabel()})`}
              htmlFor={`${idPrefix}-choice-price-${index}`}
              helper="0 means free."
            >
              <Input
                id={`${idPrefix}-choice-price-${index}`}
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                placeholder={`Extra ${currencyLabel()} (0 = free)`}
                value={choice.price}
                disabled={busy || attachFailed}
                onChange={(e) =>
                  setChoices((cs) => cs.map((c, i) => (i === index ? { ...c, price: e.target.value } : c)))
                }
                className="max-w-[170px]"
              />
            </InlineField>
            {choices.length > 1 ? (
              <Button
                size="compact"
                variant="ghost"
                className="text-danger"
                disabled={busy || attachFailed}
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
        size="compact"
        variant="outline"
        className="mb-3"
        disabled={busy || attachFailed}
        onClick={() => setChoices((cs) => [...cs, { name: "", price: "" }])}
      >
        <Plus className="h-4 w-4" aria-hidden /> Add another choice
      </Button>
      <div>
        <Button disabled={busy || (!attachFailed && !name.trim())} onClick={submit}>
          {busy ? "Saving…" : attachFailed ? "Try adding it again" : submitLabel}
        </Button>
      </div>
      {zeroDialog}
    </div>
  );
}

/**
 * Search-first reuse: pick extra choices already made in this shop.
 * Unfinished groups (no choice a customer can pick) say so, link to
 * finishing them, and warn before they are attached.
 */
export function ReuseExtraChoicesPicker({
  excludeIds,
  actionLabel,
  busy = false,
  onConfirm,
}: {
  excludeIds: readonly string[];
  actionLabel: string;
  busy?: boolean;
  /** Return true when the picked groups were taken (picker closes). */
  onConfirm: (groups: ModifierGroupDto[]) => Promise<boolean>;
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
    sortByDisplayOrder(allGroups.data ?? []).filter((g) => !excludeIds.includes(g.id)),
    search,
    "all",
  );
  const tickedUnfinished = available.filter(
    (g) => selected.includes(g.id) && g.isActive && isUnfinishedGroup(g),
  );
  const tickedOff = available.filter((g) => selected.includes(g.id) && !g.isActive);
  return (
    <div className="mb-2.5 rounded-control border border-line p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 basis-48 font-semibold">Use extra choices you already made</p>
        <Button size="compact" variant="outline" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "Hide choices" : "Pick choices"}
        </Button>
        <Link to="/app/menu/addons" className="text-sm font-semibold text-brand underline">
          All extra choices
        </Link>
      </div>
      {open ? (
        <div className="mt-3">
          <div className="relative mb-2">
            <Search className="absolute start-3 top-3 h-5 w-5 text-muted" aria-hidden />
            <Input
              aria-label="Find extra choices"
              placeholder="Find extra choices, a choice or a food…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="max-w-[360px] ps-10"
            />
          </div>
          {allGroups.isLoading ? <p className="text-sm text-muted">Loading your extra choices…</p> : null}
          {allGroups.isError ? (
            <ErrorState message="Your extra choices could not be loaded." onRetry={() => void allGroups.refetch()} />
          ) : null}
          {allGroups.data && available.length === 0 ? (
            <p className="text-sm text-muted">
              {search.trim()
                ? "Nothing with that name that is not already picked here."
                : "All your extra choices are already picked here. Make new ones below."}
            </p>
          ) : null}
          <ul className="max-h-64 space-y-1 overflow-auto">
            {available.map((g) => {
              const unfinished = isUnfinishedGroup(g);
              return (
                <li key={g.id}>
                  <label className="flex min-h-touch items-center gap-2 rounded-control px-2">
                    <input
                      type="checkbox"
                      className="h-5 w-5 shrink-0"
                      checked={selected.includes(g.id)}
                      onChange={(e) =>
                        setSelected((s) => (e.target.checked ? [...s, g.id] : s.filter((x) => x !== g.id)))
                      }
                    />
                    <span className="min-w-0 break-words">
                      <span className="font-semibold">{g.name}</span>{" "}
                      {!g.isActive ? <Badge tone="neutral">Off</Badge> : null}{" "}
                      {unfinished ? <Badge tone="warning">Not finished</Badge> : null}
                      <span className="block text-sm text-muted">
                        {pickRuleSummary(g)} ·{" "}
                        {sortByDisplayOrder(g.modifiers)
                          .map((m) => `${m.name}${m.priceDelta > 0 ? ` +${money(m.priceDelta)}` : " free"}${m.isActive ? "" : " (off)"}`)
                          .join(" · ") || "No choices yet"}
                      </span>
                      <span className="block text-sm text-muted">
                        {usedInText(g)}
                        {addonGroupUsedByNames(g).length > 0 ? `: ${addonGroupUsedByNames(g).join(", ")}` : ""}
                      </span>
                    </span>
                  </label>
                  {unfinished ? (
                    <p className="ms-9 text-sm text-muted">
                      {g.isActive
                        ? "Not finished — no choice customers can pick yet."
                        : "Off and not finished — customers will not see it until it is turned on and a choice is added."}{" "}
                      <Link to={`/app/menu/addons?group=${encodeURIComponent(g.id)}`} className="font-semibold text-brand underline">
                        Finish “{g.name}”
                      </Link>
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {tickedOff.length > 0 ? (
            <p className="mt-2 rounded-control border border-warning/50 bg-warning/10 p-2 text-sm font-medium" role="alert">
              {tickedOff.map((g) => `“${g.name}”`).join(", ")} {tickedOff.length === 1 ? "is" : "are"} turned
              off — customers will not see {tickedOff.length === 1 ? "it" : "them"} on the food until{" "}
              {tickedOff.length === 1 ? "it is" : "they are"} turned on again.
            </p>
          ) : null}
          {tickedUnfinished.length > 0 ? (
            <p className="mt-2 rounded-control border border-warning/50 bg-warning/10 p-2 text-sm font-medium" role="alert">
              {tickedUnfinished.map((g) => `“${g.name}”`).join(", ")} {tickedUnfinished.length === 1 ? "is" : "are"} not
              finished — no choice customers can pick yet. Until a choice is added, a selling food using{" "}
              {tickedUnfinished.length === 1 ? "it" : "them"} cannot go live on the menu.
            </p>
          ) : null}
          <Button
            size="compact"
            className="mt-2"
            disabled={busy || selected.length === 0}
            onClick={() =>
              void onConfirm(available.filter((g) => selected.includes(g.id))).then((ok) => {
                if (ok) {
                  setSelected([]);
                  setOpen(false);
                }
              })
            }
          >
            {actionLabel}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
