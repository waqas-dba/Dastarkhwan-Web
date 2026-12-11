import { useState, type FormEvent } from "react";
import { Check, Pencil, Plus } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog, EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton, Switch } from "@/components/ui/misc";
import { createFeature, listFeatures, setFeatureActive, updateFeature } from "./api";
import {
  createFeatureBody,
  featureTypeName,
  updateFeatureBody,
  validateFeatureForm,
  type FeatureDto,
  type FeatureForm,
  type FeatureType,
} from "./planContract";
import { Feedback, TableShell, errText, tdCls, thCls } from "./shared";

/**
 * Remote mandatory-feature UI, carried locally: planContract.ts in this
 * tree has no `mandatory` on FeatureForm yet, so the page extends the
 * form type and stamps the flag onto the create/update bodies itself.
 * If planContract gains the field, this stays correct (same value).
 */
type FeatureFormWithMandatory = FeatureForm & { mandatory: boolean };

const emptyForm: FeatureFormWithMandatory = {
  key: "",
  name: "",
  description: "",
  type: "Boolean",
  unit: "",
  publiclyDisplayed: true,
  unlimitedAllowed: false,
  mandatory: false,
};

/**
 * Entitlement feature catalogue — mirrors the backend contract
 * (planContract.ts): key + name required, type is Boolean or Numeric only,
 * unit/unlimited apply to Numeric features. Key and kind never change
 * after creation; name, description, unit, pricing visibility and
 * unlimited-allowed can be edited (Lane D). Deactivating is refused while
 * a published plan version uses the feature.
 */
