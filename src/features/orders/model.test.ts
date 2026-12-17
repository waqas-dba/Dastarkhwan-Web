import { describe, expect, it } from "vitest";
import {
  dateRangeWindow,
  dineInTableLabel,
  dineInVerificationOutcomeLabel,
  dineInVerificationPolicyLabel,
  discountProblem,
  discountedPreview,
  fulfillmentLabel,
  isPakistaniMobile,
  itemEligible,
  orderChannelLabel,
  orderTypeLabel,
  paymentStatusLabel,
  zonedDayWindow,
} from "./model";

describe("plain enum labels", () => {
  it("never shows raw backend enum names", () => {
    expect(orderTypeLabel(1)).toBe("Walk-in");
    expect(orderTypeLabel("DineIn")).toBe("Dine-in");
    expect(orderChannelLabel(1)).toBe("Counter / phone");
    expect(paymentStatusLabel(0)).toBe("Not paid yet");
    expect(fulfillmentLabel(2)).toBe("Waiting to send out");
    expect(fulfillmentLabel("DeliveryFailed")).toBe("Delivery failed");
  });
});

describe("dine-in table identity + verification words", () => {
  it("names the table, or nothing when there is no table", () => {
    expect(dineInTableLabel({ tableName: "Table 4" })).toBe("Dine-in · Table 4");
    expect(dineInTableLabel({ tableName: "  " })).toBeNull();
    expect(dineInTableLabel({ tableName: null })).toBeNull();
    expect(dineInTableLabel({})).toBeNull();
  });

  it("verification outcome and policy in plain words", () => {
    expect(dineInVerificationOutcomeLabel("verified")).toMatch(/inside the restaurant/);
    expect(dineInVerificationOutcomeLabel("denied")).toMatch(/not shared/);
    expect(dineInVerificationOutcomeLabel("accuracy_too_low")).toMatch(/not exact enough/);
    expect(dineInVerificationOutcomeLabel("outside_area")).toMatch(/outside/);
    expect(dineInVerificationOutcomeLabel("qr_only")).toMatch(/no location check/);
    expect(dineInVerificationOutcomeLabel(null)).toBeNull();
    // Unknown backend words are humanised, never raw snake_case.
    expect(dineInVerificationOutcomeLabel("some_new_state")).toBe(
      "Location check: Some new state",
    );
    expect(dineInVerificationPolicyLabel("strict")).toBe("QR + strict location check");
    expect(dineInVerificationPolicyLabel("check")).toBe("QR + location check");
    expect(dineInVerificationPolicyLabel(null)).toBeNull();
  });
});

describe("isPakistaniMobile", () => {
  it("accepts local and international forms", () => {
    for (const ok of ["03001234567", "+92 300 1234567", "923001234567", "(0300) 123.4567"])
      expect(isPakistaniMobile(ok)).toBe(true);
    // The backend normalizer refuses these spellings — the UI must too.
    for (const bad of ["00923001234567", "3001234567", "+03001234567"])
      expect(isPakistaniMobile(bad)).toBe(false);
  });
  it("rejects landlines and short numbers", () => {
    for (const bad of ["04235781234", "0300123", "", "abcdefghijk"]) expect(isPakistaniMobile(bad)).toBe(false);
  });
});

describe("discountProblem", () => {
  it("mirrors backend rules", () => {
    expect(discountProblem("0", "", "", 1000)).toBeNull();
    expect(discountProblem("1", "", "staff", 1000)).toMatch(/how much/);
    expect(discountProblem("1", "101", "staff", 1000)).toMatch(/100%/);
    expect(discountProblem("2", "1001", "staff", 1000)).toMatch(/food total/);
    expect(discountProblem("1", "10.123", "staff", 1000)).toMatch(/2 decimal/);
    expect(discountProblem("1", "10", " ", 1000)).toMatch(/why/);
    expect(discountProblem("1", "10", "regular", 1000)).toBeNull();
  });
  it("previews the discounted total", () => {
    expect(discountedPreview(1000, "1", "10")).toBe(900);
    expect(discountedPreview(1000, "2", "1500")).toBe(0);
    expect(discountedPreview(1000, "0", "")).toBe(1000);
  });
});

describe("itemEligible", () => {
  const item = { takeaway: true, delivery: false, whatsAppOrdering: false, dineIn: true };
  it("filters by channel/type legs", () => {
    expect(itemEligible(item, "1", "0")).toBe(true);
    expect(itemEligible(item, "1", "2")).toBe(false); // delivery flag off
    expect(itemEligible(item, "2", "0")).toBe(false); // whatsapp flag off
    expect(itemEligible({ ...item, delivery: true, whatsAppOrdering: true }, "2", "2")).toBe(true);
  });
});

describe("zonedDayWindow", () => {
  it("today in Karachi starts 19:00 UTC the day before", () => {
    // 2026-12-10 21:30 PKT = 16:30 UTC
    const w = zonedDayWindow(new Date("2026-12-10T16:30:00Z"));
    expect(w.fromUtc).toBe("2026-12-09T19:00:00.000Z");
    expect(w.toUtc).toBe("2026-12-10T19:00:00.000Z");
  });
  it("early morning PKT still belongs to the PKT day", () => {
    // 2026-12-11 02:00 PKT = 2026-12-10 21:00 UTC
    const w = zonedDayWindow(new Date("2026-12-10T21:00:00Z"));
    expect(w.fromUtc).toBe("2026-12-10T19:00:00.000Z");
  });
  it("date range is end-exclusive", () => {
    expect(dateRangeWindow("2026-12-01", "2026-12-01")).toEqual({
      fromUtc: "2026-11-30T19:00:00.000Z",
      toUtc: "2026-12-01T19:00:00.000Z",
    });
  });
});
