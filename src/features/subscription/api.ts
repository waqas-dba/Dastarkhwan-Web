import { apiRequest } from "@/lib/api/client";
import { toPage } from "@/lib/utils";
import type { Entitlement } from "./entitlements";

export type { Entitlement };

export interface PlanDto {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  monthlyPrice?: number | null;
  annualPrice?: number | null;
  currency?: string | null;
  trialDays?: number | null;
  gracePeriodDays?: number | null;
  recommended?: boolean;
  /** The effective purchasable version; null when the plan has no published
   *  version and cannot be chosen (S-7). */
  publishedVersionId?: string | null;
  /** The plan's published-version entitlements — the public plans endpoint
   *  (GET /subscription/plans) includes them, so pricing can show exactly
   *  what each plan includes without hard-coding features. */
  entitlements?: Entitlement[];
  /** Standard plan commission rate (D8): null/absent = plan sets no
   *  rate (show no commission line); explicit 0 = free commission. */
  commissionRatePercent?: number | null;
  [key: string]: unknown;
}
/** Upgrade difference calculation (owner-approved 2027-01-01):
 *  amount due = (new price − current price) × days left ÷ days in
 *  period. Field names are read defensively — the backend DTO is
 *  landing in parallel, so aliases are accepted and every field is
 *  optional; display falls back to the plan-change bill itself. */
export interface PlanChangeCalculation {
  currentPrice?: number | null;
  currentPlanPrice?: number | null;
  newPrice?: number | null;
  targetPrice?: number | null;
  newPlanPrice?: number | null;
  daysLeft?: number | null;
  daysRemaining?: number | null;
  remainingDays?: number | null;
  daysInPeriod?: number | null;
  totalDays?: number | null;
  periodDays?: number | null;
  amountDue?: number | null;
  differenceAmount?: number | null;
  proratedAmount?: number | null;
  amountPaid?: number | null;
  paidAmount?: number | null;
  amountOutstanding?: number | null;
  awaitingAdminAcceptance?: boolean;
  balance?: number | null;
  balanceDue?: number | null;
  renewalDateUtc?: string | null;
  renewalAtUtc?: string | null;
  currency?: string | null;
  [key: string]: unknown;
}

/** One plan-change impact row (PlanChangeImpactDto, exact BE
 *  names): usage now vs what the target plan allows. currentUsage
 *  null = could not be checked; newLimit null + unlimited = no
 *  limit, newLimit null alone = target sets no value; overLimit =
 *  usage above a finite limit (excess stays, additions refused).
 *  Alias fields/strings are also accepted defensively. */
