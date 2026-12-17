import { describe, expect, it } from "vitest";
import { PLAN_PAUSED_WORDS, shopStatusWords, withinOpeningHours, type OpeningHours } from "./shopStatus";

describe("shopStatusWords (UX-010 one vocabulary)", () => {
  it("maps each state to its plain words with the remedy named", () => {
    expect(shopStatusWords({ status: "Active", withinHours: true })).toMatchObject({
      key: "open-now",
      label: "Open now",
    });
    expect(shopStatusWords({ status: "Active", withinHours: false })).toMatchObject({
      key: "closed-outside-hours",
      label: "Closed — outside hours",
    });
    expect(shopStatusWords({ status: "Active", withinHours: false }).helper).toMatch(/Opening hours/);
    expect(shopStatusWords({ status: "Suspended" })).toMatchObject({
      key: "paused-by-you",
      label: "Paused by you",
    });
    expect(shopStatusWords({ status: "Suspended" }).helper).toMatch(/open it again/);
    expect(shopStatusWords({ status: "Active", planPaused: true })).toMatchObject({
      key: "paused-plan",
      label: "Paused — plan needed",
    });
    expect(shopStatusWords({ status: "Active", planPaused: true }).helper).toMatch(/Plan & bills/);
    expect(shopStatusWords({ status: "Draft" })).toMatchObject({
      key: "not-open-yet",
      label: "Not open yet",
    });
    expect(shopStatusWords({ status: "Closed" })).toMatchObject({
      key: "closed-forever",
      label: "Closed forever",
    });
  });

  it("self-paused and plan-paused never share a headline", () => {
    expect(shopStatusWords({ status: "Suspended" }).label).not.toBe(PLAN_PAUSED_WORDS.label);
    expect(PLAN_PAUSED_WORDS.label).toBe("Paused — plan needed");
  });

  it("precedence: closed/draft/self-paused win over plan and hours", () => {
    expect(shopStatusWords({ status: "Closed", planPaused: true, withinHours: true }).key).toBe("closed-forever");
    expect(shopStatusWords({ status: "Draft", planPaused: true }).key).toBe("not-open-yet");
    expect(shopStatusWords({ status: "Suspended", planPaused: true, withinHours: true }).key).toBe("paused-by-you");
    expect(shopStatusWords({ status: "Active", planPaused: true, withinHours: true }).key).toBe("paused-plan");
  });

  it("never fakes open-now when hours are unknown, and reads numeric enums", () => {
    expect(shopStatusWords({ status: "Active" })).toMatchObject({ key: "open-hours-unknown", label: "Open" });
    expect(shopStatusWords({ status: 1, withinHours: true }).label).toBe("Open now");
    expect(shopStatusWords({ status: 2 }).label).toBe("Paused by you");
    expect(shopStatusWords({ status: "0" }).label).toBe("Not open yet");
    expect(shopStatusWords({ status: "Mystery" }).key).toBe("unknown");
  });

  it("branch subject reads as the branch", () => {
    expect(shopStatusWords({ status: "Suspended", subject: "branch" }).helper).toMatch(/this branch/);
    expect(shopStatusWords({ status: "Active", withinHours: false, subject: "branch" }).helper).toMatch(
      /^This branch is outside/,
    );
  });
});

// Asia/Karachi is UTC+5 year-round. 2026-12-07 is a Monday.
const weekdayHours: OpeningHours = {
  timezone: "Asia/Karachi",
  weekly: [1, 2, 3, 4, 5].map((day) => ({ day, intervals: [{ opensAt: "09:00", closesAt: "17:00" }] })),
  specialDates: [],
};
const utc = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 11, day, hour, minute));

describe("withinOpeningHours (mirrors backend BranchHoursEvaluator)", () => {
  it("same-day interval: open inclusive, close exclusive, in branch timezone", () => {
    expect(withinOpeningHours(weekdayHours, utc(7, 4))).toBe(true); // Mon 09:00 PKT
    expect(withinOpeningHours(weekdayHours, utc(7, 11, 59))).toBe(true); // 16:59 PKT
    expect(withinOpeningHours(weekdayHours, utc(7, 12))).toBe(false); // 17:00 PKT
    expect(withinOpeningHours(weekdayHours, utc(7, 3, 59))).toBe(false); // 08:59 PKT
    expect(withinOpeningHours(weekdayHours, utc(13, 6))).toBe(false); // Sunday 11:00 PKT, no hours
  });

  it("overnight interval covers its evening and spills into next morning", () => {
    const overnight: OpeningHours = {
      timezone: "Asia/Karachi",
      weekly: [{ day: 5, intervals: [{ opensAt: "18:00", closesAt: "02:00" }] }], // Friday
      specialDates: [],
    };
    expect(withinOpeningHours(overnight, utc(11, 14))).toBe(true); // Fri 19:00 PKT
    expect(withinOpeningHours(overnight, utc(11, 20, 30))).toBe(true); // Sat 01:30 PKT spill
    expect(withinOpeningHours(overnight, utc(11, 21))).toBe(false); // Sat 02:00 PKT, close exclusive
    expect(withinOpeningHours(overnight, utc(12, 14))).toBe(false); // Sat 19:00 PKT, no Saturday hours
  });

  it("special date replaces the weekly day; closed marker means no intervals", () => {
    const special: OpeningHours = {
      ...weekdayHours,
      specialDates: [
        { date: "2026-12-07", isClosed: true, intervals: [] },
        { date: "2026-12-08", isClosed: false, intervals: [{ opensAt: "20:00", closesAt: "23:00" }] },
      ],
    };
    expect(withinOpeningHours(special, utc(7, 6))).toBe(false); // Mon 11:00 PKT but special-closed
    expect(withinOpeningHours(special, utc(8, 6))).toBe(false); // Tue 11:00 PKT, special hours are evening
    expect(withinOpeningHours(special, utc(8, 16))).toBe(true); // Tue 21:00 PKT
  });

  it("unknown hours stay unknown, never guessed", () => {
    expect(withinOpeningHours(null)).toBeNull();
    expect(withinOpeningHours(undefined)).toBeNull();
    expect(withinOpeningHours({ timezone: "Not/AZone", weekly: [], specialDates: [] })).toBeNull();
  });
});
