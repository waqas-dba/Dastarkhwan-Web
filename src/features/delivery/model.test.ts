import { describe, expect, it } from "vitest";
import {
  canReadDeliverySettings,
  deliveryActions,
  deliveryAreaUnavailable,
  deliveryCheckReason,
  deliveryPinRequired,
  deliverySettingsBody,
  deliverySettingsProblem,
  failureReasonText,
  isOrderReady,
  mapsLink,
} from "./model";
import { normalizeDeliveryBoard } from "./api";

describe("canReadDeliverySettings (M2)", () => {
  it("store.manage OR orders.view may read; neither may not", () => {
    const withPerms =
      (...perms: string[]) =>
      (p: string) =>
        perms.includes(p);
    expect(canReadDeliverySettings(withPerms("store.manage"))).toBe(true);
    expect(canReadDeliverySettings(withPerms("orders.view"))).toBe(true);
    expect(canReadDeliverySettings(withPerms("orders.create"))).toBe(false);
    expect(canReadDeliverySettings(withPerms())).toBe(false);
  });
});


describe("deliveryPinRequired", () => {
  it("mirrors the backend geo-validation opt-in", () => {
    // Type defaults to "radius" with no radius = no area, no pin.
    expect(deliveryPinRequired({ deliveryAreaType: "radius", deliveryRadiusKm: null, deliveryPolygon: null })).toBe(false);
    expect(deliveryPinRequired({ deliveryAreaType: "radius", deliveryRadiusKm: 5, deliveryPolygon: null })).toBe(true);
    const ring: [number, number][] = [[31.5, 74.34], [31.5, 74.38], [31.54, 74.38]];
    expect(deliveryPinRequired({ deliveryAreaType: "polygon", deliveryRadiusKm: null, deliveryPolygon: ring })).toBe(true);
    // Malformed legacy ring (< 3 points) is no area: no pin could
    // match, and a stale saved distance behind it revives nothing.
    expect(deliveryPinRequired({ deliveryAreaType: "polygon", deliveryRadiusKm: 5, deliveryPolygon: ring.slice(0, 2) })).toBe(false);
    expect(deliveryPinRequired({ deliveryAreaType: "polygon", deliveryRadiusKm: 5, deliveryPolygon: null })).toBe(false);
    // Unknown settings never force a pin; the server still checks.
    expect(deliveryPinRequired(null)).toBe(false);
    expect(deliveryPinRequired(undefined)).toBe(false);
  });
});

describe("deliveryAreaUnavailable (E-04)", () => {
  const base = { enabled: true, deliveryAreaType: "radius" as const, deliveryRadiusKm: null, deliveryPolygon: null };
  it("no zone and no legacy area, or all zones off, is unavailable", () => {
    expect(deliveryAreaUnavailable({ ...base, zones: [] })).toBe(true);
    expect(deliveryAreaUnavailable({ ...base, deliveryRadiusKm: 5, zones: [{ isActive: false }] })).toBe(true);
    expect(deliveryAreaUnavailable({ ...base, zones: [{ isActive: true }] })).toBe(false);
    expect(deliveryAreaUnavailable({ ...base, deliveryRadiusKm: 5, zones: [] })).toBe(false);
    // Malformed legacy polygon + stale distance: still unavailable.
    expect(deliveryAreaUnavailable({
      ...base, deliveryAreaType: "polygon" as const, deliveryRadiusKm: 5,
      deliveryPolygon: [[31.5, 74.34], [31.54, 74.38]] as [number, number][], zones: [],
    })).toBe(true);
    expect(deliveryAreaUnavailable({ ...base, enabled: false, zones: [] })).toBe(false);
    expect(deliveryAreaUnavailable(null)).toBe(false);
  });
});

describe("board step gating", () => {
  it("only a Ready order may move", () => {
    expect(isOrderReady(3)).toBe(true);
    expect(isOrderReady("Ready")).toBe(true);
    expect(isOrderReady(2)).toBe(false);
    expect(isOrderReady("Preparing")).toBe(false);
  });
  it("actions per delivery step", () => {
    expect(deliveryActions(2)).toEqual({ sendOut: true, delivered: false, failed: true });
    expect(deliveryActions(3)).toEqual({ sendOut: false, delivered: true, failed: true });
    expect(deliveryActions(5)).toEqual({ sendOut: true, delivered: false, failed: false });
    expect(deliveryActions(4)).toEqual({ sendOut: false, delivered: false, failed: false });
  });
});

describe("failure reason pick-list", () => {
  it("plain words, note appended, Other uses the note", () => {
    expect(failureReasonText("Customer not available", "")).toBe("Customer not available");
    expect(failureReasonText("Wrong address", " house 4, not 40 ")).toBe(
      "Wrong address — house 4, not 40",
    );
    expect(failureReasonText("Other", "Road closed")).toBe("Road closed");
    expect(failureReasonText("Other", "")).toBe("Other");
  });
});

describe("mapsLink", () => {
  it("only with a pin", () => {
    // OSM directions, never Google (binding Leaflet + OSM rule): the
    // customer's precise pin must not be sent to Google Maps.
    expect(mapsLink(31.5, 74.3)).toBe(
      "https://www.openstreetmap.org/directions?to=31.5%2C74.3",
    );
    expect(mapsLink(31.5, 74.3)).not.toContain("google");
    expect(mapsLink(null, 74.3)).toBeNull();
  });
});

