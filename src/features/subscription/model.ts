/**
 * Pure contract helpers for Plan & bills.
 *
 * Backend truth (audit 05 §8): enums serialize numerically in declaration
 * order; GET /subscription/current 404s (subscription.not_found) when there
 * is no Pending/Trialing/Active/PastDue/Suspended subscription; Cash is
 * operator-only; a tenant payment may be part or extra (partial does
 * not activate, extra becomes credit for the next bill) with at most
 * one PendingReview payment per invoice.
 */
import { ApiProblem } from "@/lib/api/problem";
import { enumName } from "@/lib/utils";
import { formatDate } from "@/lib/format";
import { normalizeMobile } from "@/lib/phone";

export const SUB_STATUS = ["Pending", "Trialing", "Active", "PastDue", "Suspended", "Expired", "Cancelled"] as const;
export const INVOICE_STATUS = ["Draft", "Issued", "Paid", "Overdue", "Void"] as const;
export const PAYMENT_STATUS = ["PendingReview", "Approved", "Rejected", "Expired", "Withdrawn", "Voided"] as const;
/** PaymentMethod declaration order; tenants may submit only the first three. */
export const PAYMENT_METHODS = ["BankTransfer", "JazzCash", "Easypaisa", "Cash"] as const;
/** SubscriptionAlertKind declaration order. */
export const ALERT_KINDS = ["PaymentDue", "GraceEnding", "PaymentApproved", "PaymentRejected", "TrialEnding", "PlanActive", "SubscriptionExpired", "SubscriptionSuspended"] as const;
const ALERT_LABELS: Record<string, string> = { PaymentDue: "Payment due", GraceEnding: "Grace time ending", PaymentApproved: "Payment confirmed", PaymentRejected: "Payment not accepted", TrialEnding: "Free trial ending", PlanActive: "Plan is active", SubscriptionExpired: "Plan has ended", SubscriptionSuspended: "Plan paused" };
export function alertKindLabel(kind: string | number): string { const n = enumName(kind, ALERT_KINDS); return ALERT_LABELS[n] ?? n; }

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
  Withdrawn: "Withdrawn by you",
  Voided: "Cancelled by platform",
};
const METHOD_LABELS: Record<string, string> = {
  BankTransfer: "Bank transfer",
  JazzCash: "JazzCash",
  Easypaisa: "Easypaisa",
  Cash: "Cash (in person)",
  Credit: "Credit given by platform",
};

export function subscriptionStatusName(status: string | number): string {
  return enumName(status, SUB_STATUS);
}
/** The status to show and gate on: effectiveStatus when the backend
 *  sends it (it already accounts for period/grace ends the sweep has not
 *  stored yet), else the stored status. */