export interface PlanChangeImpactItem {
  featureKey?: string | null;
  label?: string | null;
  currentUsage?: number | null;
  newLimit?: number | null;
  unlimited?: boolean;
  overLimit?: boolean;
  featureName?: string | null;
  usage?: number | null;
  currentValue?: number | null;
  allowed?: number | null;
  limit?: number | null;
  excess?: number | null;
  message?: string | null;
  [key: string]: unknown;
}
export interface CurrentSubscription {
  id: string;
  planId: string;
  planVersionId: string;
  planName: string;
  planVersion: number;
  status: string | number;
  /** Backend-computed status for display: may differ from the stored
   *  status between period end and the lifecycle sweep (01 §3). Always
   *  show this when present. */
  effectiveStatus?: string | number | null;
  billingCycle: string | number;
  agreedPrice: number;
  currency: string;
  startsAtUtc: string;
  currentPeriodEndsAtUtc?: string | null;
  trialEndsAtUtc?: string | null;
  graceEndsAtUtc?: string | null;
  graceExtensionDays: number;
  cancelAtUtc?: string | null;
  entitlements?: Entitlement[];
  tenantName?: string | null;
  /** Pending plan change (D-146C): status is "Pending" when recorded.
   *  Match the pending target by pendingPlanId (plan names are not
   *  unique); pendingPlanVersionId is the fallback for older payloads. */
  pendingPlanId?: string | null;
  pendingPlanVersionId?: string | null;
  pendingPlanName?: string | null;
  /** Reason the tenant gave when cancelling (optional, max 500 chars),
   *  shown back to them while the cancellation stands. */
  cancellationReason?: string | null;
  pendingBillingCycle?: string | number | null;
  pendingChangeAtUtc?: string | null;
  pendingChangeRequestedAtUtc?: string | null;
  pendingPlanChangeStatus?: string | null;
  /** B3: this shop already used its one free trial in an earlier episode,
   *  so no trial starts on this one — copy must not promise one. */
  trialAlreadyUsed?: boolean;
  /** J-08: plain-words entitlement-loss warnings, populated only on
   *  the plan-change scheduling response that caused the loss. */
  planChangeWarnings?: string[] | null;
  /** Upgrade/downgrade truth. Defensive optional shapes: direction/
   *  price/calculation may arrive under these names; absent =
   *  unknown, FE falls back to price comparison + the plan-change
   *  bill. A pending upgrade never restricts the current plan
   *  (2027-01-01) — operationsRestricted is legacy and ignored. */
  pendingChangeDirection?: string | null;
  pendingChangePrice?: number | null;
  pendingChangeCurrency?: string | null;
  operationsRestricted?: boolean | null;
  restrictionReason?: string | null;
  pendingChangeCalculation?: PlanChangeCalculation | null;
  planChangeCalculation?: PlanChangeCalculation | null;
  /** Exact SubscriptionSummaryDto calculation facts (BE 38b808b). */
  pendingChangeCurrentPrice?: number | null;
  pendingChangeNewPrice?: number | null;
  pendingChangeDaysLeft?: number | null;
  pendingChangeDaysInPeriod?: number | null;
  pendingChangeAmountDue?: number | null;
  pendingChangeAmountPaid?: number | null;
  pendingChangeAmountOutstanding?: number | null;
  /** True when nothing is outstanding on the upgrade (zero-due or
   *  fully verified unapplied): admin acceptance starts the plan. */
  pendingChangeAwaitingAdminAcceptance?: boolean;
  pendingChangeImpact?: (PlanChangeImpactItem | string)[] | null;
  /** Legacy aliases, fallback only. */
  pendingChangeBalance?: number | null;
  pendingChangeRenewalAtUtc?: string | null;
  downgradeImpact?: (PlanChangeImpactItem | string)[] | null;
  planChangeImpact?: (PlanChangeImpactItem | string)[] | null;
  [key: string]: unknown;
}

/** J-09: the shop's own active private agreement (GET
 *  /subscription/agreement, subscription.view; null when none).
 *  Enums numeric: billingCycle 0=Monthly 1=Annual; renewalBehaviour
 *  0=KeepAgreedPrice 1=FollowCatalogue; status 0=Active. */
export interface SubscriptionAgreementDto {
  id: string;
  agreedPrice: number;
  currency: string;
  billingCycle: number | string;
  terms: string;
  validFromUtc: string;
  validUntilUtc?: string | null;
  renewalBehaviour: number | string;
  status: number | string;
  createdAtUtc: string;
}
export interface InvoiceDto {
  id: string;
  number: string;
  issuedAtUtc: string;
  dueAtUtc: string;
  periodStartUtc: string;
  periodEndUtc: string;
  currency: string;
  subtotal: number;
  total: number;
  paid: number;
  outstanding: number;
  status: string | number;
  lines: { description: string; quantity: number; unitPrice: number; amount: number }[];
  /** Initial | Renewal | PlanChange | Commission. Absent on older
   *  payloads — then no purpose label is shown, never a guess. */
  purpose?: string | null;
  /** Plan-change difference calculation, when the bill carries it. */
  planChangeCalculation?: PlanChangeCalculation | null;
  calculation?: PlanChangeCalculation | null;
  [key: string]: unknown;
}
export interface ManualPayment {
  id: string;
  invoiceId: string;
  amount: number;
  currency: string;
  method: string | number;
  reference: string;
  paidAtUtc: string;
  status: string | number;
  submittedAtUtc: string;
  remarks?: string | null;
  /** PaymentSource: TenantSubmitted | PlatformRecorded (cash our team
   *  recorded) | Gateway — numeric on the wire. */
  source?: string | number | null;
  /** Tenant-visible reason when Rejected (S-6) — shown so they can fix and resubmit. */
  rejectionReason?: string | null;
  proofUrl?: string | null;
  /** Purpose of the bill this payment settles (Commission = a
   *  commission bill payment). Absent on older payloads. */
  purpose?: string | null;
  invoiceNumber?: string | null;
  /** Pay Bill: who sent the money (null on legacy/cash rows). */
  senderName?: string | null;
  senderMobile?: string | null;
  /** Stable PAY- submission reference from the backend. */
  submissionReference?: string | null;
  verifiedAtUtc?: string | null;
}
export interface PaymentInstruction {
  id: string;
  method: string;
  accountTitle: string;
  accountNumber: string;
  instructions?: string | null;
  active: boolean;
}
export interface TenantAlert {
  id: string;
  kind: string | number;
  planName: string;
  invoiceNumber?: string | null;
  amountDue: number;
  currency: string;
  periodStartUtc: string;
  periodEndUtc: string;
  graceEndsAtUtc?: string | null;
  daysRemaining?: number | null;
  createdAtUtc: string;
  isRead: boolean;
}

