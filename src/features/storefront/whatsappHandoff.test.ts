import { describe, expect, it } from "vitest";
import { hasOrderWhatsApp, orderWhatsAppNumber } from "./whatsappHandoff";

/* PS-06: one gating rule everywhere, mirroring the server
   (branch number ?? store number, then usability). */
describe("orderWhatsAppNumber (branch → store, server rule)", () => {
  it("branch number wins over the store number", () => {
    expect(orderWhatsAppNumber("0321 7778888", "+923001234567")).toBe("0321 7778888");
  });

  it("store-only number is used when the branch has none", () => {
    expect(orderWhatsAppNumber(null, "+923001234567")).toBe("+923001234567");
    expect(orderWhatsAppNumber(undefined, "0300 1234567")).toBe("0300 1234567");
    expect(orderWhatsAppNumber("  ", "+923001234567")).toBe("+923001234567");
    expect(hasOrderWhatsApp(null, "+923001234567")).toBe(true);
  });

  it("present-but-unusable branch number does NOT fall through to the store", () => {
    // Server: branch?.WhatsAppNumber ?? store — a landline override is
    // chosen, link composition fails, 404. The UI must agree.
    expect(orderWhatsAppNumber("04235781234", "+923001234567")).toBeNull();
    expect(hasOrderWhatsApp("04235781234", "+923001234567")).toBe(false);
  });

  it("Q-02/D-171: handoff eligibility false suppresses even a good number; unknown attempts", () => {
    expect(hasOrderWhatsApp(null, "+923001234567", false)).toBe(false);
    expect(hasOrderWhatsApp(null, "+923001234567", true)).toBe(true);
    // Older backend (absent flag): number rule decides, server final.
    expect(hasOrderWhatsApp(null, "+923001234567", undefined)).toBe(true);
    expect(hasOrderWhatsApp(null, "+923001234567", null)).toBe(true);
  });

  it("no number anywhere (or only unusable ones) means no handoff", () => {
    expect(orderWhatsAppNumber(null, null)).toBeNull();
    expect(orderWhatsAppNumber(undefined, undefined)).toBeNull();
    expect(orderWhatsAppNumber(null, "04235781234")).toBeNull();
  });
});
