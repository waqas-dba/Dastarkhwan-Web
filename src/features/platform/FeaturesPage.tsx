import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog, EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, Skeleton, Switch } from "@/components/ui/misc";
import {
  deleteFeature,
  getFeature,
  listFeatures,
  listFeaturesPage,
  listKnownEntitlementKeys,
  setFeatureActive,
} from "./api";
import { FeatureFormDialog } from "./FeatureFormDialog";
import { findKnownKey, knownFeatureKey, knownKeysFromDto } from "./featureKeys";
import {
  featureInUse,
  featureTypeName,
  featureUsageText,
  type FeatureDto,
} from "./planContract";
import { P, usePlatformAccess } from "./platformAccess";
import { Feedback, Pager, TableShell, errText, tdCls, thCls } from "./shared";

type FeatureFilter = "all" | "active" | "inactive" | "mandatory" | "custom";

const PAGE_SIZE = 20;

/**
 * Entitlement feature catalogue. Creating starts from the server list of
 * keys the system actually reads — no key needs memorising. Key and kind
 * never change after creation; name, description, unit, pricing
 * visibility, unlimited-allowed and required-in-plans can be edited.
 * Deactivating is refused while a published plan version uses the
 * feature; deleting is refused while any plan or shop override uses it
 * (the row shows that usage, so the refusal is never a surprise).
 *
 * The list is server-searched and server-paged. The "Show" filter has no
 * backend parameter, so choosing one pages through every search match and
 * filters honestly over the full set (total shown, no pager) instead of
 * filtering only the visible page.
 */
