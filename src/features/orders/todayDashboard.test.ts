import { describe, expect, it } from "vitest";
import {
  averageOrder,
  daysLeft,
  daysLeftWords,
  hourLabel,
  hourlyGraph,
  todayTools,
} from "./todayDashboard";
import type { HourlyIncomeHour } from "./api";

const hour = (h: number, salesTotal: number): HourlyIncomeHour => ({
  hour: h,
  totalOrders: salesTotal > 0 ? 2 : 0,
  completedOrders: salesTotal > 0 ? 2 : 0,
  salesTotal,
  collectedAmount: salesTotal,
  outstandingAmount: 0,
});
const day = (sales: Record<number, number>) =>
  Array.from({ length: 24 }, (_, h) => hour(h, sales[h] ?? 0));

describe("hourlyGraph", () => {
  it("trims zero edges, pads the window and flags the saffron peak", () => {
    const g = hourlyGraph(day({ 11: 700, 12: 1200, 20: 2850, 21: 2300 }));
    expect(g.bars[0]?.hour).toBe(9);
    expect(g.bars[g.bars.length - 1]?.hour).toBe(23);
    expect(g.peak).toMatchObject({ hour: 20, salesTotal: 2850, heightPct: 100, isPeak: true });
    expect(g.bars.filter((b) => b.isPeak)).toHaveLength(1);
    expect(g.bars.find((b) => b.hour === 11)?.heightPct).toBe(25);
  });

  it("all-zero or missing hours yield no bars (honest empty, never fake)", () => {
    expect(hourlyGraph(day({})).bars).toEqual([]);
    expect(hourlyGraph(undefined).peak).toBeNull();
    expect(hourlyGraph([{ hour: 99, salesTotal: 5 } as HourlyIncomeHour]).bars).toEqual([]);
  });

  it("hour labels are plain 12-hour words", () => {
    expect(hourLabel(0)).toBe("12a");
    expect(hourLabel(11)).toBe("11a");
    expect(hourLabel(12)).toBe("12p");
    expect(hourLabel(20)).toBe("8p");
  });
});

describe("todayTools contextual absence", () => {
  const all = {
    planBlocked: false,
    canCreateOrder: true,
    canKitchen: true,
    canSeeOrders: true,
    canCollectCash: true,
    canShareMenu: true,
  };
  it("owner/premium gets the frequent tools in priority order (New order lives in the shell header/centre, never duplicated here)", () => {
    expect(todayTools(all)).toEqual([
      "kitchen-ready",
      "pickup-ready",
      "collect-cash",
      "share-menu",
    ]);
  });
  it("Basic (no kitchen board) drops Kitchen ready only", () => {
    expect(todayTools({ ...all, canKitchen: false })).not.toContain("kitchen-ready");
    expect(todayTools({ ...all, canKitchen: false })).toHaveLength(3);
  });
  it("waiter shape: pickup only; kitchen shape: kitchen only", () => {
    expect(
      todayTools({ ...all, canCreateOrder: false, canKitchen: false, canCollectCash: false, canShareMenu: false }),
    ).toEqual(["pickup-ready"]);
    expect(
      todayTools({ ...all, canCreateOrder: false, canSeeOrders: false, canCollectCash: false, canShareMenu: false }),
    ).toEqual(["kitchen-ready"]);
  });
  it("no-plan blocks every tool (pay/setup only)", () => {
    expect(todayTools({ ...all, planBlocked: true })).toEqual([]);
  });
  it("dynamic priority max 5 incl Pause: busy owner row", () => {
    expect(
      todayTools({
        ...all,
        pauseShown: true,
        needsCheck: true,
        deliveryLive: true,
        tablesLive: true,
        pickupReady: true,
        canMarkSoldOut: true,
        canFindOrder: true,
      }),
    ).toEqual(["needs-check", "delivery-send", "tables-bill", "kitchen-ready"]);
  });
  it("quiet owner: sold out, find, share fill the row", () => {
    expect(
      todayTools({
        ...all,
        canKitchen: false,
        pickupReady: false,
        canCollectCash: false,
        canMarkSoldOut: true,
        canFindOrder: true,
      }),
    ).toEqual(["mark-sold-out", "find-order", "share-menu"]);
  });
});

describe("plan days left + average", () => {
  it("counts whole days and names overdue plainly", () => {
    const now = new Date(2027, 0, 1, 12);
    expect(daysLeft(new Date(2027, 0, 28).toISOString(), now)).toBe(27);
    expect(daysLeftWords(27)).toBe("27 days left");
    expect(daysLeftWords(0)).toBe("due today");
    expect(daysLeftWords(-2)).toBe("2 days overdue");
    expect(daysLeft(null)).toBeNull();
  });
  it("average is null with no orders, never Rs 0", () => {
    expect(averageOrder(18450, 32)).toBe(577);
    expect(averageOrder(0, 0)).toBeNull();
  });
});