/** GET /subscription/audit — TenantSubscriptionAuditDto in the backend
 *  contracts: { id, operation, entityType, entityId, reason, occurredAtUtc }. */
export interface TenantAuditEntry {
  id: string;
  operation: string;
  entityType: string;
  entityId: string;
  reason?: string | null;
  occurredAtUtc: string;
}

/** Default-plan assignment truth (owner 2026-12-28): the platform
 *  selects the plan new shops start on; the merchant never selects
 *  one. Assignment is NOT payment — a paid default starts Pending
 *  until the manual payment is verified. setup_pending means no
 *  plan could be assigned yet (never a silent/invented plan). */
export interface AssignmentResult {
  assignmentState: "assigned" | "setup_pending" | "existing" | string;
  subscriptionStatus?: string | number | null;
  amountDue?: number | null;
  currency?: string | null;
  periodEndsAtUtc?: string | null;
  message?: string | null;
  planName?: string | null;
  subscriptionStarted?: boolean;
}

/** Kitchen board verdict (kitchen.display), readable without
 *  subscription.view so kitchen-only staff get the same contextual
 *  visibility as the owner. paused/legacy_included keep the board
 *  visible (J-06 state 5 / grandfathered); only not_included hides. */
export type KitchenBoardState = "included" | "not_included" | "paused" | "legacy_included";
export interface KitchenBoardAccess {
  state: KitchenBoardState | string;
}

const base = "/subscription";

/** Fetch page size when walking a list endpoint; also the Plan & bills
 *  "Show more" step the page slices by client-side (spec §7.4). */
export const SUBSCRIPTION_PAGE_SIZE = 20;

/** Every page of a list endpoint, like plans() below. Derivations on
 *  Plan & bills (payable bill, pending payment, panel state, unread
 *  alerts, trial-already-used, ended episode) must see ALL rows — reading
 *  only page 1 silently hid anything past the first 20. Lists here are a
 *  shop's own bills/payments/alerts/history: small, one request in
 *  practice, and "Show more" stays a client-side slice. */
const allPages = async <T,>(path: string): Promise<T[]> => {
  const first = toPage<T>(
    await apiRequest(`${base}/${path}?page=1&pageSize=${SUBSCRIPTION_PAGE_SIZE}`),
  );
  const items = [...first.items];
  let page = 1;
  while (items.length < first.totalCount) {
    page += 1;
    const next = toPage<T>(
      await apiRequest(`${base}/${path}?page=${page}&pageSize=${SUBSCRIPTION_PAGE_SIZE}`),
    );
    if (next.items.length === 0) break;
    items.push(...next.items);
  }
  return items;
};

/** Billing details (Plan & bills Details tab, owner 2027-01-02):
 *  name/contact used on bills, customers never see these. LegalName
 *  null = same as shop name (do not type it again). Optional fields
 *  empty = fine, no error. */
export interface BillingDetails {
  legalName: string | null;
  shopName: string;
  billingEmail: string | null;
  billingMobile: string | null;
  address: string | null;
  taxNumber: string | null;
}

