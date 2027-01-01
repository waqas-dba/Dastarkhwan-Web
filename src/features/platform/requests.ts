import type { PaymentDto, TenantSubscriptionDto } from "./api";

/**
 * Platform Requests inbox + notifications (owner 2027-01-01).
 * Requests are derived from REAL queues only: pending manual
 * payments and plan changes (awaiting acceptance / scheduled).
 * Notifications are derived from the same real requests; read
 * state is server-persisted per platform user
 * (GET /platform/notifications/read-state, POST .../read,
 * POST .../read-all — see api.ts). The device-local copy below is
 * only an honest fallback cache for when that endpoint fails, and
 * the bell says so while it is in use.
 */

export type RequestKind = "payment" | "plan-accept" | "plan-scheduled";

export interface PlatformRequest {
  key: string;
  kind: RequestKind;
  tenantId: string | null;
  tenantName: string;
  /** Plain type words: "Payment", "Plan change", "Scheduled plan change". */
  typeLabel: string;
  amount: number | null;
  currency: string;
  submittedAtUtc: string | null;
  /** Needs a platform decision now (scheduled changes do not). */
  needsAction: boolean;
  payment?: PaymentDto;
  subscription?: TenantSubscriptionDto;
}

const isPlanChangePayment = (p: PaymentDto) =>
  (p.purpose ?? "").toLowerCase() === "planchange";

export function buildRequests(
  payments: readonly PaymentDto[],
  subscriptions: readonly TenantSubscriptionDto[],
): PlatformRequest[] {
  const out: PlatformRequest[] = payments.map((p) => ({
    key: `payment:${p.id}`,
    kind: "payment" as const,
    tenantId: p.tenantId ?? null,
    tenantName: p.tenantName ?? "Business",
    typeLabel: isPlanChangePayment(p) ? "Plan change payment" : "Payment",
    amount: p.amount,
    currency: p.currency,
    submittedAtUtc: p.submittedAtUtc,
    needsAction: true,
    payment: p,
  }));
  const seenTenants = new Set<string>();
  for (const s of subscriptions) {
    if (!s.pendingPlanChangeStatus || seenTenants.has(s.tenantId)) continue;
    seenTenants.add(s.tenantId);
    if (s.pendingChangeAwaitingAdminAcceptance === true) {
      out.push({
        key: `plan:${s.tenantId}`,
        kind: "plan-accept",
        tenantId: s.tenantId,
        tenantName: s.tenantName ?? "Business",
        typeLabel: "Plan change",
        amount: s.pendingChangeAmountDue ?? null,
        currency: s.currency,
        submittedAtUtc: s.pendingChangeRequestedAtUtc ?? null,
        needsAction: true,
        subscription: s,
      });
    } else if (
      (s.pendingChangeDirection ?? "").toLowerCase() === "downgrade" ||
      s.pendingChangeAtUtc
    ) {
      out.push({
        key: `plan:${s.tenantId}`,
        kind: "plan-scheduled",
        tenantId: s.tenantId,
        tenantName: s.tenantName ?? "Business",
        typeLabel: "Scheduled plan change",
        amount: s.pendingChangeNewPrice ?? s.pendingChangePrice ?? null,
        currency: s.currency,
        submittedAtUtc: s.pendingChangeRequestedAtUtc ?? s.pendingChangeAtUtc ?? null,
        needsAction: false,
        subscription: s,
      });
    }
  }
  // Waiting longest first; unknown times last.
  return out.sort((a, b) => {
    const ta = a.submittedAtUtc ? new Date(a.submittedAtUtc).getTime() : Number.POSITIVE_INFINITY;
    const tb = b.submittedAtUtc ? new Date(b.submittedAtUtc).getTime() : Number.POSITIVE_INFINITY;
    return ta - tb;
  });
}

export function isOverdueRequest(r: PlatformRequest, now = Date.now()): boolean {
  if (!r.needsAction || !r.submittedAtUtc) return false;
  const t = new Date(r.submittedAtUtc).getTime();
  return !Number.isNaN(t) && now - t > 24 * 60 * 60 * 1000;
}

export function waitingLabel(r: PlatformRequest, now = Date.now()): string {
  if (!r.submittedAtUtc) return "Waiting";
  const t = new Date(r.submittedAtUtc).getTime();
  if (Number.isNaN(t)) return "Waiting";
  const mins = Math.max(0, Math.floor((now - t) / 60000));
  if (mins < 60) return mins <= 1 ? "Waiting 1 min" : `Waiting ${mins} mins`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? "Waiting 1 hour" : `Waiting ${hours} hours`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "Waiting 1 day" : `Waiting ${days} days`;
}

export type RequestTab = "needs" | "plan" | "payments" | "all";

export function requestsForTab(
  requests: readonly PlatformRequest[],
  tab: RequestTab,
): PlatformRequest[] {
  switch (tab) {
    case "needs":
      return requests.filter((r) => r.needsAction);
    case "plan":
      return requests.filter(
        (r) => r.kind !== "payment" || isPlanChangePayment(r.payment as PaymentDto),
      );
    case "payments":
      return requests.filter(
        (r) => r.kind === "payment" && !isPlanChangePayment(r.payment as PaymentDto),
      );
    case "all":
      return [...requests];
  }
}

export function requestMatches(r: PlatformRequest, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const p = r.payment;
  const hay = [
    r.tenantName,
    r.typeLabel,
    p?.submissionReference ?? "",
    p?.reference ?? "",
    p?.senderName ?? "",
    p?.senderMobile ?? "",
    p?.invoiceNumber ?? "",
    r.subscription?.pendingPlanName ?? "",
    r.subscription?.planName ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

/* Notifications: derived from real requests (see header). Read
 * state syncs to the server; the localStorage copy is the
 * fallback cache, keyed by platform user id. */

export interface PlatformNotification {
  key: string;
  requestKey: string;
  title: string;
  body: string;
  atUtc: string | null;
  overdue: boolean;
}

export function buildNotifications(
  requests: readonly PlatformRequest[],
  formatAmount: (amount: number, currency: string) => string,
): PlatformNotification[] {
  return requests.map((r) => ({
    key: `notif:${r.key}`,
    requestKey: r.key,
    title:
      r.kind === "payment"
        ? isPlanChangePayment(r.payment as PaymentDto)
          ? "Plan change payment waiting"
          : "Payment waiting"
        : r.kind === "plan-accept"
          ? "Plan change waiting for acceptance"
          : "Plan change scheduled",
    body: `${r.tenantName}${r.amount != null ? ` · ${formatAmount(r.amount, r.currency)}` : ""} · ${waitingLabel(r)}`,
    atUtc: r.submittedAtUtc,
    overdue: isOverdueRequest(r),
  }));
}

const readKey = (userId: string) => `dk-platform-notifications-read:${userId}`;

export function loadReadNotifications(userId: string | null | undefined): Set<string> {
  if (!userId || typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(readKey(userId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveReadNotifications(userId: string | null | undefined, read: Set<string>): void {
  if (!userId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(readKey(userId), JSON.stringify([...read].slice(-500)));
  } catch {
    /* device-local preference only */
  }
}

export function isTodayUtc(iso: string | null, now = new Date()): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}
