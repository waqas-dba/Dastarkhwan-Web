import { apiRequest } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";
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
  [key: string]: unknown;
}
export interface CurrentSubscription {
  id: string;
  planId: string;
  planVersionId: string;
  planName: string;
  planVersion: number;
  status: string | number;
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
  /** Pending plan change (D-146C): status is "Pending" when recorded. */
  pendingPlanVersionId?: string | null;
  pendingPlanName?: string | null;
  pendingBillingCycle?: string | number | null;
  pendingChangeAtUtc?: string | null;
  pendingChangeRequestedAtUtc?: string | null;
  pendingPlanChangeStatus?: string | null;
  /** B3: this shop already used its one free trial in an earlier episode,
   *  so no trial starts on this one — copy must not promise one. */
  trialAlreadyUsed?: boolean;
  [key: string]: unknown;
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

const base = "/subscription";

export const subscriptionApi = {
  // GET /subscription/plans answers a PAGE ({items:[...]}), not a bare
  // array — reading it as PlanDto[] crashed /pricing with
  // "(plans.data ?? []).map is not a function" (live-found 2026-12-10).
  plans: (): Promise<PlanDto[]> =>
    apiRequest(`${base}/plans?page=1&pageSize=50`, { auth: "none" }).then(
      (raw) => toPage<PlanDto>(raw).items,
    ),
  current: () => apiRequest<CurrentSubscription>(`${base}/current`),
  invoices: (): Promise<Page<InvoiceDto>> => apiRequest(`${base}/invoices?page=1&pageSize=50`).then(toPage<InvoiceDto>),
  invoice: (id: string) => apiRequest<InvoiceDto>(`${base}/invoices/${id}`),
  payments: (): Promise<Page<ManualPayment>> => apiRequest(`${base}/payments?page=1&pageSize=50`).then(toPage<ManualPayment>),
  instructions: () => apiRequest<PaymentInstruction[]>(`${base}/payment-instructions`),
  alerts: (): Promise<Page<TenantAlert>> => apiRequest(`${base}/alerts?page=1&pageSize=50`).then(toPage<TenantAlert>),
  alertsUnread: async (): Promise<number> => {
    const raw = (await apiRequest<unknown>(`${base}/alerts/unread-count`)) as Record<string, unknown> | number;
    return typeof raw === "number" ? raw : Number(raw?.count ?? raw?.unreadCount ?? 0);
  },
  markAlertRead: (id: string) => apiRequest(`${base}/alerts/${id}/read`, { method: "POST", body: {} }),
  audit: (): Promise<Page<TenantAuditEntry>> =>
    apiRequest(`${base}/audit?page=1&pageSize=50`).then(toPage<TenantAuditEntry>),
  /** GET /subscription/history returns subscription EPISODES
   *  (SubscriptionSummaryDto), not audit rows (S-5). */
  history: (): Promise<Page<CurrentSubscription>> =>
    apiRequest(`${base}/history?page=1&pageSize=50`).then(toPage<CurrentSubscription>),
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
  }) => apiRequest(`${base}/payments`, { method: "POST", body }),
  /** TenantPlanRequest { planVersionId, billingCycle (0=Monthly, 1=Annual), startTrial } */
  choosePlan: (planVersionId: string, billingCycle: number, startTrial = true) =>
    apiRequest<CurrentSubscription>(`${base}/plans`, { method: "POST", body: { planVersionId, billingCycle, startTrial } }),
  /** POST /subscription/renewals takes NO body (S-3). It only issues (or
   *  returns the existing open) renewal invoice at the plan's current terms;
   *  nothing renews until that invoice is paid and verified. Also the path
   *  back for an Expired subscription (S-1). */
  renew: () => apiRequest<InvoiceDto>(`${base}/renewals`, { method: "POST" }),
  /** ChangePlanRequest — changes apply at the next renewal, never mid-period. */
  planChange: (planVersionId: string, billingCycle: number, reason: string | null) =>
    apiRequest(`${base}/plan-change`, {
      method: "POST",
      body: { planVersionId, billingCycle, atNextRenewal: true, reason },
    }),
  cancel: (reason: string | null) =>
    apiRequest(`${base}/cancellation`, { method: "POST", body: { atPeriodEnd: true, reason } }),
};