export function displaySubscriptionStatus(sub: {
  status: string | number;
  effectiveStatus?: string | number | null;
}): string | number {
  return sub.effectiveStatus ?? sub.status;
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
/** S-7: plan change is accepted only from these statuses (upgrade on
 *  verified payment, downgrade at renewal, cycle preserved). */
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

export type PlanChangeDirection = "upgrade" | "downgrade" | "same";

/** Billing cycle index (0=Monthly, 1=Yearly/Annual) from either the
 *  numeric enum or its name. A plan change never changes the cycle
 *  (the backend refuses it), so every price/direction comparison is
 *  inside the shop's own cycle. */
export function billingCycleIndex(cycle: string | number | null | undefined): number {
  if (typeof cycle === "string") {
    const name = cycle.trim().toLowerCase();
    return name === "1" || name === "annual" || name === "yearly" ? 1 : 0;
  }
  return cycle === 1 ? 1 : 0;
}

/** Direction by price inside the shop's preserved billing cycle
 *  (owner-approved 2027-01-01): upgrade pays only the difference
 *  for the days left, current plan keeps working normally until
 *  admin confirms, renewal date preserved; downgrade schedules at
 *  renewal, no refund. There is no cross-cycle comparison — the
 *  cycle cannot change here. Backend direction, when sent, wins. */
export function planChangeDirection(
  currentPrice: number | null | undefined,
  targetPrice: number | null | undefined,
  backendDirection?: string | null,
): PlanChangeDirection {
  const d = backendDirection?.trim().toLowerCase();
  if (d === "upgrade") return "upgrade";
  if (d === "downgrade") return "downgrade";
  if (currentPrice == null || targetPrice == null) return "same";
  if (targetPrice > currentPrice + 0.005) return "upgrade";
  if (targetPrice < currentPrice - 0.005) return "downgrade";
  return "same";
}


/* ------------------------------------------------------------------ */
/* Plan change 2027-01-01: upgrade = difference for the days left,    */
/* current plan keeps working; downgrade at renewal with impact.     */
/* Exact backend names (SubscriptionSummaryDto, BE 38b808b):         */
/* pendingChangeCurrentPrice/NewPrice/DaysLeft/DaysInPeriod/         */
/* AmountDue/AmountPaid/AmountOutstanding/                           */
/* AwaitingAdminAcceptance/Impact[{featureKey,label,currentUsage,    */
/* newLimit,unlimited,overLimit}]. Aliases are only a fallback; the  */
/* bill itself is the fallback truth for amount due / balance.       */
/* ------------------------------------------------------------------ */

export interface UpgradeCalc {
  currentPrice: number | null;
  newPrice: number | null;
  daysLeft: number | null;
  daysInPeriod: number | null;
  amountDue: number | null;
  amountPaid: number | null;
  /** pendingChangeAmountOutstanding — still owed before the new
   *  plan can start (UI name: balance). */
  balance: number | null;
  /** pendingChangeAwaitingAdminAcceptance: nothing outstanding
   *  (zero-due, or fully verified but not yet applied) — a platform
   *  admin accepting the change is what starts the new plan. */
  awaitingAdminAcceptance: boolean;
  renewalAtUtc: string | null;
  currency: string | null;
}

type Num = number | null | undefined;
const pickNum = (...vals: Num[]): number | null => {
  for (const v of vals) if (typeof v === "number" && Number.isFinite(v)) return v;
  return null;
};

/** Normalise a calculation object of uncertain field names. */
export function normalizePlanChangeCalc(
  raw: Record<string, unknown> | null | undefined,
): UpgradeCalc {
  const r = (raw ?? {}) as Record<string, Num | string | null | undefined>;
  const amountDue = pickNum(r.amountDue as Num, r.differenceAmount as Num, r.proratedAmount as Num);
  const amountPaid = pickNum(r.amountPaid as Num, r.paidAmount as Num);
  return {
    currentPrice: pickNum(r.currentPrice as Num, r.currentPlanPrice as Num),
    newPrice: pickNum(r.newPrice as Num, r.targetPrice as Num, r.newPlanPrice as Num),
    daysLeft: pickNum(r.daysLeft as Num, r.daysRemaining as Num, r.remainingDays as Num),
    daysInPeriod: pickNum(r.daysInPeriod as Num, r.totalDays as Num, r.periodDays as Num),
    amountDue,
    amountPaid,
    balance:
      pickNum(r.amountOutstanding as Num, r.balance as Num, r.balanceDue as Num) ??
      (amountDue != null && amountPaid != null ? Math.max(0, amountDue - amountPaid) : null),
    awaitingAdminAcceptance: (r as Record<string, unknown>).awaitingAdminAcceptance === true,
    renewalAtUtc:
      (typeof r.renewalDateUtc === "string" && r.renewalDateUtc) ||
      (typeof r.renewalAtUtc === "string" && r.renewalAtUtc) ||
      null,
    currency: typeof r.currency === "string" ? r.currency : null,
  };
}

/** Calculation from wherever the backend put it: nested object on
 *  the subscription or the plan-change bill, or flat pending fields.
 *  Missing pieces stay null — copy then uses the bill amount. */
export function pendingUpgradeCalc(
  sub: Record<string, unknown> | null | undefined,
  bill?: Record<string, unknown> | null,
): UpgradeCalc {
  const fromSub = normalizePlanChangeCalc(
    (sub?.pendingChangeCalculation ?? sub?.planChangeCalculation) as Record<string, unknown> | null,
  );
  const fromBill = normalizePlanChangeCalc(
    (bill?.planChangeCalculation ?? bill?.calculation) as Record<string, unknown> | null,
  );
  const flat = normalizePlanChangeCalc({
    currentPrice: sub?.pendingChangeCurrentPrice as Num,
    newPrice: (sub?.pendingChangeNewPrice ?? sub?.pendingChangePrice) as Num,
    daysLeft: sub?.pendingChangeDaysLeft as Num,
    daysInPeriod: sub?.pendingChangeDaysInPeriod as Num,
    amountDue: sub?.pendingChangeAmountDue as Num,
    amountPaid: sub?.pendingChangeAmountPaid as Num,
    // Exact BE name first; pendingChangeBalance is a legacy alias.
    amountOutstanding: (sub?.pendingChangeAmountOutstanding ??
      sub?.pendingChangeBalance) as Num,
    awaitingAdminAcceptance: sub?.pendingChangeAwaitingAdminAcceptance === true,
    renewalAtUtc: sub?.pendingChangeRenewalAtUtc as string | null,
    currency: (sub?.pendingChangeCurrency ?? sub?.currency) as string | null,
  });
  const merged = { ...flat } as UpgradeCalc;
  (Object.keys(merged) as (keyof UpgradeCalc)[]).forEach((k) => {
    if (merged[k] == null) (merged as unknown as Record<string, unknown>)[k] = fromSub[k] ?? fromBill[k];
  });
  merged.awaitingAdminAcceptance =
    flat.awaitingAdminAcceptance || fromSub.awaitingAdminAcceptance || fromBill.awaitingAdminAcceptance;
  if (merged.amountDue == null && bill && typeof bill.total === "number")
    merged.amountDue = bill.total;
  if (merged.balance == null && bill && typeof bill.outstanding === "number")
    merged.balance = bill.outstanding;
  if (merged.amountPaid == null && bill && typeof bill.paid === "number")
    merged.amountPaid = bill.paid;
  if (merged.currency == null && bill && typeof bill.currency === "string")
    merged.currency = bill.currency;
  return merged;
}

/** Difference for the days left, rounded to the nearest Rs. 10 and
 *  clamped to the full difference — the backend formula exactly
 *  (ProratedUpgradeAmount). Used for the confirm dialog before the
 *  backend bill exists; once the bill exists its amount wins. */
export function upgradeDifferenceAmount(
  currentPrice: number,
  newPrice: number,
  daysLeft: number,
  daysInPeriod: number,
): number {
  if (!(newPrice > currentPrice) || daysLeft <= 0 || daysInPeriod <= 0) return 0;
  const difference = newPrice - currentPrice;
  const raw = (difference * Math.min(daysLeft, daysInPeriod)) / daysInPeriod;
  return Math.min(difference, Math.max(0, Math.round(raw / 10) * 10));
}

/** Days left / days in period from period dates, counted the way
 *  the backend counts (ProratedUpgradeAmount): whole days remaining
 *  rounded UP — requesting on the last day leaves 1, on/after the
 *  renewal instant leaves 0; never floored. Period start is derived
 *  from the cycle length when only the end is known (monthly ≈ the
 *  calendar month ending at renewal); the summary DTO does not send
 *  the current period start, so this pre-request figure is the
 *  estimate and pendingChangeDaysLeft on the response is the truth. */
export function periodDays(
  periodEndsAtUtc: string | null | undefined,
  cycle: number,
  periodStartsAtUtc?: string | null,
  now = new Date(),
): { daysLeft: number; daysInPeriod: number } | null {
  if (!periodEndsAtUtc) return null;
  const end = new Date(periodEndsAtUtc).getTime();
  if (Number.isNaN(end)) return null;
  const daysLeft = Math.max(0, Math.ceil((end - now.getTime()) / 86_400_000));
  let daysInPeriod: number | null = null;
  if (periodStartsAtUtc) {
    const start = new Date(periodStartsAtUtc).getTime();
    if (!Number.isNaN(start) && end > start) {
      const span = Math.ceil((end - start) / 86_400_000);
      // Only trust a span that looks like one billing period.
      if (cycle === 1 ? span >= 300 && span <= 400 : span >= 27 && span <= 32)
        daysInPeriod = span;
    }
  }
  if (daysInPeriod == null) {
    if (cycle === 1) daysInPeriod = 365;
    else {
      const d = new Date(end);
      daysInPeriod = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0)).getUTCDate();
    }
  }
  return { daysLeft: Math.min(daysLeft, daysInPeriod), daysInPeriod };
}

/** Plain upgrade-confirm sentences. No "prorated" — the maths is
 *  said as "only the difference for the days left". */
export function upgradeConfirmCopy(args: {
  currentPlanName: string;
  newPlanName: string;
  currentPrice: number | null;
  newPrice: number | null;
  amountDue: number | null;
  daysLeft: number | null;
  renewalAtUtc: string | null;
  cycleWord: string;
  currency?: string | null;
}): string {
  const cur = args.currency;
  const renewal = args.renewalAtUtc ? formatDate(args.renewalAtUtc) : null;
  const nothingDue = args.amountDue != null && args.amountDue <= 0;
  const parts: string[] = [];
  parts.push(
    nothingDue
      ? "Nothing to pay for the days left — the difference for the days left comes to Rs. 0."
      : args.amountDue != null
        ? `You pay only the difference for the days left: ${money(args.amountDue, cur)}.`
        : "You pay only the difference for the days left — the exact amount will be on the bill below.",
  );
  if (args.newPrice != null && args.currentPrice != null) {
    parts.push(
      `${args.newPlanName} is ${money(args.newPrice, cur)} every ${args.cycleWord}. ${args.currentPlanName} is ${money(args.currentPrice, cur)}.` +
        (args.daysLeft != null && renewal
          ? ` ${args.daysLeft} ${args.daysLeft === 1 ? "day is" : "days are"} left until ${renewal}.`
          : ""),
    );
  }
  parts.push(
    nothingDue
      ? `Your shop keeps working on ${args.currentPlanName}. There is no payment to confirm — ${args.newPlanName} starts as soon as Dastarkhwan accepts your request.`
      : `Your shop keeps working on ${args.currentPlanName}. ${args.newPlanName} starts as soon as we confirm your payment.`,
  );
  if (renewal) {
    parts.push(
      `Renewal date stays ${renewal}.${args.newPrice != null ? ` On that day the bill is ${money(args.newPrice, cur)}.` : ""} If ${nothingDue ? "Dastarkhwan has not accepted this request" : "the difference is not paid and confirmed"} by then, this upgrade request ends and renewal stays on ${args.currentPlanName}.`,
    );
  }
  parts.push(
    nothingDue
      ? "You can cancel this change before Dastarkhwan accepts it."
      : "You can cancel this change before we confirm payment.",
  );
  return parts.join(" ");
}

