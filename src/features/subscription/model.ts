/**
 * Pure contract helpers for Plan & bills.
 *
 * Backend truth (audit 05 §8): enums serialize numerically in declaration
 * order; GET /subscription/current 404s (subscription.not_found) when there
 * is no Pending/Trialing/Active/PastDue/Suspended subscription; Cash is
 * operator-only; a tenant payment must equal the invoice's exact
 * outstanding with at most one PendingReview payment per invoice.
 */
import { ApiProblem } from "@/lib/api/problem";
import { enumName } from "@/lib/utils";

export const SUB_STATUS = ["Pending", "Trialing", "Active", "PastDue", "Suspended", "Expired", "Cancelled"] as const;
export const INVOICE_STATUS = ["Draft", "Issued", "Paid", "Overdue", "Void"] as const;
export const PAYMENT_STATUS = ["PendingReview", "Approved", "Rejected", "Expired"] as const;
/** PaymentMethod declaration order; tenants may submit only the first three. */
export const PAYMENT_METHODS = ["BankTransfer", "JazzCash", "Easypaisa", "Cash"] as const;
/** SubscriptionAlertKind declaration order. */
export const ALERT_KINDS = ["PaymentDue", "GraceEnding"] as const;

const SUB_STATUS_LABELS: Record<string, string> = {
  Pending: "Waiting to start",
  Trialing: "Free trial",
  Active: "Active",
  PastDue: "Payment due",
  Suspended: "Paused",
  Expired: "Ended",
  Cancelled: "Cancelled",
};
const INVOICE_STATUS_LABELS: Record<string, string> = {
  Draft: "Draft",
  Issued: "To pay",
  Paid: "Paid",
  Overdue: "Overdue",
  Void: "Voided",
};
const PAYMENT_STATUS_LABELS: Record<string, string> = {
  PendingReview: "Waiting for checking",
  Approved: "Confirmed",
  Rejected: "Not accepted",
  Expired: "Expired",
};
const METHOD_LABELS: Record<string, string> = {
  BankTransfer: "Bank transfer",
  JazzCash: "JazzCash",
  Easypaisa: "Easypaisa",
  Cash: "Cash (in person)",
};

export function subscriptionStatusName(status: string | number): string {
  return enumName(status, SUB_STATUS);
}
export function subscriptionStatusLabel(status: string | number): string {
  const name = subscriptionStatusName(status);
  return SUB_STATUS_LABELS[name] ?? name;
}
export function invoiceStatusLabel(status: string | number): string {
  const name = enumName(status, INVOICE_STATUS);
  return INVOICE_STATUS_LABELS[name] ?? name;
}
export function paymentStatusLabel(status: string | number): string {
  const name = enumName(status, PAYMENT_STATUS);
  return PAYMENT_STATUS_LABELS[name] ?? name;
}
export function isPendingReview(status: string | number): boolean {
  return enumName(status, PAYMENT_STATUS) === "PendingReview";
}
export function isRejected(status: string | number): boolean {
  return enumName(status, PAYMENT_STATUS) === "Rejected";
}
/** Method arrives as the canonical enum name on DTOs; tolerate the number too. */
export function paymentMethodLabel(method: string | number): string {
  const name = enumName(method, PAYMENT_METHODS);
  return METHOD_LABELS[name] ?? name;
}
export function isGraceEndingAlert(kind: string | number): boolean {
  return enumName(kind, ALERT_KINDS) === "GraceEnding";
}

/** Money in the amount's own currency (S-9) — never silently PKR. */
export function money(amount: number | null | undefined, currency?: string | null): string {
  const n = amount ?? 0;
  const code = currency && /^[A-Za-z]{3}$/.test(currency) ? currency.toUpperCase() : "PKR";
  try {
    return new Intl.NumberFormat("en-PK", {
      style: "currency",
      currency: code,
      maximumFractionDigits: Number.isInteger(n) ? 0 : 2,
    }).format(n);
  } catch {
    return `${code} ${n}`;
  }
}

/** S-1: no current subscription (never subscribed / Expired / Cancelled)
 *  is a 404 from GET /subscription/current — a plan-picker state, not an
 *  error dead end. */
export function isNoCurrentSubscription(err: unknown): boolean {
  return err instanceof ApiProblem && err.isNotFound;
}

/** S-3: renewal bill can be requested only from these statuses. */
export function canRequestRenewalBill(status: string | number): boolean {
  return ["Pending", "Trialing", "Active", "PastDue"].includes(subscriptionStatusName(status));
}
/** S-7: plan change is accepted only from these statuses, at next renewal. */
export function canChangePlan(status: string | number): boolean {
  return ["Active", "Trialing", "PastDue"].includes(subscriptionStatusName(status));
}

/** S-6: invoices that already have a payment waiting for checking — the
 *  backend refuses a second pending payment per invoice. */
export function pendingReviewInvoiceIds(
  payments: { invoiceId: string; status: string | number }[],
): Set<string> {
  return new Set(payments.filter((p) => isPendingReview(p.status)).map((p) => p.invoiceId));
}

/** Price for the selected billing cycle (0=Monthly, 1=Yearly) — S-7. */
export function planPriceForCycle(
  plan: { monthlyPrice?: number | null; annualPrice?: number | null },
  cycle: number,
): number | null {
  const v = cycle === 1 ? plan.annualPrice : plan.monthlyPrice;
  return v ?? null;
}

