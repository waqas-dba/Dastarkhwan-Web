/**
 * Platform commission (BILL-09, D-174) — API + plain-words helpers.
 * Wire shapes mirror the backend records field-for-field
 * (CoreKit.Subscription.Contracts/Commission*.cs, endpoints #1–#23 in
 * BILL-02 §9.1); nothing here invents a field or an aggregate.
 *
 * Permission truth (§10.2): reads open with EITHER
 * platform.subscriptions.manage or platform.commission.manage; every
 * write needs platform.commission.manage; stranded-credit conversion
 * needs BOTH. The UI hides write controls without the key (the plan
 * wizard field is the one disabled-with-explanation exception, §11).
 */
import { apiDownload, apiRequest } from "@/lib/api/client";
import { ApiProblem } from "@/lib/api/problem";
import { toPage, type Page } from "@/lib/utils";
import { errText } from "./shared";

const BASE = "/platform/subscriptions";

// ---------------------------------------------------------------------------
// DTOs (camelCase wire names of the backend records)
// ---------------------------------------------------------------------------

export interface CommissionRateDto {
  id: string;
  ratePercent: number;
  effectiveFromUtc: string;
  effectiveToUtc?: string | null;
  cancelledAtUtc?: string | null;
  /** Current | Scheduled | Ended | Cancelled (derived server-side). */
  state: string;
  reason: string;
  createdBy?: string | null;
  createdAtUtc: string;
}

export interface CommissionRateStateDto {
  scope: string;
  tenantId?: string | null;
  branchId?: string | null;
  current?: CommissionRateDto | null;
  scheduled?: CommissionRateDto | null;
}

export interface CommissionRateChangeDto extends CommissionRateStateDto {
  /** false = natural-dedupe replay / idempotent no-op clear. */
  changed: boolean;
}

export interface CommissionRateLegDto {
  /** Branch | Tenant | PlanVersion | Platform */
  level: string;
  /** Set | Inherit | Missing */
  state: string;
  ratePercent?: number | null;
  rateId?: string | null;
  effectiveFromUtc?: string | null;
  effectiveToUtc?: string | null;
}

export interface CommissionEffectiveRateDto {
  tenantId: string;
  branchId?: string | null;
  atUtc: string;
  legs: CommissionRateLegDto[];
  resolvedRatePercent?: number | null;
  /** Branch | Tenant | PlanVersion | Platform, null when missing. */
  resolvedSource?: string | null;
  exampleOrderTotal: number;
  exampleCommission?: number | null;
  /** None | Shadow | Live */
  enablementMode: string;
  openExceptionCount: number;
  planVersionId?: string | null;
  /** Supplied | CoveringEpisode | CurrentPinned | None */
  planVersionSource: string;
}

export interface CommissionEnablementDto {
  id: string;
  tenantId: string;
  mode: string;
  fromUtc: string;
  toUtc?: string | null;
  reason: string;
  createdBy?: string | null;
  createdAtUtc: string;
  closedBy?: string | null;
  closedAtUtc?: string | null;
  finalStatementState?: string | null;
}

export interface CommissionEnablementChangeDto {
  enablement?: CommissionEnablementDto | null;
  changed: boolean;
  /** issued | pending_flag | pending_exceptions | pending_episode | none */
  finalStatement: string;
  warnings: string[];
}

export interface CommissionExceptionDto {
  id: string;
  tenantId: string;
  branchId?: string | null;
  storeId?: string | null;
  orderId: string;
  orderNumber?: string | null;
  channel?: string | null;
  orderType?: string | null;
  orderTotal?: number | null;
  currency?: string | null;
  completedAtUtc: string;
  isShadow: boolean;
  subscriptionId?: string | null;
  planVersionId?: string | null;
  /** NoRateConfigured | CurrencyMismatch | OrderFactsMissing */
  reason: string;
  /** Open | Resolved | Waived */
  status: string;
  resolutionKind?: string | null;
  firstSeenAtUtc: string;
  lastSeenAtUtc: string;
  attemptCount: number;
  resolvedAccrualId?: string | null;
  resolvedBy?: string | null;
  resolvedAtUtc?: string | null;
  resolutionNote?: string | null;
}

