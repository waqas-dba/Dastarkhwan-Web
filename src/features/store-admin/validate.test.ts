import { describe, expect, it } from "vitest";
import {
  absolutizeMediaUrl,
  branchCodeError,
  brandingUrlWillBeRefused,
  dayHoursError,
  percentError,
  phoneError,
  slugifyBranchCode,
  websiteError,
} from "./validate";

describe("absolutizeMediaUrl (B4)", () => {
  it("absolutizes the relative upload url against the origin", () => {
    expect(absolutizeMediaUrl("/media/files/abc.png", "https://shop.example.pk")).toBe(
      "https://shop.example.pk/media/files/abc.png",
    );
  });
  it("leaves https links and empty values alone", () => {
    expect(absolutizeMediaUrl("https://cdn.example.pk/l.png", "https://x.pk")).toBe(
      "https://cdn.example.pk/l.png",
    );
    expect(absolutizeMediaUrl("", "https://x.pk")).toBeNull();
    expect(absolutizeMediaUrl(null, "https://x.pk")).toBeNull();
  });
  it("flags values the backend https-only validator will refuse", () => {
    expect(brandingUrlWillBeRefused("/media/files/a.png", "http://localhost:5173")).toBe(true);
    expect(brandingUrlWillBeRefused("/media/files/a.png", "https://shop.pk")).toBe(false);
    expect(brandingUrlWillBeRefused("http://cdn.example.pk/l.png", "https://shop.pk")).toBe(true);
    expect(brandingUrlWillBeRefused("", "http://localhost")).toBe(false);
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

describe("phone/website", () => {
  it("checks digit count and https", () => {
    expect(phoneError("phone number", "+92 300 1234567")).toBeNull();
    expect(phoneError("phone number", "123")).not.toBeNull();
    expect(phoneError("phone number", "")).toBeNull();
    expect(websiteError("https://www.myrestaurant.pk")).toBeNull();
    expect(websiteError("http://www.myrestaurant.pk")).not.toBeNull();
    expect(websiteError("www.myrestaurant.pk")).not.toBeNull();
  });
});
