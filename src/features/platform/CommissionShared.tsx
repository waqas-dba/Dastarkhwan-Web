/**
 * Shared platform-commission pieces (BILL-09, D-174): the rate card used
 * for standard/shop/branch rates, the effective-rate chain preview, the
 * non-claiming preview + make-due-bills tools, and statement detail.
 * Permission-true: write controls render only with
 * platform.commission.manage; readers without it see the facts and a
 * plain reason, never a dead button.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { EmptyState, ErrorState, Field, Pager, TableShell, tdCls, thCls, SectionCard } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/idempotency";
import { money } from "@/features/subscription/model";
import {
  adjustmentKindLabel,
  checkRateInput,
  clearCommissionRate,
  commissionBlockedReasonLabel,
  commissionErrText,
  finalStatementLabel,
  formatRatePercent,
  generateCommissionDue,
  getCommissionRate,
  getCommissionRateHistory,
  getCommissionStatement,
  getEffectiveRate,
  karachiDayStartUtc,
  listCommissionAccruals,
  PENDING_EPISODE_FORCE_NOT_SAVED,
  previewCommission,
  rateExample,
  rateLevelLabel,
  rateSourceLabel,
  setCommissionRate,
  statementKindLabel,
  type CommissionPreviewDto,
  type CommissionStatementBandDto,
  type RateScope,
} from "./commission";
import { Feedback, karachiDate } from "./shared";

export const NO_COMMISSION_KEY =
  "You can read commission here, but changing it needs the commission permission (platform.commission.manage), which your role does not hold.";

function rateScopeKey(scope: RateScope): string {
  return scope.kind === "platform"
    ? "platform"
    : scope.kind === "tenant"
      ? `tenant:${scope.tenantId}`
      : `branch:${scope.tenantId}:${scope.branchId}`;
}

/**
 * One scope's rate: current + scheduled, set/schedule/clear with reason.
 * Empty-vs-zero is spelled out; an effective-now save that leaves a
 * scheduled change standing says so (§3.3 scheduled-survival warning).
 */
