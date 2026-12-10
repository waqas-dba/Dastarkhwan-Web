/**
 * Pure contract helpers for Reports.
 *
 * Backend truth (audit 05 §11): report ranges are caller-supplied UTC
 * instants; the daily series buckets by UTC date (no Store timezone port
 * yet); BranchSalesDto carries branchId only (names are composed client-side
 * from Store's branch list); PaymentMethodTotalDto always returns both
 * methods zero-filled with collected/refunded/net.
 */

/** OrderSummaryReportDto — sales counted from COMPLETED orders only;
 *  outstanding includes unfinished orders; heldOnCancelledAmount is cash
 *  taken on later-cancelled/rejected orders not yet refunded. */
export interface SummaryDto {
  totalOrders: number;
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
  totalOrders: number;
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

/** R-1: join the branch name from Store's branch list; fall back to a short
 *  id (e.g. for a cashier who cannot read the branch list). */
export function branchNameFor(
  branchId: string,
  branches: { id: string; name: string }[] | undefined,
): string {
  return branches?.find((b) => b.id === branchId)?.name ?? `Branch ${branchId.slice(0, 8)}`;
}

/** Zero-fill the sparse daily series. Keys are UTC dates (the backend
 *  buckets by UTC day — R-3), covering every UTC date the range touches. */
export function zeroFillDaily(rows: DailyRow[], from: string, to: string): DailyRow[] {
  const byDate = new Map(rows.map((r) => [String(r.date).slice(0, 10), r]));
  const out: DailyRow[] = [];
  const start = new Date(`${from.slice(0, 10)}T00:00:00Z`);
  const end = new Date(new Date(to).getTime() - 1);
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