export const subscriptionApi = {
  billingDetails: () => apiRequest<BillingDetails>(`${base}/billing-details`),
  updateBillingDetails: (body: Omit<BillingDetails, "shopName">) =>
    apiRequest<BillingDetails>(`${base}/billing-details`, { method: "PUT", body }),
  // GET /subscription/plans answers a PAGE ({items:[...]}), not a bare
  // array — reading it as PlanDto[] crashed /pricing with
  // "(plans.data ?? []).map is not a function" (live-found 2026-12-10).
  // Every page is fetched so a catalogue larger than one page is never
  // silently truncated (the endpoint is rate-limited, but a plan catalogue
  // is a handful of rows — one request in practice).
  plans: async (): Promise<PlanDto[]> => {
    const first = toPage<PlanDto>(
      await apiRequest(`${base}/plans?page=1&pageSize=50`, { auth: "none" }),
    );
    const items = [...first.items];
    let page = 1;
    while (items.length < first.totalCount) {
      page += 1;
      const next = toPage<PlanDto>(
        await apiRequest(`${base}/plans?page=${page}&pageSize=50`, { auth: "none" }),
      );
      if (next.items.length === 0) break;
      items.push(...next.items);
    }
    return items;
  },
  current: () => apiRequest<CurrentSubscription>(`${base}/current`),
  /** J-09: own active agreement or null — the route carries no
   *  tenant id, so it can only ever answer for the caller's shop. */
  agreement: async (): Promise<SubscriptionAgreementDto | null> =>
    (await apiRequest<SubscriptionAgreementDto | null>(`${base}/agreement`, {
      allowNull: true,
    })) ?? null,
  /** G-08 non-billing operations check for staff without
   *  subscription.view (manager): tolerant of boolean or object shapes
   *  ({entitled|operationsEntitled|isEntitled, reason?}). A 404 (endpoint
   *  not landed) resolves null = unknown, never a false lockout. */
  operationsEntitled: async (): Promise<{ entitled: boolean; reason: string | null } | null> => {
    try {
      const raw = await apiRequest<unknown>(`${base}/operations-entitled`);
      if (typeof raw === "boolean") return { entitled: raw, reason: null };
      const o = (raw ?? {}) as Record<string, unknown>;
      const entitled = o.entitled ?? o.operationsEntitled ?? o.isEntitled;
      if (typeof entitled !== "boolean") return null;
      return { entitled, reason: typeof o.reason === "string" ? o.reason : null };
    } catch {
      return null;
    }
  },
  invoices: (): Promise<InvoiceDto[]> => allPages<InvoiceDto>("invoices"),
  payments: (): Promise<ManualPayment[]> => allPages<ManualPayment>("payments"),
  instructions: () => apiRequest<PaymentInstruction[]>(`${base}/payment-instructions`),
  alerts: (): Promise<TenantAlert[]> => allPages<TenantAlert>("alerts"),
  alertsUnread: async (): Promise<number> => {
    const raw = (await apiRequest<unknown>(`${base}/alerts/unread-count`)) as Record<string, unknown> | number;
    return typeof raw === "number" ? raw : Number(raw?.count ?? raw?.unreadCount ?? 0);
  },
  markAlertRead: (id: string) => apiRequest(`${base}/alerts/${id}/read`, { method: "POST", body: {} }),
  /** POST /subscription/alerts/read-all (subscription.view): one call
   *  marks every unread billing message read, returns how many this call
   *  newly marked (bare int). Idempotent — a repeat returns 0. */
  markAllAlertsRead: () => apiRequest<number>(`${base}/alerts/read-all`, { method: "POST" }),
  audit: (): Promise<TenantAuditEntry[]> => allPages<TenantAuditEntry>("audit"),
  /** GET /subscription/history returns subscription EPISODES
   *  (SubscriptionSummaryDto), not audit rows (S-5). */
  history: (): Promise<CurrentSubscription[]> => allPages<CurrentSubscription>("history"),
  submitPayment: (body: {
    invoiceId: string;
    method: string;
    reference: string;
    paidAtUtc: string;
    amount: number;
    remarks: string | null;
    idempotencyKey: string;
    /** URL of the uploaded payment proof (POST /media/upload, purpose
     *  payment-proof) when the tenant attached one. */
    proofUrl?: string | null;
    /** Required: who sent the money (name + Pakistani mobile). */
    senderName: string;
    senderMobile: string;
  }) => apiRequest<ManualPayment>(`${base}/payments`, { method: "POST", body }),
  /** POST /subscription/payments/{id}/withdraw
   *  (subscription.payments.submit) — withdraws your own payment that
   *  is still waiting for checking. Idempotent; already reviewed
   *  answers 409 subscription.payment_reviewed. */
  withdrawPayment: (paymentId: string) =>
    apiRequest<ManualPayment>(`${base}/payments/${paymentId}/withdraw`, { method: "POST" }),
  /** POST /subscription/default-assignment/retry — heal a shop whose
   *  default-plan assignment is still setup_pending. Idempotent: an
   *  existing subscription always wins. Initial self-selection
   *  (POST /subscription/plans) is retired and has no client here. */
  retryDefaultAssignment: () =>
    apiRequest<AssignmentResult>(`${base}/default-assignment/retry`, { method: "POST", body: {} }),
  /** GET /subscription/kitchen-board-access — verdict only, no
   *  billing facts; safe for staff without subscription.view. */
  kitchenBoardAccess: () =>
    apiRequest<KitchenBoardAccess>(`${base}/kitchen-board-access`),
  /** CT-03 (D-176): record commission disclosure consent. The
   *  server derives rate/source/text; client sends only the kind.
   *  Idempotent per kind+version+rate+episode. */
  commissionDisclosure: () =>
    apiRequest<{
      effectiveRatePercent?: number | null;
      effectiveRateSource: string;
      branchRates?: Array<{
        branchId: string;
        branchName?: string | null;
        ratePercent: number;
      }> | null;
      consentRecorded: boolean;
      needsReacknowledgement?: boolean;
    }>(`${base}/commission/disclosure`),
  recordCommissionDisclosure: (kind: string) =>
    apiRequest(`${base}/commission/disclosure`, { method: "POST", body: { kind } }),
  /** CT-07 (D-176): minimal summary read for Commission tab
   *  visibility while dark (full figures live in the lazy tab).
   *  Same endpoint/DTO as the full summary; the Dashboard strip
   *  additionally reads the accrued/outstanding/period fields the
   *  server already sends — no second endpoint, no client summing. */
  commissionSummaryLite: () =>
    apiRequest<{
      enablementMode: string;
      hasCommissionHistory?: boolean;
      openExceptionCount?: number;
      consentRecorded?: boolean;
      consentNeedsReacknowledgement?: boolean;
      isTrialing?: boolean;
      currency?: string;
      effectiveRatePercent?: number | null;
      effectiveRateSource?: string | null;
      commissionCreditBalance?: number;
      overpaymentCreditBalance?: number;
      accruedUnbilled?: number;
      outstandingCommission?: number;
      nextStatementAtUtc?: string | null;
      paused?: boolean;
      currentPeriod?: {
        periodStartUtc: string;
        periodEndUtc: string;
        eligibleOrderTotal: number;
        orderCount: number;
        accruedCommission: number;
      } | null;
    }>(`${base}/commission/summary`),
  /** POST /subscription/renewals takes NO body (S-3). It only issues (or
   *  returns the existing open) renewal invoice at the plan's current terms;
   *  nothing renews until that invoice is paid and verified. Also the path
   *  back for an Expired subscription (S-1). */
  renew: () => apiRequest<InvoiceDto>(`${base}/renewals`, { method: "POST" }),
  /** ChangePlanRequest — changes apply at the next renewal, never mid-period. */
  planChange: (planVersionId: string, billingCycle: number, reason: string | null) =>
    apiRequest<CurrentSubscription>(`${base}/plan-change`, {
      method: "POST",
      body: { planVersionId, billingCycle, atNextRenewal: true, reason },
    }),
  /** DELETE /subscription/plan-change (subscription.manage) — withdraws a
   *  pending plan change before it applies. 200 summary; 409
   *  subscription.no_pending_change when there is nothing to withdraw;
   *  404 subscription.not_found when there is no current subscription. */
  withdrawPlanChange: () =>
    apiRequest<CurrentSubscription>(`${base}/plan-change`, { method: "DELETE" }),
  cancel: (reason: string | null) =>
    apiRequest(`${base}/cancellation`, { method: "POST", body: { atPeriodEnd: true, reason } }),
  /** POST /subscription/cancellation/undo (subscription.manage, no body) —
   *  undoes a scheduled cancellation while the plan is still running.
   *  200 summary; 409 subscription.no_scheduled_cancellation otherwise. */
  undoCancellation: () =>
    apiRequest<CurrentSubscription>(`${base}/cancellation/undo`, { method: "POST" }),
};
