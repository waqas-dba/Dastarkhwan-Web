import { describe, expect, it } from "vitest";
import {
  branchIsActive,
  branchIsPaused,
  customerPausePreview,
  pauseBackLabel,
  pauseUntil,
} from "./pauseOrders";

describe("pause orders choices", () => {
  const now = new Date("2027-01-01T13:00:00Z"); // 6:00 pm Asia/Karachi

  it("fixed durations and indefinite", () => {
    expect(pauseUntil("30m", now, "Asia/Karachi")?.toISOString()).toBe("2027-01-01T13:30:00.000Z");
    expect(pauseUntil("1h", now, "Asia/Karachi")?.toISOString()).toBe("2027-01-01T14:00:00.000Z");
    expect(pauseUntil("2h", now, "Asia/Karachi")?.toISOString()).toBe("2027-01-01T15:00:00.000Z");
    expect(pauseUntil("indefinite", now, "Asia/Karachi")).toBeNull();
  });

  it("until tomorrow morning is 9am on the branch clock", () => {
    // 2027-01-02 09:00 PKT = 04:00Z, whatever the device zone is.
    expect(pauseUntil("tomorrow", now, "Asia/Karachi")?.toISOString()).toBe(
      "2027-01-02T04:00:00.000Z",
    );
  });

  it("paused derivation: server flag wins, instants are the fallback", () => {
    expect(branchIsPaused({ isPaused: true, pausedAtUtc: null, pausedUntilUtc: null })).toBe(true);
    expect(
      branchIsPaused({ pausedAtUtc: "2027-01-01T12:00:00Z", pausedUntilUtc: null }, now.getTime()),
    ).toBe(true);
    expect(
      branchIsPaused(
        { pausedAtUtc: "2027-01-01T12:00:00Z", pausedUntilUtc: "2027-01-01T12:30:00Z" },
        now.getTime(),
      ),
    ).toBe(false);
    expect(branchIsPaused({ pausedAtUtc: null, pausedUntilUtc: null })).toBe(false);
  });

  it("active accepts the numeric and string status forms", () => {
    expect(branchIsActive({ status: 1 })).toBe(true);
    expect(branchIsActive({ status: "Active" })).toBe(true);
    expect(branchIsActive({ status: 2 })).toBe(false);
    expect(branchIsActive({ status: "Suspended" })).toBe(false);
  });

  it("customer preview matches the storefront paused words", () => {
    expect(customerPausePreview(new Date("2027-01-01T14:00:00Z"), "Asia/Karachi", now)).toBe(
      "Paused for a while · Back at 7:00 pm",
    );
    expect(customerPausePreview(null, "Asia/Karachi", now)).toBe("Paused for a while");
    expect(pauseBackLabel("2027-01-02T04:00:00Z", "Asia/Karachi", now)).toBe("tomorrow 9:00 am");
    expect(pauseBackLabel(null, "Asia/Karachi", now)).toBeNull();
  });
});
