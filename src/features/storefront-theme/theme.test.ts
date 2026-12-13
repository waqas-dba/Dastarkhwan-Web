import { describe, expect, it } from "vitest";
import {
  DEFAULT_STOREFRONT_CONFIG,
  colorSwatch,
  moveSection,
  orderedSections,
  sanitizeConfig,
  themeCssVars,
  themeTokens,
  THEME_COLOR_LABELS,
  THEME_COLOR_NAMES,
  type StorefrontConfig,
} from "./theme";

const cfg = (patch: Partial<StorefrontConfig>): StorefrontConfig => ({
  ...DEFAULT_STOREFRONT_CONFIG,
  ...patch,
});

describe("named colour → design token mapping", () => {
  it("green remains available as a restaurant-selected brand colour", () => {
    const t = themeTokens(cfg({ primaryColor: "green", accentColor: "saffron-dark" }));
    expect(t.primary).toBe("#145A46");
    expect(t.deep).toBe("#0F3D32");
    expect(t.soft).toBe("#E8F3EE");
    expect(t.accent).toBe("#D99A2B");
    expect(t.accentForeground).toBe("#1F2933"); // dark text on saffron
  });

  it("every named colour maps to a distinct primary", () => {
    const primaries = (["green", "teal", "maroon", "charcoal", "saffron-dark"] as const).map(
      (name) => themeTokens(cfg({ primaryColor: name })).primary,
    );
    expect(new Set(primaries).size).toBe(5);
    expect(themeTokens(cfg({ primaryColor: "maroon" })).primary).toBe("#7F1D2D");
    expect(themeTokens(cfg({ primaryColor: "charcoal" })).primary).toBe("#374151");
    expect(themeTokens(cfg({ primaryColor: "teal" })).primary).toBe("#0F766E");
    expect(themeTokens(cfg({ primaryColor: "saffron-dark" })).primary).toBe("#8A5A00");
  });

  it("accent colour is independent of the primary colour", () => {
    const t = themeTokens(cfg({ primaryColor: "green", accentColor: "maroon" }));
    expect(t.primary).toBe("#145A46");
    expect(t.accent).toBe("#7F1D2D");
    expect(t.accentForeground).toBe("#FFFFFF");
  });

  it("swatches show a visible colour for every name", () => {
    expect(colorSwatch("saffron-dark")).toBe("#D99A2B");
    expect(colorSwatch("green")).toBe("#145A46");
  });
});

describe("sectionOrder rendering order", () => {
  it("renders sections in the owner's order", () => {
    const order = orderedSections(
      cfg({ sectionOrder: ["contact", "menu", "hours", "about", "branches"] }),
    );
    expect(order).toEqual(["contact", "menu", "hours", "about", "branches"]);
  });

  it("hidden sections are removed, the rest keep their order", () => {
    const order = orderedSections(
      cfg({
        sectionOrder: ["about", "menu", "hours", "branches", "contact"],
        showAbout: false,
        showBranches: false,
      }),
    );
    expect(order).toEqual(["menu", "hours", "contact"]);
  });

  it("menu and contact always render (no switch in the contract)", () => {
    const order = orderedSections(
      cfg({ showAbout: false, showHours: false, showBranches: false }),
    );
    expect(order).toContain("menu");
    expect(order).toContain("contact");
  });

  it("sections missing from a subset order are appended, never lost", () => {
    const order = orderedSections(cfg({ sectionOrder: ["hours", "menu"] }));
    expect(order.slice(0, 2)).toEqual(["hours", "menu"]);
    expect(new Set(order).size).toBe(5);
  });

  it("moveSection swaps neighbours and stops at the edges", () => {
    const start = cfg({}).sectionOrder;
    expect(moveSection(start, "about", "up")).toEqual(["about", "menu", "hours", "branches", "contact"]);
    expect(moveSection(start, "menu", "up")).toBe(start);
    expect(moveSection(start, "contact", "down")).toBe(start);
    expect(moveSection(start, "hours", "down")).toEqual(["menu", "about", "branches", "hours", "contact"]);
  });
});