export function CommissionRateCard({
  scope,
  title,
  emptyText,
  canWrite,
  enabled = true,
  embedded = false,
}: {
  scope: RateScope;
  title: string;
  /** What "nothing set here" means for this scope (inherit / missing). */
  emptyText: string;
  canWrite: boolean;
  enabled?: boolean;
  /** Inside another dialog (Configure rate): set/clear forms render
   *  inline in the card instead of opening a nested dialog. */
  embedded?: boolean;
}) {
  const qc = useQueryClient();
  const key = ["platform", "commission", "rate", rateScopeKey(scope)];
  const query = useQuery({
    queryKey: key,
    queryFn: () => getCommissionRate(scope),
    enabled,
  });
  const [dialog, setDialog] = useState<"set" | "clear" | null>(null);
  const [rate, setRate] = useState("");
  const [when, setWhen] = useState<"now" | "date">("now");
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const history = useQuery({
    queryKey: [...key, "history"],
    queryFn: () => getCommissionRateHistory(scope),
    enabled: enabled && showHistory,
  });

  const check = checkRateInput(rate);
  const todayKarachi = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
  const dateError =
    when === "date" && (!date || date <= todayKarachi)
      ? "Pick a future date, or choose “From now”. A rate cannot start in the past."
      : undefined;

  // The submitted rate instance (its variables object): reopening a
  // dialog replaces it, so a late answer never closes/wipes a
  // reopened dialog, and its message describes the submitted
  // scope/value/schedule — never the latest render's typing.
  const rateInstanceRef = useRef<object | null>(null);
  function openRate(kind: "set" | "clear") {
    rateInstanceRef.current = null;
    setSuccess(null);
    setError(null);
    setDialog(kind);
  }
  function closeDialog() {
    setDialog(null);
    setRate("");
    setWhen("now");
    setDate("");
    setReason("");
    setConfirming(false);
  }
  function done(message: string, v: object) {
    setSuccess(message);
    setError(null);
    if (rateInstanceRef.current === v) closeDialog();
    void qc.invalidateQueries({ queryKey: ["platform", "commission"] });
  }
  const setMut = useMutation({
    mutationFn: (v: {
      ratePercent: number;
      reason: string;
      when: "now" | "date";
      date: string;
      scope: RateScope;
    }) =>
      setCommissionRate(v.scope, {
        ratePercent: v.ratePercent,
        effectiveFromUtc: v.when === "date" ? karachiDayStartUtc(v.date) : null,
        reason: v.reason,
      }),
    onSuccess: (result, v) => {
      const parts: string[] = [];
      if (!result.changed)
        parts.push("Nothing changed — that rate was already set exactly like this.");
      else if (v.when === "date")
        parts.push(
          `Scheduled: ${formatRatePercent(v.ratePercent)} from ${v.date} (start of day, Pakistan time). Until then the current rate keeps applying.`,
        );
      else parts.push(`Rate set to ${formatRatePercent(v.ratePercent)} from now.`);
      // §3.3: an effective-now save never cancels a scheduled change.
      if (result.scheduled && v.when === "now")
        parts.push(
          `A scheduled change to ${formatRatePercent(result.scheduled.ratePercent)} on ${karachiDate(result.scheduled.effectiveFromUtc)} is still set and will still happen. Clear the rate if you want to cancel it.`,
        );
      done(parts.join(" "), v);
    },
    onError: (e) => setError(commissionErrText(e)),
  });
  const clearMut = useMutation({
    mutationFn: (v: { reason: string; emptyText: string; scope: RateScope }) =>
      clearCommissionRate(v.scope, v.reason),
    onSuccess: (result, v) =>
      done(
        result.changed
          ? `Rate cleared. ${v.emptyText} Orders already charged keep their old rate.`
          : "Nothing changed — no rate was set here.",
        v,
      ),
    onError: (e) => setError(commissionErrText(e)),
  });
  const busy = setMut.isPending || clearMut.isPending;

  function submitSet(e: FormEvent) {
    e.preventDefault();
    if (check.error || check.value == null || dateError || !reason.trim()) return;
    if (check.needsConfirm && !confirming) {
      setConfirming(true);
      return;
    }
    const v = {
      ratePercent: check.value ?? 0,
      reason: reason.trim(),
      when,
      date,
      scope,
    };
    rateInstanceRef.current = v;
    setMut.mutate(v);
  }

  const state = query.data;
  const setForm = (
        <form onSubmit={submitSet} className="space-y-1">
          <Field
            label="Commission percent"
            htmlFor={`rate-${rateScopeKey(scope)}`}
            error={check.error}
            helper="Type the percent itself: 3 means 3% (Rs 30 on a Rs 1,000 order). 0 means free on purpose. To use the wider level's rate instead, clear this rate — do not leave this empty."
          >
            <Input
              id={`rate-${rateScopeKey(scope)}`}
              type="text" inputMode="decimal"
              min="0"
              max="100"
              step="0.0001"
              value={rate}
              onChange={(e) => { setRate(e.target.value); setConfirming(false); }}
              required
            />
          </Field>
          {check.value != null && !check.error ? (
            <p className="text-sm text-muted" role="status">{rateExample(check.value)}.</p>
          ) : null}
          {check.warning ? (
            <p className="rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="alert">
              {check.warning}
            </p>
          ) : null}
          <Field label="Starts" htmlFor={`rate-when-${rateScopeKey(scope)}`}>
            <Select
              id={`rate-when-${rateScopeKey(scope)}`}
              value={when}
              onChange={(e) => setWhen(e.target.value as "now" | "date")}
            >
              <option value="now">From now</option>
              <option value="date">From a future date (scheduled)</option>
            </Select>
          </Field>
          {when === "date" ? (
            <Field
              label="Start date"
              htmlFor={`rate-date-${rateScopeKey(scope)}`}
              error={dateError}
              helper="Start of that day, Pakistan time. Orders before it keep the old rate."
            >
              <Input
                id={`rate-date-${rateScopeKey(scope)}`}
                type="date"
                min={todayKarachi}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            </Field>
          ) : state?.scheduled ? (
            <p className="rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="note">
              A scheduled change to {formatRatePercent(state.scheduled.ratePercent)} on{" "}
              {karachiDate(state.scheduled.effectiveFromUtc)} is still set and will still happen,
              even after this save.
            </p>
          ) : null}
          <Field label="Reason" htmlFor={`rate-reason-${rateScopeKey(scope)}`} helper="Kept in the audit record. The shop never sees this.">
            <Textarea
              id={`rate-reason-${rateScopeKey(scope)}`}
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
            />
          </Field>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={closeDialog} disabled={busy}>Cancel</Button>
            <Button
              type="submit"
              disabled={busy || check.value == null || !!check.error || !!dateError || !reason.trim()}
            >
              {busy
                ? "Saving…"
                : confirming
                  ? `Yes, set ${formatRatePercent(check.value)}`
                  : check.needsConfirm
                    ? "Check and continue"
                    : when === "date"
                      ? "Schedule rate"
                      : "Set rate from now"}
            </Button>
          </div>
        </form>
  );
  const clearForm = (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!reason.trim()) return;
            const v = { reason: reason.trim(), emptyText, scope };
            rateInstanceRef.current = v;
            clearMut.mutate(v);
          }}
          className="space-y-1"
        >
          <p className="text-sm text-ink">
            Clearing removes the current rate{state?.scheduled ? " and cancels the scheduled change" : ""}.{" "}
            {emptyText} Orders already charged are not changed.
            {scope.kind === "platform"
              ? " With no standard rate, new orders for shops with no other rate will wait in the exceptions queue."
              : ""}
          </p>
          <Field label="Reason" htmlFor={`rate-clear-reason-${rateScopeKey(scope)}`} helper="Kept in the audit record. The shop never sees this.">
            <Textarea
              id={`rate-clear-reason-${rateScopeKey(scope)}`}
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
            />
          </Field>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={closeDialog} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="destructive" disabled={busy || !reason.trim()}>
              {busy ? "Clearing…" : "Clear rate"}
            </Button>
          </div>
        </form>
  );
  return (
    <SectionCard title={title}>
      <Feedback success={success} error={error} />
      {query.isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : query.isError ? (
        <ErrorState inCard message="This rate could not be loaded." onRetry={() => void query.refetch()} />
      ) : (
        <div className="space-y-2">
          {state?.current ? (
            <p className="text-sm text-ink">
              <span className="text-base font-semibold">{formatRatePercent(state.current.ratePercent)}</span>{" "}
              now — {rateExample(state.current.ratePercent)}.
              {state.current.ratePercent === 0 ? (
                <span className="block text-muted">
                  0% is set on purpose: free at this level. It stops the rate from any wider
                  level applying.
                  {scope.kind === "tenant"
                    ? " A branch with its own special rate still pays that branch rate."
                    : scope.kind === "platform"
                      ? " A shop or branch with its own special rate still pays that rate."
                      : ""}
                </span>
              ) : null}
              <span className="block text-xs text-muted">
                Since {formatDateTime(state.current.effectiveFromUtc)} · reason on file: “{state.current.reason}”
              </span>
            </p>
          ) : (
            <p className="text-sm text-ink">
              <span className="font-semibold">Nothing set here.</span>{" "}
              <span className="text-muted">{emptyText}</span>
            </p>
          )}
          {state?.scheduled ? (
            <p className="rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="note">
              Scheduled change: <strong>{formatRatePercent(state.scheduled.ratePercent)}</strong> from{" "}
              {karachiDate(state.scheduled.effectiveFromUtc)} — {rateExample(state.scheduled.ratePercent)}.
              Saving a rate “from now” does not cancel this; it will still happen on that date.
            </p>
          ) : null}
          {canWrite ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => openRate("set")}>
                {state?.current || state?.scheduled ? "Change rate" : "Set rate"}
              </Button>
              {state?.current || state?.scheduled ? (
                <Button size="sm" variant="outline" onClick={() => openRate("clear")}>
                  Clear rate
                </Button>
              ) : null}
              <Button size="sm" variant="outline" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
                {showHistory ? "Hide history" : "History"}
              </Button>
            </div>
          ) : (
            <>
              <p className="text-sm text-muted" role="note">{NO_COMMISSION_KEY}</p>
              <Button size="sm" variant="outline" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
                {showHistory ? "Hide history" : "History"}
              </Button>
            </>
          )}
          {showHistory ? (
            history.isLoading ? (
              <Skeleton className="h-12 w-full" />
            ) : history.isError ? (
              <ErrorState message="Rate history could not be loaded." onRetry={() => void history.refetch()} />
            ) : (history.data?.items.length ?? 0) === 0 ? (
              <p className="text-sm text-muted">No rate was ever set here.</p>
            ) : (
              <>
              <ul className="space-y-1 text-sm">
                {history.data!.items.map((r) => (
                  <li key={r.id} className="flex flex-wrap justify-between gap-2 border-b border-line/60 pb-1">
                    <span>
                      <strong>{formatRatePercent(r.ratePercent)}</strong> · {r.state.toLowerCase()} · from{" "}
                      {karachiDate(r.effectiveFromUtc)}
                      {r.effectiveToUtc ? ` to ${karachiDate(r.effectiveToUtc)}` : ""}
                    </span>
                    <span className="text-xs text-muted">“{r.reason}”</span>
                  </li>
                ))}
              </ul>
              {history.data!.totalCount > history.data!.items.length ? (
                <p className="text-xs text-muted" role="note">
                  Showing the latest {history.data!.items.length} of{" "}
                  {history.data!.totalCount} rate changes — older changes are not shown here.
                </p>
              ) : null}
              </>
            )
          ) : null}
        </div>
      )}

      {embedded && dialog === "set" ? (
        <div className="mt-3 rounded-control border border-line p-3">
          <h3 className="mb-2 text-sm font-semibold text-ink">{title} — set rate</h3>
          {setForm}
        </div>
      ) : null}
      {embedded && dialog === "clear" ? (
        <div className="mt-3 rounded-control border border-line p-3">
          <h3 className="mb-2 text-sm font-semibold text-ink">{title} — clear rate</h3>
          {clearForm}
        </div>
      ) : null}
      {!embedded ? (
        <Dialog open={dialog === "set"} onClose={closeDialog} title={`${title} — set rate`}>
          {setForm}
        </Dialog>
      ) : null}
      {!embedded ? (
        <Dialog open={dialog === "clear"} onClose={closeDialog} title={`${title} — clear rate`}>
          {clearForm}
        </Dialog>
      ) : null}
    </SectionCard>
  );
}

