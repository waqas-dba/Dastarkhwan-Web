/**
 * Storefront theme config — the FIXED backend contract for Phase 8.
 * The allowlist is closed: template, two named colours, four show* switches
 * and a section order. The server stays authoritative (it enforces the
 * allowlist and the storefront.customization entitlement); this module only
 * maps names → design tokens and keeps rendering defensive.
 *
 * This file is PURE (no zod, no React) because the public storefront bundle
 * imports it — it must stay tiny.
 */

export type StorefrontTemplate = "classic" | "modern";
export type ThemeColorName = "green" | "teal" | "maroon" | "charcoal" | "saffron-dark" | "saffron";
export type StorefrontSectionKey = "menu" | "about" | "hours" | "branches" | "contact";

export interface StorefrontConfig {
  template: StorefrontTemplate;
  primaryColor: ThemeColorName;
  accentColor: ThemeColorName;
  showCover: boolean;
  showHours: boolean;
  showAbout: boolean;
  showBranches: boolean;
  sectionOrder: StorefrontSectionKey[];
}

export const THEME_TEMPLATES: StorefrontTemplate[] = ["classic", "modern"];

export const THEME_COLOR_NAMES: ThemeColorName[] = [
  "green",
  "teal",
  "maroon",
  "charcoal",
  "saffron-dark",
];

/** Plain-word names for owners — never show the raw token name. */
export const THEME_COLOR_LABELS: Record<ThemeColorName, string> = {
  green: "Green",
  teal: "Blue-green",
  maroon: "Dark red",
  charcoal: "Dark grey",
  "saffron-dark": "Dark yellow",
  saffron: "Saffron",
};

export const ALL_SECTIONS: StorefrontSectionKey[] = [
  "menu",
  "about",
  "hours",
  "branches",
  "contact",
];

export const SECTION_LABELS: Record<StorefrontSectionKey, string> = {
  menu: "Menu — your food",
  about: "About — your shop's story",
  hours: "Opening hours",
  branches: "Branches — pick a branch",
  contact: "Contact — call and WhatsApp",
};

/** The default config reproduces today's storefront exactly: brand green
 *  (#145A46 family) + saffron accent (#D99A2B), everything shown. */
export const DEFAULT_STOREFRONT_CONFIG: StorefrontConfig = {
  template: "classic",
  primaryColor: "saffron",
  accentColor: "saffron",
  showCover: true,
  showHours: true,
  showAbout: true,
  showBranches: true,
  sectionOrder: [...ALL_SECTIONS],
};

export interface ThemeTokens {
  primary: string;
  deep: string;
  soft: string;
  accent: string;
  /** Foreground that stays readable on the accent colour. */
  accentForeground: string;
}

const PRIMARY_TOKENS: Record<ThemeColorName, { primary: string; deep: string; soft: string }> = {
  green: { primary: "#145A46", deep: "#0F3D32", soft: "#E8F3EE" },
  teal: { primary: "#0F766E", deep: "#115E59", soft: "#E6F4F1" },
  maroon: { primary: "#7F1D2D", deep: "#5F1622", soft: "#F9E8EA" },
  charcoal: { primary: "#374151", deep: "#1F2937", soft: "#ECEEF1" },
  "saffron-dark": { primary: "#8A5A00", deep: "#6E4700", soft: "#FBF2DC" },
  saffron: { primary: "#B45309", deep: "#92400E", soft: "#FEF3C7" },
};

/** Accent = the highlight colour (buttons/badges). Saffron keeps dark text
 *  (white on saffron fails contrast); the deep colours take white text. */
const ACCENT_TOKENS: Record<ThemeColorName, { accent: string; accentForeground: string }> = {
  green: { accent: "#145A46", accentForeground: "#FFFFFF" },
  teal: { accent: "#0F766E", accentForeground: "#FFFFFF" },
  maroon: { accent: "#7F1D2D", accentForeground: "#FFFFFF" },
  charcoal: { accent: "#374151", accentForeground: "#FFFFFF" },
  "saffron-dark": { accent: "#D99A2B", accentForeground: "#1F2933" },
  saffron: { accent: "#B45309", accentForeground: "#FFFFFF" },
};

