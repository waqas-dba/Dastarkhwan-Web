import type { Config } from "tailwindcss";

/** Design tokens (planning package §13 + dark/light + custom app colour,
 *  owner directive 2026-12-10). Every colour is a CSS variable holding an
 *  "R G B" triplet (see src/index.css), so:
 *   - dark mode = the `.dark` class re-pointing the variables,
 *   - the user's custom app colour = the theme provider re-pointing the
 *     --color-brand* variables (derived in src/lib/theme/color.ts),
 *   - opacity modifiers (bg-brand-soft/60) keep working via <alpha-value>.
 *  Saffron is NEVER small text on a light surface (2.40:1 fails AA) — decoration /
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
        // Semantic tones with explicit soft tints (DS-02): bg-warning-soft
        // etc. are the one banner/badge tint strength, defined light+dark
        // in src/index.css; callers do not invent alpha tints.
        success: { DEFAULT: token("success"), soft: token("success-soft") },
        warning: { DEFAULT: token("warning"), soft: token("warning-soft") },
        danger: { DEFAULT: token("danger"), soft: token("danger-soft") },
        info: { DEFAULT: token("info"), soft: token("info-soft") },
        // Order-status chip pairs (fg DEFAULT on bg). Measured ≥6.5:1 in
        // light and dark (see src/index.css); storefront/print pin light.
        status: {
          new: { DEFAULT: token("status-new"), bg: token("status-new-bg") },
          accepted: { DEFAULT: token("status-accepted"), bg: token("status-accepted-bg") },
          preparing: { DEFAULT: token("status-preparing"), bg: token("status-preparing-bg") },
          ready: { DEFAULT: token("status-ready"), bg: token("status-ready-bg") },
          completed: { DEFAULT: token("status-completed"), bg: token("status-completed-bg") },
          refused: { DEFAULT: token("status-refused"), bg: token("status-refused-bg") },
          cancelled: { DEFAULT: token("status-cancelled"), bg: token("status-cancelled-bg") },
        },
      },
      fontFamily: {
        sans: ["Inter", '"Inter Fallback"', "system-ui", '"Segoe UI"', "Roboto", "sans-serif"],
      },
      // Density standard (owner 2026-12-16; breakpoint unified at lg
      // 2026-12-17, UX-021): compact control 38 / button 36 / option
      // 34 applies only at lg+ (>=1024px); <=1023px the touch floor
      // is 44 (touch) — primitives switch at lg:, and index.css holds
      // hand-rolled shell controls to the same floor.
      minHeight: { touch: "44px", touchlg: "48px", touchxl: "56px", control: "38px", button: "36px", option: "34px" },
      // Light radius: control/menu 6, option/badge 4, dialog/card 8,
      // table 6, tab 5. `sheet` stays as a compat alias of dialog.
      borderRadius: { control: "6px", menu: "6px", option: "4px", dialog: "8px", card: "8px", sheet: "8px", table: "6px", tab: "5px", badge: "4px" },
      // Type scale (tokens v2): body 16px base in index.css; these are
      // the named steps above it. Prefer them over ad-hoc text-[..px].
      fontSize: {
        caption: ["12px", { lineHeight: "16px", fontWeight: "600" }],
        label: ["13px", { lineHeight: "18px", fontWeight: "600" }],
        body: ["14px", { lineHeight: "20px" }],
        title: ["20px", { lineHeight: "26px", fontWeight: "800" }],
        section: ["16px", { lineHeight: "22px", fontWeight: "700" }],
        price: ["20px", { lineHeight: "24px", fontWeight: "700" }],
        display: ["clamp(2.1rem, 5vw, 3.2rem)", { lineHeight: "1.05", fontWeight: "800" }],
      },
      // ONE elevation system (tokens v2): the CSS variables in
      // src/index.css are the single source, so light/dark and every
      // surface share card / float(pop) / bar and nothing invents its own.
      boxShadow: {
        card: "var(--shadow-card)",
        pop: "var(--shadow-float)",
        bar: "var(--shadow-bar)",
      },
      minWidth: { touch: "44px", touchlg: "48px", touchxl: "56px" },
      // Named spacing steps (Phase 1 guidance primitives, research 10
      // §2.2): the rhythm the app already copy-pastes, named so it
      // stops drifting. field = gap under a Field (mb-field = mb-2),
      // section = gap under a card/header (mb-section = mb-3),
      // card = card padding (p-card = p-3.5; sm:p-4 stays the wide
      // step), page = page gutter step. Additive aliases only — the
      // numeric scale is untouched, existing classes keep working.
      spacing: { field: "0.5rem", section: "0.75rem", card: "0.875rem", page: "1rem" },
      // Stacking order, tokenised (research 10 §2.2 / 11 A4):
      // action bar (20) < sticky topbar (30) < phone bottom nav (50)
      // < dialog/sheet/drawer (60) < popover/map overlay (70) <
      // toast/order alerts (90). Values match the literals already
      // in use (sticky save z-20, topbar z-30, bottom bar z-50,
      // dialog z-[60], map z-[70], order alerts z-[90]) so adopting
      // a token never changes paint order. New fixed/sticky surfaces
      // use these names, never a fresh literal.
      zIndex: { bar: "20", sticky: "30", nav: "50", dialog: "60", popover: "70", toast: "90" },
    },
  },
  plugins: [],
} satisfies Config;
