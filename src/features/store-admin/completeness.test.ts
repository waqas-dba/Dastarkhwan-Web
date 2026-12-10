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
  businessType: 0,
  taxRatePercent: 0,
  serviceChargeRatePercent: 0,
} as StoreDto;

const branch = {
  id: "b1",
  name: "Main",
  code: "main",
  isMain: true,
  address: { province: "Punjab", district: "Lahore", city: "Lahore", street: "Main St" },
  latitude: 31.5,
  longitude: 74.3,
  timezone: "Asia/Karachi",
  dineInEnabled: false,
  takeawayEnabled: true,
  whatsAppOrderingEnabled: false,
  deliveryEnabled: true,
  status: 0,
  deliveryFeeAmount: 150,
  deliveryRadiusKm: 5,
  deliveryAreaType: "radius",
  deliveryPolygon: null,
  cashAtCounterEnabled: true,
  cashOnDeliveryEnabled: false,
  manualTransferEnabled: false,
  tableSessionLifetimeHours: 12,
} as BranchDto;

const hours = {
  timezone: "Asia/Karachi",
  weekly: [{ day: 1, intervals: [{ opensAt: "09:00:00", closesAt: "22:00:00" }] }],
  specialDates: [],
};

describe("branchChecklist mirrors the backend gate", () => {
  it("complete branch passes every item", () => {
    expect(checklistComplete(branchChecklist(store, branch, hours))).toBe(true);
  });
  it("bare draft branch names pin, hours, channel and delivery area", () => {
    const bare = {
      ...branch,
      address: {},
      latitude: null,
      longitude: null,
      takeawayEnabled: false,
      deliveryRadiusKm: null,
    } as BranchDto;
    const missing = branchChecklist(store, bare, undefined)
      .filter((i) => !i.done)
      .map((i) => i.id);
    // Delivery stays enabled, so "channel" is done but its area is missing.
    expect(missing).toEqual(["address", "pin", "hours", "delivery-area"]);
  });
  it("polygon mode needs the drawn ring, not a radius", () => {
    const poly = { ...branch, deliveryAreaType: "polygon", deliveryPolygon: null } as BranchDto;
    expect(branchChecklist(store, poly, hours).find((i) => i.id === "delivery-area")?.done).toBe(false);
    const drawn = {
      ...poly,
      deliveryPolygon: [
        [31.5, 74.3],
        [31.6, 74.3],
        [31.6, 74.4],
      ],
    } as BranchDto;
    expect(branchChecklist(store, drawn, hours).find((i) => i.id === "delivery-area")?.done).toBe(true);
  });
});

describe("storeChecklist", () => {
  it("draft shop with no open branch is not ready", () => {
    const items = storeChecklist(store, [branch], { menuReady: true, planActive: true });
    expect(items.find((i) => i.id === "branch-open")?.done).toBe(false);
    expect(checklistComplete(items)).toBe(false);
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
