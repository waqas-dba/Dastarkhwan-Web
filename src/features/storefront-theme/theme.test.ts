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
    expect(themeTokens(cfg({ primaryColor: "maroon" })).primary).toBe("#C33922");
    expect(themeTokens(cfg({ primaryColor: "charcoal" })).primary).toBe("#374151");
    expect(themeTokens(cfg({ primaryColor: "teal" })).primary).toBe("#0F766E");
    expect(themeTokens(cfg({ primaryColor: "saffron-dark" })).primary).toBe("#8A5A00");
  });

  it("accent colour is independent of the primary colour", () => {
    const t = themeTokens(cfg({ primaryColor: "green", accentColor: "maroon" }));
    expect(t.primary).toBe("#145A46");
    expect(t.accent).toBe("#C33922");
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
    expect(out.primaryColor).toBe("maroon");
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
  it("default is maroon / saffron-dark (passes the Zod + backend allowlist)", () => {
    expect(DEFAULT_STOREFRONT_CONFIG.primaryColor).toBe("maroon");
    expect(DEFAULT_STOREFRONT_CONFIG.accentColor).toBe("saffron-dark");
  });
  it("themeCssVars emits the published brand palette and a dark-mode readable text color", () => {
    expect(themeCssVars(DEFAULT_STOREFRONT_CONFIG)).toEqual({
      "--sf-primary": "#C33922", "--sf-deep": "#8F2719", "--sf-soft": "#FBE7E0",
      "--sf-text-brand": "#FF9B7D",
      "--sf-accent": "#D99A2B", "--sf-accent-fg": "#1F2933",
    });
    const vars = themeCssVars(cfg({ primaryColor: "maroon", accentColor: "teal" }));
    expect(vars["--sf-primary"]).toBe("#C33922");
    expect(vars["--sf-accent"]).toBe("#0F766E");
  });
  it("legacy 'saffron' falls back; trim/case mirrors the backend", () => {
    const legacy = sanitizeConfig({ primaryColor: "saffron", accentColor: "saffron" });
    expect(legacy.primaryColor).toBe("maroon");
    expect(legacy.accentColor).toBe("saffron-dark");
    const cased = sanitizeConfig({ template: "Modern", primaryColor: " TEAL ", sectionOrder: ["CONTACT", "Menu"] });
    expect(cased.template).toBe("modern");
    expect(cased.primaryColor).toBe("teal");
    expect(cased.sectionOrder.slice(0, 2)).toEqual(["contact", "menu"]);
  });
});
