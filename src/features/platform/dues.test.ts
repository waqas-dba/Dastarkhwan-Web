import { describe, expect, it } from "vitest";
import { duesWhatsAppUrl } from "./dues";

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
