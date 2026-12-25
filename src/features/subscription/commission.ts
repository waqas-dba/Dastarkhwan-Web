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
}

const base = "/subscription/commission";
export const COMMISSION_PAGE_SIZE = 20;

export const commissionApi = {
  summary: () => apiRequest<CommissionSummary>(`${base}/summary`),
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
    default:
      return "Commission bill";
  }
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
