import { describe, expect, it } from "vitest";
import { hasUsableWhatsAppNumber, normalizeWhatsAppDigits, openStaffWhatsApp, whatsAppContactLink, whatsAppShareLink } from "./whatsapp";

describe("WhatsApp number normalization", () => {
  it("local Pakistani mobile becomes international wa.me digits", () => {
    expect(normalizeWhatsAppDigits("0300 1234567")).toBe("923001234567");
    expect(normalizeWhatsAppDigits("0300-1234567")).toBe("923001234567");
    expect(whatsAppContactLink("03001234567")).toBe("https://wa.me/923001234567");
  });

  it("already-international forms pass through", () => {
    expect(normalizeWhatsAppDigits("+92 300 1234567")).toBe("923001234567");
    expect(normalizeWhatsAppDigits("923001234567")).toBe("923001234567");
  });

  it("missing or unusable numbers hide the action", () => {
    expect(normalizeWhatsAppDigits(null)).toBeNull();
    expect(normalizeWhatsAppDigits("")).toBeNull();
    expect(normalizeWhatsAppDigits("   ")).toBeNull();
    expect(normalizeWhatsAppDigits("12345")).toBeNull();
    expect(normalizeWhatsAppDigits("04235781234")).toBeNull(); // landline shape
    expect(whatsAppContactLink(undefined)).toBeNull();
    expect(hasUsableWhatsAppNumber("0300 1234567")).toBe(true);
    expect(hasUsableWhatsAppNumber("nope")).toBe(false);
  });

  it("only Pakistani-mobile spellings count (mirrors the backend save rule)", () => {
    // Accepted spellings, separators included.
    expect(normalizeWhatsAppDigits("(0300) 1234567")).toBe("923001234567");
    expect(normalizeWhatsAppDigits("+92-300-1234567")).toBe("923001234567");
    expect(normalizeWhatsAppDigits("92 300 1234567")).toBe("923001234567");
    // Foreign numbers are refused even in explicit international form.
    expect(normalizeWhatsAppDigits("+1 555 123 4567")).toBeNull();
    expect(normalizeWhatsAppDigits("+44 20 7946 0958")).toBeNull();
    expect(hasUsableWhatsAppNumber("+971 50 123 4567")).toBe(false);
    // Landlines in any dress: local, and +92 with a landline area code.
    expect(normalizeWhatsAppDigits("+92 42 35781234")).toBeNull();
    expect(normalizeWhatsAppDigits("924235781234")).toBeNull();
    // Letters anywhere poison the whole string, however good the digits.
    expect(normalizeWhatsAppDigits("0300 1234567 ext 5")).toBeNull();
    expect(normalizeWhatsAppDigits("call 03001234567")).toBeNull();
    expect(hasUsableWhatsAppNumber("0300123456a")).toBe(false);
    // Near-misses: short, long, trunk-zero international, 0092 prefix.
    expect(normalizeWhatsAppDigits("0300123456")).toBeNull();
    expect(normalizeWhatsAppDigits("030012345678")).toBeNull();
    expect(normalizeWhatsAppDigits("+03001234567")).toBeNull();
    expect(normalizeWhatsAppDigits("0092 300 1234567")).toBeNull();
    expect(whatsAppContactLink("+1 555 123 4567")).toBeNull();
  });
});

describe("staff WhatsApp open (D-06)", () => {
  function fakeWindow() {
    return { closed: false, opener: null, document: { title: "" }, location: { href: "" }, close() { this.closed = true; } };
  }

  it("pre-opens in the gesture, then navigates to the server link (legacy phone)", async () => {
    const win = fakeWindow();
    const order: string[] = [];
    const outcome = await openStaffWhatsApp({
      preOpen: () => { order.push("preopen"); return win as unknown as Window; },
      fetchLink: async () => { order.push("fetch"); return { url: "https://wa.me/923001234567?text=hi" }; },
      customerPhone: "03001234567",
      customerWhatsAppUrl: null,
    });
    expect(outcome).toBe("opened");
    expect(order).toEqual(["preopen", "fetch"]);
    expect(win.location.href).toContain("wa.me/923001234567");
  });

  it("falls back to the normalized contact link when the endpoint fails", async () => {
    const win = fakeWindow();
    const outcome = await openStaffWhatsApp({
      preOpen: () => win as unknown as Window,
      fetchLink: async () => { throw new Error("down"); },
      customerPhone: "0300 1234567",
    });
    expect(outcome).toBe("opened");
    expect(win.location.href).toBe("https://wa.me/923001234567");
  });

  it("reports blocked when the popup blocker ate the window", async () => {
    const outcome = await openStaffWhatsApp({
      preOpen: () => null,
      fetchLink: async () => ({ url: "https://wa.me/923001234567" }),
      customerPhone: "03001234567",
    });
    expect(outcome).toBe("blocked");
  });
});


describe("WhatsApp share link with prefilled text (activation link)", () => {
  it("sends to the person's own number when usable", () => {
    expect(whatsAppShareLink("0300 1234567", "Open this link: https://x/a?token=t")).toBe(
      "https://wa.me/923001234567?text=Open%20this%20link%3A%20https%3A%2F%2Fx%2Fa%3Ftoken%3Dt",
    );
  });
  it("falls back to the share picker when the number is unusable", () => {
    expect(whatsAppShareLink("042 35770000", "hello")).toBe("https://wa.me/?text=hello");
    expect(whatsAppShareLink(null, "hello")).toBe("https://wa.me/?text=hello");
  });
});
