/**
 * Tenant commission contract (BILL-10 against BILL-08 §9.2).
 * Own tenant only, subscription.view only — branch-manager roles do
 * not hold it, so they get no commission surface at all. Tenant DTOs
 * never carry other levels' rates, reasons, actors, or shadow data;
 * this file mirrors exactly what the backend sends.
 */
import { apiRequest } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";

export interface CommissionCurrentPeriod {
  periodStartUtc: string;
  periodEndUtc: string;
  eligibleOrderTotal: number;
  orderCount: number;
  accruedCommission: number;
}

export interface CommissionSummary {
  currency: string;
  /** None | ShadowHidden | Live. Shadow is reported as not-live and
   *  must render IDENTICALLY to None — never labelled, never hinted. */
  enablementMode: string;
  effectiveRatePercent?: number | null;
  effectiveRateSource?: string | null;
  currentPeriod?: CommissionCurrentPeriod | null;
  /** May be negative (a reduction is coming); never clamped. */
  accruedUnbilled: number;
  outstandingCommission: number;
  outstandingSubscription: number;
  commissionCreditBalance: number;
  overpaymentCreditBalance: number;
  openExceptionCount: number;
  nextStatementAtUtc?: string | null;
  /** Live interval open but the flag is off/killed: honest paused
   *  state, figures labelled paused, never zeroed. */
  paused?: boolean;
  /** CT-07 (D-176): trial subtotals from the server trial snapshot. */
  trialAccruedUnbilled?: number;
  trialStatemented?: number;
  /** Issued history/debt exists: tab stays visible even if not Live. */
  hasCommissionHistory?: boolean;
  /** Bound to the rate + source + branch set shown now. */
  consentRecorded?: boolean;
  consentNeedsReacknowledgement?: boolean;
  isTrialing?: boolean;
}

export interface CommissionBranchRate {
  branchId: string;
  branchName?: string | null;
  ratePercent: number;
}

export interface CommissionDisclosure {
  effectiveRatePercent?: number | null;
  effectiveRateSource: string;
  disclosureText: string;
  disclosureVersion: number;
  consentRecorded: boolean;
  consentRecordedAtUtc?: string | null;
  enablementMode: string;
  isTrialing: boolean;
  branchRates?: CommissionBranchRate[] | null;
  needsReacknowledgement?: boolean;
  consentRatePercent?: number | null;
  consentRateSource?: string | null;
  hasAnyConsent?: boolean;
}

export interface CommissionStatement {
  id: string;
  kind: string; // Canonical | Final | SupplementalFinal
  periodStartUtc: string;
  periodEndUtc: string;
  currency: string;
  grossCommission: number;
  reversalTotal: number;
  manualAdjustmentNet: number;
  preCreditNet: number;
  commissionCreditApplied: number;
  overpaymentCreditApplied: number;
  creditEarned: number;
  amountDueAtIssue: number;
  accrualCount: number;
  adjustmentCount: number;
  openExceptionCountAtIssue: number;
  issuedAtUtc: string;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  dueAtUtc?: string | null;
  invoiceTotal?: number | null;
  invoicePaid?: number | null;
  outstanding: number;
  /** NotRequired | PendingIssuance | Issued. Defensive: older tenant
   *  payloads omit it, so absence is derived from the invoice leg. */
  issuanceState?: string | null;
  /** CT-02/CT-08 (D-176): trial split + human statement number. */
  trialGrossCommission?: number;
  nonTrialGrossCommission?: number;
  statementNumber?: string | null;
}

export interface CommissionBand {
  branchId: string;
  branchName?: string | null;
  ratePercent: number;
  source: string;
  eligibleOrderTotal: number;
  orderCount: number;
  commissionAmount: number;
}

export interface CommissionAdjustment {
  kind: string;
  /** Tenant-safe derived label — the only text shown. */
  label: string;
  signedAmount: number;
  orderNumber?: string | null;
  createdAtUtc: string;
}

export interface CommissionStatementDetail {
  statement: CommissionStatement;
  branchBands: CommissionBand[];
  adjustments: CommissionAdjustment[];
}

export interface CommissionAccrual {
  accrualId: string;
  orderId: string;
  orderNumber: string;
  branchId: string;
  branchName?: string | null;
  channel: string;
  completedAtUtc: string;
  orderTotal: number;
  ratePercent: number;
  rateSource: string;
  commissionAmount: number;
  statementId?: string | null;
  isTrialAtCompletion?: boolean;
}

const base = "/subscription/commission";
export const COMMISSION_PAGE_SIZE = 20;

export const commissionApi = {
  summary: () => apiRequest<CommissionSummary>(`${base}/summary`),
  disclosure: () => apiRequest<CommissionDisclosure>(`${base}/disclosure`),
  recordDisclosure: (kind: string) =>
    apiRequest(`${base}/disclosure`, { method: "POST", body: { kind } }),
  statements: async (page: number): Promise<Page<CommissionStatement>> =>
    toPage(await apiRequest(`${base}/statements?page=${page}&pageSize=${COMMISSION_PAGE_SIZE}`)),
  statement: (id: string) =>
    apiRequest<CommissionStatementDetail>(`${base}/statements/${id}`),
  accruals: async (
    page: number,
    statementId?: string | null,
    branchId?: string | null,
  ): Promise<Page<CommissionAccrual>> => {
    const q = new URLSearchParams({ page: String(page), pageSize: String(COMMISSION_PAGE_SIZE) });
    if (statementId) q.set("statementId", statementId);
    if (branchId) q.set("branchId", branchId);
    return toPage(await apiRequest(`${base}/accruals?${q.toString()}`));
  },
};

