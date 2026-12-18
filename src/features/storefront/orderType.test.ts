import { describe, expect, it } from "vitest";
import {
  choiceStillValid,
  closedReason,
  deliveryUnavailableReason,
  formatClock,
  orderOptions,
  unavailableLines,
  weeklyHoursOf,
} from "./orderType";
import type { CartLine } from "./cart";
import type { PublicBranch, PublicMenu, PublicMenuItem } from "./types";

function branch(partial: Partial<PublicBranch>): PublicBranch {
  return { name: "Main", code: "main", ...partial };
}

const open = { isOpen: true, todayIntervals: [], nextOpeningUtc: null, nextClosingUtc: null };

describe("orderOptions — channels{} is the authority", () => {
  it("offers only the types the backend offers when open", () => {
    const b = branch({
      availability: open,
      channels: { dineIn: true, takeaway: false, whatsAppOrdering: true, delivery: true },
    });
    expect(orderOptions(b)).toEqual([{ choice: "delivery", available: true }]);
  });

  it("never offers dine-in as a storefront choice", () => {
    const b = branch({
      availability: open,
      channels: { dineIn: true, takeaway: true, whatsAppOrdering: false, delivery: true },
    });
    expect(orderOptions(b).map((o) => o.choice)).toEqual(["delivery", "pickup"]);
  });

  it("closed shop: both types greyed with the opening time, not 'not offered'", () => {
    const b = branch({
      availability: {
        isOpen: false,
        todayIntervals: [],
        nextOpeningUtc: new Date().toISOString(),
        nextClosingUtc: null,
      },
      channels: { dineIn: false, takeaway: false, whatsAppOrdering: false, delivery: false },
    });
    const options = orderOptions(b);
    expect(options).toHaveLength(2);
    expect(options.every((o) => !o.available)).toBe(true);
    expect(options[0]?.reason).toMatch(/^Closed now · Opens /);
  });

it("paused shop (OB-14): says paused with the resume time, not closed", () => {
    const until = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const b = branch({
      availability: {
        isOpen: false, todayIntervals: [], nextOpeningUtc: until,
        nextClosingUtc: null, isPaused: true, pausedUntilUtc: until,
      },
      channels: { dineIn: false, takeaway: false, whatsAppOrdering: false, delivery: false },
    });
    expect(closedReason(b)).toMatch(/^Paused for a while · Back at /);
    expect(orderOptions(b)[0]?.reason).toMatch(/^Paused for a while/);
    const indefinite = branch({
      availability: {
        isOpen: false, todayIntervals: [], nextOpeningUtc: null,
        nextClosingUtc: null, isPaused: true, pausedUntilUtc: null,
      },
    });
    expect(closedReason(indefinite)).toBe("Paused for a while");
  });

  it("open shop offering neither type yields no options", () => {
    const b = branch({
      availability: open,
      channels: { dineIn: false, takeaway: false, whatsAppOrdering: false, delivery: false },
    });
    expect(orderOptions(b)).toEqual([]);
  });

  it("COD off / no live area: delivery unavailable with plain reason (E-03/E-04)", () => {
    const channels = { dineIn: false, takeaway: true, whatsAppOrdering: false, delivery: true };
    const codOff = branch({
      availability: open, channels,
      paymentMethods: { cashAtCounter: true, cashOnDelivery: false },
      deliveryZones: [{ name: "Main", shapeType: "circle", polygon: null, radiusKm: 5 }],
    });
    expect(deliveryUnavailableReason(codOff)).toMatch(/cash on delivery/);
    expect(orderOptions(codOff)[0]).toMatchObject({ choice: "delivery", available: false });
    const allOff = branch({
      availability: open, channels,
      paymentMethods: { cashAtCounter: true, cashOnDelivery: true },
      deliveryZones: [],
    });
    expect(orderOptions(allOff)[0]?.available).toBe(false);
    const configured = branch({
      availability: open, channels,
      paymentMethods: { cashAtCounter: true, cashOnDelivery: true },
      deliveryZones: [{ name: "Main", shapeType: "polygon", polygon: [[31.5, 74.3], [31.5, 74.4], [31.6, 74.4]], radiusKm: null }],
    });
    expect(orderOptions(configured)[0]).toEqual({ choice: "delivery", available: true });
    // Malformed legacy polygon (< 3 points) + stale radius: no area.
    const malformed = branch({
      availability: open, channels,
      paymentMethods: { cashAtCounter: true, cashOnDelivery: true },
      deliveryZones: null, deliveryAreaType: "polygon",
      deliveryPolygon: [[31.5, 74.34], [31.54, 74.38]], deliveryRadiusKm: 5,
    });
    expect(deliveryUnavailableReason(malformed)).toMatch(/no delivery area is set up/);
    expect(orderOptions(malformed)[0]?.available).toBe(false);
  });

  it("remembered choice is invalid only when open and no longer offered", () => {
    const pickupOnly = branch({
      availability: open,
      channels: { dineIn: false, takeaway: true, whatsAppOrdering: false, delivery: false },
    });
    expect(choiceStillValid("delivery", pickupOnly)).toBe(false);
    expect(choiceStillValid("pickup", pickupOnly)).toBe(true);
    const closed = branch({
      availability: { ...open, isOpen: false },
      channels: { dineIn: false, takeaway: false, whatsAppOrdering: false, delivery: false },
    });
    expect(choiceStillValid("delivery", closed)).toBe(true);
  });
});

