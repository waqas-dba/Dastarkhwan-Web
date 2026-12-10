import type { Config } from "tailwindcss";

/** Design tokens (planning package §13 + dark/light + custom app colour,
 *  owner directive 2026-12-10). Every colour is a CSS variable holding an
 *  "R G B" triplet (see src/index.css), so:
 *   - dark mode = the `.dark` class re-pointing the variables,
 *   - the user's custom app colour = the theme provider re-pointing the
 *     --color-brand* variables (derived in src/lib/theme/color.ts),
 *   - opacity modifiers (bg-brand-soft/60) keep working via <alpha-value>.
 *  Saffron is NEVER small text on white (2.44:1 fails AA) — decoration /
 *  large / dark-text-on-saffron only; on dark surfaces it passes as text
 *  (6.73:1) but the rule stays for consistency.
 *  Input borders use the `strong` token, measured ≥3:1 in both modes. */
const token = (name: string) => `rgb(var(--color-${name}) / <alpha-value>)`;

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: token("brand"),
          deep: token("brand-deep"),
          soft: token("brand-soft"),
          // Always-dark bar/screen version (kitchen, platform header).
          fixed: token("brand-fixed"),
        },
        // Text that sits ON a filled brand/danger colour. Auto-chosen
        // black/white by contrast — never hard-code text-white on bg-brand,
        // it breaks in dark mode and with light custom colours.
        "on-brand": token("on-brand"),
        "on-brand-deep": token("on-brand-deep"),
        "on-danger": token("on-danger"),
        accent: { DEFAULT: token("accent"), foreground: token("accent-foreground") },
        warm: token("bg"),
        page: token("bg"),
        surface: token("surface"),
        ink: token("ink"),
        muted: token("muted"),
        line: token("line"),
        strong: token("strong"),
        success: token("success"),
        warning: token("warning"),
        danger: token("danger"),
        info: token("info"),
      },
      fontFamily: {
        sans: ["Inter", "system-ui", '"Segoe UI"', "Roboto", "sans-serif"],
        urdu: ['"Noto Nastaliq Urdu"', "serif"],
      },
      minHeight: { touch: "44px", touchlg: "48px" },
      // Lane J storefront depth scale (shared: tenant/platform cards may
      // adopt the same two elevations instead of inventing their own).
      boxShadow: {
        card: "0 1px 2px rgb(31 41 51 / 0.05), 0 8px 24px -12px rgb(31 41 51 / 0.18)",
        pop: "0 2px 6px rgb(31 41 51 / 0.08), 0 20px 40px -16px rgb(15 68 53 / 0.35)",
        bar: "0 10px 30px -8px rgb(15 68 53 / 0.55)",
      },
      minWidth: { touch: "44px" },
    },
  },
  plugins: [],
} satisfies Config;
