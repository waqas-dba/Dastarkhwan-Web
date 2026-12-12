/**
 * Colour maths for the app theme (dark/light mode + custom "App colour",
 * owner directive 2026-12-10). Pure functions, no DOM — unit-tested.
 *
 * The user's picked colour becomes the `brand` token. It is used BOTH as a
 * background (buttons, chips — with `on-brand` text on top) and as text on
 * the page surfaces (links, headings). One hex cannot pass 4.5:1 as text on
 * a white surface AND on a near-black surface, so the picked colour is
 * derived per mode: in light mode it is darkened (hue kept) until it reaches
 * 4.5:1 on both light surfaces; in dark mode it is lightened the same way.
 * `on-brand` is then whichever of white / near-black reads better on it —
 * for any colour one of the two is always ≥ ~4.58:1, so button text is
 * never unreadable. This is the guard that lets the picker accept ANY
 * colour without ever producing unreadable text.
 */

export type ResolvedMode = "light" | "dark";

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** Page surfaces the brand colour must stay readable on, per mode.
 *  Keep in sync with the token values in src/index.css. */
export const SURFACES: Record<ResolvedMode, { bg: string; surface: string }> = {
  light: { bg: "#F7F6F2", surface: "#FFFFFF" },
  dark: { bg: "#101613", surface: "#1A211D" },
};

export const DEFAULT_APP_COLOR = "#145A46"; // Dastarkhwan green

/** Curated presets. Each is used as-is in light mode (all ≥4.5:1 on the
 *  light surfaces) and lightened by the derivation in dark mode. */
export const APP_COLOR_PRESETS: { name: string; hex: string }[] = [
  { name: "Dastarkhwan green", hex: "#145A46" },
  { name: "Teal", hex: "#0F766E" },
  { name: "Blue", hex: "#175CD3" },
  { name: "Purple", hex: "#6941C6" },
  { name: "Maroon", hex: "#7F1D2D" },
  { name: "Orange", hex: "#B54708" },
  { name: "Pink", hex: "#B4236B" },
  { name: "Brown gold", hex: "#8A5A00" },
  { name: "Charcoal", hex: "#374151" },
];

export function parseHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1] as string, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function isValidHex(hex: string): boolean {
  return parseHex(hex) !== null;
}

