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
export type ThemeColorName = "green" | "teal" | "maroon" | "charcoal" | "saffron-dark";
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

/** Default config reproduces the brand storefront: Dastarkhwan green
 *  (#145A46 family) + saffron accent, everything shown. Values stay inside
 *  the backend's published theme allow-list. */
export const DEFAULT_STOREFRONT_CONFIG: StorefrontConfig = {
  // Modern is what unthemed shops have always rendered; Classic is opt-in.
  template: "modern",
  primaryColor: "green",
  accentColor: "saffron-dark",
  showCover: true,
  showHours: true,
  showAbout: true,
  showBranches: true,
  sectionOrder: [...ALL_SECTIONS],
};

export interface ThemeTokens {
  primary: string;
  /** Foreground on primary/deep. White passes WCAG AA on every named
   *  primary (measured: teal 5.47:1 is the lowest, charcoal 10.31:1). */
  primaryForeground: string;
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
};

/** Accent = the highlight colour (filled badges/buttons only, always with
 *  accentForeground on it). Saffron keeps dark text (6.05:1; white on
 *  saffron fails, and saffron as text/focus on white is 2.44:1 — never
 *  use accent as a text or focus colour); deep colours take white. */
const ACCENT_TOKENS: Record<ThemeColorName, { accent: string; accentForeground: string }> = {
  green: { accent: "#145A46", accentForeground: "#FFFFFF" },
  teal: { accent: "#0F766E", accentForeground: "#FFFFFF" },
  maroon: { accent: "#7F1D2D", accentForeground: "#FFFFFF" },
  charcoal: { accent: "#374151", accentForeground: "#FFFFFF" },
  "saffron-dark": { accent: "#D99A2B", accentForeground: "#1F2933" },
};

/** Named colour → design-token values. This is THE mapping the whole
 *  storefront renders from (editor swatches, preview and public page). */
export function themeTokens(config: StorefrontConfig): ThemeTokens {
  const p = PRIMARY_TOKENS[config.primaryColor];
  const a = ACCENT_TOKENS[config.accentColor];
  return {
    primary: p.primary,
    primaryForeground: "#FFFFFF",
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

/** The CSS custom properties the public storefront scopes to `.sf-root`.
 *  Spread into the root element's `style` (cast to CSSProperties in React). */
function rgbTriplet(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

export function themeCssVars(config: StorefrontConfig): Record<string, string> {
  const t = themeTokens(config);
  return {
    "--sf-primary": t.primary,
    "--sf-primary-fg": t.primaryForeground,
    "--sf-deep": t.deep,
    "--sf-soft": t.soft,
    "--sf-accent": t.accent,
    "--sf-accent-fg": t.accentForeground,
    // RGB triplets: index.css points the Tailwind --color-brand* /
    // --color-accent* tokens at these inside .sf-root, so variant
    // utilities (hover:bg-brand-deep, ring-brand, hover:border-brand,
    // Button primary hover, accent-*) follow the shop colour instead
    // of leaking the default app green (PS-07).
    "--sf-primary-rgb": rgbTriplet(t.primary),
    "--sf-deep-rgb": rgbTriplet(t.deep),
    "--sf-soft-rgb": rgbTriplet(t.soft),
    "--sf-accent-rgb": rgbTriplet(t.accent),
    "--sf-accent-fg-rgb": rgbTriplet(t.accentForeground),
  };
}

/** The backend trims and lowercases every value before validating, so
 *  "Modern" and " TEAL " are valid there. Mirror that here. */
function norm(v: unknown): string {
  return typeof v === "string" ? v.trim().toLowerCase() : "";
}

function parseColor(v: unknown, fallback: ThemeColorName): ThemeColorName {
  const n = norm(v);
  return (THEME_COLOR_NAMES as string[]).includes(n) ? (n as ThemeColorName) : fallback;
}

function parseSection(v: unknown): StorefrontSectionKey | null {
  const n = norm(v);
  return (ALL_SECTIONS as string[]).includes(n) ? (n as StorefrontSectionKey) : null;
}

/** Defensive parse of an unknown config (server draft/published or the public
 *  `theme` field). Anything off-allowlist falls back to the default for that
 *  field — rendering never breaks on a bad value. */
export function sanitizeConfig(raw: unknown): StorefrontConfig {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_STOREFRONT_CONFIG, sectionOrder: [...ALL_SECTIONS] };
  const r = raw as Record<string, unknown>;
  const order: StorefrontSectionKey[] = [];
  if (Array.isArray(r.sectionOrder)) {
    for (const k of r.sectionOrder) {
      const key = parseSection(k);
      if (key && !order.includes(key)) order.push(key);
    }
  }
  for (const k of ALL_SECTIONS) {
    if (!order.includes(k)) order.push(k);
  }
  return {
    template: norm(r.template) === "classic" ? "classic" : "modern",
    primaryColor: parseColor(r.primaryColor, DEFAULT_STOREFRONT_CONFIG.primaryColor),
    accentColor: parseColor(r.accentColor, DEFAULT_STOREFRONT_CONFIG.accentColor),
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
