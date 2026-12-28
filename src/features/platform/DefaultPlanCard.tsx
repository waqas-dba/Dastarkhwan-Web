import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { ConfirmDialog, ErrorState, Field } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/format";
import { ApiProblem } from "@/lib/api/problem";
import { money } from "@/features/subscription/model";
import { featureLabel } from "@/features/subscription/entitlements";
import { getDefaultPlan, setDefaultPlan, type DefaultPlanFeature } from "./api";
import { Card, Feedback, errText } from "./shared";
import { formatRatePercent } from "./commission";

export const DEFAULT_PLAN_QUERY_KEY = ["platform", "default-plan"] as const;

/** Shared read so the Plans list can badge the default and warn in
 *  pause/archive confirms without a second request. */
export function useDefaultPlan(enabled = true) {
  return useQuery({
    queryKey: DEFAULT_PLAN_QUERY_KEY,
    queryFn: getDefaultPlan,
    enabled,
    retry: false,
  });
}

function cycleWord(cycle: string | number): string {
  return cycle === 1 || cycle === "Annual" || cycle === "annual" ? "year" : "month";
}

function featureValueText(f: DefaultPlanFeature): string {
  const v = f.value;
  if (v === true) return "Included";
  if (v === false) return "Not included";
  if (typeof v === "number") return v > 0 ? `Up to ${v}` : "Not included";
  if (typeof v === "string" && v.trim()) return v;
  return "Not set";
}

