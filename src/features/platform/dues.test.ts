import { describe, expect, it } from "vitest";
import { duePurposeLabel, duesTotalsByCurrency, duesWhatsAppUrl, invoicePurposeLabel } from "./dues";

describe("duesWhatsAppUrl", () => {
  it("reads the backend's ownerWhatsAppUrl field", () => {
    expect(duesWhatsAppUrl({ ownerWhatsAppUrl: "https://wa.me/923001234567?text=hi" })).toBe(
      "https://wa.me/923001234567?text=hi",
    );
  });

  it("returns null when the backend sent no link (no invented fallback)", () => {
    expect(duesWhatsAppUrl({})).toBeNull();
    expect(duesWhatsAppUrl({ ownerWhatsAppUrl: null })).toBeNull();
    expect(duesWhatsAppUrl({ ownerWhatsAppUrl: "" })).toBeNull();
    expect(duesWhatsAppUrl({ whatsAppUrl: "https://wa.me/1" })).toBeNull();
  });
});

describe("dues plain words (Lane D)", () => {
  it("labels invoice purposes", () => {
    expect(duePurposeLabel("Initial")).toBe("Plan bill — first");
    expect(duePurposeLabel("Commission")).toBe("Commission bill");
    expect(duePurposeLabel("PlanChange")).toBe("Plan bill — plan change");
    // BILL-12 P2-6: unknown purpose degrades to plain generic,
    // never the raw code; known values unchanged.
    expect(duePurposeLabel("SomethingElse")).toBe("Bill");
    expect(invoicePurposeLabel("Commission")).toBe("Commission bill");
    expect(invoicePurposeLabel("SomethingElse")).toBeNull();
    expect(invoicePurposeLabel(null)).toBeNull();
  });
  it("never sums across currencies", () => {
    expect(
      duesTotalsByCurrency([
        { amountDue: 100, currency: "PKR" },
        { amountDue: 50, currency: "PKR" },
        { amountDue: 10, currency: "USD" },
      ]),
    ).toEqual([
      { currency: "PKR", total: 150 },
      { currency: "USD", total: 10 },
    ]);
  });
});
