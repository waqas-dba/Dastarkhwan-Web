import { describe, expect, it } from "vitest";
import { firstIncompleteBranchStep } from "./resume";
import type { BranchDto, DayHours } from "@/features/store-admin/api";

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
    deliveryEnabled: false,
    status: "Draft",
    deliveryFeeAmount: 0,
    deliveryRadiusKm: null,
    deliveryAreaType: null,
    cashAtCounterEnabled: true,
    cashOnDeliveryEnabled: false,
    manualTransferEnabled: false,
    tableSessionLifetimeHours: 4,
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
    expect(firstIncompleteBranchStep(branch(), hours)).toBeNull();
  });

  it("channels never saved resumes at step 7, not the first-item step", () => {
    expect(
      firstIncompleteBranchStep(branch({ takeawayEnabled: false }), hours),
    ).toBe(7);
  });

  it("hours never saved resumes at step 6", () => {
    expect(firstIncompleteBranchStep(branch(), noHours)).toBe(6);
    expect(firstIncompleteBranchStep(branch(), [])).toBe(6);
  });

  it("missing pin or address resumes at step 5 before hours/channels", () => {
    expect(firstIncompleteBranchStep(branch({ latitude: null }), noHours)).toBe(5);
    expect(
      firstIncompleteBranchStep(branch({ address: { city: "Lahore" } }), hours),
    ).toBe(5);
  });

  it("delivery on without a distance resumes at step 7; polygon area satisfies it", () => {
    expect(
      firstIncompleteBranchStep(
        branch({ deliveryEnabled: true, deliveryRadiusKm: null }),
        hours,
      ),
    ).toBe(7);
    expect(
      firstIncompleteBranchStep(
        branch({ deliveryEnabled: true, deliveryRadiusKm: 5 }),
        hours,
      ),
    ).toBeNull();
    expect(
      firstIncompleteBranchStep(
        branch({ deliveryEnabled: true, deliveryAreaType: "polygon" }),
        hours,
      ),
    ).toBeNull();
  });

  it("unknown hours (null) does not block on step 6 — caller waits for the answer", () => {
    expect(firstIncompleteBranchStep(branch(), null)).toBeNull();
  });
});
