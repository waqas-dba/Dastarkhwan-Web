/**
 * Commission card on a shop's Subscription tab (BILL-09, D-174): the rate
 * that actually applies (full chain), shop/branch rate cards,
 * Shadow/Live switch, preview + make bills, manual corrections,
 * per-order charges, and stranded-credit pay-back.
 *
 * Permission-true: reads open with either platform money key; writes
 * render only with platform.commission.manage; credit pay-back needs
 * BOTH keys and says which one is missing.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { EmptyState, ErrorState, Field, Pager, TableShell, tdCls, thCls, SectionCard } from "@/components/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  PENDING_EPISODE_FORCE_NOT_SAVED,
  previewCommission,
  rateSourceLabel,
} from "./commission";
import {
  CommissionPreviewTools,
  CommissionRateCard,
  EffectiveRateChain,
  NO_COMMISSION_KEY,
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
}) {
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
  // Mode + open exceptions come from the effective-rate read (no extra
  // endpoint invented); the chain below reuses the same cached query.
  const effective = useQuery({
    queryKey: ["platform", "commission", "effective", tenantId, branchId],
    queryFn: () => getEffectiveRate(tenantId, branchId || undefined),
    enabled: active,
  });
  const mode = effective.data?.enablementMode;

  function invalidate() {
    void qc.invalidateQueries({ queryKey: ["platform", "commission"] });
    void qc.invalidateQueries({ queryKey: ["platform", "payments"] });
    void qc.invalidateQueries({ queryKey: ["platform", "tenant", tenantId] });
  }

  // --- Shadow / Live / Off ---------------------------------------------------
  const [switchDialog, setSwitchDialog] = useState<"Shadow" | "Live" | "Off" | null>(null);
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
  function openSwitch(target: "Shadow" | "Live" | "Off") {
    switchInstanceRef.current = null;
    if (lastSwitchTargetRef.current !== target) {
      setSwitchReason("");
      setForceFinal(false);
      lastSwitchTargetRef.current = target;
    }
    setSwitchDialog(target);
  }
  const switchMut = useMutation({
    mutationFn: (v: { target: "Shadow" | "Live" | "Off"; reason: string; force: boolean }) =>
      v.target === "Off"
        ? disableCommission(tenantId, { reason: v.reason, forceFinal: v.force })
        : enableCommission(tenantId, { mode: v.target, reason: v.reason, forceFinal: v.force }),
    onSuccess: (result, v) => {
      const target = v.target;
      if (switchInstanceRef.current === v) {
        setSwitchDialog(null);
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
          `Commission is now Shadow for ${tenantName}: worked out for checking only, the shop is not charged. Check the shadow preview below before going Live.`,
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
      if (switchInstanceRef.current === v) setSwitchDialog(null);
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
    enabled: active,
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
    enabled: active,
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

  return (
    <SectionCard title="Commission">
      <div className="space-y-4">
        <p className="text-sm text-muted">
          A percent of each completed order's full total (including tax, service and delivery,
          after discounts), billed to the shop afterwards on its own “Commission bill” — never
          added to the plan bill, and never taken from the customer. Unpaid commission never
          stops the shop trading.
        </p>

        <div className="flex flex-wrap items-end gap-2">
          <Field
            label="Branch"
            htmlFor={`commission-branch-${tenantId}`}
            helper={
              branchState === "blocked"
                ? "Branch names are not shown for your role, so only the shop-level picture is shown here. Branch rates themselves still apply to orders."
                : branchState === "error"
                  ? branch404
                    ? "This shop could not be found, so its branches cannot be shown here."
                    : "Branches could not be loaded — see below. Only the shop-level picture is shown until they load."
                  : branchState === "loading"
                    ? "Loading this shop's branches…"
                    : branchState === "empty"
                      ? "This shop has no branches yet, so only the shop-level picture is shown here."
                      : "Rates can differ per branch. “All branches” shows the shop-level picture."
            }
          >
            <Select
              id={`commission-branch-${tenantId}`}
              value={branchId}
              disabled={branchState !== "ready"}
              onChange={(e) => {
                setSel({ tenantId, id: e.target.value });
                setAccrualPage(1);
                // Branch is a correction field: changing it is a
                // different correction, so it gets a fresh key.
                if (adjustKeyRef.current) adjustKeyRef.current = newIdempotencyKey();
              }}
            >
              <option value="">All branches (shop level)</option>
              {shownBranches.map((b) => (
                <option key={b.branchId} value={b.branchId}>{b.name}</option>
              ))}
            </Select>
          </Field>
          <p className="pb-2 text-sm text-ink" role="status">
            State:{" "}
            {effective.isLoading ? (
              "loading…"
            ) : effective.isError ? (
              "could not be loaded"
            ) : (
              <Badge tone={mode === "Live" ? "success" : mode === "Shadow" ? "warning" : "neutral"}>
                {enablementModeLabel(mode)}
              </Badge>
            )}
          </p>
        </div>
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
        ) : null}

        <div>
          <h3 className="mb-1 text-sm font-semibold text-ink">
            Rate that applies{branchName ? ` at ${branchName}` : ""}
          </h3>
          <EffectiveRateChain
            tenantId={tenantId}
            branchId={branchId || undefined}
            branchName={branchName}
            enabled={active}
          />
        </div>

        <div className="grid gap-3 lg:grid-cols-2">
          <CommissionRateCard
            scope={{ kind: "tenant", tenantId }}
            title="This shop's own rate"
            emptyText="The plan rate applies; if the plan sets none, the standard rate applies."
            canWrite={canCommission}
            enabled={active}
          />
          {branchId ? (
            <CommissionRateCard
              scope={{ kind: "branch", tenantId, branchId }}
              title={`${branchName ?? "Branch"} rate`}
              emptyText="This shop's rate applies; then the plan rate, then the standard rate."
              canWrite={canCommission}
              enabled={active}
            />
          ) : (
            <SectionCard title="Branch rate">
              <p className="text-sm text-muted">
                {branchState === "blocked"
                  ? "Branch-by-branch rates cannot be set from this view because branch names are not shown for your role. "
                  : branchState === "error"
                    ? branch404
                      ? "Branch-by-branch rates cannot be set because this shop could not be found. "
                      : "Branch-by-branch rates cannot be set until the branch list loads — retry above. "
                    : branchState === "loading"
                      ? "Branch-by-branch rates open once the branch list loads above. "
                      : branchState === "empty"
                        ? "This shop has no branches yet, so there is no branch rate to set. "
                        : "Pick a branch above to set a rate just for that branch. "} With no branch rate, the
                shop rate applies, then the plan rate, then the standard rate. A branch rate of
                0% makes that branch free on purpose.
              </p>
            </SectionCard>
          )}
        </div>

        <div>
          <h3 className="mb-1 text-sm font-semibold text-ink">Shadow / Live / Off</h3>
          <p className="mb-2 text-sm text-muted">
            Shadow works commission out for checking only — the shop is not charged and never sees
            shadow figures. Live charges orders completing from the moment you switch it on;
            older orders are never charged. Switching off (or Live → Shadow) makes a final bill
            for what was charged up to then, or leaves it waiting if orders still need a rate.
            Live also needs the “Commission billing” feature flag on for this shop and a rate
            that reaches it — you will be told plainly if either is missing.
          </p>
          {canCommission ? (
            <>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={!mode || mode === "Shadow"} onClick={() => openSwitch("Shadow")}>
                Switch to Shadow
              </Button>
              <Button size="sm" disabled={!mode || mode === "Live"} onClick={() => openSwitch("Live")}>
                Switch Live (start charging)
              </Button>
              <Button size="sm" variant="outline" disabled={!mode || mode === "None"} onClick={() => openSwitch("Off")}>
                Switch off
              </Button>
            </div>
            {!mode ? (
              <p className="mt-2 text-sm text-muted" role="note">
                {effective.isError
                  ? "The current state could not be loaded, so switching is paused — retry loading the rate above first. Nothing is switched blind."
                  : "Loading the current state — switching opens once it is known."}
              </p>
            ) : null}
            </>
          ) : (
            <p className="text-sm text-muted" role="note">{NO_COMMISSION_KEY}</p>
          )}
        </div>

        <div>
          <h3 className="mb-1 text-sm font-semibold text-ink">Preview and bills</h3>
          <CommissionPreviewTools
            tenantId={tenantId}
            tenantName={tenantName}
            canWrite={canCommission}
            notify={notify}
            branchName={(id) => shownBranches.find((b) => b.branchId === id)?.name}
          />
        </div>

        <div>
          <h3 className="mb-1 text-sm font-semibold text-ink">Corrections and credit</h3>
          <p className="mb-2 text-sm text-muted">
            A correction adds to or reduces the next commission bill, before that bill is made
            (for example commission charged on an order the shop never collected). Giving credit
            on a commission bill that has already been issued is a different act — that is done
            under “Fix a money mistake” — so never use both for the same mistake, or the shop is
            credited twice. A correction needs the shop to have been Live at some point. Paying
            stranded credit back needs both money permissions and the shop switched off — while
            Live, credit is used on the next bill instead.
          </p>
          <div className="flex flex-wrap gap-2">
            {canCommission ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  // Keep the key across cancel/reopen with the same
                  // fields: if the first save reached the server but
                  // its answer was lost, resubmitting replays it
                  // instead of correcting twice. Field changes and
                  // success mint/clear it (see handlers below).
                  if (!adjustKeyRef.current) adjustKeyRef.current = newIdempotencyKey();
                  setAdjustOpen(true);
                }}
              >
                Add correction
              </Button>
            ) : null}
            {canConvert ? (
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
            ) : (
              <p className="text-sm text-muted" role="note">
                Paying stranded credit back needs both the subscription and commission
                permissions
                {!canSubs && canCommission
                  ? " — your role is missing the subscription permission."
                  : canSubs && !canCommission
                    ? " — your role is missing the commission permission."
                    : "."}
              </p>
            )}
          </div>
          <div className="mt-3">
            <h4 className="mb-1 text-sm font-medium text-ink">Refunds and corrections</h4>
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
        </div>

        <div>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ink">
              Charged orders{branchName ? ` at ${branchName}` : ""}
            </h3>
            <label className="flex min-h-touch cursor-pointer items-center gap-2 text-sm text-ink lg:min-h-control">
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0"
                checked={shadowOnly}
                onChange={(e) => { setShadowOnly(e.target.checked); setAccrualPage(1); }}
              />
              Shadow only (checking)
            </label>
          </div>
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
              <TableShell>
                <thead>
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
                      <td className={tdCls}>
                        {a.isShadow ? "Shadow — never billed" : a.statementId ? "On a bill" : "Not billed yet"}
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
      </div>

      <Dialog
        open={switchDialog != null}
        onClose={() => setSwitchDialog(null)}
        title={
          switchDialog === "Live"
            ? `Switch commission Live for ${tenantName}?`
            : switchDialog === "Shadow"
              ? `Switch commission to Shadow for ${tenantName}?`
              : `Switch commission off for ${tenantName}?`
        }
      >
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!switchReason.trim()) return;
            const v = {
              target: switchDialog!,
              reason: switchReason.trim(),
              force:
                forceFinal &&
                (switchDialog === "Off" || (switchDialog === "Shadow" && mode === "Live")),
            };
            switchInstanceRef.current = v;
            switchMut.mutate(v);
          }}
          className="space-y-2"
        >
          <p className="text-sm text-ink">
            {switchDialog === "Live"
              ? "Orders completing from now will be charged commission at the rate that applies, and billed afterwards. Orders completed before now are never charged. Make sure the shop knows its rate before you do this."
              : switchDialog === "Shadow"
                ? mode === "Live"
                  ? "Charging stops from now. A final bill is made for what was charged up to now (or left waiting if orders still need a rate). Shadow figures are for checking only."
                  : "Commission will be worked out for checking only. The shop is not charged and never sees shadow figures."
                : "Charging stops from now; orders completing after this are never charged. A final bill is made for what was charged up to now (or left waiting if orders still need a rate). Switching off always works, even if the feature flag is off."}
          </p>
          {(switchDialog === "Off" || (switchDialog === "Shadow" && mode === "Live")) ? (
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
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => setSwitchDialog(null)} disabled={switchMut.isPending}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={switchDialog === "Off" ? "destructive" : "primary"}
              disabled={switchMut.isPending || !switchReason.trim()}
            >
              {switchMut.isPending
                ? "Working…"
                : switchDialog === "Live"
                  ? "Switch Live"
                  : switchDialog === "Shadow"
                    ? "Switch to Shadow"
                    : "Switch off"}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={adjustOpen} onClose={() => setAdjustOpen(false)} title="Add commission correction">
        <p className="mb-2 text-sm text-muted">
          This changes the next commission bill before it is made. Credit on a bill already
          issued is given under “Fix a money mistake” instead — do not use both for the same
          mistake.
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
    </SectionCard>
  );
}
