import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Pencil, Plus, Search } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog, EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, Skeleton, Switch } from "@/components/ui/misc";
import { setFeatureActive, listFeatures } from "./api";
import { FeatureFormDialog } from "./FeatureFormDialog";
import { knownFeatureKey } from "./featureKeys";
import { featureTypeName, type FeatureDto } from "./planContract";
import { Feedback, TableShell, errText, tdCls, thCls } from "./shared";

type FeatureFilter = "all" | "active" | "inactive" | "mandatory" | "custom";

/**
 * Entitlement feature catalogue. Creating starts from the list of keys
 * the system actually reads (featureKeys.ts) — no key needs memorising.
 * Key and kind never change after creation; name, description, unit,
 * pricing visibility, unlimited-allowed and required-in-plans can be
 * edited. Deactivating is refused while a published plan version uses
 * the feature.
 */
export default function FeaturesPage() {
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<FeatureDto | null>(null);
  const [deactivating, setDeactivating] = useState<FeatureDto | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FeatureFilter>("all");

  const features = useQuery({ queryKey: ["platform", "features"], queryFn: listFeatures });
  const all = useMemo(() => features.data?.items ?? [], [features.data]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((f) => {
      if (filter === "active" && !f.active) return false;
      if (filter === "inactive" && f.active) return false;
      if (filter === "mandatory" && f.mandatory !== true) return false;
      if (filter === "custom" && knownFeatureKey(f.key)) return false;
      if (!q) return true;
      return `${f.name} ${f.key} ${f.description ?? ""}`.toLowerCase().includes(q);
    });
  }, [all, search, filter]);

  function done(msg: string) {
    setSuccess(msg);
    setError(null);
    void qc.invalidateQueries({ queryKey: ["platform", "features"] });
  }

  const toggleMut = useMutation({
    mutationFn: (args: { key: string; active: boolean }) => setFeatureActive(args.key, args.active),
    onSuccess: (_d, args) => done(`Feature ${args.key} ${args.active ? "activated" : "deactivated"}.`),
    onError: (e) => setError(errText(e)),
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Features"
        subtitle="What plans can include — on/off features and numeric limits. Pick from the list of keys the system reads; the name is what shops read, the key is the permanent code behind it."
        action={
          <Button className="w-full sm:w-auto" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden /> New feature
          </Button>
        }
      />
      <p className="text-sm text-muted">
        Features only take effect once a plan includes them.{" "}
        <Link to="/platform/plans" className="font-medium text-brand underline">
          Go to Plans
        </Link>{" "}
        to include them — or create a feature from inside the plan designer without leaving it.
      </p>
      <Feedback success={success} error={error} />

      {features.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : features.isError ? (
        <ErrorState message="Features could not be loaded." onRetry={() => void features.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState
          title="No features yet"
          body="Create the first feature from the list — for example Delivery ordering or Branches — then include it in a plan."
        />
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-[1fr_220px]">
            <Field label="Search features" htmlFor="features-search">
              <span className="relative block">
                <Search
                  className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                  aria-hidden
                />
                <Input
                  id="features-search"
                  className="ps-9"
                  placeholder="Search by name or key…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </span>
            </Field>
            <Field label="Show" htmlFor="features-filter">
              <Select
                id="features-filter"
                value={filter}
                onChange={(e) => setFilter(e.target.value as FeatureFilter)}
              >
                <option value="all">All features</option>
                <option value="active">Switched on</option>
                <option value="inactive">Switched off</option>
                <option value="mandatory">Required in every plan</option>
                <option value="custom">Custom keys (system does not read them)</option>
              </Select>
            </Field>
          </div>
          {shown.length === 0 ? (
            <EmptyState title="No features match" body="Try a different search or filter." />
          ) : (
            <TableShell>
              <thead>
                <tr className="border-b border-line">
                  <th className={thCls}>Feature</th>
                  <th className={thCls}>Kind</th>
                  <th className={thCls}>Shown on pricing</th>
                  <th className={thCls}>Required in plans</th>
                  <th className={thCls}>Active</th>
                  <th className={thCls}>Edit</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((f) => {
                  const type = featureTypeName(f.type);
                  const known = knownFeatureKey(f.key);
                  return (
                    <tr key={f.key} className="border-b border-line/60 last:border-0">
                      <td className={tdCls}>
                        <span className="font-medium">{f.name}</span>
                        {known ? null : (
                          <Badge tone="warning" className="ms-2 text-[10px]">
                            Custom key — system does not read it
                          </Badge>
                        )}
                        <span className="block break-all font-mono text-xs text-muted">{f.key}</span>
                        {f.description ? (
                          <span className="block text-xs text-muted">{f.description}</span>
                        ) : known ? (
                          <span className="block text-xs text-muted">{known.purpose}</span>
                        ) : null}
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
                          <Badge tone="brand" className="text-[10px]">
                            Required in every plan
                          </Badge>
                        ) : (
                          <span className="text-[10px] text-muted">No</span>
                        )}
                      </td>
                      <td className={tdCls}>
                        <Switch
                          checked={f.active}
                          disabled={toggleMut.isPending}
                          onChange={(v) =>
                            v ? toggleMut.mutate({ key: f.key, active: true }) : setDeactivating(f)
                          }
                          label={f.active ? "Active" : "Inactive"}
                        />
                      </td>
                      <td className={tdCls}>
                        <Button size="sm" variant="outline" onClick={() => setEditing(f)}>
                          <Pencil className="h-4 w-4" aria-hidden /> Edit
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </TableShell>
          )}
        </>
      )}

      <ConfirmDialog
        open={!!deactivating}
        title={`Deactivate ${deactivating?.name ?? "this feature"}?`}
        body={
          deactivating?.mandatory
            ? "This feature is required in every plan. While it is off, plans cannot include it, so the requirement cannot be met in new plan drafts. Deactivation is also refused while a published plan version uses it."
            : "Plans cannot include it in new drafts, drafts already referencing it cannot be published, and any tenant override for it stops counting while it is off. Deactivation is refused while a published plan version uses it."
        }
        confirmLabel="Deactivate feature"
        destructive
        busy={toggleMut.isPending}
        onClose={() => setDeactivating(null)}
        onConfirm={() => {
          if (deactivating) toggleMut.mutate({ key: deactivating.key, active: false });
          setDeactivating(null);
        }}
      />
      {createOpen ? (
        <FeatureFormDialog
          existingFeatures={all}
          onClose={() => setCreateOpen(false)}
          onSaved={(feature) => {
            setCreateOpen(false);
            done(
              `Feature "${feature.name}" created. Include it in a plan on the Plans page${
                feature.mandatory ? " — it is required, so every plan must include it" : ""
              }.`,
            );
          }}
        />
      ) : null}
      {editing ? (
        <FeatureFormDialog
          existingFeatures={all}
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={(feature) => {
            setEditing(null);
            done(`Feature "${feature.name}" saved.`);
          }}
        />
      ) : null}
    </div>
  );
}
