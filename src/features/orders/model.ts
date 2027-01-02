/** Pure helpers mirroring backend order rules (contract audit 04).
 *  Display/validation only — the server remains the authority. */

import { enumName } from "@/lib/utils";
import { FULFILLMENT_STATUS, ORDER_CHANNEL, ORDER_TYPE, PAYMENT_STATUS } from "@/lib/enums";
import { PERM } from "@/lib/permissions";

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

/** Table identity for a dine-in order — "Dine-in · Table 4" — or null
 *  when the order has no table. Staff surfaces show this instead of
 *  the bare "Dine-in" so food goes to the right table. */
export function dineInTableLabel(order: {
  tableName?: string | null;
}): string | null {
  const name = order.tableName?.trim();
  return name ? `Dine-in · ${name}` : null;
}

/** Plain words for the dine-in verification policy on an order. */
export function dineInVerificationPolicyLabel(
  policy: string | null | undefined,
): string | null {
  switch ((policy ?? "").trim().toLowerCase()) {
    case "qr_only":
      return "QR only";
    case "check":
      return "QR + location check";
    case "strict":
      return "QR + strict location check";
    case "":
      return null;
    default:
      return null;
  }
}

/** Plain words for what the dine-in location check found on an order.
 *  Unknown outcomes are humanised, never shown as raw backend words. */
