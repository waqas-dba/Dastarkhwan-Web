import { describe, expect, it } from "vitest";
import { cashSentence, channelAvailability, impliedCash, planChannelSummary } from "./channels";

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

describe("planChannelSummary (Step 3)", () => {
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

describe("impliedCash (D4d picture cards)", () => {
  const none = { takeaway: false, delivery: false, dineIn: false, whatsApp: false };
  it("counter ways imply cash at counter; delivery implies cash on delivery", () => {
    expect(impliedCash({ ...none, takeaway: true })).toEqual({ cashAtCounter: true, cashOnDelivery: false });
    expect(impliedCash({ ...none, dineIn: true })).toEqual({ cashAtCounter: true, cashOnDelivery: false });
    expect(impliedCash({ ...none, whatsApp: true })).toEqual({ cashAtCounter: true, cashOnDelivery: false });
    expect(impliedCash({ ...none, delivery: true })).toEqual({ cashAtCounter: false, cashOnDelivery: true });
    expect(impliedCash({ takeaway: true, delivery: true, dineIn: false, whatsApp: false }))
      .toEqual({ cashAtCounter: true, cashOnDelivery: true });
    expect(impliedCash(none)).toEqual({ cashAtCounter: false, cashOnDelivery: false });
  });
  it("sentence names the cash ways, or null when no way is chosen", () => {
    expect(cashSentence({ ...none, delivery: true })).toMatch(/cash on delivery/);
    expect(cashSentence(none)).toBeNull();
    // WhatsApp has no backend cash guard: the sentence must read as
    // our default, never as a requirement.
    expect(cashSentence({ ...none, whatsApp: true })).toMatch(/we will turn on cash at the counter/);
  });
});
