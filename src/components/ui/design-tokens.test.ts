import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** DS-01/DS-02 token gates (design-system audit 2026-12-28, backlog
 *  15): soft semantic tints exist in light AND dark (bg-warning-soft
 *  used to generate nothing), tone text on its own tint passes AA,
 *  and the white+halo focus ring is scoped to the always-dark
 *  surfaces. Values are parsed from src/index.css, not restated. */

const css = readFileSync(path.resolve(__dirname, "../../index.css"), "utf8");
const tailwind = readFileSync(path.resolve(__dirname, "../../../tailwind.config.ts"), "utf8");

type Rgb = [number, number, number];

function block(selector: string): string {
  // A selector may be defined in several blocks (.sf-root is); take
  // the one carrying the soft-tint tokens.
  let from = 0;
  for (;;) {
    const start = css.indexOf(`${selector} {`, from);
    expect(start, `selector ${selector}`).toBeGreaterThanOrEqual(0);
    const chunk = css.slice(start, css.indexOf("\n}", start));
    if (chunk.includes("--color-warning-soft")) return chunk;
    from = start + 1;
  }
}

function token(scope: string, name: string): Rgb {
  const match = scope.match(new RegExp(`--color-${name}:\\s*(\\d+)\\s+(\\d+)\\s+(\\d+)`));
  expect(match, `--color-${name}`).not.toBeNull();
  return [Number(match![1]), Number(match![2]), Number(match![3])];
}

function luminance([r, g, b]: Rgb): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const TONES = ["success", "warning", "danger", "info"] as const;

describe("soft semantic tints (DS-02)", () => {
  it.each([
    ["light", ":root"],
    ["dark", ".dark"],
  ])("%s: every tone has a soft tint, tone + ink text on it pass AA", (_mode, selector) => {
    const scope = block(selector);
    const ink = token(scope, "ink");
    for (const tone of TONES) {
      const soft = token(scope, `${tone}-soft`);
      expect(contrast(token(scope, tone), soft), `${tone} on ${tone}-soft`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ink, soft), `ink on ${tone}-soft`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("storefront pins the light soft tints (stays light in dark mode)", () => {
    const light = block(":root");
    for (const selector of [".storefront-shell", ".sf-root"]) {
      const scope = block(selector);
      for (const tone of TONES) {
        expect(token(scope, `${tone}-soft`), `${selector} ${tone}-soft`).toEqual(
          token(light, `${tone}-soft`),
        );
      }
    }
  });

  it("Tailwind wires every soft tint (no undefined utility classes)", () => {
    for (const tone of TONES) {
      expect(tailwind).toContain(`soft: token("${tone}-soft")`);
    }
  });
});

describe("focus ring on dark surfaces (DS-01)", () => {
  it("white+halo rule is scoped to sidebar, mobile bar, platform rail/drawer and kitchen", () => {
    expect(css).toContain("--focus-on-dark: #ffffff");
    const rule = css.slice(css.indexOf("--focus-on-dark: #ffffff"));
    const scoped = rule.slice(rule.indexOf(":is(.workspace-sidebar"), rule.indexOf("box-shadow: 0 0 0 6px"));
    for (const surface of [".workspace-sidebar", ".workspace-mobile-bar", ".platform-sidebar", ".kitchen-root"]) {
      expect(scoped, surface).toContain(surface);
    }
    expect(scoped).toContain("outline: 3px solid var(--focus-on-dark)");
    // Storefront keeps its own Q-12g rule; this rule must not reach it.
    expect(scoped).not.toContain(".sf-root");
    expect(scoped).not.toContain(".storefront-shell");
  });

  it("white ring clears 3:1 on every adjacent dark surface", () => {
    const white: Rgb = [255, 255, 255];
    expect(contrast(white, [15, 68, 53])).toBeGreaterThanOrEqual(3); // brand-fixed 11.06
    expect(contrast(white, [16, 22, 19])).toBeGreaterThanOrEqual(3); // platform rail 18.32
    expect(contrast(white, [34, 153, 119])).toBeGreaterThanOrEqual(3); // dark active brand 3.56
  });
});