export interface DowngradeImpactLine {
  text: string;
}

const IMPACT_KEYS: Record<string, { noun: string }> = {
  "store.max_branches": { noun: "branches" },
  "store.max_employees_per_branch": { noun: "employees per branch" },
  "delivery.max_zones_per_branch": { noun: "delivery areas per branch" },
};

/** The honest excess sentence (BE truth): over-limit resources are
 *  grandfathered — never deleted, never made inactive/stopped by
 *  the change; only ADDING more is refused until usage is within
 *  the new limit. The research draft's "extra branches stop taking
 *  orders / employees become inactive" is NOT implemented. */
const excessSentence = (when: string) =>
  `Nothing is deleted: what you already have stays, but you cannot add more until you are within the limit once the change starts${when}.`;

/** Downgrade impact lines from server impact rows when sent
 *  (PlanChangeImpactDto: featureKey/label/currentUsage/newLimit/
 *  unlimited/overLimit — currentUsage null = could not be checked,
 *  never a guessed zero; newLimit null + unlimited = no limit,
 *  newLimit null alone = target sets no value), else from comparing
 *  current vs target numeric limits, plus server plain-words
 *  warnings. Nothing is invented. */
export function downgradeImpactLines(args: {
  newPlanName: string;
  effectiveAtUtc: string | null;
  serverImpact?: (Record<string, unknown> | string)[] | null;
  warnings?: string[] | null;
  currentEntitlements?: { featureKey: string; numericValue?: number | null; unlimited?: boolean; booleanValue?: boolean | null }[] | null;
  targetEntitlements?: { featureKey: string; numericValue?: number | null; unlimited?: boolean; booleanValue?: boolean | null }[] | null;
}): string[] {
  const when = args.effectiveAtUtc ? ` on ${formatDate(args.effectiveAtUtc)}` : " at renewal";
  const lines: string[] = [];
  for (const item of args.serverImpact ?? []) {
    if (typeof item === "string") {
      if (item.trim()) lines.push(item.trim());
      continue;
    }
    if (typeof item.message === "string" && item.message.trim()) {
      lines.push(item.message.trim());
      continue;
    }
    const key = typeof item.featureKey === "string" ? item.featureKey : "";
    const known = IMPACT_KEYS[key];
    const rawLabel =
      (typeof item.label === "string" && item.label) ||
      (typeof item.featureName === "string" && item.featureName) ||
      "";
    // BE labels are capitalised ("Branches"); the known noun reads
    // naturally after a number, an unknown label is kept as sent.
    const noun = known?.noun || rawLabel || key;
    if (!noun) continue;
    const allowed = pickNum(item.newLimit as Num, item.allowed as Num, item.limit as Num);
    const usage = pickNum(item.currentUsage as Num, item.usage as Num, item.currentValue as Num);
    const unlimited = item.unlimited === true;
    const overLimit =
      item.overLimit === true || (usage != null && allowed != null && usage > allowed);
    const usageText =
      usage != null ? ` You have ${usage}.` : " We could not check how many you have now.";
    if (unlimited) {
      lines.push(`${args.newPlanName} allows unlimited ${noun}.${usageText}`);
    } else if (allowed != null) {
      lines.push(
        `${args.newPlanName} allows ${allowed} ${noun}.${usageText}` +
          (overLimit ? ` ${excessSentence(when)}` : " Nothing is deleted."),
      );
    } else {
      // Target sets no value for this limit (newLimit null, not
      // unlimited): never render it as "allows 0" or unlimited.
      lines.push(
        `${args.newPlanName} does not set a limit for ${noun}.${usageText} ${excessSentence(when)}`,
      );
    }
  }
  if (lines.length === 0) {
    const cur = new Map((args.currentEntitlements ?? []).map((e) => [e.featureKey, e]));
    for (const target of args.targetEntitlements ?? []) {
      const known = IMPACT_KEYS[target.featureKey];
      if (!known || target.unlimited || target.numericValue == null) continue;
      const current = cur.get(target.featureKey);
      const currentAllows = current?.unlimited ? Infinity : current?.numericValue;
      if (currentAllows == null || currentAllows <= target.numericValue) continue;
      lines.push(
        `${args.newPlanName} allows ${target.numericValue} ${known.noun}. If you have more than that, ${excessSentence(when).charAt(0).toLowerCase()}${excessSentence(when).slice(1)}`,
      );
    }
  }
  for (const w of args.warnings ?? []) if (w.trim() && !lines.includes(w.trim())) lines.push(w.trim());
  return lines;
}

/** A plan can be chosen when it has a published version and a price on
 *  EITHER cycle — an annual-only plan is not "no plans available" just
 *  because the monthly toggle is selected. */
export function anyPlanPurchasable(
  plans: { publishedVersionId?: string | null; monthlyPrice?: number | null; annualPrice?: number | null }[],
): boolean {
  return plans.some((p) => p.publishedVersionId && (p.monthlyPrice != null || p.annualPrice != null));
}

/** Renewal-bill path back exists only when the LATEST episode (history is
 *  newest first) is in a renewable state — an older renewable episode
 *  behind a newer cancelled one must not offer a bill the backend refuses. */
export function latestEpisodeCanRenew(history: { status: string | number }[]): boolean {
  const latest = history[0];
  if (!latest) return false;
  return ["Pending", "Trialing", "Active", "PastDue", "Expired"].includes(
    subscriptionStatusName(latest.status),
  );
}

/** Floored, non-negative whole days from now until a backend date.
 *  Null when the date is missing/invalid or already past — callers then
 *  show the date alone and let the backend status speak. This is THE
 *  day-count helper: the status panel and the alerts inbox both use it,
 *  so they can never disagree by a day (ceil vs floor). */
export function wholeDaysUntil(iso: string | null | undefined, now = new Date()): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t) || t <= now.getTime()) return null;
  return Math.floor((t - now.getTime()) / 86_400_000);
}

/** S-8: days left computed at render from the deadline, not the stale
 *  daysRemaining snapshot taken when the alert was created. Floored via
 *  wholeDaysUntil, exactly like the status panel. */