describe("delivery settings validation + save payload", () => {
  const form = {
    enabled: true,
    fee: "150",
    areaType: "radius" as const,
    radiusKm: 5,
    polygon: null,
    hasBranchPin: true,
  };
  it("accepts a good form and builds the exact PUT body", () => {
    expect(deliverySettingsProblem(form)).toBeNull();
    expect(deliverySettingsBody(form, { deliveryRadiusKm: 9 })).toEqual({
      enabled: true,
      deliveryFeeAmount: 150,
      deliveryRadiusKm: 5,
      deliveryAreaType: "radius",
      deliveryPolygon: null,
    });
  });
  it("fee and radius rules are plain-words", () => {
    expect(deliverySettingsProblem({ ...form, fee: "-1" })).toMatch(/delivery fee/);
    expect(deliverySettingsProblem({ ...form, fee: "10.123" })).toMatch(/2 numbers after the dot/);
    expect(deliverySettingsProblem({ ...form, radiusKm: 0 })).toMatch(/more than 0 km/);
    expect(deliverySettingsProblem({ ...form, hasBranchPin: false })).toMatch(/pin on your branch/);
  });
  it("polygon mode needs a drawn area and keeps the saved distance", () => {
    const poly = { ...form, areaType: "polygon" as const, radiusKm: null };
    expect(deliverySettingsProblem(poly)).toMatch(/Draw your delivery area/);
    const drawn = {
      ...poly,
      polygon: [
        [31.5, 74.3],
        [31.6, 74.3],
        [31.6, 74.4],
      ] as [number, number][],
    };
    expect(deliverySettingsProblem(drawn)).toBeNull();
    expect(deliverySettingsBody(drawn, { deliveryRadiusKm: 7 })).toEqual({
      enabled: true,
      deliveryFeeAmount: 150,
      deliveryRadiusKm: 7,
      deliveryAreaType: "polygon",
      deliveryPolygon: drawn.polygon,
    });
  });
});

describe("delivery board truncation signal (D-04)", () => {
  it("bare array (pre-cap contract) is complete, not truncated", () => {
    const board = normalizeDeliveryBoard([{ orderId: "o1" }, { orderId: "o2" }]);
    expect(board.items).toHaveLength(2);
    expect(board.total).toBe(2);
    expect(board.truncated).toBe(false);
  });

  it("envelope with total/truncated is consumed", () => {
    const board = normalizeDeliveryBoard({ items: [{ orderId: "o1" }], total: 250, truncated: true });
    expect(board.items).toHaveLength(1);
    expect(board.total).toBe(250);
    expect(board.truncated).toBe(true);
  });

  it("bare array + truncation headers (backend D-04 shape) is consumed", () => {
    const headers = new Headers({
      "X-Delivery-Board-Total-Active": "250",
      "X-Delivery-Board-Truncated": "true",
    });
    const board = normalizeDeliveryBoard([{ orderId: "o1" }], headers);
    expect(board.total).toBe(250);
    expect(board.truncated).toBe(true);
  });

  it("total larger than items implies truncation even without the flag", () => {
    expect(normalizeDeliveryBoard({ items: [], totalCount: 3 }).truncated).toBe(true);
    expect(normalizeDeliveryBoard(null)).toEqual({ items: [], total: 0, truncated: false });
  });
});

describe("deliveryCheckReason (canonical quote reasonCode)", () => {
  it("no_delivery_area is a shop setup problem, never outside-the-area", () => {
    const msg = deliveryCheckReason({ reasonCode: "no_delivery_area", message: "" });
    expect(msg).toMatch(/no delivery area turned on/);
    expect(msg).not.toMatch(/outside the delivery area/);
    expect(msg).toMatch(/pickup/);
  });
  it("out_of_area names the pin; unknown code falls back to server message", () => {
    expect(deliveryCheckReason({ reasonCode: "out_of_area", message: "" })).toMatch(/outside the delivery area/);
    expect(deliveryCheckReason({ reasonCode: "something_new", message: "Server words." })).toBe("Server words.");
    expect(deliveryCheckReason({ reasonCode: "something_new", message: "" })).toMatch(/cannot be saved as delivery/);
  });
});

import { pointInPolygon, testAddressVerdict, zoneColour } from "./model";

describe("test address verdict (overlap = any ON area, one fee)", () => {
  const pin = { lat: 31.52, lng: 74.36 };
  const circle = { name: "Near", shapeType: "circle" as const, polygon: null, radiusKm: 3, isActive: true };
  const drawn = {
    name: "DHA", shapeType: "polygon" as const, radiusKm: null, isActive: true,
    polygon: [[31.5, 74.34], [31.5, 74.38], [31.54, 74.38], [31.54, 74.34]] as [number, number][],
  };
  it("inside two ON areas lists both; edge counts inside", () => {
    const v = testAddressVerdict([circle, drawn], pin, pin);
    expect(v.kind).toBe("inside");
    if (v.kind === "inside") expect(v.areas).toEqual(["Near", "DHA"]);
    expect(pointInPolygon({ lat: 31.5, lng: 74.36 }, drawn.polygon)).toBe(true);
  });
  it("OFF-only is amber verdict; outside is refusal", () => {
    expect(testAddressVerdict([{ ...circle, isActive: false }], pin, pin).kind).toBe("off-only");
    expect(testAddressVerdict([circle], { lat: 32.5, lng: 74.36 }, pin).kind).toBe("outside");
  });
  it("colours are stable per area index", () => {
    expect(zoneColour(0)).not.toBe(zoneColour(1));
    expect(zoneColour(8)).toBe(zoneColour(0));
  });
});
