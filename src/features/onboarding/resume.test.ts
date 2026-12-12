import { describe, expect, it } from "vitest";
import { firstIncompleteBranchStep } from "./resume";
import type { BranchDto, DayHours } from "@/features/store-admin/api";
import type { DeliverySettings } from "@/features/delivery/api";

function branch(extra: Partial<BranchDto> = {}): BranchDto {
  return {
    id: "b1",
    name: "Main Branch",
    code: "main",
    isMain: true,
    address: { province: "Punjab", district: "Lahore", city: "Lahore", street: "Main Road" },
    latitude: 31.5,
    longitude: 74.3,
    timezone: "Asia/Karachi",
    dineInEnabled: false,
    takeawayEnabled: true,
    whatsAppOrderingEnabled: false,
    status: "Draft",
    cashAtCounterEnabled: true,
    cashOnDeliveryEnabled: false,
    manualTransferEnabled: false,
    tableSessionLifetimeHours: 4,
    ...extra,
  };
}

function delivery(extra: Partial<DeliverySettings> = {}): DeliverySettings {
  return {
    branchId: "b1",
    enabled: false,
    deliveryFeeAmount: 0,
    deliveryRadiusKm: null,
    deliveryAreaType: "radius",
    deliveryPolygon: null,
    branchLatitude: 31.5,
    branchLongitude: 74.3,
    ...extra,
  };
}

const hours: DayHours[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
  day,
  intervals: [{ opensAt: "09:00:00", closesAt: "23:00:00" }],
}));
const noHours: DayHours[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, intervals: [] }));

describe("firstIncompleteBranchStep (onboarding resume)", () => {
  it("complete branch resumes past the branch steps", () => {
    expect(firstIncompleteBranchStep(branch(), hours, delivery())).toBeNull();
  });

  it("channels never saved resumes at step 7, not the first-item step", () => {
    expect(
      firstIncompleteBranchStep(branch({ takeawayEnabled: false }), hours, delivery()),
    ).toBe(7);
  });

  it("hours never saved resumes at step 6", () => {
    expect(firstIncompleteBranchStep(branch(), noHours, delivery())).toBe(6);
    expect(firstIncompleteBranchStep(branch(), [], delivery())).toBe(6);
  });

  it("missing pin or address resumes at step 5 before hours/channels", () => {
    expect(firstIncompleteBranchStep(branch({ latitude: null }), noHours, delivery())).toBe(5);
    expect(
      firstIncompleteBranchStep(branch({ address: { city: "Lahore" } }), hours, delivery()),
    ).toBe(5);
  });

  it("delivery on without a distance resumes at step 7; polygon area satisfies it", () => {
    expect(
      firstIncompleteBranchStep(branch(), hours, delivery({ enabled: true })),
    ).toBe(7);
    expect(
      firstIncompleteBranchStep(
        branch(),
        hours,
        delivery({ enabled: true, deliveryRadiusKm: 5 }),
      ),
    ).toBeNull();
    expect(
      firstIncompleteBranchStep(
        branch(),
        hours,
        delivery({ enabled: true, deliveryAreaType: "polygon" }),
      ),
    ).toBeNull();
  });

  it("unknown delivery settings (null) resume at step 7, never silently past it", () => {
    expect(firstIncompleteBranchStep(branch(), hours, null)).toBe(7);
  });

  it("unknown hours (null) does not block on step 6 — caller waits for the answer", () => {
    expect(firstIncompleteBranchStep(branch(), null, delivery())).toBeNull();
  });
});