/** S-8: days left computed at render from the deadline, not the stale
 *  daysRemaining snapshot taken when the alert was created. */
export function daysLeftText(deadlineIso: string | null | undefined, now = new Date()): string | null {
  if (!deadlineIso) return null;
  const deadline = new Date(deadlineIso).getTime();
  if (Number.isNaN(deadline)) return null;
  const days = Math.ceil((deadline - now.getTime()) / 86_400_000);
  if (days > 1) return `${days} days left`;
  if (days === 1) return "1 day left";
  if (days === 0) return "due today";
  return "overdue";
}

/** Local yyyy-mm-dd for the "when did you pay" date input (S-9). */
export function todayInputValue(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Date-input value → paidAtUtc. Today keeps the real time; an earlier day
 *  is sent at local noon so timezone conversion cannot shift the date. */
export function paidAtUtcFromInput(value: string, now = new Date()): string {
  if (!value || value === todayInputValue(now)) return now.toISOString();
  return new Date(`${value}T12:00:00`).toISOString();
}

/** Plain words for subscription audit operations (Lane D): the backend
 *  records codes like "subscription.plan_change_requested"; tenants read
 *  what happened, not the code. Unknown codes are prettified, never hidden. */
const AUDIT_OPERATION_LABELS: Record<string, string> = {
  "subscription.assigned": "Plan assigned by our team",
  "subscription.requested": "Plan chosen",
  "subscription.plan_change_requested": "Plan change asked for",
  "subscription.plan_changed": "Plan changed",
  "subscription.cancellation_requested": "Cancellation asked for",
  "subscription.cancelled": "Plan cancelled",
  "subscription.suspended": "Plan paused by our team",
  "subscription.reactivated": "Plan restarted by our team",
  "subscription.trial_extended": "Free trial extended",
  "subscription.grace_extended": "Extra time to pay granted",
  "subscription.overrides_updated": "Plan features adjusted for your shop",
  "subscription.renewal_requested": "Renewal bill asked for",
  "subscription.renewal_invoice_issued": "Renewal bill sent",
  "subscription.renewal_blocked": "Renewal could not be billed",
  "subscription.expired": "Plan ended",
  "subscription.payment_activated": "Payment confirmed — plan active",
  "invoice.settled": "Bill paid in full",
  "payment.submitted": "Payment told to us",
  "payment.approved": "Payment confirmed",
  "payment.rejected": "Payment not accepted",
  "payment.recorded": "Cash payment recorded by our team",
  "payment.expired": "Payment checking expired",
};

export function auditOperationLabel(operation: string): string {
  const known = AUDIT_OPERATION_LABELS[operation];
  if (known) return known;
  const words = operation.replace(/[._-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : operation;
}

/** Only Issued/Overdue bills can be paid. A Voided bill keeps a positive
 *  outstanding on paper (Total − Paid) but the backend refuses payment on
 *  it (invoice_settled), so it must never be offered in the pay form or
 *  labelled "still to pay". */
export function isPayableInvoice(invoice: { status: string | number; outstanding: number }): boolean {
  const name = enumName(invoice.status, INVOICE_STATUS);
  return (name === "Issued" || name === "Overdue") && Number(invoice.outstanding) > 0;
}

/** Tenant payment references may not start with CASH- (reserved for
 *  operator-recorded cash, D-029) — checked before submit, plain words. */
export function paymentReferenceError(reference: string): string | null {
  const ref = reference.trim();
  if (!ref) return "Please write the transaction reference your bank or app gave you.";
  if (/^cash-/i.test(ref))
    return "That reference starts with CASH-, which is only for cash our team records. Please write the reference from your own transfer.";
  return null;
}

/** "When did you pay" must be a real day inside the backend window
 *  (last year, not future) — an empty/cleared date must not silently
 *  become today. */
export function paidDateError(value: string, now = new Date()): string | null {
  if (!value) return "Please choose the day you paid.";
  const today = todayInputValue(now);
  const earliest = todayInputValue(new Date(now.getTime() - 364 * 86_400_000));
  if (value > today) return "The payment day cannot be in the future.";
  if (value < earliest) return "The payment day must be within the last year.";
  return null;
}

/** The method actually submitted: the chosen one when it is offered,
 *  otherwise the first offered method (instructions may list only one
 *  wallet — the select must never show one method and send another). */
export function effectivePaymentMethod(chosen: string, offered: string[]): string {
  return offered.includes(chosen) ? chosen : (offered[0] ?? chosen);
}

/** PaymentSource declaration order: who entered the payment. Cash recorded
 *  by our team must not read as "you told us". */
export const PAYMENT_SOURCES = ["TenantSubmitted", "PlatformRecorded", "Gateway"] as const;
export function isPlatformRecorded(source: string | number | null | undefined): boolean {
  return source != null && enumName(source, PAYMENT_SOURCES) === "PlatformRecorded";
}

/** An alert is a snapshot from when it was raised; if its bill has since
 *  been paid, the inbox must say so instead of still demanding payment. */
export function alertBillPaid(
  alert: { invoiceNumber?: string | null },
  invoices: { number: string; outstanding: number; status: string | number }[],
): boolean {
  if (!alert.invoiceNumber) return false;
  const bill = invoices.find((i) => i.number === alert.invoiceNumber);
  return !!bill && (Number(bill.outstanding) <= 0 || enumName(bill.status, INVOICE_STATUS) === "Paid");
}
