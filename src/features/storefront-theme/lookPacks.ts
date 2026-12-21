import type { StorefrontConfig, StorefrontSectionKey, StorefrontTemplate, ThemeColorName } from "./theme";

/** Editor-only (kept out of theme.ts so editor copy never rides the
 *  public storefront bundle). */
/** Plain-word names for owners — never show the raw token name. */
export const THEME_COLOR_LABELS: Record<ThemeColorName, string> = {
  green: "Green",
  teal: "Blue-green",
  maroon: "Dark red",
  charcoal: "Dark grey",
  "saffron-dark": "Dark yellow",
  navy: "Dark blue",
  plum: "Plum purple",
  rust: "Rust brown",
  olive: "Olive green",
};

export const SECTION_LABELS: Record<StorefrontSectionKey, string> = {
  menu: "Menu — your food",
  about: "About — your shop's story",
};

/** One-tap ready-made looks over the existing fields only. Applying a
 *  pack sets template/colours/About/Hours/order. Cover visibility is
 *  not part of the look — it lives with the picture (branding). */
export interface LookPack {
  id: string;
  name: string;
  blurb: string;
  config: StorefrontConfig;
}

const pack = (
  id: string, name: string, blurb: string,
  template: StorefrontTemplate, primaryColor: ThemeColorName, accentColor: ThemeColorName,
): LookPack => ({
  id, name, blurb,
  config: { v: 1, template, primaryColor, accentColor, showHours: true, showAbout: true, sectionOrder: ["menu", "about"] },
});

export const LOOK_PACKS: LookPack[] = [
  pack("green-gold", "Green and gold", "Classic style, deep green with a gold highlight.", "classic", "green", "saffron-dark"),
  pack("dark-modern", "Dark and modern", "Modern style, dark grey with a gold highlight.", "modern", "charcoal", "saffron-dark"),
  pack("red-bbq", "Red BBQ", "Modern style, dark red with a rust highlight.", "modern", "maroon", "rust"),
  pack("blue-clean", "Blue and clean", "Modern style, dark blue with a blue-green highlight.", "modern", "navy", "teal"),
  pack("plum-cafe", "Plum café", "Classic style, plum purple with a gold highlight.", "classic", "plum", "saffron-dark"),
  pack("olive-cream", "Olive and cream", "Classic style, olive green with a gold highlight.", "classic", "olive", "saffron-dark"),
];

export function applyLookPack(current: StorefrontConfig, look: LookPack): StorefrontConfig {
  void current;
  return { ...look.config, sectionOrder: [...look.config.sectionOrder] };
}
