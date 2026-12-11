import { useMemo, useState, type FormEvent } from "react";
import { Check, Search } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Field } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Switch } from "@/components/ui/misc";
import { createFeature, updateFeature } from "./api";
import { knownFeatureKey, searchKnownFeatureKeys, type KnownFeatureKey } from "./featureKeys";
import {
  createFeatureBody,
  featureTypeName,
  updateFeatureBody,
  validateFeatureForm,
  type FeatureDto,
  type FeatureForm,
  type FeatureType,
} from "./planContract";
import { Feedback, errText } from "./shared";

const emptyForm: FeatureForm = {
  key: "",
  name: "",
  description: "",
  type: "Boolean",
  unit: "",
  publiclyDisplayed: true,
  unlimitedAllowed: false,
  mandatory: false,
};

function formFromFeature(f: FeatureDto): FeatureForm {
  return {
    key: f.key,
    name: f.name,
    description: f.description ?? "",
    type: featureTypeName(f.type),
    unit: f.unit ?? "",
    publiclyDisplayed: f.publiclyDisplayed,
    unlimitedAllowed: f.unlimitedAllowed,
    mandatory: f.mandatory === true,
  };
}

/**
 * Create / edit one catalogue feature. Used on the Features page and
 * inside the plan wizard (so a missing feature can be created mid-plan
 * without losing the wizard). Mount it only while open; state starts
 * fresh from `editing` each time.
 *
 * Creating starts from the list of keys the system actually reads
 * (featureKeys.ts): picking one fills key, name and kind, and the kind
 * stays locked — a known key created with the wrong kind can never be
 * fixed. A custom key is still possible, with a plain warning that the
 * system does not read it.
 */
