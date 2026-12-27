import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_STOREFRONT_CONFIG, THEME_COLOR_NAMES, themeTokens } from "@/features/storefront-theme/theme";

/** Saffron contrast gate (Phase 1, research 11 B1): saffron
 *  #D99A2B is 2.44:1 on white / 2.17:1 on warm paper — it fails
 *  every WCAG text/UI threshold on light surfaces, large text
 *  included. Allowed: decoration, large graphic shapes, a
 *  background with dark ink text on it, text on dark surfaces.
 *  Never: small text, meaning-carrying icons, control borders,
 *  focus rings, or white text on saffron, on a light surface.
 *
 *  This gate is deliberately scoped to avoid false positives:
 *  - TSX: text-accent is flagged only without aria-hidden
 *    (decorative icon) and without a large-text class on the same
 *    line; bg-accent is flagged only paired with white text;
 *    border/ring/outline-accent flagged unless aria-hidden.
 *    text-accent-foreground (dark text ON saffron) never matches.
 *  - CSS: `color:` declarations in saffron, with the two
 *    on-deep-green marketing selectors allowlisted by name.
 *    Backgrounds/borders in CSS are decoration here and ungated;
 *    the .sf-root .text-accent utility definition is allowlisted
 *    because shop accent is an allowlist colour (often a dark
 *    primary) — its USES are gated by the TSX scan.
 *  - Storefront allowlist combos are measured, not assumed:
 *    every named colour's foreground-on-accent and
 *    foreground-on-primary must pass AA normal text. */

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const SAFFRON = "#D99A2B";

describe("saffron contrast fixtures (measured, research 11 B1)", () => {
  it("saffron fails on light, passes as dark-text background and on dark", () => {
    expect(contrast(SAFFRON, "#FFFFFF")).toBeCloseTo(2.44, 1);
    expect(contrast(SAFFRON, "#F6F1E7")).toBeCloseTo(2.17, 1);
    expect(contrast("#FFFFFF", SAFFRON)).toBeLessThan(3); // white on saffron: never
    expect(contrast("#1B2420", SAFFRON)).toBeGreaterThanOrEqual(4.5); // ink on saffron
    expect(contrast(SAFFRON, "#0F4435")).toBeGreaterThanOrEqual(4.5); // on brand-deep
    expect(contrast(SAFFRON, "#1A211D")).toBeGreaterThanOrEqual(4.5); // on dark surface
    expect(contrast("#8A5A00", "#FFFDF8")).toBeGreaterThanOrEqual(4.5); // warning token instead
  });

  it("every storefront allowlist colour passes AA for its foreground pairs", () => {
    for (const name of THEME_COLOR_NAMES) {
      const t = themeTokens({ ...DEFAULT_STOREFRONT_CONFIG, primaryColor: name, accentColor: name });
      expect(contrast(t.accentForeground, t.accent), `${name} accent`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.primaryForeground, t.primary), `${name} primary`).toBeGreaterThanOrEqual(4.5);
    }
    // The saffron accent specifically: dark foreground, never white.
    const saffron = themeTokens({ ...DEFAULT_STOREFRONT_CONFIG, primaryColor: "green", accentColor: "saffron-dark" });
    expect(saffron.accent.toUpperCase()).toBe(SAFFRON);
    expect(contrast("#FFFFFF", saffron.accent)).toBeLessThan(4.5);
    expect(contrast(saffron.accentForeground, saffron.accent)).toBeGreaterThanOrEqual(4.5);
  });
});

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(tsx|css)$/.test(name) && !name.includes(".test.")) out.push(full);
  }
  return out;
}

const LARGE_TEXT = /text-(xl|2xl|3xl|4xl|5xl|display|price|title)\b/;

describe("saffron source gate (no small saffron text on light)", () => {
  const srcDir = path.resolve(__dirname, "../..");
  const files = walk(srcDir);

  it("TSX: no text/border/ring/outline-accent or white-on-saffron outside decoration/large", () => {
    const offenders: string[] = [];
    for (const file of files.filter((f) => f.endsWith(".tsx"))) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        const at = `${path.relative(srcDir, file)}:${i + 1}`;
        if (/\btext-accent\b(?!-foreground)/.test(line) && !line.includes("aria-hidden") && !LARGE_TEXT.test(line)) {
          offenders.push(`${at} text-accent (small saffron text on light)`);
        }
        if (/\b(border|ring|outline)-accent\b(?!-foreground)/.test(line) && !line.includes("aria-hidden")) {
          offenders.push(`${at} accent control boundary`);
        }
        if (/\bbg-accent\b/.test(line) && /\btext-white\b/.test(line)) {
          offenders.push(`${at} white text on saffron`);
        }
        if (/text-\[#d99a2b\]/i.test(line) && !line.includes("aria-hidden") && !LARGE_TEXT.test(line)) {
          offenders.push(`${at} text-[#D99A2B]`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("CSS: saffron `color:` only on the allowlisted on-dark selectors", () => {
    const allowed = [
      ".marketing-flow-panel .section-kicker", // saffron on deep green, 4.53:1
      ".marketing-flow-list svg", // icon on deep green panel
      ".sf-root .text-accent", // utility definition; uses gated in TSX scan
    ];
    const offenders: string[] = [];
    for (const file of files.filter((f) => f.endsWith(".css"))) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        if (!/(^|[;{\s])color:\s*(#d99a2b|rgb\(var\(--color-accent\)|var\(--sf-accent\))/i.test(line)) return;
        if (allowed.some((sel) => line.includes(sel))) return;
        offenders.push(`${path.relative(srcDir, file)}:${i + 1} ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
