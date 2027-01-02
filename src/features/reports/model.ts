/**
 * Pure contract helpers for Reports.
 *
 * Backend truth (D-146C): report ranges are caller-supplied UTC instants;
 * the daily series buckets by shop-local (Asia/Karachi) date;
 * BranchSalesDto carries branchName from the server; PaymentMethodTotalDto
 * always returns both methods zero-filled with collected/refunded/net.
 */

/** OrderSummaryReportDto — sales counted from COMPLETED orders only;
 *  outstanding includes unfinished orders; heldOnCancelledAmount is cash
 *  taken on later-cancelled/rejected orders not yet refunded. */
export interface SummaryDto {
  totalOrders: number;
  /** Enum-keyed counts from the server (keys may be names or numbers). */
  countByStatus?: Record<string, number>;
  countByChannel?: Record<string, number>;
  countByType?: Record<string, number>;
  outstandingDueAmount?: number;
  outstandingUnfinishedAmount?: number;
  salesTotal: number;
  collectedAmount: number;
  outstandingAmount: number;
  currency: string;
  heldOnCancelledAmount: number;
  refundedAmount: number;
  subtotalTotal: number;
  discountAmountTotal: number;
  taxAmountTotal: number;
  deliveryChargeTotal: number;
  serviceChargeAmountTotal: number;
}
export interface DailyRow {
  date: string;
  totalOrders: number;
  completedOrders: number;
  salesTotal: number;
  collectedAmount: number;
  outstandingAmount: number;
  currency: string;
}
export interface BranchRow {
  branchId: string;
  branchName?: string | null;
  totalOrders: number;
  countByStatus?: Record<string, number>;
  salesTotal: number;
  collectedAmount: number;
  outstandingAmount: number;
  currency: string;
}
export interface PaymentMethodRow {
  /** OrderPaymentMethod: 0=Cash, 1=BankTransferManual. */
  method: number | string;
  collectedAmount: number;
  refundedAmount: number;
  netAmount: number;
  currency: string;
  heldOnCancelledAmount?: number;
}
export interface TopProductRow {
  menuItemId: string;
  productName: string;
  variantName?: string | null;
  quantitySold: number;
  revenue: number;
  orderCount: number;
}
export interface StaffRow {
  userId: string;
  /** B7: composed server-side; null only when the user no longer resolves. */
  displayName?: string | null;
  ordersCreated: number;
  ordersCompleted: number;
  paymentsRecorded: number;
  paymentsCollectedAmount: number;
  refundsRecordedAmount: number;
  deliveriesAssigned: number;
  sessionsServed: number;
}

/** Pakistan is UTC+5 year-round (no daylight saving). */
const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

/** Shop-local (Asia/Karachi) day boundaries as UTC instants (R-3). The old
 *  UTC-midnight ranges made "Today" start at 05:00 PKT. */
export function pktRange(preset: string, now = new Date()): { from: string; to: string } {
  const pktNow = new Date(now.getTime() + PKT_OFFSET_MS);
  const y = pktNow.getUTCFullYear();
  const m = pktNow.getUTCMonth();
  const d = pktNow.getUTCDate();
  const days = preset === "today" ? 1 : preset === "week" ? 7 : 30;
  const from = new Date(Date.UTC(y, m, d - (days - 1)) - PKT_OFFSET_MS).toISOString();
  const to = new Date(Date.UTC(y, m, d + 1) - PKT_OFFSET_MS).toISOString();
  return { from, to };
}

/** Custom Pakistan-time date range (yyyy-mm-dd, inclusive both ends).
 *  Returns null when invalid or longer than the backend's 366-day cap. */
export function pktCustomRange(fromDate: string, toDate: string): { from: string; to: string } | null {
  const parse = (v: string): number | null => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!match) return null;
    const t = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return Number.isNaN(t) ? null : t;
  };
  const fromDay = parse(fromDate);
  const toDay = parse(toDate);
  if (fromDay === null || toDay === null || toDay < fromDay) return null;
  if ((toDay - fromDay) / DAY_MS + 1 > 366) return null;
  return {
    from: new Date(fromDay - PKT_OFFSET_MS).toISOString(),
    to: new Date(toDay + DAY_MS - PKT_OFFSET_MS).toISOString(),
  };
}

/** Today's date in Pakistan as yyyy-mm-dd (for date-input defaults). */
export function pktToday(now = new Date()): string {
  return new Date(now.getTime() + PKT_OFFSET_MS).toISOString().slice(0, 10);
}
export function pktDaysAgo(days: number, now = new Date()): string {
  return new Date(now.getTime() + PKT_OFFSET_MS - days * DAY_MS).toISOString().slice(0, 10);
}

/** R-2: 0=Cash, 1=BankTransferManual — never show the raw number. */
export function paymentMethodLabel(method: number | string): string {
  if (method === 0 || method === "0" || method === "Cash") return "Cash";
  if (method === 1 || method === "1" || method === "BankTransferManual" || method === "BankTransfer")
    return "Bank transfer";
  return String(method);
}

