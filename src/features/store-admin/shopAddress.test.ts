import { describe, expect, it } from "vitest";
import { shopPath, shopUrl, whatsAppShareUrl } from "./shopAddress";

describe("shop address", () => {
  it("is the one /{slug} address", () => {
    expect(shopPath("ahmeds-kitchen")).toBe("/ahmeds-kitchen");
    expect(shopUrl("https://dastarkhwan.pk/", "ahmeds-kitchen")).toBe(
      "https://dastarkhwan.pk/ahmeds-kitchen",
    );
  });

  it("WhatsApp share carries the full address, encoded", () => {
    const url = whatsAppShareUrl("https://dastarkhwan.pk", "ahmeds-kitchen", "Ahmed's Kitchen");
    expect(url.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(url)).toContain("https://dastarkhwan.pk/ahmeds-kitchen");
  });
});
