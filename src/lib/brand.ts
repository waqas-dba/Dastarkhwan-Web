/**
 * Dastarkhwan brand design system.
 *
 * Dastarkhwan (دسترخوان) — the dining spread, the table where food is shared.
 * Brand personality: warm hospitality, professional SaaS, simple enough for
 * anyone to use (icons + plain words on every action, big touch targets).
 *
 * Color strategy for a food + restaurant SaaS:
 *  • Deep saffron/amber — appetite, warmth, celebration, Pakistani food identity.
 *  • Deep warm brown ink — softer than black, highly readable, food-appropriate.
 *  • Cream background — a laid tablecloth, never sterile white.
 *  • Green = open / available / fresh (halal cue). Red = closed / unavailable.
 *
 * Contrast notes (WCAG AA): brand amber #B45309 takes white text (5.0:1).
 * Saffron tint #D97706 is used only as a light accent with dark ink text.
 */

export const brand = {
  // ── Core brand (deep saffron family) ──
  // Primary brand color — white text passes WCAG AA (5.0:1). Used for CTAs,
  // headers, active states. Never for small body text.
  amber: "#B45309",
  amberDeep: "#92400E",
  amberSoft: "#FEF3C7",

  // Light saffron accent — dark ink text on it (contrast ~3.5:1, ok for large
  // decorative accents; never small text). Used for chips, badges, tinted rows.
  saffron: "#D97706",

  // ── Surface ──
  ink: "#452A1E",          // primary text — deep warm brown (softer than black)
  inkSoft: "#7A5C4C",      // secondary text
  muted: "#9A7B63",        // tertiary text / captions
  surface: "#FFFFFF",      // cards, sheets, modals
  background: "#FFF7ED",   // page background — warm cream (laid tablecloth)
  border: "#E7D6C0",       // subtle hairlines
  borderStrong: "#D9B38C", // stronger borders (inputs, focus rings)

  // ── Semantic ──
  success: "#15803D",      // open, available, fresh, halal
  successSoft: "#ECFDF3",
  danger: "#B91C1C",       // closed, unavailable, errors
  dangerSoft: "#FEF2F2",
  warning: "#B45309",      // cautions, out-of-area
  warningSoft: "#FFFBEB",

  // ── Brand accents ──
  accent: "#B45309",       // primary action color (deep amber, white text OK)
  accentForeground: "#FFFFFF", // text on deep amber (passes WCAG AA)

  // ── Touch & motion ──
  touchTarget: "44px",     // minimum touch target (illiterate-friendly)
  radius: "20px",          // soft, friendly corners
  radiusSm: "12px",
  radiusLg: "28px",
  shadow: "0 4px 20px -4px rgb(69 42 30 / 0.10)",
  shadowPop: "0 10px 30px -6px rgb(69 42 30 / 0.14)",
  transition: "all 0.2s ease",
} as const;

/** Convenience CSS custom properties applied to the storefront root. */
export const brandCssVars = {
  "--dk-primary": brand.amber,
  "--dk-deep": brand.amberDeep,
  "--dk-soft": brand.amberSoft,
  "--dk-accent": brand.accent,
  "--dk-accent-fg": brand.accentForeground,
  "--dk-ink": brand.ink,
  "--dk-ink-soft": brand.inkSoft,
  "--dk-muted": brand.muted,
  "--dk-surface": brand.surface,
  "--dk-background": brand.background,
  "--dk-border": brand.border,
  "--dk-border-strong": brand.borderStrong,
  "--dk-success": brand.success,
  "--dk-danger": brand.danger,
} as const;
