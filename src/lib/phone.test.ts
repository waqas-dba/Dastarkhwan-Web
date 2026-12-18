import { describe, expect, it } from "vitest";
import { isValidMobile, normalizeMobile } from "./phone";
import { normalizeWhatsAppDigits } from "./whatsapp";
import { isValidPkMobile } from "@/features/storefront/orderType";

/** Q-16 (L10-14): one validator behind WhatsApp + storefront checks. */
describe("normalizeMobile", () => {
  it("normalizes the three Pakistani spellings to E.164", () => {
    expect(normalizeMobile("0300 1234567")).toBe("+923001234567");
    expect(normalizeMobile("923001234567")).toBe("+923001234567");
    expect(normalizeMobile("+92-300-1234567")).toBe("+923001234567");
  });
  it("rejects landlines, foreign numbers and junk", () => {
    expect(normalizeMobile("04235781234")).toBeNull();
    expect(normalizeMobile("+14155552671")).toBeNull();
    expect(normalizeMobile("abc123")).toBeNull();
    expect(normalizeMobile(null)).toBeNull();
  });
  it("delegates agree with the shared rule", () => {
    expect(normalizeWhatsAppDigits("0300 1234567")).toBe("923001234567");
    expect(isValidPkMobile("0300 1234567")).toBe(true);
    expect(isValidMobile("04235781234")).toBe(false);
  });
});
