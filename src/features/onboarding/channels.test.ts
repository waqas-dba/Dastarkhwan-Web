import { describe, expect, it } from "vitest";
import { channelAvailability, planChannelSummary } from "./channels";

describe("channelAvailability (UX-007)", () => {
  it("boolean true includes; absent, false and unset all refuse like the backend gate", () => {
    const availability = channelAvailability([
      { featureKey: "ordering.takeaway", booleanValue: true },
      { featureKey: "ordering.delivery", booleanValue: false },
      { featureKey: "ordering.dine_in" },
      // ordering.whatsapp absent entirely
    ]);
    expect(availability).toEqual({
      takeaway: "included",
      delivery: "not-included",
      dineIn: "not-included",
      whatsApp: "not-included",
    });
  });

  it("an empty list the API did send means nothing is included", () => {
    expect(channelAvailability([])).toEqual({
      takeaway: "not-included",
      delivery: "not-included",
      dineIn: "not-included",
      whatsApp: "not-included",
    });
  });

  it("an unreadable list is unknown for every channel — never a false disable", () => {
    for (const missing of [undefined, null]) {
      expect(channelAvailability(missing)).toEqual({
        takeaway: "unknown",
        delivery: "unknown",
        dineIn: "unknown",
        whatsApp: "unknown",
      });
    }
  });
});

describe("planChannelSummary (Step 4)", () => {
  it("names included and not-included ways in plain words", () => {
    expect(
      planChannelSummary([
        { featureKey: "ordering.takeaway", booleanValue: true },
        { featureKey: "ordering.delivery", booleanValue: true },
      ]),
    ).toEqual({ known: true, included: ["Takeaway", "Delivery"], notIncluded: ["Dine-in", "WhatsApp"] });
  });

  it("no list sent = not known, nothing claimed", () => {
    expect(planChannelSummary(undefined)).toEqual({ known: false, included: [], notIncluded: [] });
  });
});
