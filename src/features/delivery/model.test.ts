import { describe, expect, it } from "vitest";
import {
  canReadDeliverySettings,
  deliveryActions,
  deliveryPinRequired,
  deliverySettingsBody,
  deliverySettingsProblem,
  failureReasonText,
  isOrderReady,
  mapsLink,
} from "./model";
import { normalizeDeliveryBoard, type DeliveryOrderDetail } from "./api";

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

describe("delivery order detail contract (M4)", () => {
  it("is { job, history, order } — the backend DeliveryOrderDetailDto shape", () => {
    // Typed fixture: tsc fails if api.ts drifts from the backend DTO.
    const detail: DeliveryOrderDetail = {
      job: {
        orderId: "o1",
        branchId: "b1",
        status: 3,
        assignedRiderUserId: "r1",
        assignedRiderAtUtc: "2026-12-12T10:05:00Z",
        assignedRiderByUserId: "u1",
        dispatchedAtUtc: "2026-12-12T10:10:00Z",
        deliveredAtUtc: null,
        createdAtUtc: "2026-12-12T10:00:00Z",
        updatedAtUtc: "2026-12-12T10:10:00Z",
        concurrencyStamp: "c1",
      },
      history: [
        {
          id: "h1",
          orderId: "o1",
          fromStatus: 2,
          toStatus: 3,
          reason: null,
          actorUserId: "u1",
          createdAtUtc: "2026-12-12T10:10:00Z",
        },
      ],
      order: {
        orderId: "o1",
        tenantId: "t1",
        branchId: "b1",
        orderNumber: "1001",
        orderType: "Delivery",
        orderStatus: "Ready",
        isTerminal: false,
        customerName: "Ali",
        customerPhone: "03001234567",
        deliveryAddress: "House 4",
        deliveryInstructions: null,
        deliveryLatitude: 31.51,
        deliveryLongitude: 74.31,
        total: 1250,
        currency: "PKR",
        deliveryCharge: 150,
        createdAtUtc: "2026-12-12T10:00:00Z",
      },
    };
    expect(detail.job.status).toBe(3);
    expect(detail.history[0]?.toStatus).toBe(3);
    expect(detail.order.orderNumber).toBe("1001");
  });
});

describe("deliveryPinRequired", () => {
  it("mirrors the backend geo-validation opt-in", () => {
    // Type defaults to "radius" with no radius = no restriction, no pin.
    expect(deliveryPinRequired({ deliveryAreaType: "radius", deliveryRadiusKm: null })).toBe(false);
    expect(deliveryPinRequired({ deliveryAreaType: "radius", deliveryRadiusKm: 5 })).toBe(true);
    expect(deliveryPinRequired({ deliveryAreaType: "polygon", deliveryRadiusKm: null })).toBe(true);
    // Unknown settings never force a pin; the server still checks.
    expect(deliveryPinRequired(null)).toBe(false);
    expect(deliveryPinRequired(undefined)).toBe(false);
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
    expect(mapsLink(31.5, 74.3)).toContain("query=31.5,74.3");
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