/** Named colour → design-token values. This is THE mapping the whole
 *  storefront renders from (editor swatches, preview and public page). */
export function themeTokens(config: StorefrontConfig): ThemeTokens {
  const p = PRIMARY_TOKENS[config.primaryColor];
  const a = ACCENT_TOKENS[config.accentColor];
  return {
    primary: p.primary,
    deep: p.deep,
    soft: p.soft,
    accent: a.accent,
    accentForeground: a.accentForeground,
  };
}

/** Swatch colour shown in the editor for a colour name (its primary value). */
export function colorSwatch(name: ThemeColorName): string {
  return name === "saffron-dark" ? "#D99A2B" : PRIMARY_TOKENS[name].primary;
}

function isColorName(v: unknown): v is ThemeColorName {
  return typeof v === "string" && (THEME_COLOR_NAMES as string[]).includes(v);
}

function isSectionKey(v: unknown): v is StorefrontSectionKey {
  return typeof v === "string" && (ALL_SECTIONS as string[]).includes(v);
}

/** Defensive parse of an unknown config (server draft/published or the public
 *  `theme` field). Anything off-allowlist falls back to the default for that
 *  field — rendering never breaks on a bad value. */
export function sanitizeConfig(raw: unknown): StorefrontConfig {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_STOREFRONT_CONFIG };
  const r = raw as Record<string, unknown>;
  const order: StorefrontSectionKey[] = [];
  if (Array.isArray(r.sectionOrder)) {
    for (const k of r.sectionOrder) {
      if (isSectionKey(k) && !order.includes(k)) order.push(k);
    }
  }
  for (const k of ALL_SECTIONS) {
    if (!order.includes(k)) order.push(k);
  }
  return {
    template: r.template === "modern" ? "modern" : "classic",
    primaryColor: isColorName(r.primaryColor) ? r.primaryColor : DEFAULT_STOREFRONT_CONFIG.primaryColor,
    accentColor: isColorName(r.accentColor) ? r.accentColor : DEFAULT_STOREFRONT_CONFIG.accentColor,
    showCover: typeof r.showCover === "boolean" ? r.showCover : true,
    showHours: typeof r.showHours === "boolean" ? r.showHours : true,
    showAbout: typeof r.showAbout === "boolean" ? r.showAbout : true,
    showBranches: typeof r.showBranches === "boolean" ? r.showBranches : true,
    sectionOrder: order,
  };
}

function sectionVisible(config: StorefrontConfig, key: StorefrontSectionKey): boolean {
  switch (key) {
    case "about":
      return config.showAbout;
    case "hours":
      return config.showHours;
    case "branches":
      return config.showBranches;
    default:
      // Menu is always first-class; contact has no switch in the contract.
      return true;
  }
}

/** The sections to render, in the owner's chosen order, hidden ones removed.
 *  Sections missing from a (subset) sectionOrder are appended in the
 *  canonical order so nothing silently disappears. */
export function orderedSections(config: StorefrontConfig): StorefrontSectionKey[] {
  const seen = new Set<StorefrontSectionKey>();
  const ordered: StorefrontSectionKey[] = [];
  for (const k of [...config.sectionOrder, ...ALL_SECTIONS]) {
    if (!seen.has(k)) {
      seen.add(k);
      ordered.push(k);
    }
  }
  return ordered.filter((k) => sectionVisible(config, k));
}

/** Move one section up/down (arrow buttons — never drag-only). Returns the
 *  same array when the move is impossible (already at the edge). */
export function moveSection(
  order: StorefrontSectionKey[],
  key: StorefrontSectionKey,
  dir: "up" | "down",
): StorefrontSectionKey[] {
  const idx = order.indexOf(key);
  if (idx < 0) return order;
  const swap = dir === "up" ? idx - 1 : idx + 1;
  if (swap < 0 || swap >= order.length) return order;
  const next = [...order];
  const a = next[idx] as StorefrontSectionKey;
  next[idx] = next[swap] as StorefrontSectionKey;
  next[swap] = a;
  return next;
}
