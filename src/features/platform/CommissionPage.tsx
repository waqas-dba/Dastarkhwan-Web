import { Percent } from "lucide-react";
/**
 * Money → Commission (BILL-09, D-174): the cross-shop queue — orders
 * waiting for a rate, commission bills made, and the standard rate.
 * Per-shop work (shop/branch rates, Shadow/Live, preview, corrections)
 * lives on that shop's Subscription tab; preview/make-bills is also
 * reachable from a row here. 0 new destinations: this is a Money view.
 */
import { useRef, useState, type FormEvent } from "react";
import { EmptyState, ErrorState, Field, PageHeader, Pager, TableShell, tdCls, thCls, SectionCard } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { formatDateTime } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/idempotency";
import { money } from "@/features/subscription/model";
import {
  checkRateInput,
  commissionErrText,
  downloadCommissionDashboardCsv,
  exceptionReasonLabel,
  formatRatePercent,
  getCommissionDashboard,
  listCommissionExceptions,
  listCommissionStatements,
  listTrialActivation,
  rateExample,
  recoverCommissionException,
  statementKindLabel,
  trialBlockerLabel,
  waiveCommissionException,
  type CommissionExceptionDto,
} from "./commission";
import {
  CommissionPreviewTools,
  CommissionRateCard,
  NO_COMMISSION_KEY,
  StatementDetailDialog,
} from "./CommissionShared";
import { getCommissionQueueCounts } from "./api";
import { P, usePlatformAccess } from "./platformAccess";
import { Feedback, TenantCell, commissionHealth, karachiDate, karachiDateTime, lastCheckedLine } from "./shared";

const PAGE_SIZE = 20;