export interface CommissionAccrualDto {
  id: string;
  tenantId: string;
  storeId?: string | null;
  branchId: string;
  orderId: string;
  orderNumber: string;
  channel: string;
  orderType: string;
  subscriptionId?: string | null;
  planVersionId?: string | null;
  orderTotal: number;
  currency: string;
  ratePercent: number;
  rateSource: string;
  rateId?: string | null;
  commissionAmount: number;
  completedAtUtc: string;
  accruedAtUtc: string;
  isShadow: boolean;
  statementId?: string | null;
  statementedAtUtc?: string | null;
}

export interface CommissionAdjustmentDto {
  id: string;
  tenantId: string;
  branchId?: string | null;
  accrualId?: string | null;
  orderId?: string | null;
  /** RefundReversal | ManualCredit | ManualDebit */
  kind: string;
  orderPaymentId?: string | null;
  refundedAmount?: number | null;
  cumulativeRefundedAfter?: number | null;
  cumulativeReversedAfter?: number | null;
  amount: number;
  currency: string;
  isShadow: boolean;
  reason?: string | null;
  actorId?: string | null;
  createdAtUtc: string;
  statementId?: string | null;
  statementedAtUtc?: string | null;
}

export interface CommissionStatementDto {
  id: string;
  tenantId: string;
  subscriptionId: string;
  /** Canonical | Final | SupplementalFinal */
  kind: string;
  sourceEnablementId?: string | null;
  operationKey: string;
  periodStartUtc: string;
  periodEndUtc: string;
  currency: string;
  grossCommission: number;
  reversalTotal: number;
  manualAdjustmentNet: number;
  preCreditNetAmount: number;
  commissionCreditApplied: number;
  overpaymentCreditApplied: number;
  creditEarned: number;
  amountDueAtIssue: number;
  accrualCount: number;
  adjustmentCount: number;
  openExceptionCountAtIssue: number;
  status: string;
  /** NotRequired | PendingIssuance | Issued */
  issuanceState: string;
  invoiceId?: string | null;
  dueAtUtc?: string | null;
  issuedAtUtc: string;
  createdBy?: string | null;
  tenantName?: string | null;
}

export interface CommissionStatementBandDto {
  branchId: string;
  ratePercent: number;
  rateSource: string;
  eligibleOrderTotal: number;
  orderCount: number;
  commissionAmount: number;
  /** Platform statement detail only (BILL-11, additive): null when the
   *  branch was deleted or name enrichment degraded; preview bands
   *  always leave it null. */
  branchName?: string | null;
}

/** One branch of a tenant from the commission branch directory
 *  (BILL-11): id + name only. Name is null when the branch facts read
 *  could not resolve it; the id still lists. */
export interface CommissionBranchDto {
  branchId: string;
  name: string | null;
}

export interface CommissionStatementDetailDto {
  statement: CommissionStatementDto;
  branchBands: CommissionStatementBandDto[];
  adjustments: CommissionAdjustmentDto[];
}

export interface CommissionPreviewDto {
  tenantId: string;
  mode: string;
  previewKind: string;
  periodStartUtc?: string | null;
  periodEndUtc?: string | null;
  currency: string;
  grossCommission: number;
  reversalTotal: number;
  manualAdjustmentNet: number;
  preCreditNetAmount: number;
  accrualCount: number;
  adjustmentCount: number;
  openExceptionCount: number;
  eligibleOrderTotal: number;
  branchBands: CommissionStatementBandDto[];
  commissionCreditBalance: number;
  overpaymentCreditBalance: number;
  estimatedCreditApplied: number;
  estimatedAmountDue: number;
  /** pending | pending_flag | pending_exceptions | pending_episode | null */
  pendingFinalState?: string | null;
  flagOn: boolean;
}

export interface CommissionGenerateDueDto {
  generated: CommissionStatementDto[];
  existing: CommissionStatementDto[];
  skippedZeroCount: number;
  finalStatement: string;
  blockedReason?: string | null;
  changed: boolean;
}

