import { describe, expect, it, vi } from "vitest";
import { copyBranchSettings, type CopyBranchDeps } from "./copyBranch";
import type { BranchDto } from "./api";

const source = {
  id: "src",
  name: "Main",
  dineInEnabled: true,
  takeawayEnabled: true,
  whatsAppOrderingEnabled: false,
} as BranchDto;

function deps(over: Partial<CopyBranchDeps> = {}): CopyBranchDeps {
  return {
    getHours: vi.fn(async () => ({
      weekly: [{ day: 1, intervals: [{ opensAt: "09:00", closesAt: "23:00" }] }],
    })),
    updateHours: vi.fn(async () => ({})),
    updateChannels: vi.fn(async () => ({})),
    getDeliverySettings: vi.fn(async () => ({
      branchId: "src",
      enabled: true,
      deliveryFeeAmount: 150,
      deliveryRadiusKm: 5,
      deliveryAreaType: "radius" as const,
      deliveryPolygon: null,
      branchLatitude: null,
      branchLongitude: null,
    })),
    updateDeliverySettings: vi.fn(async () => ({})),
    ...over,
  };
}

describe("copyBranchSettings (MVP-03)", () => {
  it("copies hours, channels and delivery fee to the new branch", async () => {
    const d = deps();
    const result = await copyBranchSettings(source, "new", d);
    expect(result).toEqual({
      copied: ["opening hours", "ways to order", "delivery fee"],
      failed: [],
      skipped: [],
    });
    expect(d.updateHours).toHaveBeenCalledWith("new", [
      { day: 1, intervals: [{ opensAt: "09:00", closesAt: "23:00" }] },
    ]);
    expect(d.updateChannels).toHaveBeenCalledWith("new", {
      dineInEnabled: true,
      takeawayEnabled: true,
      whatsAppOrderingEnabled: false,
    });
    expect(d.updateDeliverySettings).toHaveBeenCalledWith("new", {
      enabled: true,
      deliveryFeeAmount: 150,
      deliveryRadiusKm: 5,
      deliveryAreaType: "radius",
      deliveryPolygon: null,
    });
  });

  it("never copies a drawn polygon; a failed leg is named, others still copy", async () => {
    const d = deps({
      getDeliverySettings: vi.fn(async () => ({
        branchId: "src",
        enabled: true,
        deliveryFeeAmount: 200,
        deliveryRadiusKm: null,
        deliveryAreaType: "polygon" as const,
        deliveryPolygon: [[1, 2], [3, 4], [5, 6]] as [number, number][],
        branchLatitude: null,
        branchLongitude: null,
      })),
      updateChannels: vi.fn(async () => {
        throw new Error("refused");
      }),
    });
    const result = await copyBranchSettings(source, "new", d);
    expect(result.copied).toEqual(["opening hours", "delivery fee"]);
    expect(result.failed).toEqual(["ways to order"]);
    expect(d.updateDeliverySettings).toHaveBeenCalledWith(
      "new",
      expect.objectContaining({ deliveryPolygon: null, deliveryRadiusKm: null }),
    );
  });
});
