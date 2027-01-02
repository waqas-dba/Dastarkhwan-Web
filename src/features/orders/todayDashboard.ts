/**
 * Pure Today-dashboard helpers (approved prototype 2027-01-01):
 * hourly income graph shape, frequent-tool selection, plan days-left.
 * No data is invented here — every number comes from the caller
 * (hourly-income / summary / counts / subscription reads).
 */
import type { HourlyIncomeHour } from "./api";

export function hourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return "12a";
  if (h < 12) return `${h}a`;
  if (h === 12) return "12p";
  return `${h - 12}p`;
}

export function hourWords(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return "12 am";
  if (h < 12) return `${h} am`;
  if (h === 12) return "12 pm";
  return `${h - 12} pm`;
}

export interface HourlyBar {
  hour: number;
  salesTotal: number;
  totalOrders: number;
  /** 0–100, relative to the peak hour. */
  heightPct: number;
  isPeak: boolean;
}

export interface HourlyGraph {
  bars: HourlyBar[];
  peak: HourlyBar | null;
  max: number;
}

/**
 * Bars for the trading window only: leading/trailing zero hours are
 * trimmed (a 24-bar graph is unreadable at 320px), the window is
 * padded by up to two hours each side so a single busy hour still
 * reads as a graph, and the peak hour is flagged for the saffron
 * bar. All-zero input yields no bars — the caller shows the honest
 * empty state, never a flat fake graph.
 */
export function hourlyGraph(hours: readonly HourlyIncomeHour[] | undefined): HourlyGraph {
  const byHour = new Map<number, HourlyIncomeHour>();
  for (const row of hours ?? []) {
    if (!row || !Number.isInteger(row.hour) || row.hour < 0 || row.hour > 23) continue;
    if (typeof row.salesTotal !== "number" || !Number.isFinite(row.salesTotal)) continue;
    byHour.set(row.hour, row);
  }
  const sales = Array.from({ length: 24 }, (_, h) => Math.max(0, byHour.get(h)?.salesTotal ?? 0));
  const max = Math.max(0, ...sales);
  if (max <= 0) return { bars: [], peak: null, max: 0 };
  const first = sales.findIndex((v) => v > 0);
  const last = 23 - [...sales].reverse().findIndex((v) => v > 0);
  const from = Math.max(0, first - 2);
  const to = Math.min(23, last + 2);
  const peakHour = sales.indexOf(max);
  const bars: HourlyBar[] = [];
  for (let h = from; h <= to; h++) {
    bars.push({
      hour: h,
      salesTotal: sales[h] ?? 0,
      totalOrders: byHour.get(h)?.totalOrders ?? 0,
      heightPct: Math.round(((sales[h] ?? 0) / max) * 100),
      isPeak: h === peakHour,
    });
  }
  return { bars, peak: bars.find((b) => b.isPeak) ?? null, max };
}

/** Whole days from today until a due instant; negative when overdue. */
export function daysLeft(dueIso: string | null | undefined, now = new Date()): number | null {
  if (!dueIso) return null;
  const due = new Date(dueIso).getTime();
  if (!Number.isFinite(due)) return null;
  const startOf = (t: number) => {
    const d = new Date(t);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  };
  return Math.round((startOf(due) - startOf(now.getTime())) / 86_400_000);
}

export function daysLeftWords(days: number | null): string | null {
  if (days === null) return null;
  if (days < 0) return `${Math.abs(days)} day${days === -1 ? "" : "s"} overdue`;
  if (days === 0) return "due today";
  if (days === 1) return "1 day left";
  return `${days} days left`;
}

/** Average order value; null (never a fake Rs 0) with no orders. */
export function averageOrder(salesTotal: number, totalOrders: number): number | null {
  if (!Number.isFinite(salesTotal) || !Number.isFinite(totalOrders) || totalOrders <= 0)
    return null;
  return Math.round(salesTotal / totalOrders);
}

export type TodayToolId =
  | "needs-check"
  | "delivery-send"
  | "tables-bill"
  | "kitchen-ready"
  | "pickup-ready"
  | "collect-cash"
  | "mark-sold-out"
  | "find-order"
  | "share-menu";

export interface TodayToolFacts {
  /** Plan known to block operations (no plan / unpaid / paused / ended). */
  planBlocked: boolean;
  canCreateOrder: boolean;
  /** Pause/Resume shortcut is rendered beside the row (priority 1);
   *  it counts inside the maximum five. */
  pauseShown?: boolean;
  /** Suspicious/needs-check count > 0 and person may review. */
  needsCheck?: boolean;
  /** Delivery in plan and live delivery work exists. */
  deliveryLive?: boolean;
  /** Dine-in in plan and tables eating / bill asked. */
  tablesLive?: boolean;
  /** kitchen.view held AND kitchen.display not known-absent (Basic). */
  canKitchen: boolean;
  /** Ready pickup count > 0 (or unknown-ready legacy: canSeeOrders). */
  pickupReady?: boolean;
  canSeeOrders: boolean;
  /** payments.confirm held and money is actually outstanding. */
  canCollectCash: boolean;
  /** Menu live + catalog manage: sold-out sheet. */
  canMarkSoldOut?: boolean;
  /** Find order fills the row only when live work does not. */
  canFindOrder?: boolean;
  /** Menu live + shop public, so the public link works. */
  canShareMenu: boolean;
}

/**
 * Dynamic frequent tools, maximum five INCLUDING Pause (research
 * 2027-01-02 priority: Pause → Needs check → Delivery → Tables →
 * Kitchen → Pickup → Collect → Mark sold out → Find order → Share).
 * Only work that exists now earns a slot; a tool the person's job or
 * plan does not include is absent, never disabled or an upsell.
 * New order/Alerts are shell-owned and never duplicated here.
 */
export function todayTools(facts: TodayToolFacts): TodayToolId[] {
  if (facts.planBlocked) return [];
  const tools: TodayToolId[] = [];
  if (facts.needsCheck) tools.push("needs-check");
  if (facts.deliveryLive) tools.push("delivery-send");
  if (facts.tablesLive) tools.push("tables-bill");
  if (facts.canKitchen) tools.push("kitchen-ready");
  if (facts.pickupReady ?? facts.canSeeOrders) tools.push("pickup-ready");
  if (facts.canCollectCash) tools.push("collect-cash");
  if (facts.canMarkSoldOut) tools.push("mark-sold-out");
  if (facts.canFindOrder) tools.push("find-order");
  if (facts.canShareMenu) tools.push("share-menu");
  return tools.slice(0, facts.pauseShown ? 4 : 5);
}
