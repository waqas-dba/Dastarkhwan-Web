import { describe, expect, it } from "vitest";
import {
  DEFAULT_STOREFRONT_CONFIG,
  colorSwatch,
  moveSection,
  orderedSections,
  sanitizeConfig,
  themeTokens,
  type StorefrontConfig,
} from "./theme";

const cfg = (patch: Partial<StorefrontConfig>): StorefrontConfig => ({
  ...DEFAULT_STOREFRONT_CONFIG,
  ...patch,
});

describe("named colour → design token mapping", () => {
  it("green maps to the brand tokens (today's exact appearance)", () => {
    const t = themeTokens(cfg({ primaryColor: "green", accentColor: "saffron-dark" }));
    expect(t.primary).toBe("#145A46");
    expect(t.deep).toBe("#0F3D32");
    expect(t.soft).toBe("#E8F3EE");
    expect(t.accent).toBe("#D99A2B");
    expect(t.accentForeground).toBe("#1F2933"); // dark text on saffron
  });

  it("every named colour maps to a distinct primary", () => {
    const primaries = (["green", "teal", "maroon", "charcoal", "saffron-dark", "saffron"] as const).map(
      (name) => themeTokens(cfg({ primaryColor: name })).primary,
    );
    expect(new Set(primaries).size).toBe(6);
    expect(themeTokens(cfg({ primaryColor: "maroon" })).primary).toBe("#7F1D2D");
    expect(themeTokens(cfg({ primaryColor: "charcoal" })).primary).toBe("#374151");
    expect(themeTokens(cfg({ primaryColor: "teal" })).primary).toBe("#0F766E");
    expect(themeTokens(cfg({ primaryColor: "saffron" })).primary).toBe("#B45309");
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
    expect(out.template).toBe("classic");
    expect(out.primaryColor).toBe("saffron");
    expect(out.accentColor).toBe("teal");
    expect(out.showCover).toBe(true);
    expect(out.showHours).toBe(false);
    expect(out.sectionOrder.slice(0, 2)).toEqual(["hours", "menu"]);
    expect(new Set(out.sectionOrder).size).toBe(5);
  });
});