export function dineInVerificationOutcomeLabel(
  outcome: string | null | undefined,
): string | null {
  const key = (outcome ?? "")
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase();
  switch (key) {
    case "":
    case "none":
      return null;
    case "verified":
    case "inside":
    case "inside_area":
    case "passed":
    case "granted_inside":
      return "Location checked — guest was inside the restaurant area";
    case "qr_only":
    case "not_required":
    case "disabled":
      return "QR code only — no location check";
    case "denied":
    case "location_denied":
    case "declined":
    case "not_shared":
      return "Location not shared — order accepted without a location check";
    case "unavailable":
    case "unsupported":
    case "timeout":
    case "not_checked":
      return "Location could not be checked — order accepted without a location check";
    case "accuracy_too_low":
    case "low_accuracy":
    case "uncertain":
      return "Location was not exact enough — order accepted without a full check";
    case "outside":
    case "outside_area":
      return "Location looked outside the restaurant area — order was still accepted";
    default: {
      const words = key.replace(/[_-]+/g, " ").trim();
      return words
        ? `Location check: ${words.charAt(0).toUpperCase()}${words.slice(1)}`
        : null;
    }
  }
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
/** Q-05 (L3-09): the Walk-in / Takeaway distinction in plain words.
 *  Walk-in = customer is here now, handed the food now (counter sale;
 *  name/mobile optional). Takeaway = ordered ahead, collects later
 *  (name/mobile needed so staff can reach them). Same food, same
 *  prices — the difference is when the customer gets it. */
export function staffOrderKindHelp(orderType: string): string {
  switch (orderType) {
    case "1":
      return "Walk-in: the customer is here now and takes the food now. Name and mobile are optional.";
    case "2":
      return "Delivery: the food goes to the customer's address. Name, mobile and address are needed.";
    default:
      return "Takeaway: the customer will collect later. Name and mobile are needed so you can reach them.";
  }
}

/** Q-05 (L3-09): a WhatsApp order arrives by message, so it cannot
 *  be a walk-in (customer standing at the counter). */
export function staffChannelTypeAllowed(channel: string, orderType: string): boolean {
  return !(channel === "2" && orderType === "1");
}

/** Q-05 (L3-10): names of chosen lines a channel/type switch would
 *  remove, so staff are warned BEFORE anything is dropped — never
 *  a silent loss. */
export function linesDroppedBySwitch<T extends ChannelFlags & { name: string }>(
  lines: T[], channel: string, orderType: string,
): string[] {
  return lines.filter((l) => !itemEligible(l, channel, orderType)).map((l) => l.name);
}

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

/** Orders CSV download ("Save a copy") gate — mirrors the server exactly
 *  (MVP-06): the file carries customer names, phone numbers and amounts,
 *  so it needs the same permission as sales reports — see orders AND
 *  (see customers/reports OR see team members). Waiter/kitchen jobs hold
 *  only "see orders", so the button stays hidden for them; the server
 *  refuses a direct request either way. */
export function canDownloadOrdersCsv(can: (permission: string) => boolean): boolean {
  return can(PERM.ordersView) && (can(PERM.billingView) || can(PERM.tenantsMembersRead));
}

/** Reliable status counts for the Orders status selector/nav (deep
 *  review): a count shows only when the counts API returned a real
 *  number for it — loading/error/missing fields show the plain
 *  status name, never a fake zero. "All" needs every status count. */
export interface OrderCountsLike {
  pendingConfirmation?: unknown;
  confirmed?: unknown;
  preparing?: unknown;
  ready?: unknown;
  completed?: unknown;
  rejected?: unknown;
  cancelled?: unknown;
  needsCheck?: unknown;
}
const COUNT_FIELDS = [
  "pendingConfirmation", "confirmed", "preparing", "ready",
  "completed", "rejected", "cancelled",
] as const;
export function orderStatusCount(
  counts: OrderCountsLike | null | undefined,
  status: string,
): number | null {
  if (!counts) return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  if (status === "") {
    const parts = COUNT_FIELDS.map((f) => num(counts[f]));
    return parts.every((n) => n !== null) ? parts.reduce((a, b) => a + (b ?? 0), 0) : null;
  }
  const field = COUNT_FIELDS[Number(status)];
  return field ? num(counts[field]) : null;
}
export function needsCheckCount(counts: OrderCountsLike | null | undefined): number | null {
  const v = counts?.needsCheck;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** ORD-UX-02 action-first work queue: four groups instead of eight
 *  status tabs. Exact statuses stay available as a filter (and legacy
 *  ?status= links keep their exact meaning). Preparing = Accepted +
 *  Preparing (accepted work not yet ready); History = Completed +
 *  Refused + Cancelled. The backend list filter is single-status, so
 *  a multi-status group merges one bounded page per status — the UI
 *  says so when a group holds more than it shows, never fakes a
 *  pager over merged pages. */
export const QUEUE_GROUPS = [
  { value: "new", label: "New", statuses: ["0"], hint: "Waiting for your answer — oldest first." },
  { value: "preparing", label: "Preparing", statuses: ["1", "2"], hint: "Accepted and cooking — oldest first." },
  { value: "ready", label: "Ready", statuses: ["3"], hint: "Ready to hand over, serve or send — waiting longest first." },
  { value: "history", label: "History", statuses: ["4", "5", "6"], hint: "Completed, refused and cancelled — newest first." },
] as const;
export type QueueGroup = (typeof QUEUE_GROUPS)[number]["value"];
export function queueGroup(value: string | null | undefined) {
  return QUEUE_GROUPS.find((g) => g.value === value) ?? QUEUE_GROUPS[0];
}
export function groupForStatus(status: string | null | undefined): QueueGroup {
  return QUEUE_GROUPS.find((g) => (g.statuses as readonly string[]).includes(status ?? ""))?.value ?? "new";
}
/** Group count only when every member status count is a real number. */
export function queueGroupCount(
  counts: OrderCountsLike | null | undefined,
  group: QueueGroup,
): number | null {
  const parts = queueGroup(group).statuses.map((s) => orderStatusCount(counts, s));
  return parts.every((n) => n !== null) ? parts.reduce((a, b) => a + (b ?? 0), 0) : null;
}
/** Merge per-status pages into one queue order: live work oldest
 *  first (the longest-waiting order is the next action), history
 *  newest first. Dedupes by order id. */
/** One merged queue page: per-status pages (each already the
 *  server's oldest/newest 30 for its status) merged and cut to 30.
 *  Any order in the merged top 30 sits inside its own status's top
 *  30, so the cut page is exactly the queue's oldest/newest 30 even
 *  when a status holds more than a page. */
export function mergeQueuePage<T extends { id: string; createdAtUtc: string }>(
  pages: readonly (readonly T[])[],
  group: QueueGroup | string,
  limit = 30,
): T[] {
  return mergeQueueOrders(pages, group).slice(0, limit);
}
export function mergeQueueOrders<T extends { id: string; createdAtUtc: string }>(
  pages: readonly (readonly T[])[],
  group: QueueGroup | string,
): T[] {
  const byId = new Map<string, T>();
  for (const page of pages) for (const o of page) if (!byId.has(o.id)) byId.set(o.id, o);
  // History/Done merge newest-first; every live queue oldest-first.
  const dir = group === "history" || group === "done" ? -1 : 1;
  return [...byId.values()].sort(
    (a, b) =>
      dir * (Date.parse(a.createdAtUtc) - Date.parse(b.createdAtUtc)) ||
      dir * (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