/** D-146C: the server sends branchName; the branch-list join and short-id
 *  fallback remain only for payloads without it. */
export function branchNameFor(
  branchId: string,
  branches: { id: string; name: string }[] | undefined,
  branchName?: string | null,
): string {
  return branchName ?? branches?.find((b) => b.id === branchId)?.name ?? `Branch ${branchId.slice(0, 8)}`;
}

/** Zero-fill the sparse daily series. Keys are Pakistan dates (the backend
 *  buckets by Asia/Karachi day — D-146C); from/to are the UTC instants of
 *  the Pakistan day boundaries, converted back to Pakistan dates here. */
export function zeroFillDaily(rows: DailyRow[], from: string, to: string): DailyRow[] {
  const byDate = new Map(rows.map((r) => [String(r.date).slice(0, 10), r]));
  const out: DailyRow[] = [];
  const pktDate = (iso: string, minusMs = 0) =>
    new Date(new Date(iso).getTime() - minusMs + PKT_OFFSET_MS).toISOString().slice(0, 10);
  const start = new Date(`${pktDate(from)}T00:00:00Z`);
  const end = new Date(`${pktDate(to, 1)}T00:00:00Z`);
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const key = d.toISOString().slice(0, 10);
    out.push(
      byDate.get(key) ?? {
        date: key,
        totalOrders: 0,
        completedOrders: 0,
        salesTotal: 0,
        collectedAmount: 0,
        outstandingAmount: 0,
        currency: "PKR",
      },
    );
  }
  return out;
}

/** MVP-14 plain labels for the summary count maps. Server dictionary
 *  keys arrive as enum names (or numbers on older payloads). */
const STATUS_LABELS: Record<string, string> = {
  PendingConfirmation: "Waiting to accept", "0": "Waiting to accept",
  Confirmed: "Accepted", "1": "Accepted",
  Preparing: "Cooking", "2": "Cooking",
  Ready: "Ready", "3": "Ready",
  Completed: "Finished", "4": "Finished",
  Rejected: "Refused", "5": "Refused",
  Cancelled: "Cancelled", "6": "Cancelled",
};
const TYPE_LABELS: Record<string, string> = {
  Takeaway: "Takeaway", "0": "Takeaway",
  WalkIn: "Walk-in", "1": "Walk-in",
  Delivery: "Delivery", "2": "Delivery",
  DineIn: "Dine-in (table)", "3": "Dine-in (table)",
};
const CHANNEL_LABELS: Record<string, string> = {
  Website: "Shop website", "0": "Shop website",
  Staff: "Entered by staff", "1": "Entered by staff",
  WhatsApp: "WhatsApp (entered by staff)", "2": "WhatsApp (entered by staff)",
};

export function countRows(
  counts: Record<string, number> | undefined,
  kind: "status" | "type" | "channel",
): { label: string; count: number }[] {
  if (!counts) return [];
  const labels = kind === "status" ? STATUS_LABELS : kind === "type" ? TYPE_LABELS : CHANNEL_LABELS;
  const order = Object.values(labels).filter((v, i, a) => a.indexOf(v) === i);
  return Object.entries(counts)
    .map(([key, count]) => ({ label: labels[key] ?? key, count: Number(count) || 0 }))
    .filter((r) => r.count > 0)
    .sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
}

/** Previous equal-length range immediately before [from,to) — the
 *  prototype "+12% vs previous 7 days" compares two server summaries,
 *  never a client sum of a bounded page. */
export function previousRange(from: string, to: string): { from: string; to: string } {
  const span = new Date(to).getTime() - new Date(from).getTime();
  return {
    from: new Date(new Date(from).getTime() - span).toISOString(),
    to: from,
  };
}

export function periodLabel(preset: string, customFrom: string, customTo: string): string {
  if (preset === "today") return "today";
  if (preset === "week") return "last 7 days";
  if (preset === "month") return "last 30 days";
  return `${customFrom} to ${customTo}`;
}

export function vsLabel(preset: string, current: number, previous: number): string | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return null;
  const pct = Math.round(((current - previous) / previous) * 100);
  const against =
    preset === "today" ? "yesterday"
    : preset === "week" ? "previous 7 days"
    : preset === "month" ? "previous 30 days"
    : "the period before";
  return `${pct >= 0 ? "+" : "−"}${Math.abs(pct)}% vs ${against}`;
}

/** "today / yesterday / 5 days ago / 3 months ago" for a last-order
 *  instant, in Pakistan days. */
export function lastOrderLabel(iso: string, now = new Date()): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t) || t <= 0) return "—";
  const pktDay = (ms: number) => Math.floor((ms + PKT_OFFSET_MS) / DAY_MS);
  const days = pktDay(now.getTime()) - pktDay(t);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  const months = Math.round(days / 30);
  return months === 1 ? "1 month ago" : `${months} months ago`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0]![0]! + (parts[1]?.[0] ?? "")).toUpperCase();
}
