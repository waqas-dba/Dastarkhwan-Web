/**
 * Cash on delivery (D-149): order payment is COD only, and only on
 * delivery orders. The Payments module owns the COD row:
 *   GET  /payments/cod?branchId=&status=        (orders.view)
 *   GET  /payments/cod/orders/{orderId}         (orders.view)
 *   POST /payments/cod/orders/{orderId}/collect (payments.confirm, fresh)
 *        { amount, idempotencyKey, expectedConcurrencyStamp?, reference? }
 * Statuses: Pending=0, Collected=1, Failed=2, Cancelled=3 (numeric on
 * the wire; names tolerated). Neither the delivery board DTO nor the
 * order DTO carries COD fields, so screens read the COD row from
 * Payments and merge it here. When that read has not landed (or fails),
 * due/collected fall back to the order totals the API already sends
 * (total includes the delivery fee) — display only; collecting always
 * re-reads the COD row and sends its exact expected amount.
 */
export type CodStatusName = "Pending" | "Collected" | "Failed" | "Cancelled";

export interface CodPaymentDto {
  id: string;
  orderId: string;
  branchId: string;
  status: CodStatusName | string | number;
  expectedAmount: number;
  collectedAmount?: number | null;
  currency: string;
  collectedByUserId?: string | null;
  collectedAtUtc?: string | null;
  failureReason?: string | null;
  createdAtUtc: string;
  updatedAtUtc?: string | null;
  concurrencyStamp: string;
  isSynthetic?: boolean;
}

export interface CodState {
  /** Cash still to collect from the customer (includes delivery fee). */
  due: number;
  /** Cash already collected. */
  collected: number;
  status: "due" | "collected" | "failed" | "cancelled" | "none";
  collectedByName: string | null;
  collectedByUserId: string | null;
  collectedAtUtc: string | null;
  failureReason: string | null;
}

const STATUS_NAMES: CodStatusName[] = ["Pending", "Collected", "Failed", "Cancelled"];

export function codStatusName(status: unknown): CodStatusName | null {
  if (typeof status === "number") return STATUS_NAMES[status] ?? null;
  if (typeof status === "string") {
    const found = STATUS_NAMES.find((n) => n.toLowerCase() === status.trim().toLowerCase());
    if (found) return found;
    const asNum = Number(status);
    if (Number.isInteger(asNum)) return STATUS_NAMES[asNum] ?? null;
  }
  return null;
}

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {});
const num = (...vals: unknown[]): number | null => {
  for (const v of vals) if (typeof v === "number" && Number.isFinite(v)) return v;
  return null;
};
const str = (...vals: unknown[]): string | null => {
  for (const v of vals) if (typeof v === "string" && v.trim()) return v;
  return null;
};

/**
 * Merge an order/board row (totals, payments[]) with its COD row from
 * Payments (null/undefined when not read yet). The COD row wins for
 * due/collected/status; who-collected names only exist on the order's
 * payment entries, so those still come from there.
 */
export function codState(raw: unknown, codRow?: CodPaymentDto | null): CodState {
  const o = rec(raw);
  const total = num(o.total) ?? 0;
  const paid = num(o.amountPaid) ?? 0;
  const refunded = num(o.amountRefunded) ?? 0;
  const payments = Array.isArray(o.payments) ? (o.payments as Rec[]) : [];
  const lastCash = [...payments].reverse().find((p) => Number(p.method ?? 0) === 0) ?? payments[payments.length - 1];

  if (codRow) {
    const name = codStatusName(codRow.status);
    const expected = num(codRow.expectedAmount) ?? Math.max(0, total - paid + refunded);
    const collected = Math.max(0, num(codRow.collectedAmount) ?? (name === "Collected" ? expected : 0));
    const due = name === "Collected" || name === "Cancelled" ? 0 : Math.max(0, expected - collected);
    return {
      due,
      collected,
      status:
        name === "Collected" ? "collected"
        : name === "Cancelled" ? "cancelled"
        : name === "Failed" ? "failed"
        : due > 0 ? "due"
        : "none",
      collectedByName: str(lastCash?.collectedByName, lastCash?.recordedByName),
      collectedByUserId: str(codRow.collectedByUserId, lastCash?.collectedByUserId, lastCash?.recordedByUserId),
      collectedAtUtc: str(codRow.collectedAtUtc, collected > 0 ? lastCash?.createdAtUtc : null),
      failureReason: str(codRow.failureReason),
    };
  }

  const collected = Math.max(0, paid - refunded);
  const due = Math.max(0, total - paid + refunded);
  return {
    due,
    collected,
    status: due <= 0 && collected > 0 ? "collected" : due > 0 ? "due" : "none",
    collectedByName: str(lastCash?.collectedByName, lastCash?.recordedByName),
    collectedByUserId: str(lastCash?.collectedByUserId, lastCash?.recordedByUserId),
    collectedAtUtc: str(collected > 0 ? lastCash?.createdAtUtc : null),
    failureReason: null,
  };
}

export function isDeliveryOrder(orderType: unknown): boolean {
  return orderType === 2 || orderType === "2" || String(orderType).toLowerCase() === "delivery";
}
