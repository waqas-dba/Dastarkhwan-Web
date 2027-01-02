import { describe, expect, it } from "vitest";
import {
  firstItemPriceError,
  isPlausiblePhone,
  isReservedSlug,
  isValidWhatsAppNumber,
} from "./validation";

describe("isPlausiblePhone (mirrors the backend plausible-contact rule)", () => {
  it("accepts Pakistani mobile formats", () => {
    expect(isPlausiblePhone("0300 1234567")).toBe(true);
    expect(isPlausiblePhone("03001234567")).toBe(true);
    expect(isPlausiblePhone("+92 300 1234567")).toBe(true);
    expect(isPlausiblePhone("+92-300-1234567")).toBe(true);
  });

  it("rejects empty, too short, too long and non-numeric input", () => {
    expect(isPlausiblePhone("")).toBe(false);
    expect(isPlausiblePhone("   ")).toBe(false);
    expect(isPlausiblePhone("12345")).toBe(false);
    expect(isPlausiblePhone("0300-123456789012345")).toBe(false);
    expect(isPlausiblePhone("call me")).toBe(false);
    expect(isPlausiblePhone("0300 12345a7")).toBe(false);
  });
});

describe("isValidWhatsAppNumber (mirrors the backend WhatsApp save rule)", () => {
  it("accepts Pakistani-mobile spellings only", () => {
    expect(isValidWhatsAppNumber("0300 1234567")).toBe(true);
    expect(isValidWhatsAppNumber("923001234567")).toBe(true);
    expect(isValidWhatsAppNumber("+92 300 1234567")).toBe(true);
    expect(isValidWhatsAppNumber("+92-300-1234567")).toBe(true);
  });

  it("rejects landlines and foreign numbers the contact-phone rule allows", () => {
    expect(isPlausiblePhone("042 35781234")).toBe(true); // contact phone: fine
    expect(isValidWhatsAppNumber("042 35781234")).toBe(false);
    expect(isValidWhatsAppNumber("+92 42 35781234")).toBe(false);
    expect(isPlausiblePhone("+1 555 123 4567")).toBe(true); // contact phone: fine
    expect(isValidWhatsAppNumber("+1 555 123 4567")).toBe(false);
    expect(isValidWhatsAppNumber("")).toBe(false);
    expect(isValidWhatsAppNumber("0300 1234567 ext 5")).toBe(false);
  });
});

describe("firstItemPriceError (price required; mirrors catalog ValidateMoney)", () => {
  it("requires a price — empty used to dead-end onboarding step 7", () => {
    expect(firstItemPriceError("")).toMatch(/Please write the price/);
    expect(firstItemPriceError("   ")).toMatch(/Please write the price/);
  });

  it("accepts whole and two-decimal prices, rejects the rest", () => {
    expect(firstItemPriceError("450")).toBeNull();
    expect(firstItemPriceError("450.50")).toBeNull();
    expect(firstItemPriceError("0")).toBeNull();
    expect(firstItemPriceError("450.505")).not.toBeNull();
    expect(firstItemPriceError("-10")).not.toBeNull();
    expect(firstItemPriceError("abc")).not.toBeNull();
  });
});

describe("isReservedSlug (mirrors backend ReservedSlugs)", () => {
  it("flags platform words a shop name can slugify to", () => {
    for (const slug of ["admin", "app", "login", "platform", "s", "www", "menu", "checkout", "order", "branches", "hours", "about", "ordering-terms", "faq", "how-it-works", "design-system", "verify-email", "forgot-password", "reset-password", "activate-employee", "change-password", "google", "contact", "pricing", "features", "privacy", "terms", "t"]) {
      expect(isReservedSlug(slug), slug).toBe(true);
    }
    expect(isReservedSlug("ahmeds-kitchen")).toBe(false);
  });
});
