import { useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Skeleton, Switch } from "@/components/ui/misc";
import { createFeature, listFeatures, setFeatureActive } from "./api";
import { Feedback, TableShell, errText, pick, str, tdCls, thCls } from "./shared";

/** Entitlement feature catalogue: list, create, activate/deactivate. */
export default function FeaturesPage() {
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const features = useQuery({ queryKey: ["platform", "features"], queryFn: listFeatures });

  function done(msg: string) {
    setSuccess(msg);
    setError(null);
    setCreateOpen(false);
    void qc.invalidateQueries({ queryKey: ["platform", "features"] });
  }

  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [valueKind, setValueKind] = useState("Boolean");
  const createMut = useMutation({
    mutationFn: () =>
      createFeature({ key, name: name || undefined, description: description || undefined, valueKind }),
    onSuccess: () => done("Feature created."),
    onError: (e) => setError(errText(e)),
  });

  const toggleMut = useMutation({
    mutationFn: (args: { key: string; active: boolean }) => setFeatureActive(args.key, args.active),
    onSuccess: (_d, args) => done(`Feature ${args.key} ${args.active ? "activated" : "deactivated"}.`),
    onError: (e) => setError(errText(e)),
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Features"
        subtitle="The entitlement catalogue plans draw from (for example ordering.delivery, store.max_branches)."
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
        <EmptyState title="No features yet" />
      ) : (
        <TableShell>
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Feature key</th>
              <th className={thCls}>Name</th>
              <th className={thCls}>Kind</th>
              <th className={thCls}>Active</th>
            </tr>
          </thead>
          <tbody>
            {(features.data?.items ?? []).map((f) => {
              const active = pick(f, "isActive", "active") === true;
              return (
                <tr key={f.key} className="border-b border-line/60 last:border-0">
                  <td className={`${tdCls} break-all font-mono text-xs`}>{f.key}</td>
                  <td className={tdCls}>{str(pick(f, "name", "displayName"))}</td>
                  <td className={tdCls}>{str(pick(f, "valueKind", "kind", "type"))}</td>
                  <td className={tdCls}>
                    <Switch
                      checked={active}
                      disabled={toggleMut.isPending}
                      onChange={(v) => toggleMut.mutate({ key: f.key, active: v })}
                      label={active ? "Active" : "Inactive"}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
      )}

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} title="New feature">
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            createMut.mutate();
          }}
        >
          <Field label="Feature key" htmlFor="ft-key" helper="Dot-style key, e.g. ordering.delivery — this cannot be changed later.">
            <Input id="ft-key" value={key} onChange={(e) => setKey(e.target.value)} required />
          </Field>
          <Field label="Name" htmlFor="ft-name" optional>
            <Input id="ft-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Value kind" htmlFor="ft-kind">
            <Select id="ft-kind" value={valueKind} onChange={(e) => setValueKind(e.target.value)}>
              <option value="Boolean">Boolean (on / off)</option>
              <option value="Numeric">Numeric (a limit)</option>
              <option value="Text">Text</option>
            </Select>
          </Field>
          <Field label="Description" htmlFor="ft-desc" optional>
            <Textarea id="ft-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Button type="submit" className="w-full" disabled={createMut.isPending || !key.trim()}>
            <Plus className="h-4 w-4" aria-hidden /> {createMut.isPending ? "Creating…" : "Create feature"}
          </Button>
        </form>
      </Dialog>
    </div>
  );
}