export default function FeaturesPage() {
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<FeatureDto | null>(null);
  const [form, setForm] = useState<FeatureFormWithMandatory>(emptyForm);
  const [errors, setErrors] = useState<Partial<Record<keyof FeatureFormWithMandatory, string>>>({});
  const [deactivating, setDeactivating] = useState<FeatureDto | null>(null);

  const features = useQuery({ queryKey: ["platform", "features"], queryFn: listFeatures });

  function done(msg: string) {
    setSuccess(msg);
    setError(null);
    setCreateOpen(false);
    setEditing(null);
    setForm(emptyForm);
    setErrors({});
    void qc.invalidateQueries({ queryKey: ["platform", "features"] });
  }

  const set = <K extends keyof FeatureFormWithMandatory>(key: K, value: FeatureFormWithMandatory[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const createMut = useMutation({
    mutationFn: () => {
      const body = createFeatureBody(form);
      return createFeature(
        { feature: { ...body.feature, mandatory: form.mandatory } } as ReturnType<
          typeof createFeatureBody
        >,
      );
    },
    onSuccess: () => done(`Feature "${form.name.trim()}" created. Plans can include it now.`),
    onError: (e) => setError(errText(e)),
  });

  const editMut = useMutation({
    mutationFn: () =>
      updateFeature(
        editing!.key,
        { ...updateFeatureBody(form), mandatory: form.mandatory } as ReturnType<
          typeof updateFeatureBody
        >,
      ),
    onSuccess: () => done(`Feature "${form.name.trim()}" saved.`),
    onError: (e) => setError(errText(e)),
  });

  const toggleMut = useMutation({
    mutationFn: (args: { key: string; active: boolean }) => setFeatureActive(args.key, args.active),
    onSuccess: (_d, args) => done(`Feature ${args.key} ${args.active ? "activated" : "deactivated"}.`),
    onError: (e) => setError(errText(e)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs = validateFeatureForm(form, { keyRequired: !editing });
    setErrors(errs);
    if (Object.keys(errs).length === 0) {
      if (editing) editMut.mutate();
      else createMut.mutate();
    }
  }

  function startEdit(f: FeatureDto) {
    setEditing(f);
    setErrors({});
    setForm({
      key: f.key,
      name: f.name,
      description: f.description ?? "",
      type: featureTypeName(f.type),
      unit: f.unit ?? "",
      publiclyDisplayed: f.publiclyDisplayed,
      unlimitedAllowed: f.unlimitedAllowed,
      mandatory: f.mandatory === true,
    });
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Features"
        subtitle="What plans can include — on/off features and numeric limits (for example ordering.delivery, store.max_branches). The name is what shops read; the key is the permanent code plans and the system use."
        action={
          <Button className="w-full sm:w-auto" onClick={() => { setEditing(null); setForm(emptyForm); setErrors({}); setCreateOpen(true); }}>
            <Plus className="h-4 w-4" aria-hidden /> New feature
          </Button>
        }
      />
      <Feedback success={success} error={error} />

      {features.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : features.isError ? (
        <ErrorState message="Features could not be loaded." onRetry={() => void features.refetch()} />
      ) : (features.data?.items ?? []).length === 0 ? (
        <EmptyState title="No features yet" body="Create the first feature, then include it in a plan." />
      ) : (
        <TableShell>
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Feature</th>
              <th className={thCls}>Kind</th>
              <th className={thCls}>Shown on pricing</th>
              <th className={thCls}>Required in plans</th>
              <th className={thCls}>Active</th><th className={thCls}>Edit</th>
            </tr>
          </thead>
          <tbody>
            {(features.data?.items ?? []).map((f) => {
              const type = featureTypeName(f.type);
              return (
                <tr key={f.key} className="border-b border-line/60 last:border-0">
                  <td className={tdCls}>
                    <span className="font-medium">{f.name}</span>
                    <span className="block break-all font-mono text-xs text-muted">{f.key}</span>
                    {f.description ? <span className="block text-xs text-muted">{f.description}</span> : null}
                  </td>
                  <td className={tdCls}>
                    {type === "Boolean" ? (
                      "On / off"
                    ) : (
                      <>
                        Limit{f.unit ? ` (${f.unit})` : ""}
                        {f.unlimitedAllowed ? (
                          <Badge tone="info" className="ms-2">
                            Unlimited allowed
                          </Badge>
                        ) : null}
                      </>
                    )}
                  </td>
                  <td className={tdCls}>{f.publiclyDisplayed ? "Yes" : "No"}</td>
                  <td className={tdCls}>
                    {f.mandatory ? (
                      <Badge tone="brand" className="text-[10px]">Required in every plan</Badge>
                    ) : (
                      <span className="text-[10px] text-muted">No</span>
                    )}
                  </td>
                  <td className={tdCls}>
                    <Switch
                      checked={f.active}
                      disabled={toggleMut.isPending}
                      onChange={(v) => (v ? toggleMut.mutate({ key: f.key, active: true }) : setDeactivating(f))}
                      label={f.active ? "Active" : "Inactive"}
                    />
                  </td>
                  <td className={tdCls}>
                    <Button size="sm" variant="outline" onClick={() => startEdit(f)}>
                      <Pencil className="h-4 w-4" aria-hidden /> Edit
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}

      <ConfirmDialog
        open={!!deactivating}
        title={`Deactivate ${deactivating?.name ?? "this feature"}?`}
        body="Plans cannot include it in new drafts, drafts already referencing it cannot be published, and any tenant override for it stops counting while it is off. Deactivation is refused while a published plan version uses it."
        confirmLabel="Deactivate feature"
        destructive
        busy={toggleMut.isPending}
        onClose={() => setDeactivating(null)}
        onConfirm={() => { if (deactivating) toggleMut.mutate({ key: deactivating.key, active: false }); setDeactivating(null); }}
      />
      <Dialog open={createOpen || !!editing} onClose={() => { setCreateOpen(false); setEditing(null); }} title={editing ? `Edit feature: ${editing.name}` : "New feature"}>
        <form onSubmit={submit}>
          <Field
            label="Name"
            htmlFor="ft-name"
            error={errors.name}
            helper="What people read, for example Delivery ordering."
          >
            <Input id="ft-name" value={form.name} maxLength={160} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field
            label="Feature key"
            htmlFor="ft-key"
            error={errors.key}
            helper={editing ? "Permanent — the key cannot be changed." : "Dot-style key, for example ordering.delivery. This cannot be changed later."}
          >
            <Input
              id="ft-key"
              value={form.key}
              maxLength={100}
              disabled={!!editing}
              onChange={(e) => set("key", e.target.value.toLowerCase())}
            />
          </Field>
          <Field label="Kind" htmlFor="ft-kind" helper={editing ? "Permanent — the kind cannot be changed." : undefined}>
            <Select id="ft-kind" value={form.type} disabled={!!editing} onChange={(e) => set("type", e.target.value as FeatureType)}>
              <option value="Boolean">On / off — plan includes it or not</option>
              <option value="Numeric">Limit — plan sets a maximum number</option>
            </Select>
          </Field>
          {form.type === "Numeric" ? (
            <>
              <Field label="Unit" htmlFor="ft-unit" optional error={errors.unit} helper="What the number counts, for example branches.">
                <Input id="ft-unit" value={form.unit} maxLength={40} onChange={(e) => set("unit", e.target.value)} />
              </Field>
              <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
                <span className="text-sm">Plans may offer this as unlimited</span>
                <Switch
                  checked={form.unlimitedAllowed}
                  onChange={(v) => set("unlimitedAllowed", v)}
                  label="Unlimited allowed"
                />
              </div>
            </>
          ) : null}
          <Field label="Description" htmlFor="ft-desc" optional error={errors.description}>
            <Textarea id="ft-desc" rows={2} maxLength={1000} value={form.description} onChange={(e) => set("description", e.target.value)} />
          </Field>
          <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
            <span className="text-sm">Show on the public pricing page</span>
            <Switch
              checked={form.publiclyDisplayed}
              onChange={(v) => set("publiclyDisplayed", v)}
              label="Shown on pricing page"
            />
          </div>
          <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
            <span className="text-sm">Required in every plan</span>
            <Switch
              checked={form.mandatory}
              onChange={(v) => set("mandatory", v)}
              label="Mandatory feature"
            />
            <span className="text-[10px] text-muted">
              Plans must include this feature — the plan designer will not let
              a shop owner skip it.
            </span>
          </div>
          <Button type="submit" className="w-full" disabled={createMut.isPending || editMut.isPending}>
            <Check className="h-4 w-4" aria-hidden />{" "}
            {createMut.isPending || editMut.isPending ? "Saving…" : editing ? "Save feature" : "Create feature"}
          </Button>
        </form>
      </Dialog>
    </div>
  );
}
