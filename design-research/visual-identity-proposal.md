# Dastarkhwan design system and colour proposal

**Status:** research and prototype only; awaiting Project Owner approval
**Research date:** 19 December 2026
**Repository HEAD at review:** `c664902cca68d762342c5f189a31cd639630168d` (2026-12-19, `feat(nav): semantic IA overhaul and store workspace tab updates`)
**Working tree:** already contains uncommitted Store Management navigation, compactness, and branch-wizard work from the prior request. This proposal adds no application code and does not change colours.

## Recommendation

Keep the existing Dastarkhwan green, saffron, and warm-neutral direction as the preferred option, then correct the token drift and document its roles. It already carries the product identity, has measured WCAG AA text contrast, includes a dark theme, and keeps semantic status colours separate from the brand. The other two directions are useful comparisons, but their gains do not justify replacing a coherent, already implemented system before owner review.

The application should read as a restaurant operations tool, not as food packaging. Keep colour quiet across dense work screens: neutral surfaces for data, dark green for the main action and navigation, saffron for small emphasis, and stable semantic colours for status. Do not promise that a colour will increase appetite, trust, sales, or speed.

The separately approved public storefront and Platform Management desktop are out of this proposal’s implementation scope. The standalone [prototype](./visual-prototypes.html) is a review artifact only; it is not wired into the app.

## 1. Frontend audit

| Area | Observed implementation |
|---|---|
| CSS and tokens | `src/index.css` defines RGB-triplet CSS variables; Tailwind maps semantic names in `tailwind.config.ts`. Shared shadows, radii, control heights, status pairs, and responsive touch floors are already documented in source. |
| Theme | `.dark` remaps the tokens; `src/lib/theme/color.ts` derives a contrast-safe brand from the user’s selected app colour and keeps light/dark foregrounds readable. The default is Dastarkhwan green. |
| Typography | Inter with a metric-matched Arial/Helvetica fallback; 16px body, 20px title, compact labels and captions. |
| Components | Local React primitives under `src/components/ui` and `src/components/shared`, using the existing shadcn-style composition. Dialogs support desktop modal and opt-in mobile sheet behavior. |
| Store shell | `TenantShell` owns the sidebar, tablet rail/drawer, phone quick bar/More sheet, current branch, theme toggle, and page content. Store settings are grouped under `/app/store?tab=…`. |
| Platform shell | `PlatformShell` is a separate shell with a fixed desktop layout and responsive drawer. The proposal preserves its approved desktop presentation; responsive work remains limited to existing tablet/mobile behavior. |
| Storefront | Uses its own storefront shell and stylesheet with an approved, pinned light presentation. No colour or structure changes are proposed. |
| Operational screens | Dashboard, orders, kitchen, menu builder, delivery, branches, employee access, subscription and reports consume the shared management tokens to varying degrees. Current research identifies some direct colour literals in map drawings and generated print output that should be assessed before any later token cleanup. |
| Visual evidence | Prior browser screenshots show the current branch list and branch wizard at 320, 768 and 1280px. They are mock-API evidence, not live-backend evidence. The 1280px branch capture shows substantial unused content width; the 320px wizard capture shows a usable full-height sheet and sticky actions. The branch-count text in that screenshot is fixture data (`1 of 0`), not evidence about live branch counts. |

### Confirmed token inconsistency to resolve after approval

The light `--color-brand-soft` in `src/index.css` is `#E4EFE7`, while `deriveBrandTokens()` special-cases the default light theme to `#E7F0EB` and comments say those values match. The contrast pair `#0F4435` on these alternatives is 9.38:1 and 9.51:1 respectively, so neither choice fails text contrast; the problem is first-paint/theme-provider visual mismatch. The owner should approve one value. My recommendation is to keep the value used by the theme derivation and tests (`#E7F0EB`) and align the CSS token to it.

## 2. Research findings

### Restaurant software benchmarks

This review used public product and support pages, not private merchant accounts or instrumented product testing.

| Reference | Publicly evidenced product principle | What transfers to Dastarkhwan | What should not be copied |
|---|---|---|---|
| Toast | Presents restaurant work as high-velocity tasks: seating, order entry, modifiers, stock availability, coursing, split checks. | Put the next operational action near the relevant work item; optimize legibility under time pressure. | Its hardware-led orange brand and US-specific merchandising. |
| Square for Restaurants | Highlights quick order entry, customizable layouts, table/seat management, kitchen tickets, and reports. | Make frequently used destinations easy to reach; keep table and order states scannable. | Its payment-first product assumptions or consumer marketing layout. |
| Lightspeed Restaurant | Exposes a small set of task destinations in its POS navigation and shows table/order states on a floor plan. | Keep phone destinations few, stable, and task-based; use labels and state text with icons. | Its specific POS workflows, plan gates, and full-service assumptions. |
| GloriaFood | Public material describes a combined restaurant dashboard for online ordering, menu, employee, payment, delivery and QR dine-in work. | Group related setup tasks and make the owner’s next step obvious. | Treat it as a long-term design authority: its published service update says GloriaFood will reach end of life on 30 April 2027. |