export interface CommissionCreditConversionDto {
  correction: unknown;
  amount: number;
  commissionCreditBalanceAfter: number;
  changed: boolean;
  applications: unknown[];
}

// ---------------------------------------------------------------------------
// API calls (endpoints #1–#23)
// ---------------------------------------------------------------------------

function qs(params: Record<string, string | number | boolean | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

export type RateScope =
  | { kind: "platform" }
  | { kind: "tenant"; tenantId: string }
  | { kind: "branch"; tenantId: string; branchId: string };

function ratePath(scope: RateScope): string {
  switch (scope.kind) {
    case "platform":
      return `${BASE}/commission/default-rate`;
    case "tenant":
      return `${BASE}/${scope.tenantId}/commission-rate`;
    case "branch":
      return `${BASE}/${scope.tenantId}/branches/${scope.branchId}/commission-rate`;
  }
}

export function getCommissionRate(scope: RateScope) {
  return apiRequest<CommissionRateStateDto>(ratePath(scope), { auth: "platform" });
}

export async function getCommissionRateHistory(
  scope: RateScope,
  page = 1,
  pageSize = 20,
): Promise<Page<CommissionRateDto>> {
  return toPage<CommissionRateDto>(
    await apiRequest<unknown>(`${ratePath(scope)}${qs({ history: true, page, pageSize })}`, {
      auth: "platform",
    }),
  );
}

export function setCommissionRate(
  scope: RateScope,
  body: { ratePercent: number; effectiveFromUtc?: string | null; reason: string },
) {
  return apiRequest<CommissionRateChangeDto>(ratePath(scope), {
    auth: "platform",
    method: "PUT",
    body,
  });
}

export function clearCommissionRate(scope: RateScope, reason: string) {
  return apiRequest<CommissionRateChangeDto>(ratePath(scope), {
    auth: "platform",
    method: "DELETE",
    body: { reason },
  });
}

/** Branch directory for branch-by-branch rates (BILL-11): either
 *  money key, id + name only — no support read needed. Unknown
 *  tenant 404; directory unavailable 503 (never a fake empty list).
 *  Shape is validated: a malformed payload throws into the caller's
 *  error + retry path, never a render crash or a fake empty list. */
export async function listCommissionBranches(
  tenantId: string,
): Promise<CommissionBranchDto[]> {
  const data = await apiRequest<unknown>(
    `${BASE}/${tenantId}/commission/branches`,
    { auth: "platform" },
  );
  const bad =
    !Array.isArray(data) ||
    data.some((b) => {
      if (!b || typeof b !== "object") return true;
      const { branchId, name } = b as Record<string, unknown>;
      return (
        typeof branchId !== "string" ||
        !branchId ||
        (name != null && typeof name !== "string")
      );
    });
  if (bad) throw new Error("Malformed branch list");
  return data as CommissionBranchDto[];
}

export function getEffectiveRate(tenantId: string, branchId?: string) {
  return apiRequest<CommissionEffectiveRateDto>(
    `${BASE}/commission/effective-rate${qs({ tenantId, branchId })}`,
    { auth: "platform" },
  );
}

export function enableCommission(
  tenantId: string,
  body: { mode: "Shadow" | "Live"; reason: string; forceFinal?: boolean },
) {
  return apiRequest<CommissionEnablementChangeDto>(`${BASE}/${tenantId}/commission/enable`, {
    auth: "platform",
    body,
  });
}

export function disableCommission(
  tenantId: string,
  body: { reason: string; forceFinal?: boolean },
) {
  return apiRequest<CommissionEnablementChangeDto>(`${BASE}/${tenantId}/commission/disable`, {
    auth: "platform",
    body,
  });
}

export async function listCommissionStatements(params: {
  tenantId?: string;
  page?: number;
  pageSize?: number;
} = {}): Promise<Page<CommissionStatementDto>> {
  return toPage<CommissionStatementDto>(
    await apiRequest<unknown>(
      `${BASE}/commission/statements${qs({ tenantId: params.tenantId, page: params.page ?? 1, pageSize: params.pageSize ?? 20 })}`,
      { auth: "platform" },
    ),
  );
}

export function getCommissionStatement(statementId: string) {
  return apiRequest<CommissionStatementDetailDto>(
    `${BASE}/commission/statements/${statementId}`,
    { auth: "platform" },
  );
}

export function generateCommissionDue(
  tenantId: string,
  body: { final?: boolean; force?: boolean; reason?: string; idempotencyKey: string },
) {
  return apiRequest<CommissionGenerateDueDto>(
    `${BASE}/${tenantId}/commission/statements/generate-due`,
    { auth: "platform", body },
  );
}

export async function listCommissionExceptions(params: {
  tenantId?: string;
  status?: string;
  page?: number;
  pageSize?: number;
} = {}): Promise<Page<CommissionExceptionDto>> {
  return toPage<CommissionExceptionDto>(
    await apiRequest<unknown>(
      `${BASE}/commission/exceptions${qs({ tenantId: params.tenantId, status: params.status, page: params.page ?? 1, pageSize: params.pageSize ?? 20 })}`,
      { auth: "platform" },
    ),
  );
}

export function recoverCommissionException(
  exceptionId: string,
  body: { idempotencyKey: string; reason: string; ratePercent?: number },
) {
  return apiRequest<CommissionAccrualDto>(
    `${BASE}/commission/exceptions/${exceptionId}/recover`,
    { auth: "platform", body },
  );
}

export function waiveCommissionException(exceptionId: string, reason: string) {
  return apiRequest<CommissionExceptionDto>(
    `${BASE}/commission/exceptions/${exceptionId}/waive`,
    { auth: "platform", body: { reason } },
  );
}

export function createCommissionAdjustment(
  tenantId: string,
  body: {
    kind: "ManualCredit" | "ManualDebit";
    amount: number;
    reason: string;
    idempotencyKey: string;
    branchId?: string;
  },
) {
  return apiRequest<CommissionAdjustmentDto>(`${BASE}/${tenantId}/commission-adjustments`, {
    auth: "platform",
    body,
  });
}

export async function listCommissionAdjustments(
  tenantId: string,
  page = 1,
  pageSize = 20,
): Promise<Page<CommissionAdjustmentDto>> {
  return toPage<CommissionAdjustmentDto>(
    await apiRequest<unknown>(
      `${BASE}/${tenantId}/commission-adjustments${qs({ page, pageSize })}`,
      { auth: "platform" },
    ),
  );
}

export async function listCommissionAccruals(
  tenantId: string,
  params: { statementId?: string; branchId?: string; shadow?: boolean; page?: number; pageSize?: number } = {},
): Promise<Page<CommissionAccrualDto>> {
  return toPage<CommissionAccrualDto>(
    await apiRequest<unknown>(
      `${BASE}/${tenantId}/commission/accruals${qs({
        statementId: params.statementId,
        branchId: params.branchId,
        shadow: params.shadow,
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 20,
      })}`,
      { auth: "platform" },
    ),
  );
}

export function previewCommission(tenantId: string, mode: "Shadow" | "Live") {
  return apiRequest<CommissionPreviewDto>(
    `${BASE}/${tenantId}/commission/preview${qs({ mode })}`,
    { auth: "platform" },
  );
}

export function convertCommissionCredit(
  tenantId: string,
  body: { amount: number; reason: string; idempotencyKey: string },
) {
  return apiRequest<CommissionCreditConversionDto>(
    `${BASE}/${tenantId}/commission-credit/convert-to-refund`,
    { auth: "platform", body },
  );
}

// ---------------------------------------------------------------------------
// Plain-words helpers
// ---------------------------------------------------------------------------

/** "3%", "2.5%", "0.03%" — trailing zeros trimmed (§3.5). */
export function formatRatePercent(rate: number | null | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return "—";
  const text = rate.toFixed(4).replace(/\.?0+$/, "");
  return `${text === "-0" ? "0" : text}%`;
}

/** Worked example on a Rs 1,000 order, 2dp. */
export function rateExample(rate: number): string {
  const amount = Math.round(rate * 10 * 100) / 100;
  return `${formatRatePercent(rate)} = Rs ${amount.toLocaleString("en-PK", {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })} on a Rs 1,000 order`;
}

export interface RateInputCheck {
  /** Parsed percent, or null when the field is empty (= inherit). */
  value: number | null;
  error?: string;
  /** Plain-words trap/confirm warning for unusual values (§3.5). */
  warning?: string;
  /** True when saving must pass an explicit confirm step first. */
  needsConfirm: boolean;
}

/**
 * Percent entry guard. The field is a PERCENT: typing 3 means 3%.
 * Empty = inherit (not zero); 0 = explicit free. 0.03 is the classic
 * fraction-vs-percent trap and is called out by name.
 */
export function checkRateInput(raw: string): RateInputCheck {
  const v = raw.trim();
  if (!v) return { value: null, needsConfirm: false };
  if (!/^\d+(\.\d+)?$/.test(v))
    return { value: null, error: "Type the percent as a number, for example 3 for 3%.", needsConfirm: false };
  const decimals = v.split(".")[1]?.length ?? 0;
  if (decimals > 4)
    return { value: null, error: "At most 4 decimal places, for example 2.5.", needsConfirm: false };
  const n = Number(v);
  if (n > 100)
    return { value: null, error: "Commission cannot be more than 100%.", needsConfirm: false };
  if (n === 0)
    return {
      value: 0,
      warning: "0% means free at this level — orders counted at this rate pay no commission. A branch with its own special rate still pays that branch rate. This is not the same as leaving it empty.",
      needsConfirm: true,
    };
  if (n < 0.1)
    return {
      value: n,
      warning: `${formatRatePercent(n)} means Rs ${(n * 10).toFixed(2)} on a Rs 1,000 order. Did you mean ${formatRatePercent(n * 100)}? Type the percent itself — 3 means 3%, not 0.03.`,
      needsConfirm: true,
    };
  if (n > 30)
    return {
      value: n,
      warning: `${formatRatePercent(n)} is very high — ${rateExample(n)}. Check this is really the percent you want.`,
      needsConfirm: true,
    };
  return { value: n, needsConfirm: false };
}

export const RATE_SOURCE_LABELS: Record<string, string> = {
  Branch: "this branch's own rate",
  Tenant: "this shop's own rate",
  PlanVersion: "the rate on the shop's plan version",
  Plan: "the rate on the shop's plan",
  Platform: "the standard Dastarkhwan rate",
  RecoveryOverride: "a one-off rate set when fixing this order",
};

export function rateSourceLabel(source: string | null | undefined): string {
  if (!source) return "no rate set anywhere";
  // Unknown source: plain generic, never the raw code (BILL-12 P2-6).
  return RATE_SOURCE_LABELS[source] ?? "the rate that applied";
}

export const RATE_LEVEL_LABELS: Record<string, string> = {
  Branch: "Branch rate",
  Tenant: "Shop rate",
  PlanVersion: "Plan rate",
  Platform: "Standard rate (all shops)",
};

export function rateLevelLabel(level: string): string {
  return RATE_LEVEL_LABELS[level] ?? "Another rate level";
}

export function exceptionReasonLabel(reason: string): string {
  switch (reason) {
    case "NoRateConfigured":
      return "No commission rate was set for this order";
    case "CurrencyMismatch":
      return "Order is not in rupees (PKR) — can only be waived";
    case "OrderFactsMissing":
      return "Some order details are missing";
    default:
      return "Commission could not be worked out for this order";
  }
}

export function finalStatementLabel(state: string | null | undefined): string {
  switch (state) {
    case "issued":
      return "The final commission bill was made.";
    case "pending_flag":
      return "The final bill is waiting: commission billing is switched off (feature flag) right now. It will be made when the flag is back on — use “Make due bills” then.";
    case "pending_exceptions":
      return "The final bill is waiting: some orders still have no commission rate. Fix or waive them in the exceptions queue, or make the final bill anyway with a reason.";
    case "pending_episode":
      // Surfacing implies it is counted in the waiting-bills queue
      // (zero-row states are suppressed backend-side), so the copy
      // must not claim otherwise.
      return "The final commission bill is waiting for the subscription period to start. Nothing has been claimed yet.";
    case "pending":
      return "A final bill is still to be made for this shop.";
    case "none":
    case null:
    case undefined:
      return "No final bill was needed.";
    default:
      // Unknown state: honest generic, never the raw code and never
      // a fake success.
      return "A final commission bill is still to be made for this shop. Check the preview to see what it is waiting for.";
  }
}

/** Force before the episode starts is NOT recorded backend-side:
 *  when a forced final comes back pending_episode, say so plainly —
 *  never claim the force was saved. */
export const PENDING_EPISODE_FORCE_NOT_SAVED =
  "Your force choice was not saved. Once the subscription period starts, force it again if it is still blocked.";

export function enablementModeLabel(mode: string | null | undefined): string {
  switch (mode) {
    case "Live":
      return "Live — commission is being charged";
    case "Shadow":
      return "Shadow — worked out for checking only, shop is not charged";
    case "None":
    case null:
    case undefined:
      return "Off — no commission is being worked out";
    default:
      return "Commission state not recognised — check before changing it";
  }
}

export function statementKindLabel(kind: string): string {
  switch (kind) {
    case "Canonical":
      return "Regular bill";
    case "Final":
      return "Final bill";
    case "SupplementalFinal":
      return "Extra final bill";
    case "EpisodeFinal":
      return "Final bill (plan ended)";
    default:
      return "Commission bill";
  }
}

export function adjustmentKindLabel(kind: string): string {
  switch (kind) {
    case "ManualCredit":
      return "Correction — reduces commission";
    case "ManualDebit":
      return "Correction — adds commission";
    case "RefundReversal":
      return "Refund given back";
    default:
      return "Commission correction";
  }
}

/**
 * Start-of-day Asia/Karachi for a yyyy-mm-dd picker value, as a UTC ISO
 * instant (19:00 UTC the previous day — §3.3). Karachi is UTC+5 with no
 * DST, so the offset is exact.
 */
export function karachiDayStartUtc(dateValue: string): string {
  return new Date(`${dateValue}T00:00:00+05:00`).toISOString();
}

/** Plain words for a generate-due blockedReason code (success DTO,
 *  BILL-06/07): the raw code is never shown. commission_disabled is
 *  normally a 409 error instead, but maps here too if it ever rides
 *  the DTO. Unknown codes get an honest generic, never the code. */
export function commissionBlockedReasonLabel(code: string): string {
  switch (code) {
    case "subscription.commission_final_exceptions":
      return "The final bill is still waiting: some orders have no commission rate yet. Fix or waive them in Money → Commission, or make the final bill anyway with a reason. Any bills made in this run still stand.";
    case "subscription.commission_drain_failed":
      return "Some order details could not be brought up to date, so billing stopped before claiming more. Try again in a moment; if it keeps happening, check the orders waiting for a rate in Money → Commission.";
    case "subscription.commission_disabled":
      return "Commission billing is switched off right now (feature flag), so no new bill was made. Bills already made stay payable.";
    case "subscription.commission_pending_episode":
      return finalStatementLabel("pending_episode");
    case "subscription.commission_claim_busy":
      return "Commission bills could not be made just now because the system was busy. Try again in a moment.";
    default:
      return "Billing stopped before finishing, for a reason this screen cannot name. Check the bills list and preview before trying again — pressing again never makes a second bill for the same period.";
  }
}

/** Plain-words mapping for commission error codes (§9.3); falls back to
 *  the shared platform error text (backend detail for unknown codes). */
export function commissionErrText(err: unknown): string {
  if (err instanceof ApiProblem) {
    switch (err.code) {
      case "subscription.commission_disabled":
        return "Commission billing is switched off right now (the “Commission billing” feature flag is off, paused, or blocked for this shop). Turn it on in Settings → Feature flags, then try again. Bills already made stay payable.";
      case "subscription.commission_rate_not_configured":
        return "No commission rate reaches this shop yet — set a standard, plan, shop or branch rate first, then switch Live on.";
      case "subscription.commission_rate_still_missing":
        return "Still no rate covers this order at the time it completed. Set a rate that was already in place then, or fix this one order with a one-off rate, or waive it.";
      case "subscription.commission_rate_backdated":
        return "A rate cannot start in the past. Choose today or a future date — old orders are fixed one by one in the exceptions queue.";
      case "subscription.commission_exception_closed":
        return "This order was already fixed or waived. Refresh the queue to see its current state.";
      case "subscription.commission_currency_mismatch":
        return "This order is not in rupees (PKR), so commission cannot be worked out for it. Waive it — if the shop truly owes commission, add a manual correction instead.";
      case "subscription.commission_order_facts_missing":
        return "Some details of this order are still missing, so commission cannot be worked out yet. It stays in the queue until the order details are complete.";
      case "subscription.commission_not_live":
        return "This shop has never been Live for commission, so a manual correction cannot be added yet. Switch commission Live first.";
      case "subscription.commission_credit_not_stranded":
        return "This shop is still Live, so its commission credit will be used on the next bill — it cannot be paid back yet. Switch commission off first if the credit is truly stranded.";
      case "subscription.commission_scope_unverifiable":
        return "We could not check that this shop/branch exists right now, so nothing was saved. Try again in a moment.";
      case "subscription.tenant_not_found":
        return "That shop could not be found.";
      case "subscription.branch_not_found":
        return "That branch could not be found for this shop.";
      case "subscription.not_found":
        return "This shop has no subscription yet, so commission cannot go Live. Assign a plan first.";
      case "subscription.commission_final_exceptions":
      case "subscription.commission_drain_failed":
      case "subscription.commission_pending_episode":
      case "subscription.commission_claim_busy":
        return commissionBlockedReasonLabel(err.code);
      case "subscription.idempotency_conflict":
        return "This was already submitted with different details. Refresh and check before trying again — do not submit twice.";
      default:
        break;
    }
    if (err.isForbidden)
      return "You do not have the commission permission for this. Ask a platform admin to give your role “Manage commission” (platform.commission.manage).";
  }
  return errText(err);
}


// ---------------------------------------------------------------------------
// CT-04/CT-06 (D-176, fix cycle 1 P1-1): trial activation +
// dashboard aggregates. Field names are the BE contract verbatim
// (CommissionDashboardDto / CommissionTrialActivationDto,
// camelCase web JSON) — the previous FE-invented names rendered
// undefined money as Rs 0. Payloads are validated at the seam:
// a missing/non-finite money field throws and the card shows its
// error state, never a fake zero. Server-computed only; the UI
// renders, never re-aggregates.
// ---------------------------------------------------------------------------

export interface CommissionBranchRate {
  branchId: string;
  branchName?: string | null;
  ratePercent: number;
}

export interface CommissionTrialActivationRow {
  tenantId: string;
  tenantName?: string | null;
  subscriptionId?: string | null;
  subscriptionStatus: string;
  trialEndsAtUtc?: string | null;
  effectiveRatePercent?: number | null;
  effectiveRateSource: string;
  enablementMode: string;
  consentRecorded: boolean;
  blockers: string[];
  /** No blockers at all (rate + bound consent + Live + flag). */
  ready: boolean;
  planName?: string | null;
  trialStartedAtUtc?: string | null;
  branchRates?: CommissionBranchRate[] | null;
  /** Narrower leg: rate resolves + consent bound to it. */
  disclosureReady?: boolean;
}

export interface CommissionTrialActivation {
  rows: CommissionTrialActivationRow[];
  missingRateCount: number;
  readyCount: number;
  flagOnForAny: boolean;
  generatedAtUtc: string;
  disclosureReadyCount: number;
}

export interface CommissionDashboard {
  currency: string;
  accruedTrial: number;
  accruedNonTrial: number;
  accruedTotal: number;
  statementedTrial: number;
  statementedNonTrial: number;
  unstatementedTrial: number;
  unstatementedNonTrial: number;
  reversalTotal: number;
  manualAdjustmentNet: number;
  invoicedTotal: number;
  paidTotal: number;
  outstandingTotal: number;
  overdueTotal: number;
  openExceptionCount: number;
  statementCount: number;
  tenantCount: number;
  byStore: Array<{
    tenantId: string;
    tenantName?: string | null;
    accruedTrial: number;
    accruedNonTrial: number;
    outstanding: number;
    orderCount: number;
    statemented: number;
  }>;
  byPlan: Array<{
    planName: string;
    accruedTrial: number;
    accruedNonTrial: number;
    orderCount: number;
  }>;
  byPeriod: Array<{
    period: string;
    grossCommission: number;
    trialGrossCommission: number;
    preCreditNet: number;
    statementCount: number;
    nonTrialGrossCommission: number;
  }>;
  generatedAtUtc: string;
  overdueInvoiceCount: number;
  liveTenantCount: number;
  trialTenantCount: number;
}

function requireFinite(obj: Record<string, unknown>, fields: string[], what: string) {
  for (const f of fields) {
    if (typeof obj[f] !== "number" || !Number.isFinite(obj[f] as number))
      throw new Error(`${what} payload is missing ${f} — refusing to show it as zero.`);
  }
}

export function assertCommissionDashboard(raw: unknown): CommissionDashboard {
  const d = raw as Record<string, unknown> | null;
  if (!d || typeof d !== "object") throw new Error("Commission dashboard payload is empty.");
  requireFinite(d, [
    "accruedTrial", "accruedNonTrial", "accruedTotal", "statementedTrial",
    "statementedNonTrial", "unstatementedTrial", "unstatementedNonTrial",
    "reversalTotal", "manualAdjustmentNet", "invoicedTotal", "paidTotal",
    "outstandingTotal", "overdueTotal", "openExceptionCount",
    "statementCount", "tenantCount", "overdueInvoiceCount",
    "liveTenantCount", "trialTenantCount",
  ], "Commission dashboard");
  for (const key of ["byStore", "byPlan", "byPeriod"] as const) {
    if (!Array.isArray(d[key])) throw new Error(`Commission dashboard payload is missing ${key}.`);
    for (const row of d[key] as Array<Record<string, unknown>>)
      requireFinite(row, key === "byPeriod"
        ? ["grossCommission", "trialGrossCommission", "nonTrialGrossCommission", "preCreditNet", "statementCount"]
        : ["accruedTrial", "accruedNonTrial", "orderCount",
           ...(key === "byStore" ? ["outstanding", "statemented"] : [])],
        `Commission dashboard ${key} row`);
  }
  return raw as CommissionDashboard;
}

export function assertTrialActivation(raw: unknown): CommissionTrialActivation {
  const d = raw as Record<string, unknown> | null;
  if (!d || !Array.isArray(d.rows))
    throw new Error("Trial activation payload is missing rows.");
  for (const row of d.rows as Array<Record<string, unknown>>) {
    if (!Array.isArray(row.blockers) || typeof row.ready !== "boolean"
      || typeof row.subscriptionStatus !== "string")
      throw new Error("Trial activation row is malformed.");
    // Ready must never sit beside blockers.
    if (row.ready && (row.blockers as unknown[]).length > 0)
      throw new Error("Trial activation row says Ready with blockers standing.");
  }
  return raw as CommissionTrialActivation;
}

export async function getCommissionDashboard(): Promise<CommissionDashboard> {
  return assertCommissionDashboard(
    await apiRequest<unknown>(`${BASE}/commission/dashboard`, { auth: "platform" }));
}

export function downloadCommissionDashboardCsv(): Promise<Blob> {
  return apiDownload(`${BASE}/commission/dashboard/export`, "platform");
}

export async function listTrialActivation(): Promise<CommissionTrialActivation> {
  return assertTrialActivation(
    await apiRequest<unknown>(`${BASE}/commission/trial-activation`, { auth: "platform" }));
}

export function trialBlockerLabel(blocker: string): string {
  switch (blocker) {
    case "MissingRate":
      return "No commission rate anywhere — set a plan, shop, branch or standard rate";
    case "NoConsent":
      return "Merchant has not acknowledged the current rate — acknowledgement missing or the rate changed since they agreed";
    case "NotLiveEnabled":
      return "Not switched Live — trial orders are not being counted";
    case "FlagOff":
      return "Commission is switched off platform-wide (born-dark)";
    default:
      return blocker;
  }
}
