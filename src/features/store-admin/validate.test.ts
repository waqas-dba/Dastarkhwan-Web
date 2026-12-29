import { describe, expect, it } from "vitest";
import {
  announcementEndDate,
  announcementEndsAtUtc,
  announcementError,
  branchCodeError,
  brandingUrlToSave,
  brandingUrlWillBeRefused,
  dayHoursError,
  dayHoursErrorDetail,
  weekHoursErrorDetail,
  percentError,
  phoneError,
  slugError,
  slugifyBranchCode,
  socialUrlError,
  websiteError,
  whatsAppError,
} from "./validate";

describe("branding urls (D-146B)", () => {
  const scope = "a".repeat(32);
  const file = "b".repeat(32);
  it("saves the relative upload url as-is on any origin", () => {
    expect(brandingUrlToSave(`/media/files/${scope}/${file}.png`)).toBe(
      `/media/files/${scope}/${file}.png`,
    );
    expect(brandingUrlToSave("https://cdn.example.pk/l.png")).toBe("https://cdn.example.pk/l.png");
    expect(brandingUrlToSave("")).toBeNull();
    expect(brandingUrlToSave(null)).toBeNull();
  });
  it("accepts uploaded media + https, flags everything else", () => {
    expect(brandingUrlWillBeRefused(`/media/files/${scope}/${file}.webp`)).toBe(false);
    expect(brandingUrlWillBeRefused("https://cdn.example.pk/l.png")).toBe(false);
    expect(brandingUrlWillBeRefused("http://cdn.example.pk/l.png")).toBe(true);
    expect(brandingUrlWillBeRefused("/media/files/a.png")).toBe(true);
    expect(brandingUrlWillBeRefused("")).toBe(false);
  });
});

describe("percentError (M4)", () => {
  it("accepts 0–100 with up to 2dp", () => {
    expect(percentError("tax percent", "5")).toBeNull();
    expect(percentError("tax percent", "5.25")).toBeNull();
    expect(percentError("tax percent", "100")).toBeNull();
  });
  it("rejects out-of-range, >2dp and empty (unless optional)", () => {
    expect(percentError("tax percent", "101")).not.toBeNull();
    expect(percentError("tax percent", "5.255")).not.toBeNull();
    expect(percentError("tax percent", "")).not.toBeNull();
    expect(percentError("limit", "", true)).toBeNull();
  });
});

describe("branch code (M5)", () => {
  it("slugifies names like the backend", () => {
    expect(slugifyBranchCode("Main Branch")).toBe("main-branch");
    expect(slugifyBranchCode("  DHA Phase 2!! ")).toBe("dha-phase-2");
    expect(slugifyBranchCode("Go")).toBe("go");
  });
  it("requires 3–80 code characters", () => {
    expect(branchCodeError("go")).not.toBeNull();
    expect(branchCodeError("main-branch")).toBeNull();
    expect(branchCodeError("-main")).not.toBeNull();
  });
});

describe("dayHoursError", () => {
  it("allows normal and overnight intervals", () => {
    expect(dayHoursError("Monday", [{ opensAt: "09:00", closesAt: "22:00" }])).toBeNull();
    expect(dayHoursError("Friday", [{ opensAt: "18:00", closesAt: "02:00" }])).toBeNull();
    expect(dayHoursError("Sunday", [])).toBeNull();
  });
  it("rejects equal, empty, overlapping and >4 intervals", () => {
    expect(dayHoursError("Monday", [{ opensAt: "09:00", closesAt: "09:00" }])).not.toBeNull();
    expect(dayHoursError("Monday", [{ opensAt: "", closesAt: "22:00" }])).not.toBeNull();
    expect(
      dayHoursError("Monday", [
        { opensAt: "09:00", closesAt: "15:00" },
        { opensAt: "14:00", closesAt: "22:00" },
      ]),
    ).not.toBeNull();
    expect(
      dayHoursError(
        "Monday",
        Array.from({ length: 5 }, (_, i) => ({
          opensAt: `0${i}:00`,
          closesAt: `0${i}:30`,
        })),
      ),
    ).not.toBeNull();
  });
});

