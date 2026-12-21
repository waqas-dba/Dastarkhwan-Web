/**
 * Storefront theme config — closed backend allowlist: template, two named
 * colours, two show* switches and Menu/About order, versioned `v: 1`.
 * Unknown/extra members (including legacy showBranches and inert section
 * keys) are ignored on read, so a future field never resets a shop's look.
 * The server stays authoritative (allowlist + storefront.customization
 * entitlement on writes); this module maps names → tokens defensively.
 *
 * This file is PURE (no zod, no React) because the public storefront bundle
 * imports it — it must stay tiny.
 */

export type StorefrontTemplate = "classic" | "modern";
export type ThemeColorName =
  | "green" | "teal" | "maroon" | "charcoal" | "saffron-dark"
  | "navy" | "plum" | "rust" | "olive";
export type StorefrontSectionKey = "menu" | "about";

export interface StorefrontConfig {
  /** Config schema version. Readers tolerate any/absent version and
   *  unknown members; writers always send 1. */
  v: 1;
  template: StorefrontTemplate;
  primaryColor: ThemeColorName;
  accentColor: ThemeColorName;
  showHours: boolean;
  showAbout: boolean;
  sectionOrder: StorefrontSectionKey[];
}

export const THEME_TEMPLATES: StorefrontTemplate[] = ["classic", "modern"];

export const THEME_COLOR_NAMES: ThemeColorName[] = [
  "green",
  "teal",
  "maroon",
  "charcoal",
  "saffron-dark",
  "navy",
  "plum",
  "rust",
  "olive",
];


export const ALL_SECTIONS: StorefrontSectionKey[] = ["menu", "about"];


/** Default config reproduces the brand storefront: Dastarkhwan green
 *  (#145A46 family) + saffron accent, everything shown. Values stay inside
 *  the backend's published theme allow-list. */
export const DEFAULT_STOREFRONT_CONFIG: StorefrontConfig = {
  v: 1,
  // Modern is what unthemed shops have always rendered; Classic is opt-in.
  template: "modern",
  primaryColor: "green",
  accentColor: "saffron-dark",
  showHours: true,
  showAbout: true,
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
  // Phase-1 curated additions, white-on-primary AA measured:
  // navy 11.50:1, plum 11.20:1, rust 7.68:1, olive 6.67:1.
  navy: { primary: "#1E3A5F", deep: "#162C47", soft: "#E7EDF4" },
  plum: { primary: "#5B2A4A", deep: "#44203A", soft: "#F3E8EF" },
  rust: { primary: "#8C3A1B", deep: "#6E2D14", soft: "#F9ECE5" },
  olive: { primary: "#4F6328", deep: "#425423", soft: "#EEF2E2" },
};

/** Accent = highlight colour: the primary token, except saffron which
 *  is bright with dark text (6.05:1; white on saffron fails, saffron as
 *  text/focus on white is 2.44:1 — never accent as text/focus). */
const accentOf = (name: ThemeColorName) =>
  name === "saffron-dark"
    ? { accent: "#D99A2B", accentForeground: "#1F2933" }
    : { accent: PRIMARY_TOKENS[name].primary, accentForeground: "#FFFFFF" };

/** Named colour → design-token values. This is THE mapping the whole
 *  storefront renders from (editor swatches, preview and public page). */
export function themeTokens(config: StorefrontConfig): ThemeTokens {
  const p = PRIMARY_TOKENS[config.primaryColor];
  const a = accentOf(config.accentColor);
  return {
    primary: p.primary,
    primaryForeground: "#FFFFFF",
    deep: p.deep,
    soft: p.soft,
    accent: a.accent,
    accentForeground: a.accentForeground,
  };
}

/** Swatch shown in the editor = the colour actually applied in that
 *  role. Dark yellow differs by role on purpose: as main colour it is
 *  the dark AA token, as highlight the bright saffron with dark text —
 *  each picker must show its own truth, never the other role's. */
export function colorSwatch(name: ThemeColorName, role: "primary" | "accent" = "primary"): string {
  return role === "accent" ? accentOf(name).accent : PRIMARY_TOKENS[name].primary;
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
    v: 1,
    template: norm(r.template) === "classic" ? "classic" : "modern",
    primaryColor: parseColor(r.primaryColor, DEFAULT_STOREFRONT_CONFIG.primaryColor),
    accentColor: parseColor(r.accentColor, DEFAULT_STOREFRONT_CONFIG.accentColor),
    showHours: typeof r.showHours === "boolean" ? r.showHours : true,
    showAbout: typeof r.showAbout === "boolean" ? r.showAbout : true,
    sectionOrder: order,
  };
}

function sectionVisible(config: StorefrontConfig, key: StorefrontSectionKey): boolean {
  // Menu always shows; About follows its switch. Hours/branches/contact
  // are not orderable sections (header/footer/info pages own them).
  return key === "about" ? config.showAbout : true;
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
