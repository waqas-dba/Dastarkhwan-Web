import { useState, type FormEvent } from "react";
import { Check, Pencil, Plus, Rocket, Settings2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ConfirmDialog, EmptyState, ErrorState, Field, PageHeader } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDate, pkr } from "@/lib/format";
import { createPlan, createPlanDraft, listPlanVersions, listPlans, publishPlan, setPlanStatus, updatePlanDraft } from "./api";
import { Card, Feedback, TableShell, errText, num, pick, str, tdCls, thCls } from "./shared";

/** Backend PlanStatus enum (SubscriptionContracts.cs): Draft, Published,
 *  Inactive, Archived. The status route binds the enum by NAME — "Active"
 *  is not a PlanStatus (that is a subscription status) and was rejected. */
const PLAN_STATUSES = ["Draft", "Published", "Inactive", "Archived"];

/** Subscription plans: list, versions, create, draft edit, publish, status. */
export default function PlansPage() {
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string>("");
  const [createOpen, setCreateOpen] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const [confirm, setConfirm] = useState<{ title: string; body: string; label: string; run: () => void } | null>(null);

  const plans = useQuery({ queryKey: ["platform", "plans"], queryFn: listPlans });
  const versions = useQuery({
    queryKey: ["platform", "plans", selected, "versions"],
    queryFn: () => listPlanVersions(selected),
    enabled: !!selected,
  });

  function done(msg: string) {
    setSuccess(msg);
    setError(null);
    setConfirm(null);
    setCreateOpen(false);
    setDraftOpen(false);
    void qc.invalidateQueries({ queryKey: ["platform", "plans"] });
  }
  function failed(err: unknown) {
    setError(errText(err));
    setConfirm(null);
  }

  // Create plan form
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const createMut = useMutation({
    mutationFn: () => createPlan({ name, code: code || undefined, description: description || undefined }),
    onSuccess: () => done("Plan created."),
    onError: failed,
  });

  // Draft form (price / period / grace) — sent as one JSON body.
  const [price, setPrice] = useState("");
  const [currency, setCurrency] = useState("PKR");
  const [graceDays, setGraceDays] = useState("");
  const [trialDays, setTrialDays] = useState("");
  function draftBody() {
    return {
      price: price.trim() ? Number(price) : undefined,
      currency: currency.trim() || undefined,
      gracePeriodDays: graceDays.trim() ? Number(graceDays) : undefined,
      trialDays: trialDays.trim() ? Number(trialDays) : undefined,
    };
  }
  const newDraftMut = useMutation({
    mutationFn: () => createPlanDraft(selected, draftBody()),
    onSuccess: () => done("New draft version created."),
    onError: failed,
  });
  const saveDraftMut = useMutation({
    mutationFn: () => updatePlanDraft(selected, draftBody()),
    onSuccess: () => done("Draft saved."),
    onError: failed,
  });

  const publishMut = useMutation({
    mutationFn: () => publishPlan(selected),
    onSuccess: () => done("Plan published."),
    onError: failed,
  });
  const statusMut = useMutation({
    mutationFn: (status: string) => setPlanStatus(selected, status),
    onSuccess: (_d, s) => done(`Plan status set to ${s}.`),
    onError: failed,
  });

  const selectedPlan = (plans.data?.items ?? []).find((p) => p.id === selected);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Plans"
        subtitle="Subscription plans and their published versions."
        action={
          <Button className="w-full sm:w-auto" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden /> New plan
          </Button>
        }
      />
      <Feedback success={success} error={error} />

      {plans.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : plans.isError ? (
        <ErrorState message="Plans could not be loaded." onRetry={() => void plans.refetch()} />
      ) : (plans.data?.items ?? []).length === 0 ? (
        <EmptyState title="No plans yet" body="Create the first subscription plan." />
      ) : (
        <TableShell>
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>Plan</th>
              <th className={thCls}>Code</th>
              <th className={thCls}>Status</th>
              <th className={thCls}>Select</th>
            </tr>
          </thead>
          <tbody>
            {(plans.data?.items ?? []).map((p) => (
              <tr key={p.id} className="border-b border-line/60 last:border-0">
                <td className={`${tdCls} font-medium`}>{str(pick(p, "name"))}</td>
                <td className={tdCls}>{str(pick(p, "code", "slug"))}</td>
                <td className={tdCls}>
                  <Badge tone="brand">{str(pick(p, "status", "state"))}</Badge>
                </td>
                <td className={tdCls}>
                  <Button size="sm" variant={selected === p.id ? "primary" : "outline"} onClick={() => setSelected(p.id)}>
                    <Settings2 className="h-4 w-4" aria-hidden /> {selected === p.id ? "Selected" : "Manage"}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}

      {selectedPlan ? (
        <Card title={`Manage: ${str(pick(selectedPlan, "name"))}`}>
          <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
            <div className="min-w-40 flex-1">
              <Field label="Set plan status" htmlFor="pl-status">
                <Select
                  id="pl-status"
                  defaultValue=""
                  onChange={(e) => {
                    const s = e.target.value;
                    if (s) statusMut.mutate(s);
                    e.target.value = "";
                  }}
                >
                  <option value="">Choose…</option>
                  {PLAN_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Button variant="outline" className="w-full sm:w-auto" onClick={() => setDraftOpen(true)}>
              <Pencil className="h-4 w-4" aria-hidden /> Edit price &amp; trial
            </Button>
            <Button
              className="w-full sm:w-auto"
              onClick={() =>
                setConfirm({
                  title: "Publish this plan?",
                  body: "Publishing makes the current draft the live version. Tenants pick up new terms at renewal.",
                  label: "Publish",
                  run: () => publishMut.mutate(),
                })
              }
            >
              <Rocket className="h-4 w-4" aria-hidden /> Publish
            </Button>
          </div>

          <h3 className="mb-2 text-sm font-semibold text-ink">Versions</h3>
          {versions.isLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : versions.isError ? (
            <p className="text-sm text-muted">Versions could not be loaded.</p>
          ) : (versions.data?.items ?? []).length === 0 ? (
            <EmptyState title="No versions yet" body="Create a draft, then publish it." />
          ) : (
            <TableShell>
              <thead>
                <tr className="border-b border-line">
                  <th className={thCls}>Version</th>
                  <th className={thCls}>Price</th>
                  <th className={thCls}>Grace days</th>
                  <th className={thCls}>Status</th>
                  <th className={thCls}>Created</th>
                </tr>
              </thead>
              <tbody>
                {(versions.data?.items ?? []).map((v) => (
                  <tr key={v.id} className="border-b border-line/60 last:border-0">
                    <td className={tdCls}>{str(pick(v, "version", "versionNumber"))}</td>
                    <td className={tdCls}>{pkr(num(pick(v, "price", "amount")))}</td>
                    <td className={tdCls}>{str(pick(v, "gracePeriodDays"))}</td>
                    <td className={tdCls}>{str(pick(v, "status", "state"))}{pick(v, "isPublished") === true ? " (published)" : ""}</td>
                    <td className={tdCls}>{formatDate(str(pick(v, "createdAtUtc", "createdAt")) === "—" ? undefined : String(pick(v, "createdAtUtc", "createdAt")))}</td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
          )}
        </Card>
      ) : null}

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} title="New plan">
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            createMut.mutate();
          }}
        >
          <Field label="Plan name" htmlFor="pl-name">
            <Input id="pl-name" value={name} onChange={(e) => setName(e.target.value)} required />
          </Field>
          <Field label="Code" htmlFor="pl-code-f" optional helper="Short code, e.g. starter / growth.">
            <Input id="pl-code-f" value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          <Field label="Description" htmlFor="pl-desc" optional>
            <Textarea id="pl-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Button type="submit" className="w-full" disabled={createMut.isPending || !name.trim()}>
            <Plus className="h-4 w-4" aria-hidden /> {createMut.isPending ? "Creating…" : "Create plan"}
          </Button>
        </form>
      </Dialog>

      <Dialog open={draftOpen} onClose={() => setDraftOpen(false)} title="Price, grace & trial">
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            saveDraftMut.mutate();
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            <Field label="Price" htmlFor="pl-price">
              <Input id="pl-price" type="number" min="0" step="0.01" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
            </Field>
            <Field label="Currency" htmlFor="pl-currency">
              <Input id="pl-currency" value={currency} onChange={(e) => setCurrency(e.target.value)} />
            </Field>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Grace days" htmlFor="pl-grace" optional>
              <Input id="pl-grace" type="number" min="0" value={graceDays} onChange={(e) => setGraceDays(e.target.value)} />
            </Field>
            <Field label="Trial days" htmlFor="pl-trial" optional>
              <Input id="pl-trial" type="number" min="0" value={trialDays} onChange={(e) => setTrialDays(e.target.value)} />
            </Field>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" className="flex-1" disabled={saveDraftMut.isPending}>
              <Check className="h-4 w-4" aria-hidden /> Save draft
            </Button>
            <Button type="button" variant="outline" className="flex-1" disabled={newDraftMut.isPending} onClick={() => newDraftMut.mutate()}>
              <Plus className="h-4 w-4" aria-hidden /> New draft version
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title ?? ""}
        body={confirm?.body ?? ""}
        confirmLabel={confirm?.label ?? "Confirm"}
        busy={publishMut.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm?.run()}
      />
    </div>
  );
}