describe("hours error detail (summary field target, SM-08)", () => {
  it("names the exact interval and time that is wrong", () => {
    expect(dayHoursErrorDetail("Monday", 1, [{ opensAt: "09:00", closesAt: "09:00" }]))
      .toMatchObject({ day: 1, intervalIndex: 0, field: "closesAt" });
    expect(dayHoursErrorDetail("Tuesday", 2, [{ opensAt: "", closesAt: "22:00" }]))
      .toMatchObject({ day: 2, intervalIndex: 0, field: "opensAt" });
    expect(dayHoursErrorDetail("Wednesday", 3, [{ opensAt: "09:00", closesAt: "" }]))
      .toMatchObject({ day: 3, intervalIndex: 0, field: "closesAt" });
    // Overlap targets the later interval's open time, in entered order.
    expect(
      dayHoursErrorDetail("Thursday", 4, [
        { opensAt: "14:00", closesAt: "22:00" },
        { opensAt: "09:00", closesAt: "15:00" },
      ]),
    ).toMatchObject({ day: 4, intervalIndex: 0, field: "opensAt" });
  });
  it("overnight spill targets the next day's opening time", () => {
    const days = [
      { day: 5, intervals: [{ opensAt: "18:00", closesAt: "02:00" }] },
      { day: 6, intervals: [{ opensAt: "01:00", closesAt: "10:00" }] },
    ];
    expect(
      weekHoursErrorDetail(
        ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
        days,
      ),
    ).toMatchObject({ day: 6, intervalIndex: 0, field: "opensAt" });
  });
});

describe("phone/website", () => {
  it("checks digit count and https", () => {
    expect(phoneError("phone number", "+92 300 1234567")).toBeNull();
    expect(phoneError("phone number", "123")).not.toBeNull();
    expect(phoneError("phone number", "")).toBeNull();
    expect(websiteError("https://www.myrestaurant.pk")).toBeNull();
    expect(websiteError("http://www.myrestaurant.pk")).not.toBeNull();
    expect(websiteError("www.myrestaurant.pk")).not.toBeNull();
  });

  it("contact phone still allows landlines; WhatsApp accepts PK mobiles only", () => {
    // Plain contact field: landline and foreign numbers stay allowed.
    expect(phoneError("phone number", "042 35781234")).toBeNull();
    expect(phoneError("phone number", "+1 555 123 4567")).toBeNull();
    // WhatsApp field mirrors the backend save rule.
    expect(whatsAppError("WhatsApp number", "")).toBeNull();
    expect(whatsAppError("WhatsApp number", "0300 1234567")).toBeNull();
    expect(whatsAppError("WhatsApp number", "923001234567")).toBeNull();
    expect(whatsAppError("WhatsApp number", "+92-300-1234567")).toBeNull();
    expect(whatsAppError("WhatsApp number", "042 35781234")).toMatch(/Pakistani mobile/);
    expect(whatsAppError("WhatsApp number", "+92 42 35781234")).toMatch(/Pakistani mobile/);
    expect(whatsAppError("WhatsApp number", "+1 555 123 4567")).toMatch(/Pakistani mobile/);
    expect(whatsAppError("WhatsApp number", "0300 1234567 ext 5")).toMatch(/Pakistani mobile/);
  });
});

describe("reserved slugs/codes (backend ReservedSlugs)", () => {
  it("refuses platform words as address name and branch code", () => {
    expect(slugError("admin")).not.toBeNull();
    expect(slugError("my-restaurant")).toBeNull();
    expect(branchCodeError("login")).not.toBeNull();
    expect(branchCodeError("dha-2")).toBeNull();
  });
});

describe("social links + customer message", () => {
  it("accepts only https links on that service's own hosts", () => {
    expect(socialUrlError("facebookUrl", "")).toBeNull();
    expect(socialUrlError("facebookUrl", "https://www.facebook.com/khanfoods")).toBeNull();
    expect(socialUrlError("facebookUrl", "https://facebook.com.evil.example/khan")).toMatch(/not a Facebook/);
    expect(socialUrlError("instagramUrl", "https://www.facebook.com/khan")).toMatch(/not a Instagram|not an Instagram/);
    expect(socialUrlError("tiktokUrl", "http://www.tiktok.com/@khan")).toMatch(/https/);
    expect(socialUrlError("youtubeUrl", "https://youtu.be/abc")).toBeNull();
    // Backend parity: bare homepage, custom port and credentials are
    // refused here too, not after a server 400.
    expect(socialUrlError("facebookUrl", "https://www.facebook.com/")).toMatch(/not a Facebook/);
    expect(socialUrlError("facebookUrl", "https://www.facebook.com:8443/khan")).toMatch(/not a Facebook/);
    expect(socialUrlError("facebookUrl", "https://user:pass@www.facebook.com/khan")).toMatch(/not a Facebook/);
    expect(socialUrlError("tiktokUrl", "https://vm.tiktok.com/abc")).toBeNull();
  });
  it("message is at most 80 letters and needs words when shown", () => {
    expect(announcementError("Closed on Friday", true)).toBeNull();
    expect(announcementError("x".repeat(81), true)).toMatch(/80/);
    expect(announcementError("", true)).toMatch(/Write the message/);
    expect(announcementError("", false)).toBeNull();
  });
  it("stop-showing date round-trips through UTC", () => {
    const iso = announcementEndsAtUtc("2026-12-25");
    expect(iso).toBeTruthy();
    expect(announcementEndDate(iso)).toBe("2026-12-25");
    expect(announcementEndsAtUtc("")).toBeNull();
    expect(announcementEndDate(null)).toBe("");
  });
});