Evidence: [Toast POS](https://pos.toasttab.com/restaurant-pos/), [Square Restaurants](https://squareup.com/us/en/point-of-sale/restaurants), [Lightspeed restaurant navigation](https://resto-support.lightspeedhq.com/hc/en-us/articles/360005777873-About-navigation-in-Restaurant-POS), [Lightspeed table status](https://k-series-support.lightspeedhq.com/hc/en-us/articles/360050328494-Understanding-the-Floor-Plan-screen), [GloriaFood pricing/features](https://www.gloriafood.com/pricing), [GloriaFood service update](https://www.gloriafood.com/).

### Colour and accessibility evidence

- Colour-emotion associations are real at a group level but depend on context, language and geography. A 4,598-person study across 30 nations found substantial shared patterns and also measurable national and linguistic differences. This does not establish that a particular UI colour increases appetite or business performance. The 2014 review by Elliot and Maier also documents methodological limits in the field; a later review recommends patience in applying findings. See [Jonauskaite et al. (2020)](https://journals.sagepub.com/doi/full/10.1177/0956797620948810), [Elliot & Maier (2014)](https://www.annualreviews.org/content/journals/10.1146/annurev-psych-010213-115035/), and [Elliot (2015)](https://pmc.ncbi.nlm.nih.gov/articles/PMC4383146/).
- Therefore, palette choice is grounded here in existing brand recognition, measured contrast, semantic consistency, and calm data presentation—not appetite psychology.
- WCAG 2.2 AA requires 4.5:1 for normal text and 3:1 for large text; meaningful control boundaries and graphical information require 3:1 against adjacent colours. Colour alone must not convey state. See W3C [contrast minimum](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast), and [use of colour](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color).
- WCAG 2.2 AA target-size minimum is 24×24 CSS px with exceptions; the product’s existing 44px touch target for small-screen controls is a stronger usability choice, not a WCAG AA minimum. See [target size minimum](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum).
- Material and Carbon guidance support semantic roles, intended pairings, restrained accents, and distinct categorical/sequential/diverging chart palettes. They are references for system structure, not palettes to copy: [Material color roles](https://m3.material.io/m3/pages/color-roles?s=m3), [Carbon colour foundations](https://www.carbondesignsystem.com/building-blocks/foundations/color/overview), [Carbon status indicators](https://www.carbondesignsystem.com/building-blocks/core/patterns/status-indicators), [Helios data visualization](https://helios.hashicorp.design/patterns/data-visualization).

## 3. Three design directions

The prototype allows changing direction with the buttons at the top. Contrast figures below were calculated from the listed sRGB hex values using the WCAG relative-luminance formula; they are not visual estimates.

| Direction | Palette / pairing evidence | Strengths for this product | Risks and trade-offs |
|---|---|---|---|
| **A. Market Green** — recommended | Green primary `#145A46`; saffron accent `#D99A2B`; warm paper `#F6F1E7`; surface `#FFFDF8`; ink `#1B2420`; muted `#55645B`. White on primary 8.14:1; muted on page 5.55:1; ink on saffron 6.52:1. | Preserves the existing Dastarkhwan identity; warm without making cards or data bright; distinct accent and semantic roles; lowest adoption and regression cost. | Warm background should be reviewed on low-quality displays and in long shifts. Saffron cannot carry small text with white foreground (2.44:1); use dark foreground. |
| **B. Clear Counter** | Blue-teal primary `#17566F`; mint accent `#72CFC1`; cool mist `#F2F6F7`; white surface; ink `#172A33`; muted `#4E626B`. White on primary 8.09:1; muted on page 5.88:1; ink on accent 8.06:1. | Most neutral/enterprise-oriented; cool primary can differentiate action from red/amber/green operational status. | Weaker tie to current identity; blue becomes generic SaaS; cool, high-white surfaces may feel clinical against restaurant content. Requires rechecking current color picker and dark derivation. |
| **C. Spice Market** | Terracotta primary `#8C382B`; ochre accent `#D7A33A`; cream `#F7F2EC`; surface `#FFFCF8`; ink `#2F2523`; muted `#62544F`. White on primary 7.73:1; muted on page 6.51:1; ink on accent 6.52:1. | Most overtly hospitality-coded; warm and distinctive in brand-led onboarding or editorial moments. | Terracotta is close to danger/refusal signals; risk of confusing “brand action” with “problem”. Too much warm chroma competes with the food and operational states. Would need a new semantic-danger separation and full dark-mode derivation. |

### Evaluation (1 = weak, 5 = strong)

| Criterion | A. Market Green | B. Clear Counter | C. Spice Market |
|---|---:|---:|---:|
| Brand continuity | 5 | 2 | 3 |
| Dense table/form readability potential | 5 | 5 | 3 |
| Semantic-status separation | 5 | 5 | 2 |
| Dark/light theme fit | 5 | 3 | 2 |
| Low migration/regression cost | 5 | 2 | 2 |
| Hospitality distinction without relying on psychology | 4 | 2 | 4 |
| **Total** | **29** | **19** | **16** |

The score is a design-review aid, not user research. The strongest evidence for A is the existing implementation and brand continuity, not an assumed emotional reaction to green.

## 4. Proposed token system

The preferred proposal keeps the current established values, resolves the one soft-token mismatch, and makes role assignments explicit. Ratios are shown where a foreground/background text or control pairing is meaningful. For surfaces and decorative colours, the purpose is listed instead of pretending that every token is a text pair.

| Role | Light | Dark | Use and approved pairing |
|---|---|---|---|
| Brand primary | `#145A46` | `#229977` | Primary action, links, selected navigation. Light white text 8.14:1; dark `#101613` text 5.14:1. |
| Brand deep | `#0F4435` | `#4AAB8F` | Stronger active/pressed and compact emphasis. Use the contrast-derived `on-brand-deep`, not a hard-coded white. |
| Accent | `#D99A2B` | `#D99A2B` | Saffron highlights, progress, selected decoration. Pair light with `#1B2420` (6.52:1); dark with `#1F2933` (6.05:1). Never white small text on saffron (2.44:1). |
| Brand subtle | `#E7F0EB` **(proposed aligned value)** | `#1B372D` | Active group, selected rows, subtle brand surfaces. Keep foreground at `brand-deep`; light ratio 9.51:1. |
| Application background | `#F6F1E7` | `#101613` | Page canvas only. |
| Sidebar / fixed dark surface | `#0F4435` | `#0F4435` | Management rail and kitchen/fixed dark bars; inverse text `#F2F4F3` or white. |
| Main/card/elevated surface | `#FFFDF8` | `#1A211D` | Forms, tables, cards, dialogs. Elevation is from shared shadow tokens, not more saturated fills. |
| Input surface | `#FFFDF8` | `#1A211D` | Inputs/selects. Border `strong`; focus ring uses mode token. |
| Hover | `#E7F0EB` tint | `#1B372D` tint | Quiet surface shift; never shift layout on hover. |
| Selected | Brand subtle + check/label | Brand subtle + check/label | Pair shape/label with colour; selected state remains clear in grayscale. |
| Divider | `#E3DCCB` | `#2E3B34` | Decorative divider only; do not rely on it as the sole input boundary. |
| Strong border/control | `#6F7D72` | `#8A9A91` | Field and meaningful UI boundaries. 4.26:1 on light surface; 5.56:1 on dark surface. |
| Primary text | `#1B2420` | `#F2F4F3` | Body and headings. 14.13:1 on light page; 16.59:1 on dark page. |
| Secondary/muted text | `#55645B` | `#A8B5AD` | Help and secondary labels. 5.55:1 on light page; 7.72:1 on dark surface. |
| Inverse text | `#FFFFFF` | `#F2F4F3` | Text on fixed dark sidebar and deep brand surfaces. |
| Link | `#145A46` | `#229977` | Underlined in content where link could be confused with adjacent text; at least 8.00:1 light and 4.61:1 dark on card surface. |
| Success/active | `#177245` / `#DFF2E4` status fill | `#4CC38A` / `#123324` | Use check icon + “Open”, “Saved”, etc. Light text 5.85:1; dark 7.41:1. |
| Information | `#175CD3` | `#84ADFF` | Use info icon + explanatory text; light 5.89:1, dark 7.35:1 on surface. |
| Warning/pending | `#8A5A00` / `#FFF3D6` | `#E8B34B` / `#3D2E0D` | Use warning icon + “Pending”, “Needs review”, etc. Light 5.83:1; dark 8.58:1. |
| Danger/refused | `#B42318` / `#FBE3DE` | `#F97066` / `#3D1A14` | Use error icon + action wording. Light 6.47:1; dark 5.89:1. |
| Inactive/cancelled | `#454B52` / `#E8EBEE` | `#C9CDD3` / `#2A2E33` | Label “Closed”, “Cancelled”, or “Inactive”; do not use muted text alone to imply disabled. |
| Disabled | Existing control-specific disabled treatment | Existing control-specific disabled treatment | Keep readable where practical; explain why an unavailable action is disabled. Inactive-control contrast is exempt from WCAG minimums, but this is not a reason to erase labels. |
| Chart series (categorical) | `#145A46`, `#175CD3`, `#8A5A00`, `#6941C6`, `#B42318`, `#0E7490` | paired theme-adjusted variants | Use only when categories need distinction; labels/shape/line pattern supplement colour. Verify series adjacency and colour-vision simulation per chart. |
| Chart sequential | Brand-deep → brand → brand-soft | Brand-deep → brand → brand-soft | Ordered low-to-high measure; always include axis, units, and endpoint labels. |
| Chart diverging | `#B42318` ← neutral `#6F7D72` → `#177245` | dark-mode semantic equivalents | Use around a meaningful midpoint; include sign and direct values. Threshold lines are dashed and labelled. |
| Chart background/grid | Surface; grid `#E3DCCB` / dark `#2E3B34` | Surface; grid `#2E3B34` | Grid is low emphasis; any line carrying data meaning must meet non-text contrast and be labeled. |
| Focus | `#145A46` | `#84ADFF` | Existing 3px visible focus treatment. Adjacent contrast 8.00:1 light / 7.35:1 dark on surface. Verify component-state contrast in browser. |

**Important qualification:** these are token-pair calculations, not a WCAG conformance claim for every screen. Alpha compositing, focus rings, chart geometry, disabled states, text size, and neighboring colours must be rechecked in browser after approval. The UI already follows a useful semantic convention of icon + word + colour; keep it.

## 5. Context and navigation rules

- **Dashboard and reports:** neutral canvas and cards; accent only the primary action and key selection. Report series encode data type, not module identity. Use one series for a single measure; categorical colours only when categories truly differ.
- **Orders and kitchen:** semantic order states remain stable across pages: New/amber, Accepted/blue, Preparing/orange, Ready/green, Completed/neutral, Refused/red, Cancelled/gray. Pair with icon/text. Do not recolour each screen independently.
- **Menu and products:** keep food imagery and product photos as the colour; interface chrome stays neutral. Brand green signals edit/publish actions, not each category.
- **Branches, delivery and employees:** same green primary actions and neutral panels. Map overlays use line patterns, labels, and distinct shapes in addition to colour. Permission-denied and disabled actions explain the next step in words.
- **Subscription and plans:** status colours reflect “active”, “due”, “pending”, “failed”; do not make price amounts green by default.
- **Wizards:** progress uses current/complete/upcoming states with numbers/checks and labels. Do not depend on a coloured progress line alone.
- **Store Management nav:** retain task groups. For the design proposal, expandable groups start collapsed at desktop, active location auto-opens the relevant group, and users can expand several groups independently. Sidebar width collapse remains separate. Phone bottom navigation stays limited to frequent tasks; other destinations go in labelled More groups.
- **Icons:** continue Lucide consistently, 20px navigation icons and 16px inline status icons (per current components), same stroke family. Labels remain visible except in the purposeful tablet rail; rail controls require accessible names/tooltips and touch activation. No icon-only meaning without a text equivalent.

## 6. Responsive visual target

| Width | Proposed behaviour |
|---:|---|
| 320, 375, 430 | Full-width app content; bottom bar for frequent work; More sheet for grouped destinations; one-column fields; order rows become stacked records; mobile sheets use full-height/near-full-height when task length warrants it. Keep 44px target policy. |
| 600, 768 | Tablet rail with labelled menu drawer; forms remain one column until content genuinely supports two; lists keep primary name/status/action visible. |
| 1024 | Compact desktop density begins; sidebar labels and content fit without forcing a rail collapse. Check dialogs and dropdown anchor space carefully. |
| 1280, 1440 | Expanded task sidebar, compact tables/forms, deliberate max content width for long text, use full width for tables/reports that benefit. Avoid blank oversized panels. |

The static prototype uses responsive breakpoints at 768 and 1024px as a discussion aid, not a final breakpoint specification. Existing application browser evidence covered the branch list/wizard at all eight requested widths. Before any broad visual implementation, verify representative Dashboard, Orders, Menu Builder, Plans, Reports, and Platform Management at all eight widths. Public storefront remains locked.

### Acceptance checks after approval

Run these checks at **320, 375, 430, 600, 768, 1024, 1280 and 1440px**, adjusting the layout at each width rather than assuming device classes:

| Area | Acceptance check |
|---|---|
| Navigation | Sidebar-to-rail/drawer/bottom-bar transitions; current section is obvious; More groups are labelled; opening/closing is predictable; back navigation preserves route and branch context; permission filtering leaves no empty headings; collapsed width and expanded groups are independent. |
| Content and density | Page uses available width without page-level horizontal scrolling; compact headers, group spacing, cards and forms are consistent; important task/action appears near the top; no excessive empty panel or nested scrolling. |
| Forms and selectors | Single-column when narrow; labels stay visible; correct mobile keyboard types; search dropdowns open and select with touch/keyboard; validation appears next to the field; no cramped side-by-side controls. |
| Wizard journeys | New branch and any other approved multi-step setup can complete from start to success; one focused step at a time; compact progress; Back/Continue/Cancel and sticky actions remain reachable; data survives Back/Continue; errors retain entries; duplicate submits are prevented; review/complete states fit. |
| Dialogs and keyboard | Desktop dialog stays compact; mobile dialog/sheet fits viewport, resizes/scrolls with the virtual keyboard, and leaves primary actions reachable; Escape/backdrop behavior is predictable; no action is clipped behind fixed navigation. |
| Tables/lists/charts | Tables become priority-first records or cards on narrow screens; filters/search/row actions remain touch-accessible; sort state is named; chart series/thresholds have labels and contrast; charts can be read without relying on colour. |
| Shared states/components | Shared buttons, dates/times, tabs, dropdowns, dialogs, toast, empty/loading/error/success states and wizard progress use one treatment. Status always has text or icon in addition to colour. Focus/active/disabled states remain visible. |
| Accessibility/touch | Touch targets generally meet the product’s 44px floor where practical; adjacent controls are separated; keyboard order is sensible; focus is visible; status meaning survives grayscale; text and controls meet their applicable WCAG AA contrast checks. |
| Performance/resilience | Resizing causes no repeated API requests; navigation reuses cached data; no avoidable large assets or layout shifts; animation is sparse and respects `prefers-reduced-motion`; exercise slow/offline responses and show plain-language retry guidance without discarding edits. |
| Scope regression | Platform Management desktop is compared with its approved baseline and remains unchanged; only tablet/mobile fixes are allowed. Public storefront screens are excluded and remain unchanged. |

Browser evidence should include representative desktop, tablet and mobile screens plus full key journeys, clearly labelled when the API is mocked. Real-backend claims require the actual API/DB journey; mock green is not contract evidence.

## 7. Representative prototype gallery

The [standalone prototype](./visual-prototypes.html) includes realistic samples for:

1. Store Management dashboard.
2. Full sidebar and collapsed rail.
3. Mobile bottom navigation and More sheet.
4. Orders table and mobile order records.
5. Menu Builder.
6. Existing New Plan workflow reference.
7. Branch configuration form.
8. Operational statuses.
9. Reports chart and legend.
10. Mobile branch form and dialog actions.

The palette switcher compares all three directions on the same mock content so reviewers can compare trade-offs without changing the running application.

## 8. Risk and implementation plan after approval

1. Owner selects a direction and resolves the `brand-soft` value.
2. Inventory every direct colour literal under app-owned screens; classify intentional map, print, storefront, and Platform colours before touching them.
3. Align only approved management tokens; verify user colour preferences, first-paint script, light/dark matching, and contrast derivation remain compatible.
4. Replace arbitrary app literals only where they represent shared interface roles; retain purposeful chart series and map/print values behind named roles where justified.
5. Browser-review dashboard, navigation, orders, menu builder, branch setup, delivery/tables, team, subscription, reports, and dialogs at the eight widths. Check normal/dark themes, 200% zoom, focus and error/success states. Verify approved Platform desktop against baseline screenshots; test only its tablet/mobile changes. Do not touch storefront.
6. Independent reviewer checks role consistency, contrast arithmetic and actual foreground/background pairs, color-vision robustness, responsive states, and scope boundaries.

No build, test, or destructive operation was run for this proposal. No application colour changes are included.

## 9. Approval gate

Please approve or amend:

- **Direction:** A. Market Green (recommended), B. Clear Counter, or C. Spice Market.
- **Token correction:** align light `brand-soft` to `#E7F0EB` (recommended), or keep `#E4EFE7` and update the theme derivation/tests.
- **Scope:** management design tokens and Store Management prototypes only; preserve storefront and Platform desktop.
- **Navigation:** start desktop groups collapsed, auto-open the active group, and keep width collapse independent.

Implementation remains paused until the Project Owner approves the direction and scope.