export default function CommissionPage() {
  const { can } = usePlatformAccess();
  const canWrite = can(P.commissionManage);
  // Queue counts read with either money key; neither key = no call,
  // no count cards (never a rendered zero standing in for unknown).
  const canReadQueues = canWrite || can(P.subscriptionsManage);
  const qc = useQueryClient();
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const notify = (kind: "success" | "error", message: string) => {
    if (kind === "success") { setSuccess(message); setError(null); }
    else { setError(message); setSuccess(null); }
  };

  // Backend ListExceptions accepts exactly one of Open/Resolved/Waived
  // and defaults an absent status to Open — there is no "All", so the
  // filter must never claim one (BILL-09 P1.1).
  const [status, setStatus] = useState<"Open" | "Resolved" | "Waived">("Open");
  const [exceptionPage, setExceptionPage] = useState(1);
  // Defence in depth (P2-3): every commission query on this page is
  // gated on either money key, so the component alone fires nothing
  // for a role holding neither.
  const exceptions = useQuery({
    queryKey: ["platform", "commission", "exceptions", status, exceptionPage],
    queryFn: () =>
      listCommissionExceptions({
        status,
        page: exceptionPage,
        pageSize: PAGE_SIZE,
      }),
    enabled: canReadQueues,
  });
  const queueCounts = useQuery({
    queryKey: ["platform", "commission", "queue-counts"],
    queryFn: getCommissionQueueCounts,
    enabled: canReadQueues,
  });
  const [statementPage, setStatementPage] = useState(1);
  const statements = useQuery({
    queryKey: ["platform", "commission", "statements", statementPage],
    queryFn: () => listCommissionStatements({ page: statementPage, pageSize: PAGE_SIZE }),
    enabled: canReadQueues,
  });
  const [statementId, setStatementId] = useState<string | null>(null);
  // CT-04/CT-06 (D-176): server aggregates + trial activation list.
  const dashboard = useQuery({
    queryKey: ["platform", "commission", "dashboard"],
    queryFn: getCommissionDashboard,
    enabled: canReadQueues,
  });
  const trialActivation = useQuery({
    queryKey: ["platform", "commission", "trial-activation"],
    queryFn: listTrialActivation,
    enabled: canReadQueues,
  });
  const [exporting, setExporting] = useState(false);
  async function exportDashboard() {
    setExporting(true);
    try {
      const blob = await downloadCommissionDashboardCsv();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "commission-dashboard.csv";
      a.click();
      URL.revokeObjectURL(url);
      notify("success", "Commission report downloaded.");
    } catch (e) {
      notify("error", `The report could not be downloaded. ${commissionErrText(e)}`);
    } finally {
      setExporting(false);
    }
  }
  const [toolsTenant, setToolsTenant] = useState<{ id: string; name?: string } | null>(null);

  // --- Exception fix/waive -------------------------------------------------
  const [fixing, setFixing] = useState<CommissionExceptionDto | null>(null);
  const [mode, setMode] = useState<"backdated" | "override" | "waive">("backdated");
  const [overrideRate, setOverrideRate] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  // One idempotency key per opened fix dialog: retries/double-taps replay
  // the same act instead of charging twice. The submitted instance
  // (its variables object) is the guard token, mirroring the
  // convert/switch/generate/rate siblings: reopening a different
  // exception's dialog replaces it, so a late answer never
  // closes/wipes that dialog or its typed reason, and the toast
  // describes the submitted exception/action — never the dialog now
  // on screen. Waive has no idempotency key; its variables object
  // (exception id + action) is the token. The recover key rides in
  // the variables, so a late settle never clears the reopened
  // dialog's own key.
  const idempotencyRef = useRef<string>("");
  const fixInstanceRef = useRef<object | null>(null);
  const overrideCheck = checkRateInput(overrideRate);

  function openFix(exception: CommissionExceptionDto) {
    fixInstanceRef.current = null;
    setFixing(exception);
    setMode(exception.reason === "CurrencyMismatch" ? "waive" : "backdated");
    setOverrideRate("");
    setReason("");
    setConfirming(false);
    idempotencyRef.current = newIdempotencyKey();
  }
  function closeFix() {
    setFixing(null);
    setConfirming(false);
  }
  function fixDone(message: string, v: object) {
    notify("success", message);
    if (fixInstanceRef.current === v) closeFix();
    void qc.invalidateQueries({ queryKey: ["platform", "commission"] });
  }
  function fixFailed(e: unknown, v: { action: string; orderNumber?: string | null }) {
    notify(
      "error",
      `${v.orderNumber ? `Order ${v.orderNumber}` : "That order"} could not be ${
        v.action === "waive" ? "waived" : "fixed"
      }: ${commissionErrText(e)}`,
    );
  }
  const recoverMut = useMutation({
    mutationFn: (v: {
      action: "recover";
      exceptionId: string;
      orderNumber?: string | null;
      idempotencyKey: string;
      reason: string;
      ratePercent?: number;
    }) =>
      recoverCommissionException(v.exceptionId, {
        idempotencyKey: v.idempotencyKey,
        reason: v.reason,
        ...(v.ratePercent != null ? { ratePercent: v.ratePercent } : {}),
      }),
    onSuccess: (accrual, v) =>
      fixDone(
        `Fixed: order ${accrual.orderNumber} is now charged ${formatRatePercent(accrual.ratePercent)} — ${money(accrual.commissionAmount, accrual.currency)} commission. It joins the next bill as a late line with its original date.`,
        v,
      ),
    onError: fixFailed,
  });
  const waiveMut = useMutation({
    mutationFn: (v: {
      action: "waive";
      exceptionId: string;
      orderNumber?: string | null;
      reason: string;
    }) => waiveCommissionException(v.exceptionId, v.reason),
    onSuccess: (_result, v) =>
      fixDone(
        `Waived${v.orderNumber ? ` order ${v.orderNumber}` : ""}: no commission will ever be charged for that order. It stays on record as waived, not missing.`,
        v,
      ),
    onError: fixFailed,
  });
  const fixBusy = recoverMut.isPending || waiveMut.isPending;

  function submitFix(e: FormEvent) {
    e.preventDefault();
    if (!fixing || !reason.trim()) return;
    if (mode === "override") {
      if (overrideCheck.value == null || overrideCheck.error) return;
      if (overrideCheck.needsConfirm && !confirming) {
        setConfirming(true);
        return;
      }
    }
    if (mode === "waive") {
      const v = {
        action: "waive" as const,
        exceptionId: fixing.id,
        orderNumber: fixing.orderNumber,
        reason: reason.trim(),
      };
      fixInstanceRef.current = v;
      waiveMut.mutate(v);
    } else {
      const v = {
        action: "recover" as const,
        exceptionId: fixing.id,
        orderNumber: fixing.orderNumber,
        idempotencyKey: idempotencyRef.current,
        reason: reason.trim(),
        ...(mode === "override" ? { ratePercent: overrideCheck.value ?? 0 } : {}),
      };
      fixInstanceRef.current = v;
      recoverMut.mutate(v);
    }
  }

  const health = queueCounts.data ? commissionHealth(queueCounts.data) : null;
  const statementItems = statements.data?.items ?? [];
  const pageDueTotal = statementItems.reduce((sum, s) => sum + s.amountDueAtIssue, 0);

  return (
    <div className="space-y-4">
      <PageHeader icon={<Percent />}
        title="Commission"
        subtitle="Commission is a percent of each completed order's full total, billed to the shop afterwards on its own bill — separate from the plan bill. Fix orders waiting for a rate here; set shop/branch rates and switch a shop Shadow/Live on its Subscription tab."
      />
      <Feedback success={success} error={error} />
      {!canReadQueues ? (
        <p className="text-sm text-muted" role="note">
          Your role does not hold either money permission, so commission cannot be shown
          here. Ask a platform administrator to give your role the subscriptions or
          commission permission.
        </p>
      ) : !canWrite ? (
        <p className="text-sm text-muted" role="note">{NO_COMMISSION_KEY}</p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Commission summary">
        {canReadQueues ? (
          <>
            <SectionCard title="Orders waiting for a rate">
              {queueCounts.isLoading ? (
                <Skeleton className="h-8 w-16" />
              ) : queueCounts.isError || !queueCounts.data ? (
                <ErrorState inCard message="Could not load — this is not a zero." onRetry={() => void queueCounts.refetch()} />
              ) : (
                <p className="text-sm text-ink">
                  <span className="text-xl font-semibold">{queueCounts.data.openExceptions}</span>{" "}
                  open — oldest first below. Nothing is charged for these until you fix or waive each one.
                </p>
              )}
            </SectionCard>
            <SectionCard title="Final commission bills waiting">
              {queueCounts.isLoading ? (
                <Skeleton className="h-8 w-16" />
              ) : queueCounts.isError || !queueCounts.data ? (
                <ErrorState inCard message="Could not load — this is not a zero." onRetry={() => void queueCounts.refetch()} />
              ) : (
                <p className="text-sm text-ink">
                  <span className="text-xl font-semibold">{queueCounts.data.pendingFinalStatements}</span>{" "}
                  waiting to be made. Each one shows on that shop's Subscription tab preview,
                  with what it is waiting for.
                </p>
              )}
            </SectionCard>
          </>
        ) : null}
        {canReadQueues ? (
        <SectionCard title="Commission bills made">
          {statements.isLoading ? (
            <Skeleton className="h-8 w-16" />
          ) : statements.isError ? (
            <ErrorState inCard message="Could not load." onRetry={() => void statements.refetch()} />
          ) : (
            <p className="text-sm text-ink">
              <span className="text-xl font-semibold">{statements.data?.totalCount ?? 0}</span>{" "}
              in total. This page's bills asked shops to pay {money(pageDueTotal, "PKR")} altogether.
              Who still owes is in Dues to chase, labelled “Commission bill”.
            </p>
          )}
        </SectionCard>
        ) : null}
        {canReadQueues ? (
        <CommissionRateCard
          scope={{ kind: "platform" }}
          title="Standard commission rate (all shops)"
          emptyText="Shops with no plan, shop or branch rate have nothing to fall back to — their orders wait in the queue below."
          canWrite={canWrite}
          enabled={canReadQueues}
        />
        ) : null}
      </div>

      {canReadQueues ? (
        <SectionCard title="Commission health check">
          {queueCounts.isLoading ? (
            <Skeleton className="h-8 w-40" />
          ) : queueCounts.isError || !health ? (
            <ErrorState inCard
              message="Commission health could not be loaded — this is not a zero."
              onRetry={() => void queueCounts.refetch()}
            />
          ) : health.state === "not-run" ? (
            <p className="text-sm text-ink">
              Commission health check has not run yet.{" "}
              <span className="text-muted">
                The counts above are live. Health problems, if any, are not known yet —
                this is not proof that all is well.
              </span>
            </p>
          ) : health.rows.length === 0 ||
            (health.partial && health.rows.length === 1) ? (
            <p className="text-sm text-ink">
              Last commission health check {karachiDateTime(health.scannedAtUtc)} (Pakistan
              time):{" "}
              {health.partial
                ? "no problems found in the part checked. The last check could not cover everything, so there may be more to check."
                : "no problems found."}
              {health.stale
                ? " This is old information — the check ran over a day ago, so things may have changed since."
                : ""}
            </p>
          ) : (
            <>
              <ul className="divide-y divide-line/60">
                {health.rows.map((row) => (
                  <li key={row.key} className="py-2">
                    <span className="block text-sm font-medium text-ink">{row.title}</span>
                    <span className="block text-sm text-muted">{row.detail}</span>
                  </li>
                ))}
              </ul>
              <p className="pt-2 text-xs text-muted">{lastCheckedLine(health)}</p>
            </>
          )}
        </SectionCard>
      ) : null}

      {canReadQueues ? (
        <SectionCard title="Commission totals (trial and paid plans)">
          {dashboard.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : dashboard.isError || !dashboard.data ? (
            <ErrorState inCard
              message={`Totals could not be loaded — this is not a zero. ${commissionErrText(dashboard.error)}`}
              onRetry={() => void dashboard.refetch()}
            />
          ) : (
            <>
              <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
                <p>
                  <span className="block text-muted">Counted during free trials</span>
                  <span className="text-lg font-semibold">{money(dashboard.data.accruedTrial, "PKR")}</span>
                  <span className="block text-xs text-muted">
                    {money(dashboard.data.statementedTrial, "PKR")} on bills ·{" "}
                    {money(dashboard.data.unstatementedTrial, "PKR")} waiting for a statement
                  </span>
                </p>
                <p>
                  <span className="block text-muted">Counted on paid plans</span>
                  <span className="text-lg font-semibold">{money(dashboard.data.accruedNonTrial, "PKR")}</span>
                  <span className="block text-xs text-muted">
                    {money(dashboard.data.statementedNonTrial, "PKR")} on bills ·{" "}
                    {money(dashboard.data.unstatementedNonTrial, "PKR")} waiting for a statement
                  </span>
                </p>
                <p>
                  <span className="block text-muted">Still to pay</span>
                  <span className="text-lg font-semibold">{money(dashboard.data.outstandingTotal, "PKR")}</span>
                  <span className="block text-xs text-muted">
                    {money(dashboard.data.overdueTotal, "PKR")} overdue on{" "}
                    {dashboard.data.overdueInvoiceCount} bill(s) · {money(dashboard.data.paidTotal, "PKR")} paid
                  </span>
                </p>
                <p>
                  <span className="block text-muted">Corrections</span>
                  <span className="text-lg font-semibold">{money(dashboard.data.manualAdjustmentNet, "PKR")}</span>
                  <span className="block text-xs text-muted">
                    Refunds given back {money(dashboard.data.reversalTotal, "PKR")} ·{" "}
                    {dashboard.data.liveTenantCount} shop(s) Live · {dashboard.data.trialTenantCount} on trial
                  </span>
                </p>
              </div>
              {dashboard.data.byStore.length > 0 ? (
                <TableShell>
                  <thead>
                    <tr className="border-b border-line">
                      <th className={thCls}>Shop</th>
                      <th className={thCls}>Trial</th>
                      <th className={thCls}>Paid plan</th>
                      <th className={thCls}>On bills</th>
                      <th className={thCls}>Still to pay</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dashboard.data.byStore.map((r) => (
                      <tr key={r.tenantId} className="border-b border-line/60 last:border-0">
                        <td className={tdCls}>{r.tenantName ?? <TenantCell tenantId={r.tenantId} />}</td>
                        <td className={tdCls}>{money(r.accruedTrial, "PKR")}</td>
                        <td className={tdCls}>{money(r.accruedNonTrial, "PKR")}</td>
                        <td className={tdCls}>{money(r.statemented, "PKR")}</td>
                        <td className={tdCls}>{money(r.outstanding, "PKR")}</td>
                      </tr>
                    ))}
                  </tbody>
                </TableShell>
              ) : (
                <p className="pt-2 text-sm text-muted">
                  No commission has been counted yet. While commission is switched off
                  platform-wide this stays empty — nothing is being charged.
                </p>
              )}
              {dashboard.data.byPlan.length > 0 ? (
                <p className="pt-2 text-xs text-muted">
                  By plan:{" "}
                  {dashboard.data.byPlan
                    .map(
                      (r) =>
                        `${r.planName ?? "No plan recorded"} — trial ${money(r.accruedTrial, "PKR")}, paid ${money(r.accruedNonTrial, "PKR")} (${r.orderCount} orders)`,
                    )
                    .join(" · ")}
                </p>
              ) : null}
              {dashboard.data.byPeriod.length > 0 ? (
                <p className="pt-1 text-xs text-muted">
                  By statement period:{" "}
                  {dashboard.data.byPeriod
                    .map(
                      (r) =>
                        `${r.period} — trial ${money(r.trialGrossCommission, "PKR")}, paid ${money(r.nonTrialGrossCommission, "PKR")} (${r.statementCount} statements)`,
                    )
                    .join(" · ")}
                </p>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                className="mt-3"
                disabled={exporting}
                onClick={() => void exportDashboard()}
              >
                {exporting ? "Preparing…" : "Download commission report (CSV)"}
              </Button>
            </>
          )}
        </SectionCard>
      ) : null}

      {canReadQueues ? (
        <SectionCard title="Shops on a free trial — commission readiness">
          {trialActivation.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : trialActivation.isError || !trialActivation.data ? (
            <ErrorState inCard
              message={`The trial list could not be loaded. ${commissionErrText(trialActivation.error)}`}
              onRetry={() => void trialActivation.refetch()}
            />
          ) : trialActivation.data.rows.length === 0 ? (
            <EmptyState
              kind="waiting"
              title="No shops on a trial"
              body="When a shop starts a free trial it appears here, with its commission rate and anything still missing before its orders can be counted."
            />
          ) : (
            <TableShell>
              <thead>
                <tr className="border-b border-line">
                  <th className={thCls}>Shop</th>
                  <th className={thCls}>Plan / trial</th>
                  <th className={thCls}>Commission rate</th>
                  <th className={thCls}>Ready?</th>
                </tr>
              </thead>
              <tbody>
                {trialActivation.data.rows.map((r) => (
                  <tr key={r.subscriptionId} className="border-b border-line/60 last:border-0">
                    <td className={tdCls}>
                      {r.tenantName ?? <TenantCell tenantId={r.tenantId} />}
                      <span className="block text-xs text-muted">{r.subscriptionStatus}</span>
                    </td>
                    <td className={tdCls}>
                      {r.planName ?? "Plan not recorded"}
                      <span className="block text-xs text-muted">
                        {r.trialEndsAtUtc
                          ? `Trial ends ${karachiDate(r.trialEndsAtUtc)}`
                          : "Trial dates not set"}
                      </span>
                    </td>
                    <td className={tdCls}>
                      {r.effectiveRatePercent != null
                        ? `${formatRatePercent(r.effectiveRatePercent)} (${r.effectiveRateSource})`
                        : "No rate anywhere"}
                      {r.effectiveRatePercent ? (
                        <span className="block text-xs text-muted">
                          {rateExample(r.effectiveRatePercent)}
                        </span>
                      ) : null}
                      {(r.branchRates ?? []).map((b) => (
                        <span key={b.branchId} className="block text-xs text-muted">
                          {b.branchName ?? "A branch"}: {formatRatePercent(b.ratePercent)} (branch rate)
                        </span>
                      ))}
                    </td>
                    <td className={tdCls}>
                      {r.ready ? (
                        <Badge tone="success">Ready</Badge>
                      ) : (
                        <Badge tone="warning">Not ready</Badge>
                      )}
                      {r.blockers.map((b) => (
                        <span key={b} className="block text-xs text-muted">
                          {trialBlockerLabel(b)}
                        </span>
                      ))}
                      <span className="block text-xs text-muted">
                        Acknowledgement: {r.consentRecorded ? "recorded for this rate" : "not recorded for this rate"} ·
                        Mode: {r.enablementMode}
                        {r.disclosureReady && !r.ready
                          ? " · Disclosure ready — still blocked above"
                          : ""}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
          )}
        </SectionCard>
      ) : null}

      {canReadQueues ? (
      <SectionCard title="Orders waiting for a commission rate">
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <Field label="Show" htmlFor="commission-exception-status">
            <Select
              id="commission-exception-status"
              value={status}
              onChange={(e) => { setStatus(e.target.value as typeof status); setExceptionPage(1); }}
            >
              <option value="Open">Waiting (open)</option>
              <option value="Resolved">Fixed</option>
              <option value="Waived">Waived</option>
            </Select>
          </Field>
          <Button size="sm" variant="outline" onClick={() => void exceptions.refetch()} disabled={exceptions.isFetching}>
            {exceptions.isFetching ? "Refreshing…" : "Refresh"}
          </Button>
        </div>
        {exceptions.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : exceptions.isError ? (
          <ErrorState
            message={`The queue could not be loaded. ${commissionErrText(exceptions.error)}`}
            onRetry={() => void exceptions.refetch()}
          />
        ) : (exceptions.data?.items.length ?? 0) === 0 ? (
          <EmptyState
            kind="waiting" title={status === "Open" ? "Nothing waiting" : "Nothing here"}
            body={
              status === "Open"
                ? "Every completed order either has its commission worked out or was waived. New problems will appear here."
                : "No orders in this state."
            }
          />
        ) : (
          <>
            <TableShell>
              <thead>
                <tr className="border-b border-line">
                  <th className={thCls}>Order</th>
                  <th className={thCls}>Shop</th>
                  <th className={thCls}>Why it is waiting</th>
                  <th className={thCls}>State</th>
                  <th className={thCls}>Action</th>
                </tr>
              </thead>
              <tbody>
                {exceptions.data!.items.map((x) => (
                  <tr key={x.id} className="border-b border-line/60 last:border-0">
                    <td className={tdCls}>
                      {x.orderNumber ?? <span className="font-mono text-xs">{x.orderId.slice(0, 8)}…</span>}
                      <span className="block text-xs text-muted">
                        Completed {formatDateTime(x.completedAtUtc)}
                        {x.channel ? ` · ${x.channel}` : ""}
                        {x.orderType ? ` · ${x.orderType}` : ""}
                      </span>
                      <span className="block text-xs text-muted">
                        {x.orderTotal != null
                          ? `Order total ${money(x.orderTotal, x.currency ?? "PKR")}`
                          : "Order total missing"}
                        {x.isShadow ? " · shadow (checking only, shop not charged)" : ""}
                      </span>
                    </td>
                    <td className={tdCls}>
                      <TenantCell tenantId={x.tenantId} />
                    </td>
                    <td className={tdCls}>
                      {exceptionReasonLabel(x.reason)}
                      <span className="block text-xs text-muted">
                        Waiting since {karachiDate(x.firstSeenAtUtc)} · tried {x.attemptCount} time(s)
                      </span>
                    </td>
                    <td className={tdCls}>
                      <Badge tone={x.status === "Open" ? "warning" : x.status === "Resolved" ? "success" : "neutral"}>
                        {x.status === "Open" ? "Waiting" : x.status === "Resolved" ? "Fixed" : "Waived"}
                      </Badge>
                      {x.resolutionNote ? (
                        <span className="block text-xs text-muted">“{x.resolutionNote}”</span>
                      ) : null}
                    </td>
                    <td className={tdCls}>
                      {x.status === "Open" && canWrite ? (
                        <Button size="sm" onClick={() => openFix(x)}>Fix or waive</Button>
                      ) : x.status === "Open" ? (
                        <span className="text-xs text-muted">Needs the commission permission</span>
                      ) : (
                        <span className="text-xs text-muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            <Pager
              page={exceptionPage}
              pageSize={PAGE_SIZE}
              totalCount={exceptions.data!.totalCount}
              onPage={setExceptionPage}
              noun="orders"
            />
          </>
        )}
      </SectionCard>
      ) : null}

      {canReadQueues ? (
      <SectionCard title="Commission bills">
        {statements.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : statements.isError ? (
          <ErrorState inCard
            message={`Commission bills could not be loaded. ${commissionErrText(statements.error)}`}
            onRetry={() => void statements.refetch()}
          />
        ) : statementItems.length === 0 ? (
          <EmptyState
            kind="waiting" title="No commission bills yet"
            body="Bills appear here once a Live shop's period ends or you make due bills from its Subscription tab. Shadow previews never become bills."
          />
        ) : (
          <>
            <TableShell>
              <thead>
                <tr className="border-b border-line">
                  <th className={thCls}>Shop</th>
                  <th className={thCls}>Period</th>
                  <th className={thCls}>Orders</th>
                  <th className={thCls}>Asked to pay</th>
                  <th className={thCls}>Made</th>
                  <th className={thCls}>Action</th>
                </tr>
              </thead>
              <tbody>
                {statementItems.map((s) => (
                  <tr key={s.id} className="border-b border-line/60 last:border-0">
                    <td className={tdCls}>
                      <TenantCell tenantId={s.tenantId} tenantName={s.tenantName} />
                      <span className="block text-xs text-muted">{statementKindLabel(s.kind)}</span>
                    </td>
                    <td className={tdCls}>
                      {karachiDate(s.periodStartUtc)} – {karachiDate(s.periodEndUtc)}
                      {s.openExceptionCountAtIssue > 0 ? (
                        <span className="block text-xs text-muted">
                          {s.openExceptionCountAtIssue} order(s) were waiting when made
                        </span>
                      ) : null}
                    </td>
                    <td className={tdCls}>{s.accrualCount}</td>
                    <td className={tdCls}>
                      {money(s.amountDueAtIssue, s.currency)}
                      <span className="block text-xs text-muted">
                        {s.issuanceState === "Issued"
                          ? `invoice issued${s.dueAtUtc ? `, due ${karachiDate(s.dueAtUtc)}` : ""}`
                          : s.issuanceState === "PendingIssuance"
                            ? "invoice not issued yet"
                            : "no invoice needed"}
                      </span>
                    </td>
                    <td className={tdCls}>{karachiDate(s.issuedAtUtc)}</td>
                    <td className={tdCls}>
                      <span className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => setStatementId(s.id)}>
                          See bill
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setToolsTenant({ id: s.tenantId, name: s.tenantName ?? undefined })}
                        >
                          Preview / make bills
                        </Button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            <Pager
              page={statementPage}
              pageSize={PAGE_SIZE}
              totalCount={statements.data!.totalCount}
              onPage={setStatementPage}
              noun="bills"
            />
          </>
        )}
      </SectionCard>
      ) : null}

      <Dialog
        open={!!fixing}
        onClose={closeFix}
        title={fixing ? `Order ${fixing.orderNumber ?? ""} — fix or waive` : "Fix or waive"}
      >
        {fixing ? (
          <form onSubmit={submitFix} className="space-y-2">
            <p className="text-sm text-ink">
              {exceptionReasonLabel(fixing.reason)}. Completed {formatDateTime(fixing.completedAtUtc)}
              {fixing.orderTotal != null ? `, order total ${money(fixing.orderTotal, fixing.currency ?? "PKR")}` : ""}
              {fixing.isShadow ? ". This is a shadow order — fixing it charges the shop nothing." : "."}
            </p>
            <Field label="What do you want to do?" htmlFor="commission-fix-mode">
              <Select
                id="commission-fix-mode"
                value={mode}
                onChange={(e) => { setMode(e.target.value as typeof mode); setConfirming(false); }}
              >
                {fixing.reason !== "CurrencyMismatch" ? (
                  <>
                    <option value="backdated">
                      Use the rate that applied when the order completed
                    </option>
                    <option value="override">Charge this one order at a rate I choose</option>
                  </>
                ) : null}
                <option value="waive">Waive — never charge commission for this order</option>
              </Select>
            </Field>
            {mode === "backdated" ? (
              <p className="text-sm text-muted">
                This only works if a rate now covers the order's completion time (branch → shop →
                plan version it was on → standard). Today's newer rate is never applied backwards
                silently. If no rate covers it, you will be told — then choose a one-off rate or waive.
              </p>
            ) : null}
            {mode === "override" ? (
              <>
                <Field
                  label="One-off percent for this order"
                  htmlFor="commission-fix-rate"
                  error={overrideCheck.error}
                  helper="Type the percent itself: 3 means 3%. This rate is only for this order and is recorded as your decision."
                >
                  <Input
                    id="commission-fix-rate"
                    type="text" inputMode="decimal"
                    min="0"
                    max="100"
                    step="0.0001"
                    value={overrideRate}
                    onChange={(e) => { setOverrideRate(e.target.value); setConfirming(false); }}
                    required
                  />
                </Field>
                {overrideCheck.value != null && fixing.orderTotal != null ? (
                  <p className="text-sm text-muted" role="status">
                    {rateExample(overrideCheck.value)} — on this order that is about{" "}
                    {money((fixing.orderTotal * overrideCheck.value) / 100, fixing.currency ?? "PKR")}.
                  </p>
                ) : null}
                {overrideCheck.warning ? (
                  <p className="rounded-control border border-warning/50 bg-warning/10 px-3 py-2 text-sm" role="alert">
                    {overrideCheck.warning}
                  </p>
                ) : null}
              </>
            ) : null}
            {mode === "waive" ? (
              <p className="text-sm text-muted">
                Waiving is final: this order will never be charged commission, and it stays on
                record as waived.
                {fixing.reason === "CurrencyMismatch"
                  ? " Because the order is not in rupees, waiving is the only way to close it. If the shop truly owes commission, waive here and add a manual correction on its Subscription tab."
                  : ""}
              </p>
            ) : null}
            <Field label="Reason" htmlFor="commission-fix-reason" helper="Kept in the audit record. The shop never sees this text.">
              <Textarea
                id="commission-fix-reason"
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
              />
            </Field>
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={closeFix} disabled={fixBusy}>Cancel</Button>
              <Button
                type="submit"
                variant={mode === "waive" ? "destructive" : "primary"}
                disabled={
                  fixBusy ||
                  !reason.trim() ||
                  (mode === "override" && (overrideCheck.value == null || !!overrideCheck.error))
                }
              >
                {fixBusy
                  ? "Working…"
                  : confirming
                    ? `Yes, charge ${formatRatePercent(overrideCheck.value)}`
                    : mode === "waive"
                      ? "Waive this order"
                      : mode === "override" && overrideCheck.needsConfirm
                        ? "Check and continue"
                        : "Fix this order"}
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>

      <Dialog
        open={!!toolsTenant}
        onClose={() => setToolsTenant(null)}
        wide
        title={toolsTenant ? `Commission bills — ${toolsTenant.name ?? "shop"}` : "Commission bills"}
      >
        {toolsTenant ? (
          <CommissionPreviewTools
            tenantId={toolsTenant.id}
            tenantName={toolsTenant.name}
            canWrite={canWrite}
            notify={notify}
          />
        ) : null}
      </Dialog>

      <StatementDetailDialog statementId={statementId} onClose={() => setStatementId(null)} />
    </div>
  );
}
