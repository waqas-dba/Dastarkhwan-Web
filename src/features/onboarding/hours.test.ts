import { describe, expect, it } from "vitest";
import { HOURS_PRESETS, matchingPreset } from "./hours";

describe("hours presets (D4f)", () => {
  it("presets are valid open/close pairs, never equal (no fake 24 hours)", () => {
    for (const preset of HOURS_PRESETS) {
      expect(preset.openTime).not.toBe(preset.closeTime);
      expect(preset.openTime).toMatch(/^\d{2}:\d{2}$/);
      expect(preset.closeTime).toMatch(/^\d{2}:\d{2}$/);
    }
  });
  it("matching preset is found by exact times only", () => {
    expect(matchingPreset("12:00", "00:00")?.label).toBe("12pm – 12am");
    expect(matchingPreset("12:00", "23:00")).toBeNull();
  });
});