export default function FeaturesPage() {
  const qc = useQueryClient();
  const { can } = usePlatformAccess();
  const canManage = can(P.subscriptionsManage);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<FeatureDto | null>(null);
  const [deactivating, setDeactivating] = useState<FeatureDto | null>(null);
  const [deleting, setDeleting] = useState<FeatureDto | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filter, setFilter] = useState<FeatureFilter>("all");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const filtering = filter !== "all";
  const features = useQuery({
    queryKey: ["platform", "features", "list", debouncedSearch, filtering ? "all" : page],
    queryFn: () =>
      filtering
        ? listFeatures(debouncedSearch || undefined)
        : listFeaturesPage({ page, pageSize: PAGE_SIZE, search: debouncedSearch || undefined }),
  });
  // Whole catalogue for the create/edit dialog's already-created badges and
  // duplicate check — the visible page alone would miss keys on other pages.
  const allFeatures = useQuery({
    queryKey: ["platform", "features", "all"],
    queryFn: () => listFeatures(),
    enabled: createOpen || !!editing,
  });
  const knownKeys = useQuery({
    queryKey: ["platform", "known-entitlement-keys"],
    queryFn: listKnownEntitlementKeys,
  });
  const catalogue = useMemo(
    () => (knownKeys.data ? knownKeysFromDto(knownKeys.data) : []),
    [knownKeys.data],
  );

  const shown = useMemo(() => {
    const items = features.data?.items ?? [];
    if (!filtering) return items;
    return items.filter((f) => {
      if (filter === "active") return f.active;
      if (filter === "inactive") return !f.active;
      if (filter === "mandatory") return f.mandatory === true;
      if (filter === "custom") return f.isKnownKey === false || (f.isKnownKey === undefined && !knownFeatureKey(f.key));
      return true;
    });
  }, [features.data, filter, filtering]);

  const totalCount = features.data?.totalCount ?? 0;
  // Deleting the last row of a page must not strand the user on an empty page.
  useEffect(() => {
    if (!filtering && totalCount > 0 && page > Math.ceil(totalCount / PAGE_SIZE))
      setPage(Math.ceil(totalCount / PAGE_SIZE));
  }, [filtering, totalCount, page]);
  const dialogExisting = allFeatures.data?.items ?? features.data?.items ?? [];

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

  /** Open the delete confirm with freshly fetched usage, so the confirm
   *  never promises "unused" from a stale list row. */
  async function openDelete(f: FeatureDto) {
    try {
      setDeleting(await getFeature(f.key));
    } catch (e) {
      setError(errText(e));
    }
  }

  const deleteMut = useMutation({
    mutationFn: (key: string) => deleteFeature(key),
    onSuccess: (_d, key) => {
      setDeleting(null);
      done(`Feature ${key} deleted.`);
    },
    // 409 feature_in_use: the detail names the plans/overrides blocking it.
    onError: (e) => {
      setDeleting(null);
      setError(errText(e));
      void qc.invalidateQueries({ queryKey: ["platform", "features"] });
    },
  });

  const emptyCatalogue = !features.isLoading && !features.isError && totalCount === 0 && !debouncedSearch && !filtering;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Features"
        subtitle="What plans can include — on/off features and numeric limits. Pick from the list of keys the system reads; the name is what shops read, the key is the permanent code behind it."
        action={
          canManage ? (
            <Button className="w-full sm:w-auto" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden /> New feature
            </Button>
          ) : undefined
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
      ) : emptyCatalogue ? (
        <EmptyState
          kind="first-run" title="No features yet"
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
                  placeholder="Search by name, key or description…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </span>
            </Field>
            <Field label="Show" htmlFor="features-filter">
              <Select
                id="features-filter"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value as FeatureFilter);
                  setPage(1);
                }}
              >
                <option value="all">All features</option>
                <option value="active">Switched on</option>
                <option value="inactive">Switched off</option>
                <option value="mandatory">Required in every plan</option>
                <option value="custom">Custom keys (display only — system does not read them)</option>
              </Select>
            </Field>
          </div>
          {shown.length === 0 ? (
            <EmptyState kind="filtered" title="No features match" body="Clear the search and filter to see every feature." action={<Button variant="outline" onClick={() => { setSearch(""); setFilter("all"); }}>Clear filters</Button>} />
          ) : (
            <>
              <TableShell minWidthClassName="min-w-[780px]">
                <thead>
                  <tr className="border-b border-line">
                    <th className={thCls}>Feature</th>
                    <th className={thCls}>Kind</th>
                    <th className={thCls}>Used by</th>
                    <th className={thCls}>Shown on pricing</th>
                    <th className={thCls}>Required in plans</th>
                    <th className={thCls}>Active</th>
                    <th className={thCls}>Edit / delete</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((f) => {
                    const type = featureTypeName(f.type);
                    const known =
                      findKnownKey(catalogue, f.key) ??
                      (knownKeys.isError ? knownFeatureKey(f.key) : undefined);
                    const isCustom = f.isKnownKey === false || (f.isKnownKey === undefined && !known && !knownKeys.isLoading);
                    const wrongKind = !!known && known.type !== type;
                    const usage = featureUsageText(f);
                    const inUse = featureInUse(f);
                    return (
                      <tr key={f.key} className="border-b border-line/60 last:border-0">
                        <td className={tdCls}>
                          <span className="font-medium">{f.name}</span>
                          {isCustom ? (
                            <Badge tone="warning" className="ms-2 text-[10px]">
                              Custom key — display only, system does not read it
                            </Badge>
                          ) : null}
                          {wrongKind ? (
                            <Badge tone="danger" className="ms-2 text-[10px]">
                              Wrong kind — cannot be edited
                            </Badge>
                          ) : null}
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
                              Number limit{f.unit ? ` (${f.unit})` : ""}
                              {f.unlimitedAllowed ? (
                                <Badge tone="info" className="ms-2">
                                  Unlimited allowed
                                </Badge>
                              ) : null}
                            </>
                          )}
                          {wrongKind ? (
                            <span className="block text-xs text-danger">
                              System expects {known?.type === "Boolean" ? "on / off" : "a limit"}.
                              Remove it from plans, delete it, create it again.
                            </span>
                          ) : null}
                        </td>
                        <td className={tdCls}>
                          {usage ?? <span className="text-muted">—</span>}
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
                            disabled={toggleMut.isPending || !canManage}
                            onChange={(v) =>
                              v ? toggleMut.mutate({ key: f.key, active: true }) : setDeactivating(f)
                            }
                            label={f.active ? "Active" : "Inactive"}
                          />
                        </td>
                        <td className={tdCls}>
                          {canManage ? (
                            <span className="flex flex-wrap gap-1">
                              <Button size="sm" variant="outline" onClick={() => setEditing(f)}>
                                <Pencil className="h-4 w-4" aria-hidden /> Edit
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={inUse || deleteMut.isPending}
                                title={
                                  inUse
                                    ? `Cannot delete yet — ${usage ?? "it is in use"}. Remove it from those plans and overrides first.`
                                    : "Delete this feature"
                                }
                                onClick={() => void openDelete(f)}
                              >
                                <Trash2 className="h-4 w-4" aria-hidden /> Delete
                              </Button>
                              {inUse ? (
                                <span className="block w-full text-xs text-muted">
                                  Delete is off while it is in use. Remove it from the plans and
                                  overrides above first.
                                </span>
                              ) : null}
                            </span>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </TableShell>
              {filtering ? (
                <p className="text-sm text-muted" role="status">
                  Showing {shown.length} of {totalCount} feature{totalCount === 1 ? "" : "s"}
                  {debouncedSearch ? ` matching “${debouncedSearch}”` : ""} — the filter checks
                  every match, not just one page.
                </p>
              ) : (
                <Pager page={page} pageSize={PAGE_SIZE} totalCount={totalCount} onPage={setPage} noun="features" />
              )}
            </>
          )}
        </>
      )}

      <ConfirmDialog
        open={!!deactivating}
        title={`Deactivate ${deactivating?.name ?? "this feature"}?`}
        body={[
          deactivating ? featureUsageText(deactivating) : null,
          deactivating?.mandatory
            ? "This feature is required in every plan. While it is off, plans cannot include it, so the requirement cannot be met in new plan drafts. Deactivation is also refused while a published plan version uses it."
            : "Plans cannot include it in new drafts, drafts already referencing it cannot be published, and any tenant override for it stops counting while it is off. Deactivation is refused while a published plan version uses it.",
        ]
          .filter(Boolean)
          .join(" ")}
        confirmLabel="Deactivate feature"
        destructive
        busy={toggleMut.isPending}
        onClose={() => setDeactivating(null)}
        onConfirm={() => {
          if (deactivating) toggleMut.mutate({ key: deactivating.key, active: false });
          setDeactivating(null);
        }}
      />
      <ConfirmDialog
        open={!!deleting}
        title={`Delete ${deleting?.name ?? "this feature"}?`}
        body={[
          deleting ? featureUsageText(deleting) : null,
          "Deleting removes the feature for good. It is only allowed while no plan and no shop override uses it — if something still uses it, the delete is refused and the message names what to remove first.",
        ]
          .filter(Boolean)
          .join(" ")}
        confirmLabel="Delete feature"
        destructive
        busy={deleteMut.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) deleteMut.mutate(deleting.key);
        }}
      />
      {createOpen ? (
        <FeatureFormDialog
          existingFeatures={dialogExisting}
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
          existingFeatures={dialogExisting}
          editing={editing}
          onClose={() => setEditing(null)}
          onDeleteRequest={(feature) => {
            setEditing(null);
            void openDelete(feature);
          }}
          onSaved={(feature) => {
            setEditing(null);
            done(`Feature "${feature.name}" saved.`);
          }}
        />
      ) : null}
    </div>
  );
}