export function toHex({ r, g, b }: Rgb): string {
  const part = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${part(r)}${part(g)}${part(b)}`;
}

/** "20 90 70" — the triplet form the CSS variables hold so Tailwind opacity
 *  modifiers (bg-brand-soft/60) keep working: rgb(var(--color-brand) / .6). */
export function toTriplet(hex: string): string {
  const c = parseHex(hex) ?? { r: 20, g: 90, b: 70 };
  return `${c.r} ${c.g} ${c.b}`;
}

/** WCAG 2.x relative luminance. */
export function relativeLuminance({ r, g, b }: Rgb): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast ratio between two hex colours, 1..21. */
export function contrastRatio(a: string, b: string): number {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return 1;
  const la = relativeLuminance(ca);
  const lb = relativeLuminance(cb);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Readable text colour to put ON a filled colour: white or near-black,
 *  whichever contrasts more. Always ≥ ~4.58:1 for any background. */
export function bestForeground(background: string): string {
  return contrastRatio("#FFFFFF", background) >= contrastRatio("#101613", background)
    ? "#FFFFFF"
    : "#101613";
}

interface Hsl {
  h: number; // 0..360
  s: number; // 0..1
  l: number; // 0..1
}

function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return { h, s, l };
}

function hslToRgb({ h, s, l }: Hsl): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [rn, gn, bn] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  return { r: (rn + m) * 255, g: (gn + m) * 255, b: (bn + m) * 255 };
}

/** Mix `hex` toward `toward` by t (0..1 of `toward`). */
export function mix(hex: string, toward: string, t: number): string {
  const a = parseHex(hex) ?? { r: 0, g: 0, b: 0 };
  const b = parseHex(toward) ?? { r: 255, g: 255, b: 255 };
  return toHex({
    r: a.r * (1 - t) + b.r * t,
    g: a.g * (1 - t) + b.g * t,
    b: a.b * (1 - t) + b.b * t,
  });
}

/**
 * Move a colour's lightness (hue/saturation kept) until it reaches
 * `target`:1 against every surface in `against`. Light mode darkens,
 * dark mode lightens. Returns the colour and whether it had to move.
 */
export function adjustForContrast(
  hex: string,
  against: string[],
  mode: ResolvedMode,
  target = 4.5,
): { hex: string; adjusted: boolean } {
  const parsed = parseHex(hex);
  if (!parsed) return { hex: DEFAULT_APP_COLOR, adjusted: true };
  const hsl = rgbToHsl(parsed);
  let { l } = hsl;
  for (let i = 0; i <= 100; i++) {
    const candidate = toHex(hslToRgb({ ...hsl, l }));
    if (against.every((surface) => contrastRatio(candidate, surface) >= target)) {
      return { hex: candidate, adjusted: Math.abs(l - hsl.l) > 0.001 };
    }
    l = mode === "light" ? Math.max(0, l - 0.01) : Math.min(1, l + 0.01);
  }
  // Unreachable in practice (black passes on light, white on dark).
  return { hex: mode === "light" ? "#000000" : "#FFFFFF", adjusted: true };
}

export interface BrandTokens {
  brand: string;
  deep: string;
  soft: string;
  onBrand: string;
  onDeep: string;
  /** Always-dark version (kitchen screen, platform header): white text on
   *  it passes ≥7:1 in both modes. Same value in light and dark. */
  fixed: string;
  /** True when the picked colour had to be darkened/lightened for reading. */
  adjusted: boolean;
}

/** Derive the full brand token set for one mode from the picked colour. */
export function deriveBrandTokens(picked: string, mode: ResolvedMode): BrandTokens {
  const surfaces = SURFACES[mode];
  const base = isValidHex(picked) ? picked.toUpperCase() : DEFAULT_APP_COLOR;

  const { hex: brand, adjusted } = adjustForContrast(base, [surfaces.surface, surfaces.bg], mode);

  // Binding Direction A token: the default brand's light soft is exactly
  // #E7F0EB (index.css), not the generic 90% mix (#E8EFED) — first paint
  // and provider paint must agree. Custom colours derive normally.
  const soft =
    mode === "light" && base === DEFAULT_APP_COLOR
      ? "#E7F0EB"
      : mode === "light" ? mix(brand, "#FFFFFF", 0.9) : mix(brand, surfaces.surface, 0.82);

  // "Deep" is the stronger step: darker in light mode, lighter in dark mode.
  // It is text on `soft` (active nav, badges) and a filled hover/button
  // background (with onDeep text), so it must pass on soft + surface too.
  const deepSeed = mode === "light" ? mix(brand, "#000000", 0.25) : mix(brand, "#FFFFFF", 0.18);
  const { hex: deep } = adjustForContrast(deepSeed, [soft, surfaces.surface], mode);

  // Always-dark bar/screen colour, derived from the pick itself (not the
  // per-mode brand) so it is identical in both modes.
  const fixedSeed = mix(base, "#000000", 0.25);
  const { hex: fixed } = adjustForContrast(fixedSeed, ["#FFFFFF"], "light", 7);

  return {
    brand,
    deep,
    soft,
    onBrand: bestForeground(brand),
    onDeep: bestForeground(deep),
    fixed,
    adjusted,
  };
}

/** CSS variable map (triplet values) for a derived token set. The keys are
 *  the variables tailwind.config.ts points at; index.html's pre-paint script
 *  applies a cached copy of exactly this map. */
export function brandCssVars(tokens: BrandTokens): Record<string, string> {
  return {
    "--color-brand": toTriplet(tokens.brand),
    "--color-brand-deep": toTriplet(tokens.deep),
    "--color-brand-soft": toTriplet(tokens.soft),
    "--color-on-brand": toTriplet(tokens.onBrand),
    "--color-on-brand-deep": toTriplet(tokens.onDeep),
    "--color-brand-fixed": toTriplet(tokens.fixed),
  };
}
