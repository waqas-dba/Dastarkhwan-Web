import { describe, expect, it } from "vitest";
import {
  suspiciousOutcomeLabel,
  suspiciousReasonLabel,
  suspiciousReasonsOf,
} from "./suspicious";

describe("suspicious queue plain words (MVP-04)", () => {
  it("names every reason in plain words, never the code", () => {
    expect(suspiciousReasonLabel("duplicate")).toContain("repeat order");
    expect(suspiciousReasonLabel("excessive_quantity")).toContain("large quantity");
    expect(suspiciousReasonLabel("excessive_total")).toContain("large total");
    expect(suspiciousReasonLabel("something_new")).toBe("Please check this order");
  });

  it("labels outcomes by number and by name", () => {
    expect(suspiciousOutcomeLabel(0)).toBe("Genuine — cook it");
    expect(suspiciousOutcomeLabel(1)).toBe("Cancelled as duplicate");
    expect(suspiciousOutcomeLabel("CustomerContacted")).toBe("Customer contacted");
  });

  it("honours the legacy duplicate flag when no reasons were frozen", () => {
    expect(suspiciousReasonsOf({ isPossibleDuplicate: true })).toEqual(["duplicate"]);
    expect(suspiciousReasonsOf({ suspiciousReasons: ["excessive_total"] })).toEqual([
      "excessive_total",
    ]);
    expect(suspiciousReasonsOf({})).toEqual([]);
  });
});
