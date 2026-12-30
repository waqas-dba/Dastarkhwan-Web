import { describe, expect, it } from "vitest";
import { branchChecklist, checklistComplete, storeChecklist } from "./completeness";
import type { BranchDto, StoreDto } from "./api";
import {
  addressLengthError,
  normalizeSlug,
  radiusError,
  specialDateError,
  weekHoursError,
} from "./validate";

const store = {
  id: "s1",
  name: "Shop",
  slug: "shop",
  phone: "+92 300 1234567",
  isPublic: true,
  status: 0,
  businessType: null,
  taxRatePercent: 0,
  serviceChargeRatePercent: 0,
} as StoreDto;

const branch = {
  id: "b1",
  name: "Main",
  code: "main",
  isMain: true,
  phone: "+92 300 1234567",
  address: { province: "Punjab", district: "Lahore", city: "Lahore", street: "Main St" },
  latitude: 31.5,
  longitude: 74.3,
  timezone: "Asia/Karachi",
  dineInEnabled: false,
  takeawayEnabled: true,
  whatsAppOrderingEnabled: false,
  status: 0,
  cashAtCounterEnabled: true,
  cashOnDeliveryEnabled: true,
  manualTransferEnabled: false,
  tableSessionLifetimeHours: 12,
} as BranchDto;

const delivery = {
  branchId: "b1",
  enabled: true,
  deliveryFeeAmount: 150,
  deliveryRadiusKm: 5,
  deliveryAreaType: "radius" as const,
  deliveryPolygon: null,
  branchLatitude: 31.5,
  branchLongitude: 74.3,
};

const hours = {
  timezone: "Asia/Karachi",
  weekly: [{ day: 1, intervals: [{ opensAt: "09:00:00", closesAt: "22:00:00" }] }],
  specialDates: [],
};