/** Full inheritance chain for one shop (optionally one branch), §9 #10. */
export function EffectiveRateChain({
  tenantId,
  branchId,
  branchName,
  enabled = true,
}: {
  tenantId: string;
  branchId?: string;
  branchName?: string;
  enabled?: boolean;
}) {
  const query = useQuery({
    queryKey: ["platform", "commission", "effective", tenantId, branchId ?? ""],
    queryFn: () => getEffectiveRate(tenantId, branchId),
    enabled,
  });
  if (query.isLoading) return <Skeleton className="h-20 w-full" />;
  if (query.isError)
    return (
      <ErrorState
        message={`The rate that applies${branchName ? ` at ${branchName}` : ""} could not be loaded. ${commissionErrText(query.error)}`}
        onRetry={() => void query.refetch()}
      />
    );
  const data = query.data!;
  return (
    <div className="space-y-2">
      {data.resolvedRatePercent != null ? (
        <p className="text-sm text-ink" role="status">
          <span className="text-base font-semibold">{formatRatePercent(data.resolvedRatePercent)}</span>{" "}
          applies{branchName ? ` at ${branchName}` : ""} — from {rateSourceLabel(data.resolvedSource)}.{" "}
          {data.exampleCommission != null
            ? `That is Rs ${data.exampleCommission.toLocaleString("en-PK")} on a Rs ${data.exampleOrderTotal.toLocaleString("en-PK")} order.`
            : rateExample(data.resolvedRatePercent)}
          {data.resolvedRatePercent === 0
            ? branchId
              ? " Free on purpose — this branch pays no commission."
              : " Free on purpose — this shop pays no commission, unless a special rate is set for a branch; that branch's orders are counted at the branch rate."
            : ""}
        </p>
      ) : (
        <p className="rounded-control border border-danger/50 bg-danger/5 px-3 py-2 text-sm" role="alert">
          <strong>No rate reaches this shop.</strong> Completed orders will wait in the exceptions
          queue until a rate is set — they are never charged 0% silently. Set a standard, plan,
          shop{branchName ? " or branch" : ""} rate below.
        </p>
      )}
      <ul className="space-y-1 text-sm" aria-label="How the rate is decided, most specific first">
        {data.legs.map((leg) => {
          const isWinner =
            data.resolvedSource != null &&
            (leg.level === data.resolvedSource ||
              (leg.level === "PlanVersion" && data.resolvedSource === "PlanVersion"));
          return (
            <li
              key={leg.level}
              className={`flex flex-wrap items-baseline justify-between gap-2 border-b border-line/60 pb-1 ${isWinner ? "font-medium text-ink" : "text-muted"}`}
            >
              <span>
                {rateLevelLabel(leg.level)}
                {isWinner ? <Badge tone="brand" className="ms-2">applies</Badge> : null}
              </span>
              <span>
                {leg.state === "Set" && leg.ratePercent != null
                  ? `${formatRatePercent(leg.ratePercent)}${leg.ratePercent === 0 ? " (free)" : ""}`
                  : leg.state === "Missing"
                    ? data.resolvedRatePercent != null
                      ? "not set — a rate above already applies"
                      : "not set — nothing to fall back to"
                    : "not set — uses the next level"}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted">
        Plan rate comes from{" "}
        {data.planVersionSource === "CoveringEpisode"
          ? "the plan version covering today"
          : data.planVersionSource === "CurrentPinned"
            ? "the shop's current pinned plan version"
            : data.planVersionSource === "Supplied"
              ? "the plan version asked about"
              : "no plan yet"}
        . Open exceptions for this shop: {data.openExceptionCount}.
      </p>
    </div>
  );
}

export function BandsTable({
  bands,
  branchName,
}: {
  bands: CommissionStatementBandDto[];
  branchName?: (branchId: string) => string | undefined;
}) {
  if (bands.length === 0)
    return <p className="text-sm text-muted">No branch amounts — no orders were charged in this period.</p>;
  return (
    <TableShell>
      <thead>
        <tr className="border-b border-line">
          <th className={thCls}>Branch</th>
          <th className={thCls}>Rate</th>
          <th className={thCls}>Orders</th>
          <th className={thCls}>Order total</th>
          <th className={thCls}>Commission</th>
        </tr>
      </thead>
      <tbody>
        {bands.map((b, i) => (
          <tr key={`${b.branchId}-${b.ratePercent}-${i}`} className="border-b border-line/60 last:border-0">
            <td className={tdCls}>{b.branchName || branchName?.(b.branchId) || <span className="font-mono text-xs">{b.branchId.slice(0, 8)}…</span>}</td>
            <td className={tdCls}>
              {formatRatePercent(b.ratePercent)}
              <span className="block text-xs text-muted">{rateSourceLabel(b.rateSource)}</span>
            </td>
            <td className={tdCls}>{b.orderCount}</td>
            <td className={tdCls}>{money(b.eligibleOrderTotal, "PKR")}</td>
            <td className={tdCls}>{money(b.commissionAmount, "PKR")}</td>
          </tr>
        ))}
      </tbody>
    </TableShell>
  );
}

function PreviewFigures({
  preview,
  branchName,
}: {
  preview: CommissionPreviewDto;
  branchName?: (branchId: string) => string | undefined;
}) {
  // A future-dated slice (pre-episode first slice, or a watermark
  // already ahead) must never read as the current/in-progress period,
  // and the payload cannot prove which it is — so the label stays
  // neutral, never "first period / when the subscription starts".
  // Period dates show in Pakistan time: a 19:00Z start is already
  // the next Karachi day (BILL-12 P2-4).
  const startsInFuture =
    preview.periodStartUtc != null &&
    new Date(preview.periodStartUtc).getTime() > Date.now();
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
        {[
          [
            startsInFuture ? "Next period (not started yet)" : "Period",
            preview.periodStartUtc && preview.periodEndUtc
              ? startsInFuture
                ? `Starts ${karachiDate(preview.periodStartUtc)} – ${karachiDate(preview.periodEndUtc)}`
                : `${karachiDate(preview.periodStartUtc)} – ${karachiDate(preview.periodEndUtc)}`
              : "No period yet (commission is not on for this shop)",
          ],
          ["Eligible orders", `${preview.accrualCount} · ${money(preview.eligibleOrderTotal, preview.currency)} of orders`],
          ["Commission", money(preview.grossCommission, preview.currency)],
          ["Refund adjustments", money(preview.reversalTotal, preview.currency)],
          [
            "Corrections",
            `${preview.manualAdjustmentNet < 0 ? "−" : "+"}${money(Math.abs(preview.manualAdjustmentNet), preview.currency)} (${preview.adjustmentCount})`,
          ],
          ["Bill before credit", money(preview.preCreditNetAmount, preview.currency)],
          [
            "Available credit that would be used",
            `${money(preview.estimatedCreditApplied, preview.currency)} of ${money(preview.commissionCreditBalance + preview.overpaymentCreditBalance, preview.currency)} held`,
          ],
          ["Payable on next bill", money(preview.estimatedAmountDue, preview.currency)],
          ["Orders waiting for a rate", String(preview.openExceptionCount)],
        ].map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1">
            <dt className="text-sm text-muted">{k}</dt>
            <dd className="text-end text-sm font-medium text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      {startsInFuture && preview.periodStartUtc ? (
        <p className="rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="note">
          This period has not started yet — it starts on{" "}
          {karachiDate(preview.periodStartUtc)} (Pakistan time). The
          figures above are for that coming period, not a period already running.
        </p>
      ) : null}
      {preview.pendingFinalState ? (
        <p className="rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="note">
          {finalStatementLabel(preview.pendingFinalState)}
        </p>
      ) : null}
      {!preview.flagOn ? (
        <p className="rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="note">
          Commission billing is switched off right now (feature flag). These figures are what has
          been worked out so far; no new bill can be made until the flag is back on.
        </p>
      ) : null}
      <BandsTable bands={preview.branchBands} branchName={branchName} />
    </div>
  );
}

/**
 * Preview (shadow/live, non-claiming) + make due bills, incl. the
 * final/force flow. Used on the tenant Subscription tab and from
 * Money → Commission rows.
 */
export function CommissionPreviewTools({
  tenantId,
  tenantName,
  canWrite,
  notify,
  branchName,
  makeBills = "both",
  initialMode = "Live",
}: {
  tenantId: string;
  tenantName?: string;
  canWrite: boolean;
  notify: (kind: "success" | "error", message: string) => void;
  /** Branch display names for the preview bands (tenant tab). */
  branchName?: (branchId: string) => string | undefined;
  /** Which make-bill actions the backend state makes appropriate.
   *  The tenant Commission section passes this from mode + preview;
   *  the Money queue keeps both. "none" = preview only. */
  makeBills?: "both" | "due" | "final" | "none";
  initialMode?: "Live" | "Shadow";
}) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"Live" | "Shadow">(initialMode);
  const [dialog, setDialog] = useState<"due" | "final" | null>(null);
  const [force, setForce] = useState(false);
  const [reason, setReason] = useState("");
  // Force + reason survive Cancel/reopen of the SAME dialog (a retry
  // after a failure must not lose the audited reason), but reset when
  // the target changes (due <-> final) and on success — a force meant
  // for the final bill must never ride into another act.
  const lastDialogRef = useRef<"due" | "final" | null>(null);
  // The submitted generate instance (its variables object): reopening
  // replaces it, so a late answer never closes/wipes a reopened
  // different-target dialog, and the force warning describes the
  // submitted kind/force, never the latest render's.
  const generateInstanceRef = useRef<object | null>(null);
  function openDialog(kind: "due" | "final") {
    generateInstanceRef.current = null;
    if (lastDialogRef.current !== kind) {
      setForce(false);
      setReason("");
      lastDialogRef.current = kind;
    }
    setDialog(kind);
  }
  const preview = useQuery({
    queryKey: ["platform", "commission", "preview", tenantId, mode],
    queryFn: () => previewCommission(tenantId, mode),
  });
  const generateMut = useMutation({
    mutationFn: (v: { kind: "due" | "final"; force: boolean; reason?: string }) =>
      generateCommissionDue(tenantId, {
        final: v.kind === "final",
        force: v.kind === "final" && v.force,
        reason: v.reason,
        // Fresh key per submit, as before: a reopened different
        // payload never reuses the submitted key.
        idempotencyKey: newIdempotencyKey(),
      }),
    onSuccess: (result, v) => {
      const forcedFinal = v.kind === "final" && v.force;
      if (generateInstanceRef.current === v) {
        setDialog(null);
        setForce(false);
        setReason("");
        lastDialogRef.current = null;
      }
      void qc.invalidateQueries({ queryKey: ["platform", "commission"] });
      void qc.invalidateQueries({ queryKey: ["platform", "payments"] });
      const parts: string[] = [];
      if (result.generated.length > 0)
        parts.push(
          `Made ${result.generated.length} commission bill(s): ${result.generated
            .map((s) => `${karachiDate(s.periodStartUtc)} – ${karachiDate(s.periodEndUtc)}, ${money(s.amountDueAtIssue, s.currency)} to pay`)
            .join("; ")}.`,
        );
      if (result.existing.length > 0 && result.generated.length === 0 && result.changed)
        // Backlog drain: no new period was claimed, but a bill that
        // was waiting to be issued now has its invoice/credit spent —
        // real money moved, so never report this as no-change.
        parts.push(
          `A commission bill that was waiting to be issued has now been issued: ${result.existing
            .map((s) => `${karachiDate(s.periodStartUtc)} – ${karachiDate(s.periodEndUtc)}, ${money(s.amountDueAtIssue, s.currency)} to pay`)
            .join("; ")}. No bill was made for a new period.`,
        );
      else if (result.existing.length > 0 && result.generated.length === 0)
        parts.push(
          `Nothing new to make — the bill(s) for the due period already exist (${result.existing.length}). No second bill was created.`,
        );
      if (result.skippedZeroCount > 0)
        parts.push(`${result.skippedZeroCount} due period(s) had nothing to charge, so no bill was made for them.`);
      if (result.blockedReason)
        // Plain words only — the raw blockedReason code never shows,
        // and it already explains the waiting final bill, so the
        // pending_* label is not repeated beside it.
        parts.push(commissionBlockedReasonLabel(result.blockedReason));
      else if (result.finalStatement && result.finalStatement !== "none")
        // pending_flag / pending_exceptions / pending_episode /
        // issued, and any unknown state via the safe generic label.
        parts.push(finalStatementLabel(result.finalStatement));
      if (
        forcedFinal &&
        (result.finalStatement === "pending_episode" ||
          result.blockedReason === "subscription.commission_pending_episode")
      )
        parts.push(PENDING_EPISODE_FORCE_NOT_SAVED);
      if (parts.length === 0) parts.push("Nothing was due — no bill was made.");
      // Waiting for the subscription period to start is not a
      // failure — nothing was claimed yet.
      notify(
        result.blockedReason &&
          result.blockedReason !== "subscription.commission_pending_episode"
          ? "error"
          : "success",
        parts.join(" "),
      );
    },
    onError: (e, v) => {
      if (generateInstanceRef.current === v) setDialog(null);
      notify("error", commissionErrText(e));
    },
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field
          label="Preview"
          htmlFor={`commission-preview-mode-${tenantId}`}
          helper={
            mode === "Shadow"
              ? "Shadow figures are for checking only — the shop is never charged for them."
              : "What the next bill would look like. Previewing never creates a bill or changes any record, and can be repeated."
          }
        >
          <Select
            id={`commission-preview-mode-${tenantId}`}
            value={mode}
            onChange={(e) => setMode(e.target.value as "Live" | "Shadow")}
          >
            <option value="Live">Live (next bill)</option>
            <option value="Shadow">Shadow (checking only)</option>
          </Select>
        </Field>
        <Button size="sm" variant="outline" onClick={() => void preview.refetch()} disabled={preview.isFetching}>
          {preview.isFetching ? "Refreshing…" : "Refresh preview"}
        </Button>
      </div>
      {preview.isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : preview.isError ? (
        <ErrorState
          message={`The preview could not be loaded. ${commissionErrText(preview.error)}`}
          onRetry={() => void preview.refetch()}
        />
      ) : preview.data ? (
        <PreviewFigures preview={preview.data} branchName={branchName} />
      ) : null}

      {canWrite ? (
        preview.data && !preview.data.flagOn ? (
          <p className="text-sm text-muted" role="note">
            No commission bill can be made while commission billing is switched off (feature
            flag). Previewing never creates a bill or changes any record.
          </p>
        ) : makeBills === "none" ? (
          <p className="text-sm text-muted" role="note">
            No commission bill is due to make right now. Previewing never creates a bill or
            changes any record.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {makeBills === "both" || makeBills === "due" ? (
              <Button size="sm" onClick={() => openDialog("due")}>Make due bills</Button>
            ) : null}
            {makeBills === "both" || makeBills === "final" ? (
              <Button size="sm" variant="outline" onClick={() => openDialog("final")}>
                Make final bill
              </Button>
            ) : null}
          </div>
        )
      ) : (
        <p className="text-sm text-muted" role="note">{NO_COMMISSION_KEY}</p>
      )}

      <Dialog
        open={dialog != null}
        onClose={() => setDialog(null)}
        title={dialog === "final" ? "Make the final commission bill?" : "Make due commission bills?"}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (dialog === "final" && force && !reason.trim()) return;
            const v = { kind: dialog!, force, reason: reason.trim() || undefined };
            generateInstanceRef.current = v;
            generateMut.mutate(v);
          }}
          className="space-y-2"
        >
          <p className="text-sm text-ink">
            {dialog === "final"
              ? `This bills ${tenantName ?? "this shop"} for everything charged up to when commission was switched off. A made bill cannot be changed or cancelled — mistakes are fixed with a correction on a later bill.`
              : `This makes every commission bill that is due for ${tenantName ?? "this shop"} now, oldest first. A made bill cannot be changed or cancelled — mistakes are fixed with a correction on a later bill. Pressing this twice never makes a second bill for the same period.`}
          </p>
          {preview.data && preview.data.openExceptionCount > 0 ? (
            <p className="rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="note">
              {preview.data.openExceptionCount} order(s) are still waiting for a rate.{" "}
              {dialog === "final"
                ? "The final bill will wait until they are fixed or waived — unless you force it below. Forced bills record how many were waiting; fixed orders are billed later as an extra final bill."
                : "They are not on these bills; once fixed, they join a later bill as late lines."}
            </p>
          ) : null}
          {dialog === "final" ? (
            <>
              <label className="flex min-h-touch cursor-pointer items-center gap-2 text-sm text-ink lg:min-h-control">
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0"
                  checked={force}
                  onChange={(e) => setForce(e.target.checked)}
                />
                Make it anyway, even if orders are waiting for a rate
              </label>
              {force ? (
                <Field label="Reason for forcing" htmlFor={`commission-force-reason-${tenantId}`} helper="Kept in the audit record.">
                  <Textarea
                    id={`commission-force-reason-${tenantId}`}
                    rows={2}
                    maxLength={500}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    required
                  />
                </Field>
              ) : null}
            </>
          ) : null}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => setDialog(null)} disabled={generateMut.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={generateMut.isPending || (dialog === "final" && force && !reason.trim())}>
              {generateMut.isPending ? "Making…" : dialog === "final" ? "Make final bill" : "Make due bills"}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

/** Statement detail: totals, branch bands, corrections, per-order lines. */
export function StatementDetailDialog({
  statementId,
  onClose,
}: {
  statementId: string | null;
  onClose: () => void;
}) {
  const [page, setPage] = useState(1);
  // A different bill starts at its first order page — never inherit
  // the previous bill's page (which can read as an empty bill).
  useEffect(() => {
    setPage(1);
  }, [statementId]);
  const detail = useQuery({
    queryKey: ["platform", "commission", "statement", statementId],
    queryFn: () => getCommissionStatement(statementId!),
    enabled: !!statementId,
  });
  const tenantId = detail.data?.statement.tenantId;
  const accruals = useQuery({
    queryKey: ["platform", "commission", "accruals", tenantId, statementId, page],
    queryFn: () => listCommissionAccruals(tenantId!, { statementId: statementId!, page, pageSize: 20 }),
    enabled: !!tenantId && !!statementId,
  });
  const s = detail.data?.statement;
  return (
    <Dialog open={!!statementId} onClose={onClose} wide title="Commission bill">
      {detail.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : detail.isError || !s ? (
        <ErrorState
          message={`This commission bill could not be loaded. ${commissionErrText(detail.error)}`}
          onRetry={() => void detail.refetch()}
        />
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-ink">
            <strong>{s.tenantName ?? "Shop"}</strong> · {statementKindLabel(s.kind)} ·{" "}
            {karachiDate(s.periodStartUtc)} – {karachiDate(s.periodEndUtc)}
            <span className="block text-xs text-muted">
              Made {formatDateTime(s.issuedAtUtc)}
              {s.dueAtUtc ? ` · due ${karachiDate(s.dueAtUtc)}` : ""}
              {s.invoiceId ? " · invoice issued (see Payments / Dues, labelled “Commission bill”)" : " · no invoice needed (nothing to pay, or credit was earned)"}
              {s.openExceptionCountAtIssue > 0
                ? ` · ${s.openExceptionCountAtIssue} order(s) were still waiting for a rate when this was made`
                : ""}
            </span>
          </p>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
            {[
              ["Commission on orders", money(s.grossCommission, s.currency)],
              ["Less refunds given back", money(s.reversalTotal, s.currency)],
              ["Corrections", `${s.manualAdjustmentNet < 0 ? "−" : "+"}${money(Math.abs(s.manualAdjustmentNet), s.currency)}`],
              ["Bill before credit", money(s.preCreditNetAmount, s.currency)],
              ["Commission credit used", money(s.commissionCreditApplied, s.currency)],
              ["Overpayment credit used", money(s.overpaymentCreditApplied, s.currency)],
              ["Credit earned", money(s.creditEarned, s.currency)],
              ["Asked to pay", money(s.amountDueAtIssue, s.currency)],
            ].map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1">
                <dt className="text-sm text-muted">{k}</dt>
                <dd className="text-end text-sm font-medium text-ink">{v}</dd>
              </div>
            ))}
          </dl>
          <div>
            <h3 className="mb-1 text-sm font-semibold text-ink">By branch</h3>
            <BandsTable bands={detail.data!.branchBands} />
          </div>
          {detail.data!.adjustments.length > 0 ? (
            <div>
              <h3 className="mb-1 text-sm font-semibold text-ink">Refunds and corrections on this bill</h3>
              <ul className="space-y-1 text-sm">
                {detail.data!.adjustments.map((a) => (
                  <li key={a.id} className="flex flex-wrap justify-between gap-2 border-b border-line/60 pb-1">
                    <span>
                      {adjustmentKindLabel(a.kind)}
                      {a.reason ? <span className="block text-xs text-muted">“{a.reason}”</span> : null}
                    </span>
                    <span className="font-medium">
                      {a.kind === "ManualDebit" ? "+" : "−"}{money(a.amount, a.currency)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div>
            <h3 className="mb-1 text-sm font-semibold text-ink">
              Orders on this bill ({s.accrualCount})
            </h3>
            {accruals.isLoading ? (
              <Skeleton className="h-16 w-full" />
            ) : accruals.isError ? (
              <ErrorState message="Order lines could not be loaded." onRetry={() => void accruals.refetch()} />
            ) : (accruals.data?.items.length ?? 0) === 0 ? (
              <EmptyState kind="waiting" title="No order lines" body="This bill has corrections only, or its orders were all zero-value." />
            ) : (
              <>
                <TableShell>
                  <thead>
                    <tr className="border-b border-line">
                      <th className={thCls}>Order</th>
                      <th className={thCls}>How ordered</th>
                      <th className={thCls}>Order total</th>
                      <th className={thCls}>Rate</th>
                      <th className={thCls}>Commission</th>
                    </tr>
                  </thead>
                  <tbody>
                    {accruals.data!.items.map((a) => (
                      <tr key={a.id} className="border-b border-line/60 last:border-0">
                        <td className={tdCls}>
                          {a.orderNumber}
                          <span className="block text-xs text-muted">{formatDateTime(a.completedAtUtc)}</span>
                        </td>
                        <td className={tdCls}>{a.channel} · {a.orderType}</td>
                        <td className={tdCls}>{money(a.orderTotal, a.currency)}</td>
                        <td className={tdCls}>
                          {formatRatePercent(a.ratePercent)}
                          <span className="block text-xs text-muted">{rateSourceLabel(a.rateSource)}</span>
                        </td>
                        <td className={tdCls}>{money(a.commissionAmount, a.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </TableShell>
                <Pager
                  page={page}
                  pageSize={20}
                  totalCount={accruals.data!.totalCount}
                  onPage={setPage}
                  noun="orders"
                />
              </>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}
