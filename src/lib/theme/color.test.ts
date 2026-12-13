import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  APP_COLOR_PRESETS,
  DEFAULT_APP_COLOR,
  SURFACES,
  adjustForContrast,
  bestForeground,
  brandCssVars,
  contrastRatio,
  deriveBrandTokens,
  isValidHex,
  parseHex,
  toTriplet,
  type ResolvedMode,
} from "./color";

describe("contrastRatio", () => {
  it("matches known WCAG values", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
    expect(contrastRatio("#145A46", "#FFFFFF")).toBeCloseTo(8.14, 2);
    expect(contrastRatio("#D99A2B", "#FFFFFF")).toBeCloseTo(2.44, 2); // saffron on white fails
    expect(contrastRatio("#1F2933", "#D99A2B")).toBeCloseTo(6.05, 2); // dark text on saffron
    expect(contrastRatio("#FFFFFF", "#FFFFFF")).toBeCloseTo(1, 5);
  });

  it("is symmetric and rejects garbage", () => {
    expect(contrastRatio("#145A46", "#F7F6F2")).toBeCloseTo(
      contrastRatio("#F7F6F2", "#145A46"),
      10,
    );
    expect(parseHex("not-a-colour")).toBeNull();
    expect(isValidHex("#145A46")).toBe(true);
    expect(isValidHex("#145A4")).toBe(false);
    expect(toTriplet("#145A46")).toBe("20 90 70");
  });
});

describe("bestForeground", () => {
  it("picks white on dark colours and near-black on light ones", () => {
    expect(bestForeground("#145A46")).toBe("#FFFFFF");
    expect(bestForeground("#D99A2B")).toBe("#101613");
    expect(bestForeground("#FFFFFF")).toBe("#101613");
    expect(bestForeground("#000000")).toBe("#FFFFFF");
  });

  it("always reaches at least 4.5:1, whatever the background", () => {
    for (const hex of ["#FFD400", "#FF0000", "#808080", "#00FF00", "#0000FF", "#FF00FF"]) {
      expect(contrastRatio(bestForeground(hex), hex)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("adjustForContrast", () => {
  it("darkens a too-light colour in light mode, keeping the hue family", () => {
    const { hex, adjusted } = adjustForContrast("#FFD400", ["#FFFFFF", "#F7F6F2"], "light");
    expect(adjusted).toBe(true);
    expect(contrastRatio(hex, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(hex, "#F7F6F2")).toBeGreaterThanOrEqual(4.5);
  });

  it("lightens a too-dark colour in dark mode", () => {
    const { hex, adjusted } = adjustForContrast("#145A46", ["#1A211D", "#101613"], "dark");
    expect(adjusted).toBe(true);
    expect(contrastRatio(hex, "#1A211D")).toBeGreaterThanOrEqual(4.5);
  });

  it("leaves a passing colour untouched", () => {
    expect(adjustForContrast("#145A46", ["#FFFFFF"], "light")).toEqual({
      hex: "#145A46",
      adjusted: false,
    });
  });
});

describe("deriveBrandTokens", () => {
  const modes: ResolvedMode[] = ["light", "dark"];
  const picks = [
    DEFAULT_APP_COLOR,
    ...APP_COLOR_PRESETS.map((p) => p.hex),
    "#FFD400", // yellow: must darken in light mode
    "#FFFFFF",
    "#000000",
    "#FF0000",
    "#00FF00",
  ];

  it("every preset is used as-is in light mode (curated to pass)", () => {
    for (const preset of APP_COLOR_PRESETS) {
      const tokens = deriveBrandTokens(preset.hex, "light");
      expect(tokens.brand).toBe(preset.hex);
      expect(tokens.adjusted).toBe(false);
    }
  });

  it("derived tokens are readable in both modes for any pick", () => {
    for (const mode of modes) {
      for (const pick of picks) {
        const t = deriveBrandTokens(pick, mode);
        // Brand as text on page surfaces.
        expect(contrastRatio(t.brand, SURFACES[mode].surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.brand, SURFACES[mode].bg)).toBeGreaterThanOrEqual(4.5);
        // Text on filled brand / deep.
        expect(contrastRatio(t.onBrand, t.brand)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.onDeep, t.deep)).toBeGreaterThanOrEqual(4.5);
        // Deep as text on soft (active nav, badges).
        expect(contrastRatio(t.deep, t.soft)).toBeGreaterThanOrEqual(4.5);
        // Always-dark bar/screen: white text ≥7:1, same in both modes.
        expect(contrastRatio("#FFFFFF", t.fixed)).toBeGreaterThanOrEqual(7);
      }
    }
    for (const pick of picks) {
      expect(deriveBrandTokens(pick, "dark").fixed).toBe(deriveBrandTokens(pick, "light").fixed);
    }
  });

  it("default green: unchanged in light, lightened with dark text in dark", () => {
    const light = deriveBrandTokens(DEFAULT_APP_COLOR, "light");
    expect(light.brand).toBe("#145A46");
    expect(light.deep).toBe("#0F4435");
    expect(light.soft).toBe("#E7F0EB");
    expect(light.fixed).toBe("#0F4435");
    expect(light.onBrand).toBe("#FFFFFF");
    const dark = deriveBrandTokens(DEFAULT_APP_COLOR, "dark");
    expect(dark.brand).toBe("#229977"); // lightened: #145A46 is 2.02:1 on dark surface
    expect(dark.deep).toBe("#4AAB8F");
    expect(dark.soft).toBe("#1B372D");
    expect(dark.fixed).toBe("#0F4435");
    expect(dark.onBrand).toBe("#101613");
  });

  it("falls back to Dastarkhwan green for an invalid pick", () => {
    expect(deriveBrandTokens("junk", "light").brand).toBe(DEFAULT_APP_COLOR);
  });
});

describe("index.css token defaults", () => {
  it("match the derived default palette, so first paint equals provider paint", () => {
    const css = readFileSync("src/index.css", "utf8");
    for (const mode of ["light", "dark"] as const) {
      for (const [name, triplet] of Object.entries(
        brandCssVars(deriveBrandTokens(DEFAULT_APP_COLOR, mode)),
      )) {
        expect(css).toContain(`${name}: ${triplet};`);
      }
    }
  });
});