export function FeatureFormDialog({
  existingFeatures,
  editing = null,
  onClose,
  onSaved,
}: {
  existingFeatures: FeatureDto[];
  editing?: FeatureDto | null;
  onClose: () => void;
  onSaved: (feature: FeatureDto, mode: "created" | "edited") => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState<FeatureForm>(() => (editing ? formFromFeature(editing) : emptyForm));
  const [customKey, setCustomKey] = useState(false);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const existingByKey = useMemo(
    () => new Map(existingFeatures.map((f) => [f.key.toLowerCase(), f])),
    [existingFeatures],
  );
  const known = knownFeatureKey(form.key);
  // A known key's kind is fixed by the system; never let it be created wrong.
  const typeLocked = !!editing || !!known;
  const groups = useMemo(() => searchKnownFeatureKeys(search), [search]);

  const liveErrors = validateFeatureForm(form, {
    keyRequired: !editing,
    existingKeys: editing ? undefined : existingByKey.keys(),
  });
  // Key problems (bad pattern, duplicate) show as soon as a key is typed;
  // the rest wait until Save is pressed, so the form does not shout early.
  const errors: Partial<Record<keyof FeatureForm, string>> = submitted
    ? liveErrors
    : { key: form.key.trim() ? liveErrors.key : undefined };

  const set = <K extends keyof FeatureForm>(key: K, value: FeatureForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setServerError(null);
  };

  function pick(k: KnownFeatureKey) {
    setPickedKey(k.key);
    setCustomKey(false);
    setServerError(null);
    setForm((f) => ({
      ...f,
      key: k.key,
      name: k.name,
      type: k.type,
      unit: k.unit ?? "",
      unlimitedAllowed: k.unlimitedAllowed === true,
    }));
  }

  function typeCustomKey(value: string) {
    const key = value.toLowerCase();
    const match = knownFeatureKey(key);
    setPickedKey(null);
    setServerError(null);
    setForm((f) => ({ ...f, key, ...(match ? { type: match.type } : {}) }));
  }

  const saveMut = useMutation({
    mutationFn: () =>
      editing
        ? updateFeature(editing.key, updateFeatureBody(form))
        : createFeature(createFeatureBody(form)),
    onSuccess: (feature) => {
      void qc.invalidateQueries({ queryKey: ["platform", "features"] });
      onSaved(feature, editing ? "edited" : "created");
    },
    // Shown inside this dialog — a page-level message would sit behind it.
    onError: (e) => setServerError(errText(e)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(liveErrors).length === 0) saveMut.mutate();
  }

  return (
    <Dialog
      open
      wide={!editing}
      onClose={onClose}
      title={editing ? `Edit feature: ${editing.name}` : "New feature"}
    >
      <form onSubmit={submit}>
        <Feedback error={serverError} />

        {!editing && !customKey ? (
          <div className="mb-3">
            <p className="mb-2 text-sm text-muted">
              Pick what this feature controls. These are the only keys the system reads — you do not
              need to remember or type them.
            </p>
            <Field label="Search features" htmlFor="ft-search">
              <span className="relative block">
                <Search
                  className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                  aria-hidden
                />
                <Input
                  id="ft-search"
                  className="ps-9"
                  placeholder="Try delivery, branches, menu…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </span>
            </Field>
            <div className="max-h-64 space-y-3 overflow-y-auto rounded-lg border border-line p-2">
              {groups.length === 0 ? (
                <p className="px-2 py-3 text-sm text-muted">
                  Nothing matches “{search}”. Try a shorter word, or use a custom key below.
                </p>
              ) : (
                groups.map((group) => (
                  <div key={group.area}>
                    <h3 className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-muted">
                      {group.area}
                    </h3>
                    <ul className="space-y-1">
                      {group.keys.map((k) => {
                        const existing = existingByKey.get(k.key);
                        const picked = pickedKey === k.key;
                        return (
                          <li key={k.key}>
                            <button
                              type="button"
                              disabled={!!existing}
                              aria-pressed={picked}
                              onClick={() => pick(k)}
                              className={`w-full rounded-lg border px-3 py-2 text-start disabled:cursor-not-allowed disabled:opacity-60 ${
                                picked ? "border-brand bg-brand-soft" : "border-line hover:bg-brand-soft/50"
                              }`}
                            >
                              <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                                {k.name}
                                <Badge tone="info" className="text-[10px]">
                                  {k.type === "Boolean" ? "On / off" : "Limit"}
                                </Badge>
                                {existing ? (
                                  <Badge tone={existing.active ? "success" : "warning"} className="text-[10px]">
                                    {existing.active ? "Already created" : "Already created (switched off)"}
                                  </Badge>
                                ) : null}
                                {picked ? <Check className="h-4 w-4 text-brand" aria-hidden /> : null}
                              </span>
                              <span className="block text-xs text-muted">{k.purpose}</span>
                              <span className="block break-all font-mono text-xs text-muted">{k.key}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))
              )}
            </div>
            {errors.key ? (
              <p className="mt-1 text-sm font-medium text-danger" role="alert">
                {errors.key}
              </p>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={() => {
                setCustomKey(true);
                setPickedKey(null);
                set("key", "");
              }}
            >
              Use a custom key instead
            </Button>
          </div>
        ) : null}

        {editing || customKey ? (
          <>
            <Field
              label="Feature key"
              htmlFor="ft-key"
              error={errors.key}
              helper={
                editing
                  ? "Permanent — the key cannot be changed."
                  : "Small letters with dots or underscores, for example ordering.delivery. This cannot be changed later."
              }
            >
              <Input
                id="ft-key"
                value={form.key}
                maxLength={100}
                disabled={!!editing}
                onChange={(e) => typeCustomKey(e.target.value)}
              />
            </Field>
            {!editing && form.key.trim() && !known ? (
              <p role="alert" className="mb-3 rounded-lg border border-warning/50 bg-warning/10 px-3 py-2 text-sm">
                This key does nothing unless the system reads it — and the system does not read
                “{form.key.trim()}”. Plans can list it, but it will not switch anything on or limit
                anything for shops. Pick from the list above if you want a feature that works.
              </p>
            ) : null}
            {known ? (
              <p className="mb-3 rounded-lg border border-line px-3 py-2 text-sm text-muted">
                {known.purpose} Its kind is fixed to{" "}
                {known.type === "Boolean" ? "on / off" : "a limit"} — that is what the system expects.
              </p>
            ) : null}
            {!editing ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mb-3"
                onClick={() => {
                  setCustomKey(false);
                  set("key", "");
                }}
              >
                Pick from the list instead
              </Button>
            ) : null}
          </>
        ) : null}

        <Field
          label="Name"
          htmlFor="ft-name"
          error={errors.name}
          helper="What people read, for example Delivery ordering."
        >
          <Input id="ft-name" value={form.name} maxLength={160} onChange={(e) => set("name", e.target.value)} />
        </Field>
        <Field
          label="Kind"
          htmlFor="ft-kind"
          helper={
            editing
              ? "Permanent — the kind cannot be changed."
              : known
                ? "Fixed for this key — the system expects this kind."
                : undefined
          }
        >
          <Select
            id="ft-kind"
            value={form.type}
            disabled={typeLocked}
            onChange={(e) => set("type", e.target.value as FeatureType)}
          >
            <option value="Boolean">On / off — plan includes it or not</option>
            <option value="Numeric">Limit — plan sets a maximum number</option>
          </Select>
        </Field>
        {form.type === "Numeric" ? (
          <>
            <Field label="Unit" htmlFor="ft-unit" optional error={errors.unit} helper="What the number counts, for example branches.">
              <Input id="ft-unit" value={form.unit} maxLength={40} onChange={(e) => set("unit", e.target.value)} />
            </Field>
            <div className="mb-3 rounded-lg border border-line px-3 py-2">
              <Switch
                checked={form.unlimitedAllowed}
                onChange={(v) => set("unlimitedAllowed", v)}
                label="Plans may offer this as unlimited"
              />
            </div>
          </>
        ) : null}
        <Field label="Description" htmlFor="ft-desc" optional error={errors.description}>
          <Textarea id="ft-desc" rows={2} maxLength={1000} value={form.description} onChange={(e) => set("description", e.target.value)} />
        </Field>
        <div className="mb-3 rounded-lg border border-line px-3 py-2">
          <Switch
            checked={form.publiclyDisplayed}
            onChange={(v) => set("publiclyDisplayed", v)}
            label="Show on the public pricing page"
          />
        </div>
        <div className="mb-3 rounded-lg border border-line px-3 py-2">
          <Switch
            checked={form.mandatory}
            onChange={(v) => set("mandatory", v)}
            label="Required in every plan"
          />
          <span className="text-xs text-muted">
            Every plan must include this feature — the plan designer will not let a plan be saved
            without it.
          </span>
        </div>
        <Button type="submit" className="w-full" disabled={saveMut.isPending}>
          <Check className="h-4 w-4" aria-hidden />{" "}
          {saveMut.isPending ? "Saving…" : editing ? "Save feature" : "Create feature"}
        </Button>
      </form>
    </Dialog>
  );
}