export type StatementState = "pending-issuance" | "to-pay" | "settled" | "nothing-to-pay";

/**
 * What a statement means for paying, with or without issuanceState:
 * a positive amount with no invoice yet is a bill being prepared
 * (PendingIssuance) — never presented as payable, never as settled.
 * Zero/negative statements need no bill at all.
 */
export function statementState(s: CommissionStatement): StatementState {
  if (s.issuanceState === "PendingIssuance") return "pending-issuance";
  if (!s.invoiceId) {
    return s.amountDueAtIssue > 0 || s.preCreditNet > 0
      ? "pending-issuance"
      : "nothing-to-pay";
  }
  return s.outstanding > 0 ? "to-pay" : "settled";
}

export function statementKindLabel(kind: string): string {
  switch (kind) {
    case "Final":
      return "Final commission bill";
    case "SupplementalFinal":
      return "Extra final commission bill";
    case "EpisodeFinal":
      return "Final commission bill for your ended plan";
    default:
      return "Commission bill";
  }
}

/** CT-07 (D-176): Part-paid / Overdue badge derivation from the
 *  invoice leg the server already sends. Overdue wins over
 *  part-paid; both need a real outstanding amount. `now` is
 *  injectable for tests. */
export function statementBadge(
  s: CommissionStatement,
  now: Date = new Date(),
): "overdue" | "part-paid" | null {
  if (!s.invoiceId || s.outstanding <= 0) return null;
  if (s.dueAtUtc && new Date(s.dueAtUtc).getTime() < now.getTime())
    return "overdue";
  if ((s.invoicePaid ?? 0) > 0) return "part-paid";
  return null;
}

/** CT-07: tab visibility while dark (D-176 ruling 4). Visible
 *  only when Live or issued history/debt/open exceptions exist
 *  (fix cycle 1: an open missing-rate exception keeps its
 *  explanation reachable). Hidden while
 *  loading (no flash-then-vanish; a commission deep link lands
 *  once the summary proves it), shown on error so a real bill is
 *  never hidden by a failed summary read. */
export function commissionTabVisible(
  summary: CommissionSummary | null | undefined,
  state: "loading" | "error" | "ready",
): boolean {
  if (state === "loading") return false;
  if (state === "error") return true;
  if (!summary) return false;
  return (
    summary.enablementMode === "Live" ||
    summary.hasCommissionHistory === true ||
    (summary.openExceptionCount ?? 0) > 0
  );
}

const CHANNEL_LABELS: Record<string, string> = {
  Website: "Online order",
  Storefront: "Online order",
  WhatsApp: "WhatsApp order",
  Staff: "Order taken by your team",
};

export function channelLabel(channel: string): string {
  return CHANNEL_LABELS[channel] ?? "Completed order";
}

/** Fix cycle 1 P1-2: plain-words rate-change notice. The old
 *  acknowledgement named consentRatePercent/source; the rate now
 *  shown differs (including missing -> set), so the merchant is
 *  re-asked with both rates named. Null when no re-ask is due.
 *  Fix cycle 2: consent is also bound to the branch-rate set and
 *  the rate source, so a re-ask can fire with the shop rate
 *  unchanged (branch-only change) — that must never read "the
 *  rate was 3%, and the rate is now 3%". */
export function rateChangeNotice(d: CommissionDisclosure): string | null {
  if (!d.needsReacknowledgement) return null;
  const sameRate =
    (d.consentRatePercent ?? null) === (d.effectiveRatePercent ?? null);
  if (sameRate) {
    const still =
      d.effectiveRatePercent == null
        ? "your shop still has no rate set"
        : `your shop rate is still ${d.effectiveRatePercent}%`;
    // Name the branch leg only when branch rates are actually
    // shown; a removed branch rate or a wording-version change
    // reads as the generic terms change, never a false claim.
    const what =
      (d.consentRateSource ?? null) !== (d.effectiveRateSource ?? null)
        ? "Where your commission rate comes from has changed since you last confirmed"
        : d.branchRates && d.branchRates.length > 0
          ? "A branch special rate has changed since you last confirmed"
          : "Your commission terms have changed since you last confirmed";
    return `${what} — ${still}. Please confirm the new terms below — your earlier confirmation does not cover the change.`;
  }
  const was =
    d.consentRatePercent == null
      ? "no rate was set when you last confirmed"
      : `the rate was ${d.consentRatePercent}% when you last confirmed`;
  const now =
    d.effectiveRatePercent == null
      ? "no rate is set now"
      : `the rate is now ${d.effectiveRatePercent}%`;
  return `Your commission rate has changed: ${was}, and ${now}. Please confirm the new terms below — your earlier confirmation does not cover the new rate.`;
}

/** Branch special rates in plain words for disclosure surfaces. */
export function branchRatesLine(
  branchRates: CommissionBranchRate[] | null | undefined,
): string | null {
  if (!branchRates || branchRates.length === 0) return null;
  const parts = branchRates.map(
    (b) => `${b.branchName ?? "A branch"} pays ${b.ratePercent}%`,
  );
  return `Branch special rates: ${parts.join("; ")}. Orders at those branches pay that branch rate instead of the shop rate.`;
}