function item(name: string, orderCode: string, extra?: Partial<PublicMenuItem>): PublicMenuItem {
  return {
    name,
    price: 100,
    orderCode,
    variants: [],
    modifierGroups: [],
    ...extra,
  };
}

describe("unavailableLines — cart revalidation on type switch", () => {
  // Delivery projection drops the dine-in-only steak. Order codes are
  // channel-agnostic (backend D-143), so Pizza keeps its full-menu code
  // 1-0.2 in the delivery menu and cart lines compare directly.
  const delivery: PublicMenu = {
    sections: [
      {
        name: "Food",
        items: [item("Burger", "1-0.0"), item("Pizza", "1-0.2")],
      },
    ],
  };

  it("flags lines the channel menu cannot sell, keeps the rest", () => {
    const lines: CartLine[] = [
      { key: "a", orderCode: "1-0.0", name: "Burger", unitPrice: 100, quantity: 1, modifiers: [] },
      { key: "b", orderCode: "1-0.1", name: "Steak", unitPrice: 100, quantity: 1, modifiers: [] },
      { key: "c", orderCode: "1-0.2", name: "Pizza", unitPrice: 100, quantity: 1, modifiers: [] },
    ];
    expect(unavailableLines(lines, delivery).map((l) => l.name)).toEqual(["Steak"]);
  });
});

describe("sold-out cart revalidation + weekly hours", () => {
  it("flags a cart line whose item became sold out (isAvailable=false)", () => {
    const menu: PublicMenu = {
      sections: [{
        name: "Food",
        items: [
          { ...item("Burger", "1-0.0"), isAvailable: false },
          item("Pizza", "1-0.1"),
          { ...item("Salad", "1-0.2"), isAvailable: null },
        ],
      }],
    };
    const lines: CartLine[] = [
      { key: "a", orderCode: "1-0.0", name: "Burger", unitPrice: 100, quantity: 1, modifiers: [] },
      { key: "b", orderCode: "1-0.1", name: "Pizza", unitPrice: 100, quantity: 1, modifiers: [] },
      { key: "c", orderCode: "1-0.2", name: "Salad", unitPrice: 100, quantity: 1, modifiers: [] },
    ];
    // Sold-out flagged; absent/null availability stays orderable (old payloads).
    expect(unavailableLines(lines, menu).map((l) => l.name)).toEqual(["Burger"]);
  });

  // Exact BE contract: branch.weeklyHours {timezone, days[7 Monday-first]},
  // day 1=Mon..6=Sat, 0=Sun, closed days explicit. NOT availability.*.
  const fmt = (raw: string | null | undefined) => (raw ?? "").slice(0, 5);
  const exactBranch = () =>
    branch({
      availability: open,
      weeklyHours: {
        timezone: "Asia/Karachi",
        days: [
          { day: 1, isClosed: false, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }] },
          { day: 2, isClosed: true, intervals: [] },
          {
            day: 3,
            isClosed: false,
            intervals: [
              { opensAt: "09:00:00", closesAt: "14:00:00" },
              { opensAt: "17:00:00", closesAt: "23:00:00" },
            ],
          },
          { day: 4, isClosed: false, intervals: [{ opensAt: "18:00:00", closesAt: "02:00:00" }] },
          { day: 5, isClosed: false, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }] },
          { day: 6, isClosed: false, intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }] },
          { day: 0, isClosed: true, intervals: [] },
        ],
      },
    });

  it("weekly table is Monday-first, marks today, closed days in plain words", () => {
    // Monday 2026-12-14, noon UTC = 17:00 in Asia/Karachi (still Monday).
    const rows = weeklyHoursOf(exactBranch(), fmt, new Date(Date.UTC(2026, 11, 14, 12)));
    expect(rows?.map((r) => r.dayLabel)).toEqual([
      "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
    ]);
    expect(rows?.[0]).toMatchObject({ hoursLabel: "09:00 – 23:00", isClosed: false, isToday: true });
    expect(rows?.[1]).toMatchObject({ hoursLabel: "Closed", isClosed: true, isToday: false });
    expect(rows?.[2]?.hoursLabel).toBe("09:00 – 14:00, 17:00 – 23:00");
    // Overnight interval carries the next-day marker (E-10).
    expect(rows?.[3]?.hoursLabel).toBe("18:00 – 02:00 (next day)");
    expect(rows?.[6]).toMatchObject({ hoursLabel: "Closed", isClosed: true });
  });

  it("today marker follows the branch timezone, not the visitor's", () => {
    // Sunday 20:00 UTC is already Monday 01:00 in Asia/Karachi.
    const rows = weeklyHoursOf(exactBranch(), fmt, new Date(Date.UTC(2026, 11, 13, 20)));
    expect(rows?.find((r) => r.isToday)?.dayLabel).toBe("Monday");
  });

  it("branch with no stored hours projects seven closed days", () => {
    const b = branch({
      weeklyHours: {
        timezone: "Asia/Karachi",
        days: [1, 2, 3, 4, 5, 6, 0].map((day) => ({ day, isClosed: true, intervals: [] })),
      },
    });
    const rows = weeklyHoursOf(b, fmt, new Date(Date.UTC(2026, 11, 14, 12)));
    expect(rows).toHaveLength(7);
    expect(rows?.every((r) => r.isClosed && r.hoursLabel === "Closed")).toBe(true);
  });

  it("no weeklyHours (older backend) falls back to today-only (null)", () => {
    expect(weeklyHoursOf(branch({ availability: open }), fmt)).toBeNull();
    expect(weeklyHoursOf(branch({ weeklyHours: null }), fmt)).toBeNull();
    expect(
      weeklyHoursOf(branch({ weeklyHours: { timezone: "Asia/Karachi", days: [] } }), fmt),
    ).toBeNull();
    expect(weeklyHoursOf(undefined, fmt)).toBeNull();
  });
});

