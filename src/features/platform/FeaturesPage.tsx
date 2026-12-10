import { useState, type FormEvent } from "react";
import { Check, Plus } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton, Switch } from "@/components/ui/misc";
import { createFeature, listFeatures, setFeatureActive } from "./api";
import {
  createFeatureBody,
  featureTypeName,
  validateFeatureForm,
  type FeatureForm,
  type FeatureType,
} from "./planContract";
import { Feedback, TableShell, errText, tdCls, thCls } from "./shared";

const emptyForm: FeatureForm = {
  key: "",
  name: "",
  description: "",
  type: "Boolean",
  unit: "",
  publiclyDisplayed: true,
  unlimitedAllowed: false,
};

/**
 * Entitlement feature catalogue — mirrors the backend contract
 * (planContract.ts): key + name required, type is Boolean or Numeric only,
 * unit/unlimited apply to Numeric features.
 */
export default function FeaturesPage() {
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<FeatureForm>(emptyForm);
  const [errors, setErrors] = useState<Partial<Record<keyof FeatureForm, string>>>({});

  const features = useQuery({ queryKey: ["platform", "features"], queryFn: listFeatures });

  function done(msg: string) {
    setSuccess(msg);
    setError(null);
    setCreateOpen(false);
    setForm(emptyForm);
    setErrors({});
    void qc.invalidateQueries({ queryKey: ["platform", "features"] });
  }

  const set = <K extends keyof FeatureForm>(key: K, value: FeatureForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const createMut = useMutation({
    mutationFn: () => createFeature(createFeatureBody(form)),
    onSuccess: () => done(`Feature "${form.name.trim()}" created. Plans can include it now.`),
    onError: (e) => setError(errText(e)),
  });

  const toggleMut = useMutation({
    mutationFn: (args: { key: string; active: boolean }) => setFeatureActive(args.key, args.active),
    onSuccess: (_d, args) => done(`Feature ${args.key} ${args.active ? "activated" : "deactivated"}.`),
    onError: (e) => setError(errText(e)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const errs = validateFeatureForm(form);
    setErrors(errs);
    if (Object.keys(errs).length === 0) createMut.mutate();
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Features"
        subtitle="What plans can include — on/off features and numeric limits (for example ordering.delivery, store.max_branches)."
        action={
          <Button className="w-full sm:w-auto" onClick={() => setCreateOpen(true)}>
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
              <th className={thCls}>Active</th>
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
                    <Switch
                      checked={f.active}
                      disabled={toggleMut.isPending}
                      onChange={(v) => toggleMut.mutate({ key: f.key, active: v })}
                      label={f.active ? "Active" : "Inactive"}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} title="New feature">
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
            helper="Dot-style key, for example ordering.delivery. This cannot be changed later."
          >
            <Input
              id="ft-key"
              value={form.key}
              maxLength={100}
              onChange={(e) => set("key", e.target.value.toLowerCase())}
            />
          </Field>
          <Field label="Kind" htmlFor="ft-kind">
            <Select id="ft-kind" value={form.type} onChange={(e) => set("type", e.target.value as FeatureType)}>
              <option value="Boolean">On / off — plan includes it or not</option>
              <option value="Numeric">Limit — plan sets a maximum number</option>
            </Select>
          </Field>
          {form.type === "Numeric" ? (
            <>
              <Field label="Unit" htmlFor="ft-unit" optional helper="What the number counts, for example branches.">
                <Input id="ft-unit" value={form.unit} onChange={(e) => set("unit", e.target.value)} />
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
          <Field label="Description" htmlFor="ft-desc" optional>
            <Textarea id="ft-desc" rows={2} value={form.description} onChange={(e) => set("description", e.target.value)} />
          </Field>
          <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
            <span className="text-sm">Show on the public pricing page</span>
            <Switch
              checked={form.publiclyDisplayed}
              onChange={(v) => set("publiclyDisplayed", v)}
              label="Shown on pricing page"
            />
          </div>
          <Button type="submit" className="w-full" disabled={createMut.isPending}>
            <Check className="h-4 w-4" aria-hidden /> {createMut.isPending ? "Creating…" : "Create feature"}
          </Button>
        </form>
      </Dialog>
    </div>
  );
}