describe("sanitizeConfig (defensive parse of server values)", () => {
  it("null/garbage falls back to the default config", () => {
    expect(sanitizeConfig(null)).toEqual(DEFAULT_STOREFRONT_CONFIG);
    expect(sanitizeConfig("nope")).toEqual(DEFAULT_STOREFRONT_CONFIG);
  });

  it("off-allowlist values fall back per-field, valid ones survive", () => {
    const out = sanitizeConfig({
      template: "fancy",
      primaryColor: "purple",
      accentColor: "teal",
      showCover: "yes",
      showHours: false,
      sectionOrder: ["hours", "menu", "menu", "bogus"],
    });
    expect(out.template).toBe("modern");
    expect(out.primaryColor).toBe("green");
    expect(out.accentColor).toBe("teal");
    expect(out.showCover).toBe(true);
    expect(out.showHours).toBe(false);
    expect(out.sectionOrder.slice(0, 2)).toEqual(["hours", "menu"]);
    expect(new Set(out.sectionOrder).size).toBe(5);
  });
});

describe("allowlist matches the backend (F-02)", () => {
  const BACKEND_COLORS = ["green", "teal", "maroon", "charcoal", "saffron-dark"];
  it("offers exactly the backend colours", () => {
    expect([...THEME_COLOR_NAMES].sort()).toEqual([...BACKEND_COLORS].sort());
    expect(Object.keys(THEME_COLOR_LABELS).sort()).toEqual([...BACKEND_COLORS].sort());
  });
  it("default is green / saffron-dark (passes the Zod + backend allowlist)", () => {
    expect(DEFAULT_STOREFRONT_CONFIG.primaryColor).toBe("green");
    expect(DEFAULT_STOREFRONT_CONFIG.accentColor).toBe("saffron-dark");
  });
  it("themeCssVars emits the published brand palette plus RGB triplets for variant utilities", () => {
    expect(themeCssVars(DEFAULT_STOREFRONT_CONFIG)).toEqual({
      "--sf-primary": "#145A46", "--sf-primary-fg": "#FFFFFF", "--sf-deep": "#0F3D32", "--sf-soft": "#E8F3EE",
      "--sf-accent": "#D99A2B", "--sf-accent-fg": "#1F2933",
      // PS-07: index.css points --color-brand*/--color-accent* at these
      // inside .sf-root so hover:/ring- utilities follow the shop colour.
      "--sf-primary-rgb": "20 90 70", "--sf-deep-rgb": "15 61 50", "--sf-soft-rgb": "232 243 238",
      "--sf-accent-rgb": "217 154 43", "--sf-accent-fg-rgb": "31 41 51",
    });
    const vars = themeCssVars(cfg({ primaryColor: "maroon", accentColor: "teal" }));
    expect(vars["--sf-primary"]).toBe("#7F1D2D");
    expect(vars["--sf-primary-rgb"]).toBe("127 29 45"); // maroon, not default green
    expect(vars["--sf-deep-rgb"]).toBe("95 22 34");
    expect(vars["--sf-accent"]).toBe("#0F766E");
    expect(vars["--sf-accent-rgb"]).toBe("15 118 110");
  });
  it("legacy 'saffron' falls back; trim/case mirrors the backend", () => {
    const legacy = sanitizeConfig({ primaryColor: "saffron", accentColor: "saffron" });
    expect(legacy.primaryColor).toBe("green");
    expect(legacy.accentColor).toBe("saffron-dark");
    const cased = sanitizeConfig({ template: "Modern", primaryColor: " TEAL ", sectionOrder: ["CONTACT", "Menu"] });
    expect(cased.template).toBe("modern");
    expect(cased.primaryColor).toBe("teal");
    expect(cased.sectionOrder.slice(0, 2)).toEqual(["contact", "menu"]);
  });
});

describe("colour contrast (WCAG AA)", () => {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const ratio = (a: string, b: string) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };
  it("every primary passes AA for white text and as text on white; deep on soft passes", () => {
    for (const name of THEME_COLOR_NAMES) {
      const t = themeTokens(cfg({ primaryColor: name, accentColor: name }));
      expect(ratio(t.primaryForeground, t.primary), name).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t.primary, "#FFFFFF"), name).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t.deep, t.soft), name).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t.accentForeground, t.accent), name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("storefront input border (muted 85% + paper, PS-03) is >=3:1 on white", () => {
    // index.css: border-color: color-mix(in srgb, var(--sf-muted) 85%, var(--sf-paper))
    // with --sf-muted #5F6F66 and --sf-paper #FFFFFF. The old --sf-line
    // #E4E7EC measured 1.24:1 — decorative only, never an input border.
    const mix = [0x5f, 0x6f, 0x66].map((v) => Math.round(v * 0.85 + 255 * 0.15));
    const hex = `#${mix.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    expect(ratio(hex, "#FFFFFF")).toBeGreaterThanOrEqual(3);
    expect(ratio("#E4E7EC", "#FFFFFF")).toBeLessThan(3); // the old value really failed
  });
});