describe("branchChecklist mirrors the backend gate", () => {
  it("complete branch passes every item", () => {
    expect(checklistComplete(branchChecklist(store, branch, hours, delivery))).toBe(true);
  });
  it("bare draft branch names pin, hours, channel and delivery area", () => {
    const bare = {
      ...branch,
      phone: null,
      whatsAppNumber: null,
      address: {},
      latitude: null,
      longitude: null,
      takeawayEnabled: false,
    } as BranchDto;
    const missing = branchChecklist(store, bare, undefined, { ...delivery, deliveryRadiusKm: null })
      .filter((i) => !i.done)
      .map((i) => i.id);
    // Delivery stays enabled, so "channel" is done but its area is
    // missing; the shop's phone does not cover the branch contact.
    expect(missing).toEqual(["address", "pin", "contact", "hours", "delivery-area"]);
  });
  it("delivery on with cash on delivery off is incomplete (E-03)", () => {
    const codOff = { ...branch, cashOnDeliveryEnabled: false } as BranchDto;
    const item = branchChecklist(store, codOff, hours, delivery).find((i) => i.id === "payment");
    expect(item?.done).toBe(false);
    expect(item?.label).toMatch(/Cash on delivery/);
    const off = branchChecklist(store, codOff, hours, { ...delivery, enabled: false });
    expect(off.find((i) => i.id === "payment")?.done).toBe(true);
  });
  it("polygon mode needs the drawn ring, not a radius", () => {
    const poly = { ...delivery, deliveryAreaType: "polygon" as const, deliveryPolygon: null };
    expect(branchChecklist(store, branch, hours, poly).find((i) => i.id === "delivery-area")?.done).toBe(false);
    const drawn = {
      ...poly,
      deliveryPolygon: [
        [31.5, 74.3],
        [31.6, 74.3],
        [31.6, 74.4],
      ] as [number, number][],
    };
    expect(branchChecklist(store, branch, hours, drawn).find((i) => i.id === "delivery-area")?.done).toBe(true);
  });
  it("unknown delivery settings are never claimed done, and fix links to the Delivery area", () => {
    const item = branchChecklist(store, branch, hours, null).find((i) => i.id === "delivery-area");
    expect(item?.done).toBe(false);
    expect(item?.fixHref).toBe("/app/store/branches/b1/ordering#part-delivery");
    const off = branchChecklist(store, branch, hours, { ...delivery, enabled: false, deliveryRadiusKm: null });
    expect(off.find((i) => i.id === "delivery-area")?.done).toBe(true);
  });
  it("users who cannot read delivery settings get unknown, never incomplete", () => {
    const items = branchChecklist(store, branch, hours, null, { canRead: false, canManage: false });
    const area = items.find((i) => i.id === "delivery-area");
    expect(area?.unknown).toBe(true);
    expect(area?.done).toBe(false); // gating still never promises ready
    expect(area?.fixHref).toBeUndefined();
    // Takeaway is on, so the channel item is honestly done.
    expect(items.find((i) => i.id === "channel")?.done).toBe(true);
    const noChannels = branchChecklist(
      store,
      { ...branch, takeawayEnabled: false } as BranchDto,
      hours,
      null,
      { canRead: false, canManage: false },
    );
    expect(noChannels.find((i) => i.id === "channel")?.unknown).toBe(true);
  });
it("OB-07 channel legs: dine-in table, WhatsApp number, payment legs", () => {
    const dineIn = { ...branch, dineInEnabled: true } as BranchDto;
    const noTable = branchChecklist(store, dineIn, hours, delivery, undefined, false);
    expect(noTable.find((i) => i.id === "dine-in-tables")?.done).toBe(false);
    const unknownTable = branchChecklist(store, dineIn, hours, delivery);
    expect(unknownTable.find((i) => i.id === "dine-in-tables")?.unknown).toBe(true);
    const withTable = branchChecklist(store, dineIn, hours, delivery, undefined, true);
    expect(withTable.find((i) => i.id === "dine-in-tables")?.done).toBe(true);

    const wa = { ...branch, whatsAppOrderingEnabled: true, whatsAppNumber: null } as BranchDto;
    expect(branchChecklist(store, wa, hours, delivery).find((i) => i.id === "whatsapp-number")?.done).toBe(false);

    const noCod = { ...branch, cashOnDeliveryEnabled: false } as BranchDto;
    expect(branchChecklist(store, noCod, hours, delivery).find((i) => i.id === "payment")?.done).toBe(false);

    const noCounter = { ...branch, cashAtCounterEnabled: false } as BranchDto;
    expect(branchChecklist(store, noCounter, hours, delivery).find((i) => i.id === "payment")?.done).toBe(false);
  });
  it("OB-06 zones all off means no delivery area, even with a legacy radius", () => {
    const zoned = {
      ...delivery,
      zones: [{ id: "z1", branchId: "b1", name: "Area", shapeType: "circle" as const, polygon: null, radiusKm: 5, isActive: false, isLegacyOrigin: true, concurrencyStamp: "x" }],
    };
    expect(branchChecklist(store, branch, hours, zoned).find((i) => i.id === "delivery-area")?.done).toBe(false);
    const active = {
      ...delivery,
      zones: [{ id: "z1", branchId: "b1", name: "Area", shapeType: "circle" as const, polygon: null, radiusKm: 5, isActive: true, isLegacyOrigin: true, concurrencyStamp: "x" }],
    };
    expect(branchChecklist(store, branch, hours, active).find((i) => i.id === "delivery-area")?.done).toBe(true);
  });
  it("orders.view readers see the real verdict but no editor link", () => {
    const items = branchChecklist(
      store,
      branch,
      hours,
      { ...delivery, deliveryRadiusKm: null },
      { canRead: true, canManage: false },
    );
    const area = items.find((i) => i.id === "delivery-area");
    expect(area?.done).toBe(false);
    expect(area?.unknown).toBeFalsy();
    expect(area?.fixHref).toBeUndefined();
  });
});

