import { describe, expect, it } from "vitest";
import { ageLabel, isEscalated, orderAgeMinutes } from "./urgency";

const now = Date.parse("2026-12-17T12:00:00Z");
const ago = (min: number) => new Date(now - min * 60000).toISOString();

describe("order urgency (MVP-16)", () => {
  it("ages and labels plainly", () => {
    expect(orderAgeMinutes(ago(5), now)).toBe(5);
    expect(ageLabel(ago(0), now)).toBe("just now");
    expect(ageLabel(ago(25), now)).toBe("25 min ago");
    expect(ageLabel(ago(125), now)).toBe("2 hr 5 min ago");
  });
  it("escalates only unaccepted orders past the threshold", () => {
    expect(isEscalated({ status: 0, createdAtUtc: ago(11) }, now, 10)).toBe(true);
    expect(isEscalated({ status: "PendingConfirmation", createdAtUtc: ago(9) }, now, 10)).toBe(false);
    expect(isEscalated({ status: 1, createdAtUtc: ago(60) }, now, 10)).toBe(false);
  });
});
