/** Pure helpers mirroring backend order rules (contract audit 04).
 *  Display/validation only — the server remains the authority. */

import { enumName } from "@/lib/utils";
import { FULFILLMENT_STATUS, ORDER_CHANNEL, ORDER_TYPE, PAYMENT_STATUS } from "@/lib/enums";

/** Plain words for backend enum values — staff never see raw enum names
 *  like "WalkIn" or "AwaitingDispatch". Unknown values pass through. */
const TYPE_LABELS: Record<string, string> = {
  Takeaway: "Takeaway",
  WalkIn: "Walk-in",
  Delivery: "Delivery",
  DineIn: "Dine-in",
};
const CHANNEL_LABELS: Record<string, string> = {
  Website: "Website",
  Staff: "Counter / phone",
  WhatsApp: "WhatsApp",
};
const PAYMENT_LABELS: Record<string, string> = {
  Unpaid: "Not paid yet",
  Pending: "Payment pending",
  Paid: "Paid",
  Failed: "Payment failed",
  Refunded: "Refunded",
};
const FULFILLMENT_LABELS: Record<string, string> = {
  AwaitingPickup: "Waiting for pickup",
  HandedOver: "Handed over",
  AwaitingDispatch: "Waiting to send out",
  Dispatched: "On its way",
  Delivered: "Delivered",
  DeliveryFailed: "Delivery failed",
};

export function orderTypeLabel(value: unknown): string {
  const name = enumName(value, ORDER_TYPE);
  return TYPE_LABELS[name] ?? name;
}
export function orderChannelLabel(value: unknown): string {
  const name = enumName(value, ORDER_CHANNEL);
  return CHANNEL_LABELS[name] ?? name;
}
export function paymentStatusLabel(value: unknown): string {
  const name = enumName(value, PAYMENT_STATUS);
  return PAYMENT_LABELS[name] ?? name;
}
export function fulfillmentLabel(value: unknown): string {
  const name = enumName(value, FULFILLMENT_STATUS);
  return FULFILLMENT_LABELS[name] ?? name;
}

/** Pakistani mobile exactly as the backend normalizer (OrdersPhone)
 *  accepts it: 03xxxxxxxxx, 923xxxxxxxxx or +923xxxxxxxxx, with spaces,
 *  dashes, parentheses or dots ignored. 0092… and a bare 3xxxxxxxxx are
 *  refused by the backend, so they are refused here too. */
export function isPakistaniMobile(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 50) return false;
  let hasPlus = false;
  let digitSeen = false;
  let digits = "";
  for (const c of trimmed) {
    if (c >= "0" && c <= "9") { digits += c; digitSeen = true; continue; }
    if (c === "+") {
      if (hasPlus || digitSeen) return false;
      hasPlus = true;
      continue;
    }
    if (c === " " || c === "-" || c === "(" || c === ")" || c === ".") continue;
    return false;
  }
  let national: string | null = null;
  if (digits.length === 12 && digits.startsWith("92")) national = digits.slice(2);
  else if (!hasPlus && digits.length === 11 && digits[0] === "0") national = digits.slice(1);
  return national !== null && national.length === 10 && national[0] === "3";
}

/** Discount triplet validation mirroring the backend: value > 0, at most
 *  2 decimal places, percent ≤ 100, fixed ≤ subtotal, reason required ≤500.
 *  Returns a plain-language problem or null when acceptable. */
export function discountProblem(
  type: string,
  value: string,
  reason: string,
  subtotal: number,
): string | null {
  if (type === "0") return null;
  const n = Number(value);
  if (!value.trim() || !Number.isFinite(n) || n <= 0) return "Write how much discount.";
  if (!/^\d+(\.\d{1,2})?$/.test(value.trim())) return "Discount can have at most 2 decimal places.";
  if (type === "1" && n > 100) return "Percent off cannot be more than 100%.";
  if (type === "2" && subtotal > 0 && n > subtotal)
    return "Rupees off cannot be more than the food total.";
  if (!reason.trim()) return "Write why the discount is given.";
  if (reason.trim().length > 500) return "Discount reason is too long (500 letters at most).";
  return null;
}

/** Preview-only discounted food total (tax/service/delivery are added by
 *  the server at save; rates are not in the staff reads this page holds). */
export function discountedPreview(subtotal: number, type: string, value: string): number {
  const n = Number(value);
  if (type === "0" || !Number.isFinite(n) || n <= 0) return subtotal;
  const off = type === "1" ? (subtotal * Math.min(n, 100)) / 100 : Math.min(n, subtotal);
  return Math.max(0, subtotal - off);
}

export interface ChannelFlags {
  takeaway: boolean;
  delivery: boolean;
  whatsAppOrdering: boolean;
  dineIn: boolean;
}

/** Which menu flag governs a staff order, mirroring backend channel legs:
 *  WhatsApp channel → whatsAppOrdering; Delivery type → delivery (and the
 *  backend additionally checks delivery applicability); otherwise takeaway. */
export function itemEligible(item: ChannelFlags, channel: string, orderType: string): boolean {
  if (orderType === "2" && !item.delivery) return false;
  if (channel === "2") return item.whatsAppOrdering;
  if (orderType === "2") return true; // delivery flag already checked
  return item.takeaway;
}

/** UTC window for "today" in a timezone (default Asia/Karachi): local
 *  midnight → next local midnight, converted to UTC ISO strings. */
export function zonedDayWindow(now: Date, timeZone = "Asia/Karachi"): { fromUtc: string; toUtc: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const y = get("year");
  const m = get("month");
  const d = get("day");
  const midnightUtc = (yy: number, mm: number, dd: number) => {
    // Guess UTC midnight, then correct by the zone offset at that instant.
    let guess = Date.UTC(yy, mm - 1, dd);
    for (let i = 0; i < 2; i++) {
      const inZone = new Date(
        new Date(guess).toLocaleString("en-US", { timeZone }),
      ).getTime();
      const asUtc = new Date(new Date(guess).toLocaleString("en-US", { timeZone: "UTC" })).getTime();
      guess = Date.UTC(yy, mm - 1, dd) - (inZone - asUtc);
    }
    return guess;
  };
  const from = midnightUtc(y, m, d);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  const to = midnightUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
  return { fromUtc: new Date(from).toISOString(), toUtc: new Date(to).toISOString() };
}

/** Date-input (yyyy-mm-dd) range → UTC window in Asia/Karachi, end exclusive. */
export function dateRangeWindow(fromDate: string, toDate: string): { fromUtc?: string; toUtc?: string } {
  const out: { fromUtc?: string; toUtc?: string } = {};
  if (fromDate) out.fromUtc = zonedDayWindow(new Date(`${fromDate}T12:00:00Z`)).fromUtc;
  if (toDate) out.toUtc = zonedDayWindow(new Date(`${toDate}T12:00:00Z`)).toUtc;
  return out;
}