export function daysLeftText(deadlineIso: string | null | undefined, now = new Date()): string | null {
  if (!deadlineIso) return null;
  const deadline = new Date(deadlineIso).getTime();
  if (Number.isNaN(deadline)) return null;
  if (deadline <= now.getTime()) return "overdue";
  const days = wholeDaysUntil(deadlineIso, now) ?? 0;
  if (days > 1) return `${days} days left`;
  if (days === 1) return "1 day left";
  return "less than a day left";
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
  "subscription.plan_change_cancelled": "Plan change withdrawn",
  "subscription.cancellation_undone": "Cancellation undone — plan kept",
  "invoice.voided": "Bill voided",
  "invoice.reissued": "Bill sent again",
  "payment.sla_warning": "Payment checking is taking longer than usual",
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

/** Pay Bill (owner 2026-12-30): sender name + mobile are required,
 *  mirroring the backend validator (shared Pakistani mobile rule). */
export function senderNameError(name: string): string | null {
  if (!name.trim())
    return "Please write the sender name — the name on the bank account or wallet the money was sent from.";
  if (name.trim().length > 160) return "Sender name is too long (160 characters at most).";
  return null;
}
export function senderMobileError(mobile: string): string | null {
  if (!mobile.trim()) return "Please write the sender mobile number.";
  if (!normalizeMobile(mobile))
    return "Use a Pakistani mobile number, like 0300 1234567.";
  return null;
}

/** Stable PAY- submission reference: the backend derives it from
 *  the payment id; derive the same value here only as a fallback
 *  for payloads that predate the field. */
export function submissionReference(pay: {
  id: string;
  submissionReference?: string | null;
}): string {
  if (pay.submissionReference) return pay.submissionReference;
  const hex = (pay.id ?? "").replace(/-/g, "").slice(0, 12).toUpperCase();
  return `PAY-${hex}`;
}

/** What the configured account number IS, per method — plain words
 *  so a merchant never guesses IBAN vs wallet. */
export function accountNumberLabel(method: string): string {
  if (method === "BankTransfer") return "IBAN / account number";
  if (method === "JazzCash" || method === "Easypaisa") return "Wallet / mobile number";
  return "Account number";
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

/* ------------------------------------------------------------------ */
/* Status + next-action panel (Plan & bills Phase 2, spec §7.2/§7.3).  */
/* Every state below is derived ONLY from backend state (subscription  */
/* status, payment status, dates the backend sent). The clock is used  */
/* solely to phrase "how many days" — never to invent a status: a      */
/* Trialing row past its trial-end date still reads as a free trial    */
/* until the backend sweep moves it.                                   */
/* ------------------------------------------------------------------ */

export type StatusPanelKind =
  | "trial"
  | "active"
  | "past-due"
  | "pending"
  | "payment-pending"
  | "payment-rejected"
  | "payment-expired"
  | "no-subscription"
  | "ended"
  | "suspended"
  | "cancel-scheduled"
  | "pending-change"
  | "no-plans"
  | "error"
  | "no-view";

export type StatusPanelCtaAction =
  | "retry-setup"
  | "how-to-pay"
  | "see-payment"
  | "tell-again"
  | "view-plans"
  | "view-plan"
  | "retry"
  | "contact";

export interface StatusPanel {
  kind: StatusPanelKind;
  tone: "success" | "warning" | "danger" | "info";
  heading: string;
  body: string;
  /** Whole days until the relevant backend date, floored, never negative;
   *  null when there is no future date to count to. */
  daysLeft: number | null;
  /** Trial/active ending within a week — same backend state, plainer nudge. */
  expiringSoon: boolean;
  cta: { label: string; action: StatusPanelCtaAction } | null;
}

export interface StatusPanelSubscription {
  planName: string;
  status: string | number;
  effectiveStatus?: string | number | null;
  agreedPrice?: number;
  currency?: string;
  billingCycle?: string | number;
  currentPeriodEndsAtUtc?: string | null;
  trialEndsAtUtc?: string | null;
  graceEndsAtUtc?: string | null;
  cancelAtUtc?: string | null;
  pendingPlanName?: string | null;
  pendingChangeAtUtc?: string | null;
  pendingPlanChangeStatus?: string | null;
  pendingChangeDirection?: string | null;
  operationsRestricted?: boolean | null;
  trialAlreadyUsed?: boolean;
}

export interface StatusPanelPayment {
  status: string | number;
  submittedAtUtc: string;
  rejectionReason?: string | null;
  amount?: number;
  currency?: string;
  purpose?: string | null;
}

export interface StatusPanelInput {
  /** Current subscription, or null when GET /current answered 404. */
  sub: StatusPanelSubscription | null;
  /** Payments the page has loaded (any order; newest wins). */
  payments?: StatusPanelPayment[];
  /** A bill that can still be paid exists (Issued/Overdue, outstanding > 0). */
  hasPayableBill?: boolean;
  /** Amount of the bill waiting to be paid, for the Pending state. */
  payableAmount?: { amount: number; currency: string } | null;
  /** Latest past episode ended (Expired/Cancelled) — from /history. */
  endedEpisode?: boolean;
  /** Plans catalogue loaded and nothing can be chosen. null = not known yet. */
  noPlansAvailable?: boolean | null;
  /** Current-subscription load failed for a reason other than 404. */
  loadError?: boolean;
  canView: boolean;
  canManage: boolean;
  canSubmitPayment: boolean;
  /** Pending upgrade truth (2027-01-01): shop keeps working on the
   *  current plan; new plan starts only on confirmed full payment,
   *  or — when nothing is outstanding — on admin acceptance. */
  pendingUpgrade?: {
    awaitingVerification?: boolean;
    awaitingAdminAcceptance?: boolean;
    balance?: number | null;
    amountPaid?: number | null;
    currency?: string | null;
    rejectedReason?: string | null;
  } | null;
  /** Legacy names, kept so older callers/tests still compile. */
  upgradeRestricted?: boolean;
  upgradeAwaitingVerification?: boolean;
  /** A verified support phone/WhatsApp is configured (never invented). */
  supportAvailable?: boolean;
  now?: Date;
}

function daysPhrase(days: number | null): string {
  if (days == null) return "";
  if (days === 0) return " — less than a day left";
  if (days === 1) return " — 1 day left";
  return ` — ${days} days left`;
}

export function deriveStatusPanel(input: StatusPanelInput): StatusPanel {
  const now = input.now ?? new Date();
  const base = { daysLeft: null as number | null, expiringSoon: false, cta: null as StatusPanel["cta"] };
  // A read-only person (view but no manage/submit) still sees the full
  // status; only the action they cannot take is replaced with plain words.
  const restrictedNote = !input.canManage
    ? input.canSubmitPayment
      ? " Changing the plan is the shop owner's job — your job includes paying bills."
      : " Ask the shop owner if this needs changing — your job does not include managing the plan."
    : "";
  // Paying is its own permission: a manage-only person must not be sent to
  // a pay form they cannot submit (dead-end CTA), and the note must say
  // who can pay instead.
  const payNote = !input.canSubmitPayment
    ? input.canManage
      ? " Paying bills is not part of your job — please ask the person who pays the shop's bills."
      : " Ask the shop owner to pay — your job does not include paying bills."
    : "";
  const manageCta = (label: string, action: StatusPanelCtaAction): StatusPanel["cta"] =>
    input.canManage ? { label, action } : null;
  const payCta = (label: string, action: StatusPanelCtaAction): StatusPanel["cta"] =>
    input.canSubmitPayment ? { label, action } : null;

  if (input.loadError) {
    return {
      ...base,
      kind: "error",
      tone: "danger",
      heading: "We could not load your plan",
      body: "Something went wrong while loading. Your plan has not changed — please try again.",
      cta: { label: "Try again", action: "retry" },
    };
  }
  if (!input.canView) {
    return {
      ...base,
      kind: "no-view",
      tone: "info",
      heading: "Plan & bills is not part of your job",
      body: "Ask the shop owner about the plan and bills.",
    };
  }

  const sub = input.sub;
  if (!sub) {
    // No current subscription: the default plan is assigned by
    // Dastarkhwan, never selected by the merchant. Setup-pending gets
    // Retry setup; an ended episode can renew or retry setup — the
    // server answers plainly either way, nothing is invented here.
    if (input.endedEpisode) {
      return {
        ...base,
        kind: "ended",
        tone: "warning",
        heading: "Your plan has ended",
        body: `Your shop is paused for new orders — menu, opening and new orders need a plan. Orders already placed can still be finished and their cash collected. Renew below, or retry setup, to open again.${restrictedNote}`,
        cta: manageCta("Retry setup", "retry-setup"),
      };
    }
    return {
      ...base,
      kind: "no-subscription",
      tone: "warning",
      heading: "Your plan is being set up",
      body: `Dastarkhwan gives your shop its starting plan — you do not need to choose one. Menu, opening your shop and taking orders start when your plan is on. If this does not clear, retry setup or contact support.${restrictedNote}`,
      cta: manageCta("Retry setup", "retry-setup"),
    };
  }

  const status = subscriptionStatusName(displaySubscriptionStatus(sub));
  const plan = sub.planName;

  if (status === "Suspended") {
    return {
      ...base,
      kind: "suspended",
      tone: "danger",
      heading: `Your shop is paused — ${plan}`,
      body: "Your plan is paused by Dastarkhwan, so menu, opening and orders are paused too. Please contact us to restart it.",
      cta: input.supportAvailable ? { label: "Contact Dastarkhwan", action: "contact" } : null,
    };
  }

  // The newest payment decides the payment states: an older rejection that
  // was already re-told (now waiting) or confirmed must not alarm again.
  // Purpose separation: a commission payment never headlines the plan
  // status (it cannot start/continue the plan).
  const latestPayment = [...(input.payments ?? [])]
    .filter((pay) => !isCommissionPurpose(pay.purpose))
    .sort(
    (a, b) => new Date(b.submittedAtUtc).getTime() - new Date(a.submittedAtUtc).getTime(),
  )[0];
  const latestName = latestPayment ? enumName(latestPayment.status, PAYMENT_STATUS) : "";
  const pendingUpgrade =
    input.pendingUpgrade ??
    (input.upgradeRestricted
      ? { awaitingVerification: input.upgradeAwaitingVerification }
      : null);
  // A renewal/commission payment must not headline as the upgrade.
  const latestIsPlanChange =
    latestPayment?.purpose == null ||
    latestPayment.purpose.toLowerCase() === "planchange";
  if (latestName === "PendingReview") {
    if (pendingUpgrade && sub.pendingPlanChangeStatus && latestIsPlanChange) {
      return {
        ...base,
        kind: "pending-change",
        tone: "info",
        heading: `Upgrade to ${sub.pendingPlanName ?? "another plan"} — payment under review`,
        body: `Your shop is working normally on ${plan}. ${sub.pendingPlanName ?? "The new plan"} is not active yet. Telling us you paid is not the same as us checking it — we will confirm here, and the new plan starts as soon as we confirm the full difference.${input.canManage ? " You can cancel the upgrade below before we confirm." : ""}`,
        cta: { label: "See latest payment", action: "see-payment" },
      };
    }
    return {
      ...base,
      kind: "payment-pending",
      tone: "info",
      heading: "Waiting for confirmation",
      body: "We have received your payment details. Our team is checking your payment. You do not need to pay again. It is not confirmed yet — your plan starts or continues once we confirm.",
      cta: { label: "See latest payment", action: "see-payment" },
    };
  }
  const paymentStillMatters =
    input.hasPayableBill || status === "Pending" || status === "PastDue";
  if (latestName === "Rejected" && paymentStillMatters) {
    const reason = latestPayment?.rejectionReason?.trim();
    if (pendingUpgrade && sub.pendingPlanChangeStatus && latestIsPlanChange) {
      return {
        ...base,
        kind: "payment-rejected",
        tone: "danger",
        heading: `Upgrade to ${sub.pendingPlanName ?? "another plan"} — corrected details needed`,
        body: `Your shop is working normally on ${plan}. ${sub.pendingPlanName ?? "The new plan"} is not active yet. ${reason ? `Why: ${reason}. ` : ""}Please check the details and send corrected details.${payNote}${input.canManage ? " You can also cancel the upgrade below." : ""}`,
        cta: payCta("Send corrected details", "tell-again"),
      };
    }
    return {
      ...base,
      kind: "payment-rejected",
      tone: "danger",
      heading: "Your payment could not be confirmed",
      body: `${reason ? `Why: ${reason}. ` : ""}Please check the details and send corrected details.${payNote}`,
      cta: payCta("Send corrected details", "tell-again"),
    };
  }
  if (latestName === "Expired" && paymentStillMatters) {
    return {
      ...base,
      kind: "payment-expired",
      tone: "warning",
      heading: "That payment submission expired",
      body: `We did not finish checking it in time, so it no longer counts. If you paid, please tell us again.${payNote}`,
      cta: payCta("Send payment details again", "tell-again"),
    };
  }

  if (status === "PastDue") {
    const days = wholeDaysUntil(sub.graceEndsAtUtc, now);
    return {
      ...base,
      kind: "past-due",
      tone: "warning",
      heading: `Payment due — ${plan}`,
      body: sub.graceEndsAtUtc
        ? `Your payment is due. Pay by ${formatDate(sub.graceEndsAtUtc)}${daysPhrase(days)} using the details below and send us your transaction details, to keep your shop open. After that date your shop pauses until payment is confirmed.${payNote}`
        : `Your payment is due. Pay using the details below and send us your transaction details, to keep your shop open.${payNote}`,
      daysLeft: days,
      cta: payCta("See how to pay", "how-to-pay"),
    };
  }
  if (status === "Pending") {
    const due = input.payableAmount
      ? ` The bill is ${money(input.payableAmount.amount, input.payableAmount.currency)}.`
      : "";
    return {
      ...base,
      kind: "pending",
      tone: "warning",
      heading: `Your plan: ${plan} — payment pending`,
      body: `Your payment is due. Dastarkhwan set this plan up for your shop; being given it is not the same as paying for it.${due} Pay using the details below (bank transfer, JazzCash or Easypaisa) and send us your transaction details — your plan starts when we confirm your payment. Opening your shop and putting your menu live wait until then.${payNote}`,
      cta: payCta("See how to pay", "how-to-pay"),
    };
  }

  // Scheduled endings/changes outrank the plain trial/active summary, but
  // never a payment that is due (handled above).
  if (sub.cancelAtUtc && status !== "Cancelled") {
    const days = wholeDaysUntil(sub.cancelAtUtc, now);
    return {
      ...base,
      kind: "cancel-scheduled",
      tone: "warning",
      heading: `Your plan cancels on ${formatDate(sub.cancelAtUtc)}`,
      body: `${plan} stays on until then${daysPhrase(days)}. After that date your shop stops taking orders.${
        input.hasPayableBill ? ` A bill is still waiting to be paid — cancelling does not remove it.${payNote}` : ""
      }${input.canManage ? " Changed your mind? You can keep your plan below." : restrictedNote}`,
      daysLeft: days,
      cta:
        input.hasPayableBill && input.canSubmitPayment
          ? { label: "See how to pay", action: "how-to-pay" }
          : { label: "See your plan", action: "view-plan" },
    };
  }
  if (sub.pendingPlanChangeStatus) {
    const when = sub.pendingChangeAtUtc ?? sub.currentPeriodEndsAtUtc;
    const trialNote =
      status === "Trialing" && (sub.trialEndsAtUtc ?? sub.currentPeriodEndsAtUtc)
        ? ` Your free trial of ${plan} ends ${formatDate(sub.trialEndsAtUtc ?? sub.currentPeriodEndsAtUtc)}.`
        : "";
    if (pendingUpgrade?.awaitingAdminAcceptance) {
      // Nothing outstanding (zero-due or fully verified): no payment
      // to make or confirm — Dastarkhwan accepting starts the plan.
      return {
        ...base,
        kind: "pending-change",
        tone: "info",
        heading: `Upgrade to ${sub.pendingPlanName ?? "another plan"} — waiting for Dastarkhwan to accept`,
        body: `Your shop is working normally on ${plan}. ${sub.pendingPlanName ?? "The new plan"} is not active yet. Nothing is left to pay for this upgrade — it starts as soon as Dastarkhwan accepts your request.${when ? ` Renewal date stays ${formatDate(when)}; if it is not accepted by then, this upgrade request ends and renewal stays on ${plan}.` : ""}${input.canManage ? " You can cancel the upgrade below before it is accepted." : ""}`,
        daysLeft: wholeDaysUntil(when, now),
        cta: { label: "See your plan", action: "view-plan" },
      };
    }
    if (pendingUpgrade) {
      const balance = pendingUpgrade.balance;
      const paidPart =
        pendingUpgrade.amountPaid != null && pendingUpgrade.amountPaid > 0 && balance != null && balance > 0
          ? ` We confirmed ${money(pendingUpgrade.amountPaid, pendingUpgrade.currency)} so far — ${money(balance, pendingUpgrade.currency)} is still left to pay. The new plan starts when the full difference is paid and confirmed.`
          : balance != null && balance > 0
            ? ` ${money(balance, pendingUpgrade.currency)} is still left to pay.`
            : "";
      return {
        ...base,
        kind: "pending-change",
        tone: "info",
        heading: pendingUpgrade.awaitingVerification
          ? `Upgrade to ${sub.pendingPlanName ?? "another plan"} — payment under review`
          : `Upgrade to ${sub.pendingPlanName ?? "another plan"} — waiting for payment`,
        body: `Your shop is working normally on ${plan}. ${sub.pendingPlanName ?? "The new plan"} is not active yet.${pendingUpgrade.awaitingVerification ? " Telling us you paid is not the same as us checking it — we will confirm here." : ""}${paidPart}${when ? ` Renewal date stays ${formatDate(when)}; if the difference is not paid and confirmed by then, this upgrade request ends and renewal stays on ${plan}.` : ""}${input.canManage ? " You can cancel the upgrade below before we confirm." : ""}`,
        daysLeft: wholeDaysUntil(when, now),
        cta: payCta("See how to pay", "how-to-pay") ?? { label: "See your plan", action: "view-plan" },
      };
    }
    // Once the renewal/plan-change bill is issued and payable, "no charge
    // today" is false — the bill is ready and paying it is the next step.
    if (input.hasPayableBill) {
      return {
        ...base,
        kind: "pending-change",
        tone: "warning",
        heading: `Changing to ${sub.pendingPlanName ?? "another plan"}${when ? ` on ${formatDate(when)}` : " at renewal"}`,
        body: `${plan} stays your plan until then.${trialNote} The bill for the new plan is ready below — pay it and tell us, and the change goes ahead at renewal.${payNote}${input.canManage ? " Changed your mind? You can keep your current plan below." : ""}`,
        daysLeft: wholeDaysUntil(when, now),
        cta: payCta("See how to pay", "how-to-pay") ?? { label: "See your plan", action: "view-plan" },
      };
    }
    return {
      ...base,
      kind: "pending-change",
      tone: "info",
      heading: `Changing to ${sub.pendingPlanName ?? "another plan"}${when ? ` on ${formatDate(when)}` : " at renewal"}`,
      body: `${plan} keeps working normally until then.${trialNote} The new plan starts at renewal — no money is returned for time left on ${plan}, and there is no charge today.${input.canManage ? " Changed your mind? You can keep your current plan below." : restrictedNote}`,
      daysLeft: wholeDaysUntil(when, now),
      cta: { label: "See your plan", action: "view-plan" },
    };
  }

  if (status === "Trialing") {
    const end = sub.trialEndsAtUtc ?? sub.currentPeriodEndsAtUtc;
    const days = wholeDaysUntil(end, now);
    const expiringSoon = days != null && days <= 7;
    return {
      ...base,
      kind: "trial",
      tone: expiringSoon ? "warning" : "success",
      heading: `Free trial — ${plan}`,
      body: end
        ? `Your free trial ends ${formatDate(end)}${daysPhrase(days)}. ${sub.agreedPrice != null ? `After the trial, ${plan} is ${money(sub.agreedPrice, sub.currency)} ${sub.billingCycle === 1 || sub.billingCycle === "Annual" || sub.billingCycle === "Yearly" ? "per year" : "per month"}. ` : ""}Commission on completed orders may still apply during the trial. We never charge you automatically — payment is manual, and you send us the transaction details after paying. ${expiringSoon ? "To keep your shop open after that, pay the renewal bill." : "Your shop is open — enjoy it."}${input.hasPayableBill ? payNote : restrictedNote}`
        : `Your free trial is running and your shop is open. Commission on completed orders may still apply during the trial, and we never charge you automatically.${restrictedNote}`,
      daysLeft: days,
      expiringSoon,
      cta: input.hasPayableBill
        ? payCta("See how to pay", "how-to-pay")
        : manageCta("View plans", "view-plans"),
    };
  }
  if (status === "Active") {
    const days = wholeDaysUntil(sub.currentPeriodEndsAtUtc, now);
    if (sub.agreedPrice === 0 && !input.hasPayableBill) {
      return {
        ...base,
        kind: "active",
        tone: "success",
        heading: `Free plan — ${plan}`,
        body: `Free plan — no payment due.${sub.currentPeriodEndsAtUtc ? ` Your plan runs until ${formatDate(sub.currentPeriodEndsAtUtc)}${daysPhrase(days)}.` : " Your shop is open."} Commission on completed orders may still apply if Dastarkhwan has set a rate for your shop.${!input.canManage && !input.canSubmitPayment ? restrictedNote : ""}`,
        daysLeft: days,
        cta: { label: "See your plan", action: "view-plan" },
      };
    }
    const expiringSoon = days != null && days <= 7;
    return {
      ...base,
      kind: "active",
      tone: expiringSoon ? "warning" : "success",
      heading: `Your plan is active — ${plan}`,
      body: sub.currentPeriodEndsAtUtc
        ? `Paid until ${formatDate(sub.currentPeriodEndsAtUtc)}${daysPhrase(days)}.${expiringSoon ? " Get your renewal bill below so your shop stays open." : ""}${input.hasPayableBill ? payNote : !input.canManage && !input.canSubmitPayment ? restrictedNote : ""}`
        : `Your shop is open.${!input.canManage && !input.canSubmitPayment ? restrictedNote : ""}`,
      daysLeft: days,
      expiringSoon,
      cta: input.hasPayableBill
        ? payCta("See how to pay", "how-to-pay")
        : { label: "See your plan", action: "view-plan" },
    };
  }
  // Expired/Cancelled rows are not returned by /current (404 instead), but
  // if one ever arrives, say so plainly rather than guessing.
  return {
    ...base,
    kind: "ended",
    tone: "warning",
    heading: "Your plan has ended",
    body: `Renew below, or retry setup, to open your shop again.${restrictedNote}`,
    cta: manageCta("Retry setup", "retry-setup"),
  };
}

/* ------------------------------------------------------------------ */
/* Commission plain words (BILL-10, D-174). Kept in this existing     */
/* module on purpose: a new shared module would add its chunk name    */
/* to the entry dep map and break the entry bundle budget (14B        */
/* headroom). The public pricing page carries its own copy of          */
/* planCommissionLine in marketing/pricing.ts for the same reason;    */
/* a test pins the two wordings identical.                            */
/* ------------------------------------------------------------------ */

/** Rate percent with trailing zeros trimmed: 3 -> "3%", 2.5 -> "2.5%". */
export function formatRatePercent(rate: number): string {
  return `${Number(rate.toFixed(4)).toString()}%`;
}

/** Commission on a Rs 1,000 order, display-rounded to paisa. */
export function exampleCommission(rate: number): number {
  return Math.round(rate * 10 * 100) / 100;
}

/**
 * Plan commission line (D8). Null/absent = the plan sets no rate, so
 * NO line is shown (a standard or special rate may still govern a
 * specific shop — promising "no commission" would be false).
 * Explicit 0 is a real free rate and says so. A set rate never
 * promises it is the rate every shop pays.
 */
export function planCommissionLine(rate: number | null | undefined): string | null {
  if (rate == null || !Number.isFinite(rate) || rate < 0) return null;
  if (rate === 0)
    return "No commission on this plan, unless Dastarkhwan sets a special rate for your shop or a branch.";
  const example = exampleCommission(rate);
  const exampleText = `Rs ${example.toLocaleString("en-PK", {
    minimumFractionDigits: Number.isInteger(example) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
  return `Commission: ${formatRatePercent(rate)} of each completed order (${exampleText} on a Rs 1,000 order). Your shop's rate can differ if Dastarkhwan sets a special rate for your shop or a branch.`;
}

/**
 * Trial disclosure (CT-03, D-176): effective-rate aware and never
 * silent. A resolved rate above 0 names itself; explicit 0 says no
 * commission (with the special-rate caveat when only the plan leg
 * is known); a missing/unknown rate warns that commission may
 * still apply instead of implying the trial is commission-free —
 * the old plan-rate-only hole. Never promises "you do not pay it
 * now": a statement period can end mid-trial, so a bill can arrive
 * and fall due during a long trial (Collection Option A, normal
 * cycle). `source` is the effective-rate source when known
 * (Branch | Tenant | Plan | Platform | Missing); omit it when only
 * the plan rate is known (public pricing / plan cards).
 */
export function trialCommissionLine(
  rate: number | null | undefined,
  source?: string | null,
  branchRates?: Array<{ branchName?: string | null; ratePercent: number }> | null,
): string {
  const branchSuffix =
    branchRates && branchRates.length > 0
      ? ` Branch special rates: ${branchRates
          .map((b) => `${b.branchName ?? "A branch"} pays ${Number(b.ratePercent.toFixed(4)).toString()}%`)
          .join("; ")} — orders at those branches pay that branch rate instead.`
      : "";
  const effective = source != null && source !== "" && source !== "Missing";
  if (rate == null || !Number.isFinite(rate) || rate < 0) {
    return `Free trial means no plan price during the trial. Commission on completed orders may still apply during the trial at the rate Dastarkhwan sets for your shop, billed on the normal statement cycle — a bill can arrive during a long trial.${branchSuffix}`;
  }
  if (rate === 0) {
    // Fix cycle 2: shop-level 0% beside a positive branch special
    // rate must not claim no commission is counted and then list
    // branch rates that do count — scope the zero to the shop.
    const branchCounts =
      branchRates?.some((b) => b.ratePercent > 0) ?? false;
    if (effective && branchCounts)
      return `Free trial means no plan price during the trial, and your shop commission rate is 0%, so no commission is counted on completed orders during the trial — except at branches with their own special rate; orders at those branches are counted at that branch rate, unless Dastarkhwan changes your shop rate and tells you first.${branchSuffix}`;
    return effective
      ? `Free trial means no plan price during the trial, and your commission rate is 0%, so no commission is counted on completed orders during the trial unless Dastarkhwan changes your rate and tells you first.${branchSuffix}`
      : `Free trial means no plan price during the trial, and this plan sets no commission — unless Dastarkhwan sets a special rate for your shop or a branch, which would also count during the trial.${branchSuffix}`;
  }
  const example = exampleCommission(rate);
  const exampleText = `Rs ${example.toLocaleString("en-PK", {
    minimumFractionDigits: Number.isInteger(example) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
  const caveat = effective
    ? ""
    : " Your shop's rate can differ if Dastarkhwan sets a special rate for your shop or a branch.";
  return `Free trial means no plan price during the trial. Commission of ${formatRatePercent(rate)} is still counted on the full total of each completed order during the trial (${exampleText} on a Rs 1,000 order), billed on the normal statement cycle — a bill can arrive and fall due during a long trial, and paying it does not end or extend your trial.${caveat}${branchSuffix}`;
}

/** Where the tenant's rate comes from, in plain words. Never the
 *  other levels' values, never a reason. */
export function rateSourceLabel(source: string | null | undefined): string {
  switch (source) {
    case "Branch":
      return "Dastarkhwan set a special rate for this branch.";
    case "Tenant":
      return "Dastarkhwan set a special rate for your shop.";
    case "Plan":
      return "This is the rate from your plan.";
    case "Platform":
      return "This is the standard rate for all shops.";
    case "RecoveryOverride":
      return "Rate set by Dastarkhwan for this order.";
    default:
      return "";
  }
}

/** Plan-vs-commission label for bills and payments. Null when the
 *  backend sent no (or an unknown) purpose — show no label rather
 *  than guessing "plan" or printing a raw code. */
export function invoicePurposeLabel(purpose: string | null | undefined): string | null {
  switch (purpose) {
    case "Commission":
      return "Commission bill";
    case "Initial":
      return "Plan bill — first";
    case "Renewal":
      return "Plan bill — renewal";
    case "PlanChange":
      return "Plan bill — plan change";
    default:
      return null;
  }
}

export function isCommissionPurpose(purpose: string | null | undefined): boolean {
  return purpose === "Commission";
}

/* ------------------------------------------------------------------ */
/* Plan & billing one-page helpers (Phases 1-2, 2026-12-29).           */
/* ------------------------------------------------------------------ */

/** Tenant-submittable methods only. Cash is recorded by the platform
 *  team and is never rendered as a way for the merchant to pay here. */
export const TENANT_PAYMENT_METHODS = ["BankTransfer", "JazzCash", "Easypaisa"] as const;

/** Instructions the merchant may actually pay to: active, a tenant
 *  method, and BOTH a non-blank account title and account number —
 *  the backend refuses a submission for a method whose active
 *  instruction lacks either (payment_instructions_missing), so a
 *  row missing one must never enable the pay form here either. */
export function configuredPaymentInstructions<
  T extends {
    method: string;
    accountTitle?: string | null;
    accountNumber?: string | null;
    active: boolean;
  },
>(instructions: T[] | null | undefined): T[] {
  return (instructions ?? []).filter(
    (i) =>
      i.active &&
      (TENANT_PAYMENT_METHODS as readonly string[]).includes(i.method) &&
      (i.accountTitle ?? "").trim().length > 0 &&
      (i.accountNumber ?? "").trim().length > 0,
  );
}

/** Cash is set up as a way to pay (recorded by our team in person)
 *  even though it is never a tenant-submittable method: when it is
 *  the only configured way, the page says so instead of "do not
 *  pay yet". */
export function hasActiveCashInstruction(
  instructions: { method: string; active: boolean }[] | null | undefined,
): boolean {
  return (instructions ?? []).some((i) => i.active && i.method === "Cash");
}

/** Part / exact / extra truth, said before submitting (backend:
 *  partial is submittable and does not activate; extra is held as
 *  credit and taken off the next bill). Null when amount is not a
 *  positive number yet. */
export function paymentAmountConsequence(
  amount: number,
  outstanding: number,
  currency?: string | null,
  purpose?: string | null,
): string | null {
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(outstanding)) return null;
  const commission = isCommissionPurpose(purpose);
  const planChange = (purpose ?? "").toLowerCase() === "planchange";
  if (amount < outstanding - 0.005) {
    const left = outstanding - amount;
    return commission
      ? `This is part of the bill. If we confirm it, ${money(left, currency)} will still be owed on this commission bill.`
      : planChange
        ? `This is part of the difference. If we confirm it, ${money(left, currency)} will still be left to pay. Your current plan keeps working normally, and the new plan starts only when the full difference is paid and confirmed.`
        : `This is part of the bill. If we confirm it, ${money(left, currency)} will still be owed and your plan will not start or continue until the full bill is paid and confirmed.`;
  }
  if (amount > outstanding + 0.005) {
    const extra = amount - outstanding;
    return `This is ${money(extra, currency)} more than the bill. If we confirm it, the bill is paid in full and the extra ${money(extra, currency)} is kept as credit and taken off your next bill.`;
  }
  return planChange
    ? "This pays the full difference. The new plan starts only after we confirm the payment — sending the details is not confirmation. Your current plan keeps working until then."
    : `This pays the bill in full. Your ${commission ? "commission bill is settled" : "plan starts or continues"} only after we confirm the payment — sending the details is not confirmation.`;
}

/** Latest payment per purpose, so a commission payment never reads
 *  as the plan payment (and the other way round). */
export function latestPaymentsByPurpose<
  T extends { submittedAtUtc: string; purpose?: string | null },
>(payments: T[] | null | undefined): { plan: T | null; commission: T | null } {
  const sorted = [...(payments ?? [])].sort(
    (a, b) => new Date(b.submittedAtUtc).getTime() - new Date(a.submittedAtUtc).getTime(),
  );
  return {
    plan: sorted.find((pay) => !isCommissionPurpose(pay.purpose)) ?? null,
    commission: sorted.find((pay) => isCommissionPurpose(pay.purpose)) ?? null,
  };
}

/** Same-reference guard, method-aware like the backend unique rule
 *  (one method + reference pays once; the same reference on another
 *  method is a different payment): a reference already waiting for
 *  checking or confirmed must not be sent again (duplicate); one
 *  that was not accepted / withdrawn / expired only warns, so
 *  corrected details can still be sent. When several rows share the
 *  reference, the strongest state wins — a waiting/confirmed row
 *  blocks even beside an older rejected one. Comparison ignores
 *  case and outer spaces; method may arrive as name or number. */
export function duplicateReferenceState(
  reference: string,
  payments:
    | { reference: string; status: string | number; method?: string | number | null }[]
    | null
    | undefined,
  method?: string | number | null,
): { kind: "block" | "warn"; message: string } | null {
  const ref = reference.trim().toLowerCase();
  if (!ref) return null;
  const methodName = method == null ? null : enumName(method, PAYMENT_METHODS);
  const matches = (payments ?? []).filter(
    (pay) =>
      pay.reference.trim().toLowerCase() === ref &&
      (methodName == null ||
        pay.method == null ||
        enumName(pay.method, PAYMENT_METHODS) === methodName),
  );
  if (matches.length === 0) return null;
  const names = matches.map((pay) => enumName(pay.status, PAYMENT_STATUS));
  const name = names.includes("PendingReview")
    ? "PendingReview"
    : names.includes("Approved")
      ? "Approved"
      : names[0];
  if (name === "PendingReview")
    return {
      kind: "block",
      message:
        "You have already sent this transaction reference and it is waiting for checking. You do not need to send it again.",
    };
  if (name === "Approved")
    return {
      kind: "block",
      message:
        "This transaction reference was already confirmed for an earlier payment. Please check the reference on your receipt and write the new one.",
    };
  return {
    kind: "warn",
    message:
      "This reference was used on an earlier payment that was not confirmed. Send it again only if it is the reference for this payment.",
  };
}

/** The bill the pay form pre-selects: plan bill before commission,
 *  oldest due first, never one already waiting for checking.
 *  Null while payments have not loaded (selecting before knowing
 *  what is waiting could pick a bill that cannot be sent again)
 *  and when nothing payable is free to send. */
export function autoSelectPayableInvoice<
  T extends {
    id: string;
    status: string | number;
    outstanding: number;
    dueAtUtc: string;
    purpose?: string | null;
  },
>(
  invoices: T[] | null | undefined,
  payments: { invoiceId: string; status: string | number }[] | null | undefined,
): T | null {
  if (!invoices || !payments) return null;
  const pending = pendingReviewInvoiceIds(payments);
  const payable = invoices
    .filter((i) => isPayableInvoice(i) && !pending.has(i.id))
    .sort(
      (a, b) =>
        Number(isCommissionPurpose(a.purpose)) - Number(isCommissionPurpose(b.purpose)) ||
        new Date(a.dueAtUtc).getTime() - new Date(b.dueAtUtc).getTime(),
    );
  return payable[0] ?? null;
}

/** Plain status for the latest-payment card. Never "paid" for a
 *  payment that was only sent. */
export function latestPaymentStatusText(status: string | number): string {
  switch (enumName(status, PAYMENT_STATUS)) {
    case "PendingReview":
      return "Waiting for confirmation — we have received your payment details and our team is checking them. You do not need to pay again.";
    case "Approved":
      return "Confirmed — we received and confirmed this payment.";
    case "Rejected":
      return "Your payment could not be confirmed.";
    case "Expired":
      return "That payment submission expired before checking finished, so it no longer counts. If the bill is still unpaid, please send the details again.";
    case "Withdrawn":
      return "Withdrawn by you — this payment was not checked. If the bill is still unpaid, please send the details again.";
    case "Voided":
      return "Cancelled by Dastarkhwan — this payment does not count.";
    default:
      return paymentStatusLabel(status);
  }
}