describe("deleted product in cart", () => {
  it("line whose product was deleted (absent from menu) is unavailable, never silently dropped", () => {
    const line = {
      key: "k1", orderCode: "DELETED-1", name: "Old Burger", imageUrl: null,
      unitPrice: 450, quantity: 1, variantOrderCode: null, variantName: null,
      modifiers: [], currency: "PKR",
    } as CartLine;
    const menu = { storeName: "Shop", branchCode: "main", sections: [] } as unknown as PublicMenu;
    expect(unavailableLines([line], menu)).toEqual([line]);
  });
});

describe("E-10 hours truth", () => {
  it("formatClock reads the instant in branch time, not device time", () => {
    // 12:00 UTC = 17:00 Asia/Karachi; same branch-local day as 10:00 UTC.
    const now = new Date(Date.UTC(2026, 11, 14, 10));
    expect(formatClock("2026-12-14T12:00:00Z", "Asia/Karachi", now)).toBe("5:00 pm");
    // Next branch-local day gets the weekday prefix (Tue 09:00 PKT).
    expect(formatClock("2026-12-15T04:00:00Z", "Asia/Karachi", now)).toBe("Tue 9:00 am");
    // Unresolvable zone falls back instead of throwing/blanking.
    expect(formatClock("2026-12-14T12:00:00Z", "Not/AZone", now)).not.toBe("");
  });

  it("closedReason opens-at is branch time", () => {
    const b = branch({
      availability: {
        isOpen: false,
        todayIntervals: [],
        nextOpeningUtc: "2026-12-14T12:00:00Z",
        nextClosingUtc: null,
      },
      weeklyHours: { timezone: "Asia/Karachi", days: [] },
    });
    expect(closedReason(b)).toMatch(/Opens (Mon )?5:00 pm/);
  });

  it("special-closed today replaces the regular Today row", () => {
    const b = branch({
      availability: {
        isOpen: false,
        todayIntervals: [],
        nextOpeningUtc: null,
        nextClosingUtc: null,
        todayHasSpecialHours: true,
      },
      weeklyHours: {
        timezone: "Asia/Karachi",
        days: [1, 2, 3, 4, 5, 6, 0].map((day) => ({
          day,
          isClosed: false,
          intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
        })),
      },
    });
    // Monday 2026-12-14 noon UTC.
    const rows = weeklyHoursOf(b, (raw) => (raw ?? "").slice(0, 5), new Date(Date.UTC(2026, 11, 14, 12)));
    const today = rows?.find((r) => r.isToday);
    expect(today).toMatchObject({ hoursLabel: "Closed", isClosed: true });
    expect(today?.todayNote).toBe("Special day — closed today");
    expect(rows?.find((r) => !r.isToday)?.hoursLabel).toBe("09:00 – 23:00");
  });

  it("overnight spill into a closed today reads open-from-last-night", () => {
    const b = branch({
      availability: {
        isOpen: true,
        todayIntervals: [],
        nextOpeningUtc: null,
        nextClosingUtc: "2026-12-13T21:00:00Z", // Mon 02:00 PKT
        openFromPreviousDay: true,
        currentInterval: { opensAt: "18:00:00", closesAt: "02:00:00" },
      },
      weeklyHours: {
        timezone: "Asia/Karachi",
        days: [1, 2, 3, 4, 5, 6, 0].map((day) => ({ day, isClosed: true, intervals: [] })),
      },
    });
    // Sunday 20:30 UTC = Monday 01:30 PKT.
    const rows = weeklyHoursOf(b, (raw) => (raw ?? "").slice(0, 5), new Date(Date.UTC(2026, 11, 13, 20, 30)));
    const today = rows?.find((r) => r.isToday);
    expect(today?.dayLabel).toBe("Monday");
    expect(today?.isClosed).toBe(false);
    expect(today?.hoursLabel).toBe("Open from last night · till 2:00 am");
    expect(today?.todayNote).toBe("Open from last night");
  });
});
