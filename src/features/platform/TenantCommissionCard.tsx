/**
 * Commission section on a shop's Subscription tab (UX-PLATFORM-01,
 * D-174): plain summary first (mode, effective rate + source,
 * current period, commission so far, payable, orders waiting), then
 * focused workflows — Configure rate dialog (Branch > Business >
 * Plan version > Platform standard), one mode workflow, preview
 * behind an action, compact bills list, adjustments and stranded
 * credit only when their conditions are met.
 *
 * Permission-true: reads open with either platform money key; writes
 * render only with platform.commission.manage; credit pay-back needs
 * BOTH keys and says which one is missing. Born-dark truth is kept:
 * nothing here charges while the flag is off, and Live is reviewed
 * before it is switched on. Shadow is platform-only, never
 * shop-visible; no backfill; commission debt never suspends trading.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { EmptyState, ErrorState, Field, Pager, TableShell, tdCls, thCls, SectionCard } from "@/components/shared";
import { useT } from "@/lib/messages/messages";
import { platformMessages, PLATFORM_HELP } from "@/lib/messages/platform";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Skeleton } from "@/components/ui/misc";
import { ApiProblem } from "@/lib/api/problem";
import { formatDateTime } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/idempotency";
import { money } from "@/features/subscription/model";
import {
  adjustmentKindLabel,
  commissionErrText,
  convertCommissionCredit,
  createCommissionAdjustment,
  disableCommission,
  enableCommission,
  enablementModeLabel,
  finalStatementLabel,
  formatRatePercent,
  getEffectiveRate,
  listCommissionAccruals,
  listCommissionAdjustments,
  listCommissionBranches,
  listCommissionStatements,
  PENDING_EPISODE_FORCE_NOT_SAVED,
  previewCommission,
  rateExample,
  rateSourceLabel,
  statementKindLabel,
} from "./commission";
import {
  CommissionPreviewTools,
  CommissionRateCard,
  EffectiveRateChain,
  NO_COMMISSION_KEY,
  StatementDetailDialog,
} from "./CommissionShared";
import { karachiDate } from "./shared";
import type { Notify } from "./TenantDetailBilling";

export interface CommissionBranch {
  branchId: string;
  name: string;
}

export default function TenantCommissionCard({
  tenantId,
  tenantName,
  branches,
  canSubs,
  canCommission,
  active,
  notify,
  branchesUnavailable = false,
  onOpenBilling,
}: {
  tenantId: string;
  tenantName: string;
  branches: CommissionBranch[];
  canSubs: boolean;
  canCommission: boolean;
  active: boolean;
  notify: Notify;
  /** Branches were not supplied via the support read (commission-only
   *  landing): load them from the commission branch directory instead
   *  (BILL-11, either money key). Support-read callers pass the list
   *  and never trigger that call. */
  branchesUnavailable?: boolean;
  /** Jump to the Billing section to record a commission invoice
   *  payment (only wired where that section is reachable). */
  onOpenBilling?: () => void;
}) {
  const t = useT(platformMessages);
  const qc = useQueryClient();
  // Selection is tagged with its tenant: a tenant switch can never
  // carry a branch id across, even for one render.
  const [sel, setSel] = useState({ tenantId, id: "" });
  const loadBranches = branchesUnavailable && (canSubs || canCommission);
  const branchLoad = useQuery({
    queryKey: ["platform", "commission", "branches", tenantId],
    queryFn: () => listCommissionBranches(tenantId),
    enabled: active && loadBranches,
  });
  const shownBranches: CommissionBranch[] = loadBranches
    ? (branchLoad.data ?? []).map((b) => ({
        branchId: b.branchId,
        // Unnamed branches get a short-id suffix (same truncation as
        // statement bands) so two of them stay distinguishable;
        // named branches are shown exactly as named.
        name: b.name?.trim()
          ? b.name
          : `Branch (name not available) · ${b.branchId.slice(0, 8)}`,
      }))
    : branches;
  // The scoped branch is derived, never raw state: an id absent from
  // the list on screen (branch deleted, tenant switched, list not
  // loaded yet) scopes nothing — headings, rate card, chain, accrual
  // filter and corrections all fall back to shop level in the same
  // render. The effect below then clears the stale selection itself.
  const branchId =
    sel.tenantId === tenantId &&
    shownBranches.some((b) => b.branchId === sel.id)
      ? sel.id
      : "";
  // Authoritative list = support-supplied prop, blocked (no key, so
  // no branch may stay selected), or a directory load that succeeded
  // at least once. A failed refetch keeps the last good list (React
  // Query retains it) and never orphans the selection.
  const listKnown =
    !branchesUnavailable || !loadBranches || branchLoad.data !== undefined;
  const orphaned =
    !!sel.id &&
    (sel.tenantId !== tenantId ||
      (listKnown && !shownBranches.some((b) => b.branchId === sel.id)));
  // A branch was picked but does not currently scope (list unknown,
  // or the orphan-cleanup render): a correction must not submit in
  // this window, or it would silently land shop-level.
  const adjustScopeUnknown = !!sel.id && !branchId;
  // ready = picker usable; the rest each get their own plain copy and
  // never dress up as an empty branch list. A refetch error with a
  // last good list stays ready/empty and warns separately below.
  const branchState = !branchesUnavailable
    ? "ready"
    : !loadBranches
      ? "blocked"
      : branchLoad.data === undefined
        ? branchLoad.isError
          ? "error"
          : "loading"
        : shownBranches.length === 0
          ? "empty"
          : "ready";
  const branch404 =
    branchState === "error" &&
    branchLoad.error instanceof ApiProblem &&
    branchLoad.error.isNotFound;
  const branchStale =
    loadBranches && branchLoad.isError && branchLoad.data !== undefined;
  const branchName = shownBranches.find((b) => b.branchId === branchId)?.name;
  // Summary scope: the picked branch, or the sole branch when there is
  // exactly one (no picker is shown then, but its branch rate is the
  // rate that actually applies — a shop-level read would report a
  // false rate, or no rate at all when only the branch has one, and
  // would wrongly block Live). Multi-branch "All branches" stays
  // shop-level. While the branch directory is still loading the scope
  // is not known yet, so the read waits rather than flashing a
  // shop-level rate that may not apply; a directory error falls back
  // to the shop-level picture the error copy promises.
  const soleBranch = shownBranches.length === 1 ? shownBranches[0] : undefined;
  const summaryBranchId = branchId || soleBranch?.branchId || "";
  const summaryBranchName = branchName ?? soleBranch?.name;
  // Mode + open exceptions come from the effective-rate read (no extra
  // endpoint invented); the chain below reuses the same cached query.
  const effective = useQuery({
    queryKey: ["platform", "commission", "effective", tenantId, summaryBranchId],
    queryFn: () => getEffectiveRate(tenantId, summaryBranchId || undefined),
    enabled: active && branchState !== "loading",
  });
  const mode = effective.data?.enablementMode;
  // A disabled query is not "loading" to React Query, but while the
  // branch directory loads the rate scope is genuinely unknown —
  // show loading, never the no-rate alert.
  const effectiveLoading = effective.isLoading
    || (active && branchState === "loading" && !effective.data);
  const [configureOpen, setConfigureOpen] = useState(false);
  const [rateLevel, setRateLevel] = useState<"tenant" | "branch" | "plan" | "platform">("tenant");
  const [configureBranchId, setConfigureBranchId] = useState("");
  const [chainOpen, setChainOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [adjustmentsOpen, setAdjustmentsOpen] = useState(false);
  const [accrualsOpen, setAccrualsOpen] = useState(false);
  const [statementPage, setStatementPage] = useState(1);
  const [statementId, setStatementId] = useState<string | null>(null);
  // Summary figures come from the same non-claiming preview the
  // Preview action uses (cached under the same key): current period,
  // commission so far, payable, credit held. Shadow shops read their
  // shadow preview, labelled as checking-only.
  const summaryPreviewMode = mode === "Shadow" ? "Shadow" : "Live";
  const summaryPreview = useQuery({
    queryKey: ["platform", "commission", "preview", tenantId, summaryPreviewMode],
    queryFn: () => previewCommission(tenantId, summaryPreviewMode),
    enabled: active && effective.isSuccess,
  });
  const statements = useQuery({
    queryKey: ["platform", "commission", "statements", "tenant", tenantId, statementPage],
    queryFn: () => listCommissionStatements({ tenantId, page: statementPage, pageSize: 5 }),
    enabled: active,
  });
  // First-page observer (same key/fetch as the list's page 1, so no
  // extra request): a statement waiting to be issued must keep the
  // make-due action offered even after the list is paged away from
  // it, because generate-due is what drains that backlog.
  const firstStatements = useQuery({
    queryKey: ["platform", "commission", "statements", "tenant", tenantId, 1],
    queryFn: () => listCommissionStatements({ tenantId, page: 1, pageSize: 5 }),
    enabled: active,
  });

  function invalidate() {
    void qc.invalidateQueries({ queryKey: ["platform", "commission"] });
    void qc.invalidateQueries({ queryKey: ["platform", "payments"] });
    void qc.invalidateQueries({ queryKey: ["platform", "tenant", tenantId] });
  }

  // --- Shadow / Live / Off ---------------------------------------------------
  const [modeOpen, setModeOpen] = useState(false);
  const [modeTarget, setModeTarget] = useState<"Shadow" | "Live" | "Off" | null>(null);
  const [switchReason, setSwitchReason] = useState("");
  const [forceFinal, setForceFinal] = useState(false);
  // Reason + force survive Cancel/reopen of the SAME target (retry
  // after a refusal keeps the audited reason), reset on target change
  // and on success — a force meant for switching off must never ride
  // into Shadow/Live.
  const lastSwitchTargetRef = useRef<"Shadow" | "Live" | "Off" | null>(null);
  // The submitted switch instance (its variables object): reopening
  // the dialog replaces it, so a late answer can tell its own dialog
  // from a reopened different-target one and never close/wipe that.
  // The toast likewise describes the submitted target/force snapshot,
  // never whatever the dialog shows by the time the answer lands.
  const switchInstanceRef = useRef<object | null>(null);
  function openMode() {
    switchInstanceRef.current = null;
    setModeTarget(null);
    setModeOpen(true);
  }
  const switchMut = useMutation({
    mutationFn: (v: { target: "Shadow" | "Live" | "Off"; reason: string; force: boolean }) =>
      v.target === "Off"
        ? disableCommission(tenantId, { reason: v.reason, forceFinal: v.force })
        : enableCommission(tenantId, { mode: v.target, reason: v.reason, forceFinal: v.force }),
    onSuccess: (result, v) => {
      const target = v.target;
      if (switchInstanceRef.current === v) {
        setModeOpen(false);
        setSwitchReason("");
        setForceFinal(false);
        lastSwitchTargetRef.current = null;
      }
      invalidate();
      const parts: string[] = [];
      if (!result.changed)
        parts.push(
          target === "Off"
            ? "Commission was already off for this shop — nothing changed."
            : `Commission was already ${target} for this shop — nothing changed.`,
        );
      else if (target === "Live")
        parts.push(
          `Commission is now Live for ${tenantName}. Orders completing from now are charged at the rate that applies; older orders are never charged.`,
        );
      else if (target === "Shadow")
        parts.push(
          `Commission is now Shadow for ${tenantName}: worked out for checking only, the shop is not charged. Check the shadow preview before going Live.`,
        );
      else
        parts.push(
          `Commission is now off for ${tenantName}. Orders completing from now are not charged; orders already charged stay on their bills.`,
        );
      for (const warning of result.warnings) parts.push(warning);
      if (result.finalStatement !== "none") parts.push(finalStatementLabel(result.finalStatement));
      if (v.force && result.finalStatement === "pending_episode")
        parts.push(PENDING_EPISODE_FORCE_NOT_SAVED);
      notify("success", parts.join(" "));
    },
    onError: (e, v) => {
      if (switchInstanceRef.current === v) setModeOpen(false);
      notify("error", commissionErrText(e));
    },
  });

  // --- Manual correction -------------------------------------------------------
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustKind, setAdjustKind] = useState<"ManualCredit" | "ManualDebit">("ManualCredit");
  const [adjustAmount, setAdjustAmount] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const adjustKeyRef = useRef("");
  const adjustAmountNum = Number(adjustAmount);
  const adjustAmountError =
    adjustAmount.trim() === ""
      ? undefined
      : !Number.isFinite(adjustAmountNum) || adjustAmountNum <= 0
        ? "Amount must be more than Rs 0."
        : !/^\d+(\.\d{1,2})?$/.test(adjustAmount.trim())
          ? "At most two decimal places (paisa)."
          : undefined;
  const adjustMut = useMutation({
    // The submitted key identifies this correction instance: field
    // changes mint a fresh key, so a late success can tell whether
    // the dialog on screen is still the one that was submitted.
    mutationFn: (idempotencyKey: string) =>
      createCommissionAdjustment(tenantId, {
        kind: adjustKind,
        amount: adjustAmountNum,
        reason: adjustReason.trim(),
        idempotencyKey,
        ...(branchId ? { branchId } : {}),
      }),
    onSuccess: (adjustment, idempotencyKey) => {
      // Closed and reopened with new typing while this was in
      // flight: that dialog is a different correction — never
      // close it or wipe its fields/key. Still report this save.
      if (adjustKeyRef.current === idempotencyKey) {
        adjustKeyRef.current = "";
        setAdjustOpen(false);
        setAdjustAmount("");
        setAdjustReason("");
      }
      invalidate();
      notify(
        "success",
        `Correction saved: ${adjustmentKindLabel(adjustment.kind).toLowerCase()} by ${money(adjustment.amount, adjustment.currency)}. It appears on the next commission bill; the shop sees it as a correction from Dastarkhwan, never your reason text.`,
      );
    },
    onError: (e) => notify("error", commissionErrText(e)),
  });

  // --- Stranded credit pay-back (both keys) ------------------------------------
  const [convertOpen, setConvertOpen] = useState(false);
  const [convertAmount, setConvertAmount] = useState("");
  const [convertReason, setConvertReason] = useState("");
  const convertKeyRef = useRef("");
  const convertAmountNum = Number(convertAmount);
  // The preview DTO carries the real commission-credit balance (same
  // cached Live preview the tools above use) — show it so the amount
  // is chosen against a known balance, never guessed.
  const convertBalance = useQuery({
    queryKey: ["platform", "commission", "preview", tenantId, "Live"],
    queryFn: () => previewCommission(tenantId, "Live"),
    enabled: convertOpen,
  });
  const commissionCreditHeld = convertBalance.data?.commissionCreditBalance;
  const convertAmountError =
    convertAmount.trim() === ""
      ? undefined
      : !Number.isFinite(convertAmountNum) || convertAmountNum <= 0
        ? "Amount must be more than Rs 0."
        : !/^\d+(\.\d{1,2})?$/.test(convertAmount.trim())
          ? "At most two decimal places (paisa)."
          : commissionCreditHeld != null && convertAmountNum > commissionCreditHeld
            ? `More than the commission credit held (${money(commissionCreditHeld, "PKR")}). Pay back at most that amount.`
            : undefined;
  const convertMut = useMutation({
    // Same submitted-instance guard as the correction above: the
    // submitted key identifies this pay-back; field changes mint a
    // fresh key, so a late success never closes/wipes a reopened
    // pay-back with new typing or clears its new key. The toast
    // amount comes from the response, so it stays truthful either
    // way, and invalidate/notify still fire.
    mutationFn: (v: { amount: number; reason: string; idempotencyKey: string }) =>
      convertCommissionCredit(tenantId, v),
    onSuccess: (result, v) => {
      if (convertKeyRef.current === v.idempotencyKey) {
        convertKeyRef.current = "";
        setConvertOpen(false);
        setConvertAmount("");
        setConvertReason("");
      }
      invalidate();
      notify(
        "success",
        result.changed
          ? `Paid back ${money(result.amount, "PKR")} of commission credit on record. Remaining commission credit: ${money(result.commissionCreditBalanceAfter, "PKR")}. The money itself moves outside the system, like every refund here — make sure it is actually sent.`
          : `Already recorded — no second pay-back was made. Remaining commission credit: ${money(result.commissionCreditBalanceAfter, "PKR")}.`,
      );
    },
    onError: (e) => notify("error", commissionErrText(e)),
  });

  // --- Lists -------------------------------------------------------------------
  const [adjustmentPage, setAdjustmentPage] = useState(1);
  const adjustments = useQuery({
    queryKey: ["platform", "commission", "adjustments", tenantId, adjustmentPage],
    queryFn: () => listCommissionAdjustments(tenantId, adjustmentPage, 10),
    enabled: active && adjustmentsOpen,
  });
  const [accrualPage, setAccrualPage] = useState(1);
  const [shadowOnly, setShadowOnly] = useState(false);
  const accruals = useQuery({
    queryKey: ["platform", "commission", "accruals-list", tenantId, branchId, shadowOnly, accrualPage],
    queryFn: () =>
      listCommissionAccruals(tenantId, {
        branchId: branchId || undefined,
        shadow: shadowOnly ? true : undefined,
        page: accrualPage,
        pageSize: 10,
      }),
    enabled: active && accrualsOpen,
  });

  // Orphaned selection cleanup (the derived branchId above already
  // unscoped everything this render): clear the selection, restart
  // the accrual list at shop level, and close/reset the correction
  // dialog with a fresh idempotency key so no stale branch id — and
  // no correction meant for that branch — can be sent as shop-level.
  useEffect(() => {
    if (!orphaned) return;
    setSel({ tenantId, id: "" });
    setAccrualPage(1);
    setAdjustOpen(false);
    setAdjustKind("ManualCredit");
    setAdjustAmount("");
    setAdjustReason("");
    if (adjustKeyRef.current) adjustKeyRef.current = newIdempotencyKey();
  }, [orphaned, tenantId]);

  const canConvert = canSubs && canCommission;
  const modeLabel = mode === "Live" ? "Live" : mode === "Shadow" ? "Shadow" : mode === "None" ? "Off" : null;
  const resolvedRate = effective.data?.resolvedRatePercent;
  const legRate = (level: string) => effective.data?.legs.find((l) => l.level === level);
  const sourceText = (() => {
    switch (effective.data?.resolvedSource) {
      case "Platform": return "Source: Standard Dastarkhwan rate";
      case "Tenant": return "Source: This shop's own rate";
      case "Branch": return "Source: Branch rate";
      case "PlanVersion":
      case "Plan": return "Source: Plan rate";
      default: return null;
    }
  })();
  const preview = summaryPreview.data;
  const makeBills: "both" | "due" | "final" | "none" = (() => {
    if (!preview || !mode) return "none";
    const hasWork = preview.accrualCount > 0 || preview.adjustmentCount > 0 || preview.preCreditNetAmount !== 0;
    // A statement already made but waiting to be issued is drained by
    // generate-due even when the preview shows no new work (and
    // whatever the mode now is) — never strand it behind "none".
    const hasPendingIssuance = (firstStatements.data?.items ?? [])
      .some((s) => s.issuanceState === "PendingIssuance");
    const due = preview.flagOn && (hasPendingIssuance
      || (mode === "Live" && hasWork
        && preview.periodEndUtc != null && new Date(preview.periodEndUtc).getTime() <= Date.now()));
    // Final matches due: flag off means no new bill can be made (the
    // preview copy says so), so it is not offered either.
    const final = preview.flagOn && (preview.pendingFinalState != null
      || (mode === "None" && hasWork));
    if (due && final) return "both";
    if (due) return "due";
    if (final) return "final";
    return "none";
  })();
  const issuedAskedTotal = statements.data && statements.data.totalCount === statements.data.items.length
    ? statements.data.items
        .filter((s) => s.issuanceState === "Issued" && s.invoiceId)
        .reduce((sum, s) => sum + s.amountDueAtIssue, 0)
    : null;
  const strandedCredit = preview?.commissionCreditBalance;
  // Only a known positive balance offers pay-back; an unknown balance
  // (preview loading/failed) never dresses up as stranded credit.
  const showStranded = canConvert && mode === "None"
    && strandedCredit != null && strandedCredit > 0;
  const configureBranch = shownBranches.find((b) => b.branchId === configureBranchId)
    ?? soleBranch;
  // The Configure dialog's Branch leg describes the branch chosen in
  // Configure, not the summary scope: when they differ, read that
  // branch's effective legs (same cached query the chain uses).
  const configureEffective = useQuery({
    queryKey: ["platform", "commission", "effective", tenantId, configureBranch?.branchId ?? ""],
    queryFn: () => getEffectiveRate(tenantId, configureBranch?.branchId),
    enabled: active && configureOpen && !!configureBranch
      && configureBranch.branchId !== summaryBranchId,
  });
  const configureBranchLeg = !configureBranch
    ? undefined
    : configureBranch.branchId === summaryBranchId
      ? legRate("Branch")
      : configureEffective.data?.legs.find((l) => l.level === "Branch");

  const modeTargets: ("Shadow" | "Live" | "Off")[] = (["Shadow", "Live", "Off"] as const)
    .filter((t) => t !== modeLabel);
  const modeConsequence = (target: "Shadow" | "Live" | "Off") =>
    target === "Live"
      ? "Orders completing from now are charged at the rate that applies and billed afterwards. Older orders are never charged — no backdating."
      : target === "Shadow"
        ? mode === "Live"
          ? "Charging stops from now and a final bill is made for what was charged up to now. Shadow figures are for checking only; the shop never sees them."
          : "Commission is worked out for checking only. The shop is not charged and never sees shadow figures."
        : "No new orders are charged. A final bill is made for what was charged up to now, or left waiting if orders still need a rate.";

  return (
    <SectionCard title={t("card.commission")} help={PLATFORM_HELP.commission} className="mb-0">
      <div className="space-y-4">
        {/* Summary first ---------------------------------------------- */}
        <div className="space-y-2">
          <p className="flex flex-wrap items-center gap-2 text-sm text-ink" role="status">
            <span className="font-semibold">Mode:</span>
            {effectiveLoading ? (
              "loading…"
            ) : effective.isError ? (
              "could not be loaded"
            ) : (
              <Badge tone={mode === "Live" ? "success" : mode === "Shadow" ? "warning" : "neutral"}>
                {modeLabel ?? enablementModeLabel(mode)}
              </Badge>
            )}
            <span className="text-muted">
              {mode === "Live"
                ? "Orders completing now are charged; older orders are never charged."
                : mode === "Shadow"
                  ? "Worked out for checking only — the shop is not charged and never sees shadow figures."
                  : mode === "None"
                    ? "No new orders are charged."
                    : ""}
            </span>
          </p>

          {shownBranches.length > 1 ? (
            <Field
              label="Branch"
              htmlFor={`commission-branch-${tenantId}`}
              helper="Rates can differ per branch. “All branches” shows the shop-level picture."
            >
              <Select
                id={`commission-branch-${tenantId}`}
                value={branchId}
                disabled={branchState !== "ready"}
                onChange={(e) => {
                  setSel({ tenantId, id: e.target.value });
                  setAccrualPage(1);
                  if (adjustKeyRef.current) adjustKeyRef.current = newIdempotencyKey();
                }}
              >
                <option value="">All branches (shop level)</option>
                {shownBranches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>{b.name}</option>
                ))}
              </Select>
            </Field>
          ) : null}
          {branchState === "error" ? (
            branch404 ? (
              <ErrorState message="This shop could not be found, so its branches cannot be loaded here. Check you opened the right shop." />
            ) : (
              <ErrorState
                message="Branches could not be loaded, so branch-by-branch rates cannot be set here yet. The shop-level picture below still works. Try again in a moment."
                onRetry={() => void branchLoad.refetch()}
              />
            )
          ) : branchStale ? (
            <ErrorState
              message="The branch list could not be refreshed. The last list loaded is still in use below and may be out of date."
              onRetry={() => void branchLoad.refetch()}
            />
          ) : branchState === "blocked" ? (
            <p className="text-sm text-muted" role="note">
              Branch names are not shown for your role, so only the shop-level picture is shown
              here. Branch rates themselves still apply to orders.
            </p>
          ) : branchState === "loading" ? (
            <p className="text-sm text-muted" role="status">Loading this shop's branches…</p>
          ) : branchState === "empty" ? (
            <p className="text-sm text-muted" role="note">
              This shop has no branches yet, so only the shop-level picture is shown here.
            </p>
          ) : null}

          {effectiveLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : effective.isError ? (
            <ErrorState
              message={`Commission for this shop could not be loaded. ${commissionErrText(effective.error)}`}
              onRetry={() => void effective.refetch()}
            />
          ) : resolvedRate != null ? (
            <div className="text-sm text-ink" role="status">
              <p>
                <span className="text-base font-semibold">
                  {formatRatePercent(resolvedRate)} commission applies
                  {summaryBranchName ? ` at ${summaryBranchName}` : ""}
                </span>
                {sourceText ? <span className="block text-muted">{sourceText}</span> : null}
                <span className="block text-muted">
                  {effective.data!.exampleCommission != null
                    ? `Rs ${effective.data!.exampleCommission.toLocaleString("en-PK")} commission on a Rs ${effective.data!.exampleOrderTotal.toLocaleString("en-PK")} eligible order.`
                    : `${rateExample(resolvedRate)}.`}
                  {resolvedRate === 0
                    ? summaryBranchId
                      ? " Free on purpose — this branch pays no commission."
                      : " Free on purpose — this shop pays no commission, unless a special rate is set for a branch; that branch's orders are counted at the branch rate."
                    : ""}
                </span>
              </p>
            </div>
          ) : (
            <p className="rounded-control border border-danger/50 bg-danger/5 px-3 py-2 text-sm" role="alert">
              <strong>No commission rate reaches this shop.</strong> Completed orders wait for a
              rate — they are never charged 0% silently. Set a business, branch, plan or standard
              rate in “Configure rate”.
            </p>
          )}

          {effective.isSuccess ? (
            summaryPreview.isLoading ? (
              <Skeleton className="h-12 w-full" />
            ) : summaryPreview.isError ? (
              <p className="text-sm text-muted" role="note">
                Current-period figures could not be loaded.{" "}
                <Button size="sm" variant="outline" onClick={() => void summaryPreview.refetch()}>
                  Retry
                </Button>
              </p>
            ) : preview ? (
              <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <div className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1">
                  <dt className="text-muted">Current period</dt>
                  <dd className="text-end font-medium">
                    {preview.periodStartUtc && preview.periodEndUtc
                      ? `${karachiDate(preview.periodStartUtc)} – ${karachiDate(preview.periodEndUtc)}`
                      : "No period yet"}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1">
                  <dt className="text-muted">{mode === "Shadow" ? "Shadow commission so far" : "Commission so far"}</dt>
                  <dd className="text-end font-medium">{money(preview.grossCommission, preview.currency)}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1">
                  <dt className="text-muted">{mode === "Shadow" ? "Would be payable (shadow)" : "Payable on next bill"}</dt>
                  <dd className="text-end font-medium">{money(preview.estimatedAmountDue, preview.currency)}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1">
                  <dt className="text-muted">Orders waiting for a rate</dt>
                  <dd className="text-end font-medium">{effective.data!.openExceptionCount}</dd>
                </div>
                {issuedAskedTotal != null && issuedAskedTotal > 0 ? (
                  <div className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1">
                    <dt className="text-muted">Asked to pay on issued bills</dt>
                    <dd className="text-end font-medium">{money(issuedAskedTotal, "PKR")}</dd>
                  </div>
                ) : null}
                {preview.commissionCreditBalance > 0 ? (
                  <div className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1">
                    <dt className="text-muted">Commission credit held</dt>
                    <dd className="text-end font-medium">{money(preview.commissionCreditBalance, preview.currency)}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null
          ) : null}

          <p className="text-sm text-muted">
            A percent of each completed order's full total (including tax, service and delivery,
            after discounts), billed afterwards on its own commission bill — never added to the
            plan bill, never taken from the customer. Unpaid commission never stops the shop trading.
          </p>
        </div>

        {/* Actions ----------------------------------------------------- */}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setConfigureOpen(true)}>
            {canCommission ? "Configure rate" : "See rates"}
          </Button>
          {canCommission && mode ? (
            <Button size="sm" variant="outline" onClick={() => openMode()}>
              Change commission mode
            </Button>
          ) : null}
          <Button size="sm" variant="outline" aria-expanded={previewOpen}
            onClick={() => setPreviewOpen((v) => !v)}>
            {previewOpen ? "Hide preview" : "Preview next bill"}
          </Button>
          {canCommission ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!adjustKeyRef.current) adjustKeyRef.current = newIdempotencyKey();
                setAdjustOpen(true);
              }}
            >
              Add correction
            </Button>
          ) : null}
          {showStranded ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!convertKeyRef.current) convertKeyRef.current = newIdempotencyKey();
                setConvertOpen(true);
              }}
            >
              Pay back stranded credit
            </Button>
          ) : null}
        </div>
        {!canCommission ? (
          <p className="text-sm text-muted" role="note">{NO_COMMISSION_KEY}</p>
        ) : !mode && effective.isError ? (
          <p className="text-sm text-muted" role="note">
            The current mode could not be loaded, so switching is paused — retry above first.
            Nothing is switched blind.
          </p>
        ) : null}
        {canConvert && mode !== "None" && mode
          && strandedCredit != null && strandedCredit > 0 ? (
          <p className="text-sm text-muted" role="note">
            Stranded credit can be paid back only after commission is switched off — while it is
            on, credit is used on the next bill.
          </p>
        ) : !canConvert && (canSubs || canCommission)
          && strandedCredit != null && strandedCredit > 0 ? (
          <p className="text-sm text-muted" role="note">
            Paying stranded credit back needs both the subscription and commission permissions
            {!canSubs && canCommission
              ? " — your role is missing the subscription permission."
              : canSubs && !canCommission
                ? " — your role is missing the commission permission."
                : "."}
          </p>
        ) : null}

        {previewOpen ? (
          <div>
            <h3 className="mb-1 text-sm font-semibold text-ink">Preview next bill</h3>
            <CommissionPreviewTools
              tenantId={tenantId}
              tenantName={tenantName}
              canWrite={canCommission}
              notify={notify}
              branchName={(id) => shownBranches.find((b) => b.branchId === id)?.name}
              makeBills={makeBills}
              initialMode={mode === "Shadow" ? "Shadow" : "Live"}
            />
          </div>
        ) : null}

        {/* Statements -------------------------------------------------- */}
        <div>
          <h3 className="mb-1 text-sm font-semibold text-ink">Commission bills</h3>
          {statements.isLoading ? (
            <Skeleton className="h-12 w-full" />
          ) : statements.isError ? (
            <ErrorState
              message={`Commission bills could not be loaded. ${commissionErrText(statements.error)}`}
              onRetry={() => void statements.refetch()}
            />
          ) : (statements.data?.items.length ?? 0) === 0 ? (
            <p className="text-sm text-muted">No commission bills yet.</p>
          ) : (
            <>
              <ul className="divide-y divide-line/60 text-sm">
                {statements.data!.items.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                    <span>
                      <span className="font-medium">
                        {karachiDate(s.periodStartUtc)} – {karachiDate(s.periodEndUtc)}
                      </span>{" "}
                      <Badge tone="neutral">{statementKindLabel(s.kind)}</Badge>
                      <span className="block text-xs text-muted">
                        Asked to pay {money(s.amountDueAtIssue, s.currency)} · {s.accrualCount} order(s) ·{" "}
                        {s.issuanceState === "Issued"
                          ? `invoice issued${s.dueAtUtc ? `, due ${karachiDate(s.dueAtUtc)}` : ""} — payment status is on the invoice in Billing`
                          : s.issuanceState === "PendingIssuance"
                            ? "invoice not issued yet"
                            : "no invoice needed"}
                      </span>
                    </span>
                    <span className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => setStatementId(s.id)}>
                        View bill
                      </Button>
                      {onOpenBilling && canSubs && s.invoiceId && s.issuanceState === "Issued" ? (
                        <Button size="sm" variant="outline" onClick={onOpenBilling}>
                          Record payment in Billing
                        </Button>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
              <Pager
                page={statementPage}
                pageSize={5}
                totalCount={statements.data!.totalCount}
                onPage={setStatementPage}
                noun="bills"
              />
            </>
          )}
        </div>

        {/* Adjustments + charged orders, behind toggles ---------------- */}
        <div>
          <Button size="sm" variant="outline" aria-expanded={adjustmentsOpen}
            onClick={() => setAdjustmentsOpen((v) => !v)}>
            {adjustmentsOpen ? "Hide refunds and corrections" : "Refunds and corrections"}
          </Button>
          {adjustmentsOpen ? (
            <div className="mt-2">
              {adjustments.isLoading ? (
                <Skeleton className="h-12 w-full" />
              ) : adjustments.isError ? (
                <ErrorState
                  message={`Corrections could not be loaded. ${commissionErrText(adjustments.error)}`}
                  onRetry={() => void adjustments.refetch()}
                />
              ) : (adjustments.data?.items.length ?? 0) === 0 ? (
                <p className="text-sm text-muted">None yet.</p>
              ) : (
                <>
                  <ul className="space-y-1 text-sm">
                    {adjustments.data!.items.map((a) => (
                      <li key={a.id} className="flex flex-wrap justify-between gap-2 border-b border-line/60 pb-1">
                        <span>
                          {adjustmentKindLabel(a.kind)} · {karachiDate(a.createdAtUtc)}
                          {a.statementId ? " · on a bill" : a.isShadow ? " · shadow" : " · waiting for next bill"}
                          {a.reason ? <span className="block text-xs text-muted">“{a.reason}”</span> : null}
                        </span>
                        <span className="font-medium">
                          {a.kind === "ManualDebit" ? "+" : "−"}{money(a.amount, a.currency)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <Pager
                    page={adjustmentPage}
                    pageSize={10}
                    totalCount={adjustments.data!.totalCount}
                    onPage={setAdjustmentPage}
                    noun="corrections"
                  />
                </>
              )}
            </div>
          ) : null}
        </div>

        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" aria-expanded={accrualsOpen}
              onClick={() => setAccrualsOpen((v) => !v)}>
              {accrualsOpen ? "Hide charged orders" : `Charged orders${branchName ? ` at ${branchName}` : ""}`}
            </Button>
            {accrualsOpen ? (
              <label className="flex min-h-touch cursor-pointer items-center gap-2 text-sm text-ink lg:min-h-control">
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0"
                  checked={shadowOnly}
                  onChange={(e) => { setShadowOnly(e.target.checked); setAccrualPage(1); }}
                />
                Shadow only (checking)
              </label>
            ) : null}
          </div>
          {accrualsOpen ? (
            <div className="mt-2">
              {accruals.isLoading ? (
                <Skeleton className="h-16 w-full" />
              ) : accruals.isError ? (
                <ErrorState
                  message={`Charged orders could not be loaded. ${commissionErrText(accruals.error)}`}
                  onRetry={() => void accruals.refetch()}
                />
              ) : (accruals.data?.items.length ?? 0) === 0 ? (
                <EmptyState
                  kind="waiting" title="No charged orders yet"
                  body={
                    shadowOnly
                      ? "No shadow charges. Switch the shop to Shadow and completed orders will be worked out here for checking."
                      : "Completed orders appear here once commission is Live (or Shadow, with the shadow filter) and a rate applies."
                  }
                />
              ) : (
                <>
                  <TableShell minWidthClassName="min-w-0">
                    <thead className="hidden md:table-header-group">
                      <tr className="border-b border-line">
                        <th className={thCls}>Order</th>
                        <th className={thCls}>How ordered</th>
                        <th className={thCls}>Order total</th>
                        <th className={thCls}>Rate</th>
                        <th className={thCls}>Commission</th>
                        <th className={thCls}>Bill</th>
                      </tr>
                    </thead>
                    <tbody>
                      {accruals.data!.items.map((a) => (
                        <tr key={a.id} className="block border-b border-line/60 py-1 last:border-0 md:table-row md:py-0">
                          <td className={`${tdCls} flex items-center justify-between gap-3 md:table-cell`}>
                            <span className="text-xs font-semibold uppercase tracking-wide text-muted md:hidden">Order</span>
                            <span>
                              {a.orderNumber}
                              <span className="block text-xs text-muted">{formatDateTime(a.completedAtUtc)}</span>
                            </span>
                          </td>
                          <td className={`${tdCls} flex items-center justify-between gap-3 md:table-cell`}>
                            <span className="text-xs font-semibold uppercase tracking-wide text-muted md:hidden">How ordered</span>
                            <span>{a.channel} · {a.orderType}</span>
                          </td>
                          <td className={`${tdCls} flex items-center justify-between gap-3 md:table-cell`}>
                            <span className="text-xs font-semibold uppercase tracking-wide text-muted md:hidden">Order total</span>
                            <span>{money(a.orderTotal, a.currency)}</span>
                          </td>
                          <td className={`${tdCls} flex items-center justify-between gap-3 md:table-cell`}>
                            <span className="text-xs font-semibold uppercase tracking-wide text-muted md:hidden">Rate</span>
                            <span>
                              {formatRatePercent(a.ratePercent)}
                              <span className="block text-xs text-muted">{rateSourceLabel(a.rateSource)}</span>
                            </span>
                          </td>
                          <td className={`${tdCls} flex items-center justify-between gap-3 md:table-cell`}>
                            <span className="text-xs font-semibold uppercase tracking-wide text-muted md:hidden">Commission</span>
                            <span>{money(a.commissionAmount, a.currency)}</span>
                          </td>
                          <td className={`${tdCls} flex items-center justify-between gap-3 md:table-cell`}>
                            <span className="text-xs font-semibold uppercase tracking-wide text-muted md:hidden">Bill</span>
                            <span>{a.isShadow ? "Shadow — never billed" : a.statementId ? "On a bill" : "Not billed yet"}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </TableShell>
                  <Pager
                    page={accrualPage}
                    pageSize={10}
                    totalCount={accruals.data!.totalCount}
                    onPage={setAccrualPage}
                    noun="orders"
                  />
                </>
              )}
            </div>
          ) : null}
        </div>
      </div>

      {/* Configure rate dialog ------------------------------------------ */}
      <Dialog open={configureOpen} onClose={() => setConfigureOpen(false)}
        title={`Configure commission rate — ${tenantName}`} wide>
        <div className="space-y-3">
          <p className="text-sm text-muted">
            The closest rate wins: <strong className="text-ink">Branch &gt; Business &gt; Plan
            version &gt; Platform standard</strong>. Nothing set at a level means “use the next
            level”. An explicit 0% is real — free at that level, and it stops wider levels applying.
          </p>
          <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Rate level">
            {([
              ["tenant", "Business rate", legRate("Tenant")],
              ["branch", "Branch rate", configureBranchLeg],
              ["plan", "Plan rate", legRate("PlanVersion")],
              ["platform", "Platform standard rate", legRate("Platform")],
            ] as const).map(([level, label, leg]) => (
              <Button
                key={level}
                variant={rateLevel === level ? "primary" : "outline"}
                aria-pressed={rateLevel === level}
                className="justify-start"
                onClick={() => setRateLevel(level)}
              >
                <span className="text-start">
                  <span className="block font-semibold">{label}</span>
                  <span className="block text-xs font-normal opacity-80">
                    {level === "branch" && !configureBranch
                      ? shownBranches.length > 1
                        ? "Choose a branch below to see its rate"
                        : "No branch rate to set yet"
                      : !leg && (effectiveLoading || configureEffective.isLoading)
                        ? "Loading…"
                        : level === "branch" && !leg && configureEffective.isError
                          ? "That branch's rate could not be loaded"
                          : leg?.state === "Set" && leg.ratePercent != null
                            ? `${formatRatePercent(leg.ratePercent)} set${level === "branch" && configureBranch ? ` for ${configureBranch.name}` : ""}`
                            : "Nothing set — uses the next level"}
                  </span>
                </span>
              </Button>
            ))}
          </div>

          {rateLevel === "tenant" ? (
            <CommissionRateCard
              scope={{ kind: "tenant", tenantId }}
              title="This shop's own rate"
              emptyText="The plan rate applies; if the plan sets none, the standard rate applies."
              canWrite={canCommission}
              enabled={configureOpen}
              embedded
            />
          ) : null}
          {rateLevel === "branch" ? (
            branchState === "blocked" ? (
              <p className="text-sm text-muted">
                Branch-by-branch rates cannot be set from this view because branch names are not
                shown for your role. With no branch rate, the shop rate applies, then the plan
                rate, then the standard rate.
              </p>
            ) : branchState === "error" ? (
              <p className="text-sm text-muted">
                {branch404
                  ? "Branch-by-branch rates cannot be set because this shop could not be found."
                  : "Branch-by-branch rates cannot be set until the branch list loads — retry in the summary above."}
              </p>
            ) : branchState === "loading" ? (
              <p className="text-sm text-muted" role="status">Loading this shop's branches…</p>
            ) : shownBranches.length === 0 ? (
              <p className="text-sm text-muted">
                This shop has no branches yet, so there is no branch rate to set. The shop rate
                applies, then the plan rate, then the standard rate.
              </p>
            ) : (
              <div className="space-y-2">
                {shownBranches.length > 1 ? (
                  <Field label="Branch" htmlFor={`commission-configure-branch-${tenantId}`}>
                    <Select
                      id={`commission-configure-branch-${tenantId}`}
                      value={configureBranch?.branchId ?? ""}
                      onChange={(e) => setConfigureBranchId(e.target.value)}
                    >
                      <option value="">Choose a branch…</option>
                      {shownBranches.map((b) => (
                        <option key={b.branchId} value={b.branchId}>{b.name}</option>
                      ))}
                    </Select>
                  </Field>
                ) : (
                  <p className="text-sm text-muted">One branch: {shownBranches[0]!.name}.</p>
                )}
                {configureBranch ? (
                  <CommissionRateCard
                    key={configureBranch.branchId}
                    scope={{ kind: "branch", tenantId, branchId: configureBranch.branchId }}
                    title={`${configureBranch.name} rate`}
                    emptyText="This shop's rate applies; then the plan rate, then the standard rate."
                    canWrite={canCommission}
                    enabled={configureOpen}
                    embedded
                  />
                ) : (
                  <p className="text-sm text-muted">Choose a branch to see or set its rate. A branch rate of 0% makes that branch free on purpose.</p>
                )}
              </div>
            )
          ) : null}
          {rateLevel === "plan" ? (
            <div className="space-y-2 text-sm text-ink">
              <p>
                {legRate("PlanVersion")?.state === "Set" && legRate("PlanVersion")?.ratePercent != null
                  ? `The shop's plan version sets ${formatRatePercent(legRate("PlanVersion")!.ratePercent)}.`
                  : "The shop's plan version sets no commission rate, so the standard rate applies unless a business or branch rate is set."}
              </p>
              <p className="text-muted">
                The plan rate is set on the plan version in Plans — changing it there is the plan
                workflow, not a per-shop setting.
              </p>
              {canSubs ? (
                <Link to="/platform/plans" className="inline-flex min-h-touch items-center font-medium text-brand underline lg:min-h-control">
                  Open Plans to change the plan rate
                </Link>
              ) : (
                <p className="text-muted" role="note">
                  Plans is not open to your role — changing the plan rate needs the subscription
                  permission (platform.subscriptions.manage), which the commission permission
                  alone does not give. Ask a platform admin who holds it.
                </p>
              )}
            </div>
          ) : null}
          {rateLevel === "platform" ? (
            <div className="space-y-2 text-sm text-ink">
              <p>
                {legRate("Platform")?.state === "Set" && legRate("Platform")?.ratePercent != null
                  ? `The standard Dastarkhwan rate is ${formatRatePercent(legRate("Platform")!.ratePercent)}.`
                  : "No standard rate is set — shops with no closer rate wait for a rate."}
              </p>
              <p className="text-muted">
                The standard rate applies to every shop without a closer rate, so it is changed in
                the commission queue, not per shop.
              </p>
              <Link to="/platform/money?view=commission" className="inline-flex min-h-touch items-center font-medium text-brand underline lg:min-h-control">
                Open Money → Commission for the standard rate
              </Link>
            </div>
          ) : null}

          <div>
            <Button size="sm" variant="outline" aria-expanded={chainOpen}
              onClick={() => setChainOpen((v) => !v)}>
              {chainOpen ? "Hide how this rate is decided" : "How this rate is decided"}
            </Button>
            {chainOpen ? (
              <div className="mt-2">
                <h3 className="mb-1 text-sm font-semibold text-ink">
                  Rate that applies
                  {(configureBranch?.name ?? summaryBranchName)
                    ? ` at ${configureBranch?.name ?? summaryBranchName}`
                    : ""}
                </h3>
                <EffectiveRateChain
                  tenantId={tenantId}
                  branchId={configureBranch?.branchId ?? (summaryBranchId || undefined)}
                  branchName={configureBranch?.name ?? summaryBranchName}
                  enabled={configureOpen}
                />
              </div>
            ) : null}
          </div>
        </div>
      </Dialog>

      {/* Mode workflow dialog -------------------------------------------- */}
      <Dialog open={modeOpen} onClose={() => setModeOpen(false)}
        title={`Commission mode — ${tenantName}`}>
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!modeTarget || !switchReason.trim()) return;
            if (modeTarget === "Live" && resolvedRate == null) return;
            const v = {
              target: modeTarget,
              reason: switchReason.trim(),
              force:
                forceFinal &&
                (modeTarget === "Off" || (modeTarget === "Shadow" && mode === "Live")),
            };
            switchInstanceRef.current = v;
            switchMut.mutate(v);
          }}
          className="space-y-3"
        >
          <p className="text-sm text-muted" role="status">
            Now: <strong className="text-ink">{modeLabel}</strong>
            {resolvedRate != null
              ? ` · ${formatRatePercent(resolvedRate)} commission applies${sourceText ? ` (${sourceText.replace("Source: ", "")})` : ""}`
              : " · no rate reaches this shop"}
          </p>
          <fieldset>
            <legend className="mb-1 text-sm font-semibold text-ink">Change to</legend>
            <div className="space-y-1">
              {modeTargets.map((target) => (
                <label key={target} className="flex min-h-touch cursor-pointer items-start gap-2 rounded-control border border-line px-3 py-2 text-sm text-ink lg:min-h-control">
                  <input
                    type="radio"
                    aria-label={target === "Live" ? "Live — start charging" : target === "Shadow" ? "Shadow — checking only" : "Off — stop charging"}
                    name={`commission-mode-${tenantId}`}
                    value={target}
                    checked={modeTarget === target}
                    onChange={() => {
                      if (lastSwitchTargetRef.current !== target) {
                        setSwitchReason("");
                        setForceFinal(false);
                        lastSwitchTargetRef.current = target;
                      }
                      setModeTarget(target);
                    }}
                    className="mt-0.5 h-4 w-4 shrink-0"
                  />
                  <span>
                    <span className="block font-semibold">
                      {target === "Live" ? "Live — start charging" : target === "Shadow" ? "Shadow — checking only" : "Off — stop charging"}
                    </span>
                    <span className="block text-muted">{modeConsequence(target)}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {modeTarget === "Live" && resolvedRate == null ? (
            <div className="rounded-control bg-warning/10 px-3 py-2 text-sm text-ink" role="alert">
              <p className="font-medium">Live needs a rate that reaches this shop first.</p>
              <Button size="sm" variant="outline" className="mt-2"
                onClick={() => { setModeOpen(false); setConfigureOpen(true); }}>
                Configure rate
              </Button>
            </div>
          ) : null}
          {modeTarget === "Live" && preview && !preview.flagOn ? (
            <p className="rounded-control bg-warning/10 px-3 py-2 text-sm text-ink" role="note">
              Commission billing is switched off right now (feature flag), so Live will be refused
              until the flag is on for this shop. Nothing charges while it is off.
            </p>
          ) : null}
          {(modeTarget === "Off" || (modeTarget === "Shadow" && mode === "Live")) ? (
            <label className="flex min-h-touch cursor-pointer items-center gap-2 text-sm text-ink lg:min-h-control">
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0"
                checked={forceFinal}
                onChange={(e) => setForceFinal(e.target.checked)}
              />
              Make the final bill anyway, even if orders are waiting for a rate
            </label>
          ) : null}
          {modeTarget ? (
            <p className="text-sm text-ink" role="status">
              <strong>Check:</strong> {tenantName} goes from {modeLabel} to {modeTarget}.{" "}
              {modeConsequence(modeTarget)}
            </p>
          ) : null}
          <Field label="Reason" htmlFor={`commission-switch-reason-${tenantId}`} helper="Kept in the audit record.">
            <Textarea
              id={`commission-switch-reason-${tenantId}`}
              rows={2}
              maxLength={500}
              value={switchReason}
              onChange={(e) => setSwitchReason(e.target.value)}
              required
            />
          </Field>
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => setModeOpen(false)} disabled={switchMut.isPending}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={modeTarget === "Off" ? "destructive" : "primary"}
              disabled={switchMut.isPending || !modeTarget || !switchReason.trim()
                || (modeTarget === "Live" && resolvedRate == null)}
            >
              {switchMut.isPending
                ? "Working…"
                : modeTarget === "Live"
                  ? "Switch Live"
                  : modeTarget === "Shadow"
                    ? "Switch to Shadow"
                    : modeTarget === "Off"
                      ? "Switch off"
                      : "Choose a mode"}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={adjustOpen} onClose={() => setAdjustOpen(false)} title="Add commission correction">
        <p className="mb-2 text-sm text-muted">
          This changes the next commission bill before it is made. Credit on a bill already
          issued is given in Billing under “Correct a money mistake” instead — do not use both
          for the same mistake, or the shop is credited twice. A correction needs the shop to
          have been Live at some point.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!adjustScopeUnknown && !adjustAmountError && adjustAmount.trim() && adjustReason.trim())
              adjustMut.mutate(adjustKeyRef.current);
          }}
          className="space-y-1"
        >
          <Field label="Correction" htmlFor={`commission-adjust-kind-${tenantId}`}>
            <Select
              id={`commission-adjust-kind-${tenantId}`}
              value={adjustKind}
              onChange={(e) => { setAdjustKind(e.target.value as typeof adjustKind); adjustKeyRef.current = newIdempotencyKey(); }}
            >
              <option value="ManualCredit">Reduces the shop's next commission bill</option>
              <option value="ManualDebit">Adds to the shop's next commission bill</option>
            </Select>
          </Field>
          <Field label="Amount (Rs)" htmlFor={`commission-adjust-amount-${tenantId}`} error={adjustAmountError}>
            <Input
              id={`commission-adjust-amount-${tenantId}`}
              type="text"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={adjustAmount}
              onChange={(e) => { setAdjustAmount(e.target.value); adjustKeyRef.current = newIdempotencyKey(); }}
              required
            />
          </Field>
          {branchName ? (
            <p className="text-sm text-muted">This correction is recorded against {branchName}.</p>
          ) : null}
          <Field
            label="Reason"
            htmlFor={`commission-adjust-reason-${tenantId}`}
            helper="Kept in the audit record. The shop sees only “Correction from Dastarkhwan” on its bill."
          >
            <Textarea
              id={`commission-adjust-reason-${tenantId}`}
              rows={2}
              maxLength={500}
              value={adjustReason}
              onChange={(e) => { setAdjustReason(e.target.value); adjustKeyRef.current = newIdempotencyKey(); }}
              required
            />
          </Field>
          {adjustScopeUnknown ? (
            <p className="text-sm text-muted" role="note">
              Wait for the branch list to load before saving, so this correction is recorded
              against the branch you picked — not the whole shop.
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => setAdjustOpen(false)} disabled={adjustMut.isPending}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={adjustMut.isPending || adjustScopeUnknown || !!adjustAmountError || !adjustAmount.trim() || !adjustReason.trim()}
            >
              {adjustMut.isPending ? "Saving…" : "Save correction"}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={convertOpen} onClose={() => setConvertOpen(false)} title="Pay back stranded commission credit">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!convertAmountError && convertAmount.trim() && convertReason.trim())
              convertMut.mutate({
                amount: convertAmountNum,
                reason: convertReason.trim(),
                idempotencyKey: convertKeyRef.current,
              });
          }}
          className="space-y-1"
        >
          <p className="text-sm text-ink">
            For credit left over after commission was switched off for good. This records the
            pay-back; the money itself moves outside the system, so send it the usual way and
            keep proof. While the shop is Live this is refused — credit is used on the next bill
            instead. Part amounts are allowed.
          </p>
          {convertBalance.isLoading ? (
            <p className="text-sm text-muted" role="status">Checking the commission credit held…</p>
          ) : convertBalance.isError ? (
            <p className="text-sm text-muted" role="note">
              The commission credit held could not be loaded, so no balance is shown — the amount
              is still checked against the real balance when you record it.
            </p>
          ) : commissionCreditHeld != null ? (
            <p className="text-sm text-ink" role="status">
              Commission credit held for this shop:{" "}
              <strong>{money(commissionCreditHeld, "PKR")}</strong>. You can pay back up to that
              amount.
            </p>
          ) : null}
          <Field label="Amount to pay back (Rs)" htmlFor={`commission-convert-amount-${tenantId}`} error={convertAmountError}>
            <Input
              id={`commission-convert-amount-${tenantId}`}
              type="text"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={convertAmount}
              onChange={(e) => { setConvertAmount(e.target.value); convertKeyRef.current = newIdempotencyKey(); }}
              required
            />
          </Field>
          <Field label="Reason" htmlFor={`commission-convert-reason-${tenantId}`} helper="Kept in the audit record.">
            <Textarea
              id={`commission-convert-reason-${tenantId}`}
              rows={2}
              maxLength={500}
              value={convertReason}
              onChange={(e) => { setConvertReason(e.target.value); convertKeyRef.current = newIdempotencyKey(); }}
              required
            />
          </Field>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => setConvertOpen(false)} disabled={convertMut.isPending}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={convertMut.isPending || !!convertAmountError || !convertAmount.trim() || !convertReason.trim()}
            >
              {convertMut.isPending ? "Recording…" : "Record pay-back"}
            </Button>
          </div>
        </form>
      </Dialog>

      <StatementDetailDialog statementId={statementId} onClose={() => setStatementId(null)} />
    </SectionCard>
  );
}