describe("storeChecklist", () => {
  it("draft shop with no open branch is not ready", () => {
    const items = storeChecklist(store, [branch], { menuReady: true, planActive: true });
    expect(items.find((i) => i.id === "branch-open")?.done).toBe(false);
    expect(checklistComplete(items)).toBe(false);
  });
  it("loading branches/menu/plan are unknown, never false-missing, and block ready (A-03)", () => {
    const items = storeChecklist(store, [], {
      branchesKnown: false,
      menuReady: "unknown",
      planActive: "unknown",
    });
    for (const id of ["branch", "branch-open", "menu", "plan"]) {
      const item = items.find((i) => i.id === id);
      expect(item?.unknown, id).toBe(true);
      expect(item?.done, id).toBe(false);
    }
    expect(checklistComplete(items)).toBe(false);
  });
  it("hours not read yet is unknown, not missing", () => {
    const item = branchChecklist(store, branch, undefined, delivery).find((i) => i.id === "hours");
    expect(item?.unknown).toBe(true);
    expect(item?.fixHref).toBe("/app/store/branches/b1/details#part-hours");
  });
  it("missing business type never blocks completeness (2026-12-13)", () => {
    const items = storeChecklist(store, [{ ...branch, status: 1 } as BranchDto], {
      menuReady: true,
      planActive: true,
    });
    expect(items.map((i) => i.id)).not.toContain("business-type");
    expect(checklistComplete(items)).toBe(true);
  });
  it("plan/menu items use plain words and route to Plan & bills (Phase 0)", () => {
    const items = storeChecklist(store, [branch], { menuReady: false, planActive: false });
    const plan = items.find((i) => i.id === "plan");
    expect(plan?.label).toBe("Your plan is on");
    expect(plan?.fixHref).toBe("/app/subscription");
    expect(plan?.fixLabel).toBe("Open Plan & bills");
    expect(items.find((i) => i.id === "menu")?.label).toBe("Menu live with at least one food");
    expect(items.map((i) => i.label).join(" ")).not.toMatch(/trial|published/i);
  });
  it("unknown menu/plan are omitted, never claimed done", () => {
    const items = storeChecklist(store, [{ ...branch, status: 1 } as BranchDto]);
    expect(items.map((i) => i.id)).not.toContain("menu");
    expect(items.map((i) => i.id)).not.toContain("plan");
  });
});

describe("validation mirrors", () => {
  it("normalizeSlug matches backend", () => {
    expect(normalizeSlug("  My Shop!! Lahore ")).toBe("my-shop-lahore");
    expect(normalizeSlug("ab")).toBe("ab");
  });
  it("radius bounds and decimals", () => {
    expect(radiusError(null)).toBeNull();
    expect(radiusError(5.25)).toBeNull();
    expect(radiusError(5.255)).not.toBeNull();
    expect(radiusError(20001)).not.toBeNull();
    expect(radiusError(0)).not.toBeNull();
  });
  it("address caps", () => {
    const form = {
      province: "x".repeat(81),
      district: "d",
      city: "c",
      street: "s",
      locality: "",
      building: "",
      landmark: "",
      postalCode: "",
    };
    expect(addressLengthError(form)).toContain("80");
  });
  it("special date window", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    expect(specialDateError("2026-12-09", now)).toBeNull();
    expect(specialDateError("2026-12-01", now)).not.toBeNull();
    expect(specialDateError("2028-01-01", now)).not.toBeNull();
  });
  it("special date window follows the branch timezone, not a fixed offset (Q-11)", () => {
    // 20:00 UTC = Dec 11 01:00 in Karachi, Dec 10 15:00 in New York.
    const now = new Date("2026-12-10T20:00:00Z");
    expect(specialDateError("2026-12-09", now, "Asia/Karachi")).not.toBeNull();
    expect(specialDateError("2026-12-09", now, "America/New_York")).toBeNull();
  });
  it("overnight spill overlaps next day early opening", () => {
    const days = [
      { day: 1, intervals: [{ opensAt: "18:00", closesAt: "02:00" }] },
      { day: 2, intervals: [{ opensAt: "01:00", closesAt: "05:00" }] },
    ];
    const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    expect(weekHoursError(names, days)).toContain("past midnight");
    days[1]!.intervals[0]!.opensAt = "03:00";
    expect(weekHoursError(names, days)).toBeNull();
  });
});