function FeatureList({ features }: { features: DefaultPlanFeature[] }) {
  if (features.length === 0)
    return <p className="text-sm text-muted">No included features are listed for this version.</p>;
  return (
    <ul className="grid gap-1 text-sm sm:grid-cols-2">
      {features.map((f) => (
        <li key={f.key} className="flex flex-wrap justify-between gap-x-3">
          <span>{f.name?.trim() || featureLabel(f.key)}</span>
          <span className="font-medium">{featureValueText(f)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Default plan for new shops (owner 2026-12-28), atop Plans mirroring
 * the standard commission rate card. The merchant never selects a
 * starting plan: this card is the one home for which plan new shops
 * are given. Changing it touches new shops only. Permission-true:
 * rendered only for platform.subscriptions.manage (GET and PUT both
 * need it), so no dead controls are ever shown.
 */
export function DefaultPlanCard() {
  const qc = useQueryClient();
  const query = useDefaultPlan();
  const [selectedVersionId, setSelectedVersionId] = useState("");
  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const state = query.data;
  const current = state?.current ?? null;
  const eligible = state?.eligiblePlans ?? [];
  const selected = eligible.find((p) => p.versionId === selectedVersionId) ?? null;
  const currentEligible = eligible.find((p) => p.versionId === current?.versionId);
  // Stale-version warning: only on explicit backend signal, or when
  // the configured version is absent from eligible versions while a
  // different version of the same plan is eligible.
  const staleVersion =
    !!current &&
    (current.isCurrentPublishedVersion === false ||
      (!!current.currentPublishedVersionId &&
        current.currentPublishedVersionId !== current.versionId) ||
      (!currentEligible && eligible.some((p) => p.planId === current.planId)));
  const currentFeatures = currentEligible?.features ?? [];

  const saveMut = useMutation({
    mutationFn: (args: {
      planId: string;
      versionId: string;
      reason: string;
      concurrencyToken?: string | null;
    }) => setDefaultPlan(args),
    onSuccess: (_data, args) => {
      const name =
        eligible.find((p) => p.versionId === args.versionId)?.planName ?? "The new plan";
      setSuccess(
        `Default plan saved. New shops will start on ${name}. Existing shops keep their current plan — nothing changed for them.`,
      );
      setError(null);
      setConfirmOpen(false);
      setSelectedVersionId("");
      setReason("");
      void qc.invalidateQueries({ queryKey: DEFAULT_PLAN_QUERY_KEY });
      void qc.invalidateQueries({ queryKey: ["platform", "plans"] });
    },
    onError: (err) => {
      setConfirmOpen(false);
      // Only a concurrency code means someone else changed it — any
      // other 409 (ineligible version, default in use, …) keeps its
      // own plain reason from the server.
      if (
        err instanceof ApiProblem &&
        (err.code === "concurrency_failure" || err.code.endsWith(".concurrency_failure"))
      ) {
        setError(
          "Someone else changed the default plan while you were working, so your change was not saved. The latest setting is shown below — please check it and try again if you still want to change it.",
        );
        void query.refetch();
        return;
      }
      setError(errText(err));
    },
  });

  const failures = state?.attention?.assignmentFailures ?? [];
  const planLess = state?.attention?.planLessTenantCount ?? 0;

  return (
    <Card title="Default plan for new shops">
      <Feedback success={success} error={error} />
      {query.isLoading ? (
        <Skeleton className="h-20 w-full" />
      ) : query.isError ? (
        <ErrorState
          message="The default plan could not be loaded."
          onRetry={() => void query.refetch()}
        />
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted">
            Every new shop is given this plan when it is set up — shop owners do not choose a
            starting plan. Changing it here affects <strong>new shops only</strong>; existing
            shops keep their current plan.
          </p>

          {!current ? (
            <p
              className="flex items-start gap-2 rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm font-medium text-ink"
              role="alert"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              No default plan is set. New shops cannot be given a plan until one is chosen below —
              they will wait in setup and need help. Please set one now.
            </p>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-ink">
                <span className="text-base font-semibold">{current.planName}</span>{" "}
                <span className="text-muted">
                  {current.versionNumber != null
                    ? `version ${current.versionNumber}`
                    : "no published version yet"}
                  {current.price != null
                    ? ` · ${money(current.price, current.currency)} / ${cycleWord(current.billingCycle)}`
                    : " · no price yet"}
                </span>
                {current.isPrivate ? (
                  <Badge tone="info" className="ms-2">Private plan</Badge>
                ) : null}
                {current.commissionRatePercent != null ? (
                  <span className="block text-muted">
                    Commission {formatRatePercent(current.commissionRatePercent)} on each completed
                    order{current.commissionRatePercent === 0 ? " (free on this plan)" : ""}.
                  </span>
                ) : null}
                <span className="block text-xs text-muted">
                  {current.changedByName ? `Set by ${current.changedByName}` : "Set"}
                  {current.changedAtUtc ? ` · ${formatDateTime(current.changedAtUtc)}` : ""}
                  {current.reason ? ` · reason on file: “${current.reason}”` : ""}
                </span>
              </p>
              {!current.eligible ? (
                <p
                  className="flex items-start gap-2 rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm font-medium text-ink"
                  role="alert"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  This default plan cannot be given to new shops right now
                  {current.eligibilityIssues.length > 0
                    ? `: ${current.eligibilityIssues.join(" ")}`
                    : "."}{" "}
                  New shops will wait in setup until this is fixed or another default is chosen.
                </p>
              ) : null}
              {staleVersion ? (
                <p
                  className="flex items-start gap-2 rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm font-medium text-ink"
                  role="alert"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  {current.versionNumber != null
                    ? `Version ${current.versionNumber} is`
                    : "The configured version is"}{" "}
                  no longer the current published version of {current.planName}
                  {current.currentPublishedVersionNumber
                    ? ` (version ${current.currentPublishedVersionNumber} is)`
                    : ""}
                  . New shops still get{" "}
                  {current.versionNumber != null
                    ? `version ${current.versionNumber}`
                    : "the configured version"}{" "}
                  until you choose the newer version below. Existing shops are unchanged either
                  way.
                </p>
              ) : null}
              {currentEligible ? (
                <FeatureList features={currentFeatures} />
              ) : (
                <p className="text-sm text-muted">
                  What this version includes is not listed here because it cannot be given to
                  new shops right now.
                </p>
              )}
            </div>
          )}

          {failures.length > 0 || planLess > 0 ? (
            <div
              className="rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-ink"
              role="alert"
            >
              <p className="font-semibold">Shops needing attention</p>
              {planLess > 0 ? (
                <p className="mt-1">
                  {planLess} {planLess === 1 ? "shop has" : "shops have"} no plan yet.
                </p>
              ) : null}
              {failures.length > 0 ? (
                <ul className="mt-1 list-disc space-y-1 ps-5">
                  {failures.map((f, i) => (
                    <li key={`${f.tenantId}-${i}`}>
                      {f.tenantName?.trim() || "A shop"} could not be given its plan
                      {f.reason ? `: ${f.reason}` : ""} ({formatDateTime(f.occurredAtUtc)}).
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Give new shops this plan" htmlFor="default-plan-select">
              <Select
                id="default-plan-select"
                value={selectedVersionId}
                onChange={(e) => setSelectedVersionId(e.target.value)}
              >
                <option value="">Choose a plan version…</option>
                {eligible.map((p) => (
                  <option key={p.versionId} value={p.versionId}>
                    {p.planName} version {p.versionNumber} — {money(p.price, p.currency)} /{" "}
                    {cycleWord(p.billingCycle)}
                    {p.isPrivate ? " (private)" : ""}
                    {current?.versionId === p.versionId ? " (current default)" : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Reason for this change"
              htmlFor="default-plan-reason"
              helper="Kept in the history below."
            >
              <Textarea
                id="default-plan-reason"
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Why is this the right starting plan?"
              />
            </Field>
          </div>
          {eligible.length === 0 ? (
            <p className="text-sm text-warning" role="note">
              No plan can be given to new shops right now. Publish a complete plan first, then set
              it here.
            </p>
          ) : null}
          {selected ? (
            <div className="rounded-control bg-brand-soft/60 px-3 py-2">
              <p className="mb-1 text-sm font-semibold">
                {selected.planName} version {selected.versionNumber} —{" "}
                {money(selected.price, selected.currency)} / {cycleWord(selected.billingCycle)}
                {selected.isPrivate ? " · private plan" : ""}
                {selected.commissionRatePercent != null
                  ? ` · commission ${formatRatePercent(selected.commissionRatePercent)}`
                  : ""}
              </p>
              <FeatureList features={selected.features} />
            </div>
          ) : null}
          <Button
            className="w-full sm:w-auto"
            disabled={!selected || !reason.trim() || saveMut.isPending}
            onClick={() => setConfirmOpen(true)}
          >
            {current ? "Change default plan" : "Set default plan"}
          </Button>
          {selected && !reason.trim() ? (
            <p className="text-sm text-muted">Write the reason above, then save.</p>
          ) : null}

          {(state?.history ?? []).length > 0 ? (
            <div>
              <Button
                size="sm"
                variant="outline"
                aria-expanded={showHistory}
                onClick={() => setShowHistory((v) => !v)}
              >
                {showHistory ? "Hide history" : `History (${state!.history.length})`}
              </Button>
              {showHistory ? (
                <ul className="mt-2 space-y-1 text-sm text-muted">
                  {state!.history.map((h, i) => (
                    <li key={i}>
                      {h.oldPlanName
                        ? `${h.oldPlanName}${h.oldVersionNumber != null ? ` version ${h.oldVersionNumber}` : ""} → `
                        : ""}
                      <span className="font-medium text-ink">
                        {h.newPlanName ?? "—"}
                        {h.newVersionNumber != null ? ` version ${h.newVersionNumber}` : ""}
                      </span>
                      {h.changedByName ? ` · by ${h.changedByName}` : ""} ·{" "}
                      {formatDateTime(h.changedAtUtc)}
                      {h.reason ? ` · “${h.reason}”` : ""}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen && !!selected}
        title="Change the default plan?"
        body={
          selected
            ? `New shops will start on ${selected.planName} version ${selected.versionNumber}. Existing shops are unchanged — they keep their current plan.`
            : ""
        }
        confirmLabel="Save for new shops"
        busy={saveMut.isPending}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          if (!selected) return;
          saveMut.mutate({
            planId: selected.planId,
            versionId: selected.versionId,
            reason: reason.trim(),
            concurrencyToken: current?.concurrencyToken ?? null,
          });
        }}
      />
    </Card>
  );
}
