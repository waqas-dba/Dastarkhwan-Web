# DS-REPORT-B — Worker B: DS-06 badge/tag/chip + DS-05b white/black audit

Base: `bffd121` (= pushed `217ff21`). Source docs: design-system-audit-2026-12-28
`04, 08, 09, 14, 15, 16` (15 acceptance governs). Owner approved DS P0+P1,
dark/light Option B. No global CSS / tokens / tailwind config edited (Worker A).
Status-word renames NOT approved: shipped words stand everywhere
("New — needs your answer", "Being prepared", "Completed", payment words as-is).
Subscription wording stays DP-owned (Active/Pending/Restricted/Expired sync is
DP's; this round did not edit `SubscriptionPage.tsx` or invent semantics —
the existing `subscriptionStatusLabel`/`displaySubscriptionStatus` path and its
Badge were left untouched).

## DS-06 — badge/tag/chip system (doc 08)

Primitives (`src/components/ui/misc.tsx`):
- `Badge`: one geometry — 4px radius, min-h-5, 6px/2px padding, 12px/600,
  icon gap 6px. New `size="status"`: min-h-6, 8px/3px (doc 08 §2 status row).
  New `tone="accent"` (saffron bg + dark text; doc 04 §4 allowed use).
- `Chip` (new): the one selectable chip. **36px visual in a 44px hit area at
  every width** (task instruction; doc 08 §2 note). Selected = brand fill +
  check icon + `text-on-brand` + `aria-pressed`; unselected = `border-strong`
  outline on surface. `dashed` variant = creates a new value ("+ New group",
  doc 08 §3.7). Deviation flagged: migrated chips previously shrank to
  `lg:min-h-button` (36px hit) at desktop; they now keep the 44px hit area at
  lg too, per the 36-visual/44-hit ruling — visual height is unchanged (36px).
- `CountBadge`: geometry unchanged (h-5/min-w-5, 4px, 12px/700, 99+ cap,
  exact count to AT, zero = absent). New `tone`: `danger` = needs action now,
  `brand` = information count (doc 08 §3.8). New `display`/`ariaLabel`/`title`
  for incomplete counts ("?", "3+") so the platform nav badge uses the same
  geometry instead of a hand-rolled span.

Migrations (named fringe, doc 14 §1.5):
- Pill count, shop header cart (`ShopHeader.tsx`): `rounded-full` 11px pill →
  `CountBadge tone="brand"` (cart = information count).
- Pill count, table page cart (`TablePage.tsx`): `rounded-full bg-accent` →
  `CountBadge tone="brand"` — same cart count, now the same fill meaning as
  the shop header (never-both / one-fill rule, doc 08 §3.8).
- `statusPill` (`ShopHeader.tsx` hero open/closed): renamed `statusBadge`,
  geometry → status-badge row (min-h-6, 8px/3px, 12px/600). Modern template
  keeps `bg-black/70 text-white` (declared photo-overlay island, below);
  classic keeps brand-soft. The neighbouring "Opening hours" control is a
  44px-hit button and was left as a button (locked storefront layout).
- Platform nav badge (`PlatformShell.tsx`): hand-rolled accent span →
  `CountBadge tone="danger"` (waiting work = needs action) with the existing
  incomplete-count wording ("?", "n+", full aria-label + title) preserved.
  Fill changes accent → danger per doc 08 §3.8; flagged for integration review.
- Checkout chip (`CheckoutPage.tsx` journey-header open/closed) and the
  order-number chip (`OrderStatusPage.tsx`): 2× badge padding/type →
  status-badge geometry; white/15-on-journey-header island colours kept.
- Discount chip (`productForm.tsx` % off / Rs. off): 8px card-radius toggle →
  `Chip` (6px control radius, check when selected, 44px hit).
- MenuBuilder chips (`MenuBuilderPage.tsx`): branch-view chips, "Show foods"
  filter chips, and add-food group chips (incl. dashed "+ New group") → `Chip`.
  This also closes DS-05a's 3 `bg-brand text-white` chip sites (now
  `text-on-brand` inside `Chip`).
- Marketing "Recommended" (`marketing/pages.tsx`): re-typed span →
  `Badge tone="accent"`.
- `StatusBadge.tsx`: order badge → status geometry; payment/fulfilment badges
  → `Badge size="status"`. Words unchanged.

Money badge separate everywhere orders show (order + fulfilment + payment,
doc 08 §3.3–3.4):
- Order list (`OrdersPage.tsx`) and detail (`OrderDetailPage.tsx`): already
  showed all three — verified, geometry updated via primitives.
- Kitchen (`KitchenPage.tsx`): **BLOCKED, not faked.** The `KitchenOrder`
  DTO (`orders/api.ts:145-156`) carries no `paymentStatus`/
  `fulfillmentStatus` — the kitchen queue is deliberately money-free
  (standing rule: kitchen ticket/board shows no money). Adding the
  fulfilment + payment badges here needs a backend DTO change plus an
  owner ruling against that rule; neither is in this FE round. The order
  badge geometry updated via primitives; the only KitchenPage edit kept is
  the DS-05b island comment at the root (DP-conflict file).
- Customer page (`OrderStatusPage.tsx`): added order + fulfilment + payment
  badge row under the status headline. Words are this page's shipped
  customer words (`JOURNEY` labels, `fulfillmentText`, `paymentStatusText`),
  NOT staff words — "New — needs your answer" is the shop's move and must not
  be shown to the customer. Deviation from doc 08 §3.3 "identical words"
  flagged: identical *families/geometry*, audience-appropriate shipped words.
  The existing Payment/Progress detail rows remain.
- Dashboard order cards (`DashboardPage.tsx`) and customer order history
  (`CustomersPage.tsx`): had order badge only → added fulfilment + payment.
- Receipt (`ReceiptPage.tsx`) and table bill (`TablesPage.tsx`): already show
  order + payment badges; their DTOs carry no `fulfillmentStatus`, so no
  fulfilment badge was invented there. Flagged as a data gap, not faked.

Never-both rules (doc 08 §3.7–3.8):
- Filter values migrated above show as selected chips only; no applied-filter
  tags duplicate them on those screens. (OrdersPage status tabs + "Filters"
  count badge are a tab strip + count, not a chip/tag pair — untouched.)
- One CountBadge geometry app-wide for counts; cart count = brand in both
  places it appears; waiting/action counts = danger; no count badge is used
  as a status/money substitute. Remaining `rounded-full` sites are dots,
  switch tracks/thumbs, progress bars, icon circles and the raised phone
  action — no rounded-full count/status remains.
- Not migrated (out of named scope, listed for follow-up): other
  `aria-pressed` chip-like toggles (AddonGroups, BranchPricing, Preview,
  Products, Appearance/Printing/OrderSound settings, LocationSheet,
  StorefrontPage category chips, Tables, Subscription/Commission) still use
  hand-rolled selected-fill classes; they already use `text-on-brand` where
  brand-filled (verified by grep: no `bg-brand text-white` remains app-wide)
  but lack the check + 36/44 geometry. `Chip` is ready for them.

## DS-05b1/b2/b3 — white/black audit

Counting basis: occurrences of `text-white|bg-white|bg-black` in production
`src/**/*.tsx` (tests excluded), `git grep -o`. Measured baseline at
`bffd121` is **98**, not the docs' 102 (43 text-white / 47 bg-white /
8 bg-black; one occurrence is a contrast comment in `shopLook.tsx:129`, not a
render site). Scope assignment: b1 = shells/auth + shared overlay primitives;
b2 = catalog/orders/kitchen/team/reports + tables + storefront-theme admin;
b3 = storefront + marketing + storefront preview.

| Scope | Before | Tokenised | After (all declared islands) | Unclassified |
|---|---:|---:|---:|---:|
| b1 shells/auth/primitives | 20 | 0 | 20 | 0 |
| b2 catalog/orders/kitchen/… | 18 | 3 | 15 | 0 |
| b3 storefront/marketing | 60 | 7 | 53 | 0 |
| **Total** | **98** | **10** | **88** | **0** |

Tokenised (were dark-mode leaks: white text on `bg-brand`, 3.56:1 in dark):
- b2: MenuBuilderPage ×3 → `text-on-brand` via `Chip` (also DS-05a).
- b3: CheckoutPage ×5 (selected method icon/check ×4, quantity stepper ×1)
  and OrderStatusPage ×2 (done-step circle, "Now" badge) → `text-on-brand`.

Declared islands (every remaining site, by file — reason):
- b1 `TenantShell.tsx` ×10: always-dark sidebar/drawer/mobile-bar island
  (`.workspace-sidebar`/`.workspace-mobile-bar` re-point tokens in CSS;
  white/10 hovers, white active text, white ring on the raised accent action).
- b1 `PlatformShell.tsx` ×2: mobile-drawer scrim `bg-black/50`; close-button
  hover `bg-white/10` on the always-dark platform sidebar.
- b1 `PlatformLoginPage.tsx` ×1: MFA QR code on `bg-white` — QR quiet zone
  must stay white for scanners.
- b1 `auth/googleButton.tsx` ×1: Google sign-in button `bg-white` — Google
  brand-guideline surface.
- b1 `ui/dialog.tsx` ×2, `ui/sheet.tsx` ×2, `map-editor/MapEditorDialog.tsx`
  ×1: modal scrims `bg-black/60`.
- b1 `ui/misc.tsx` ×1: switch thumb always-light (comment added at site).
- b2 `KitchenPage.tsx` ×11: always-dark kitchen island (`bg-brand-fixed`
  root; white text, white/10 panels, white/40 select border). Comment added
  at the root. (DP-conflict file — comment + badge lines only.)
- b2 `catalogUi.tsx` ×1: availability switch thumb always-light (comment
  added at site).
- b2 `tables/TableSetup.tsx` ×1: printable table-QR card `bg-white` —
  print surface, always light.
- b2 `storefront-theme/StorefrontThemePage.tsx` ×2: white labels on shop-look
  colour swatches (`style backgroundColor: t.deep / tokens.primary`) —
  previewing the shop's own always-dark deep colour.
- b3 storefront journey headers/footers/hero (always-dark shop-colour
  islands, storefront pinned light): `CheckoutPage.tsx` ×14 remaining,
  `OrderStatusPage.tsx` ×6, `TablePage.tsx` ×8 (incl. white cart/dine-in
  buttons on the dark header), `ShopHeader.tsx` ×6 (hero text + black/70
  status/hours over cover photo), `shopLook.tsx` ×7 (footer/header text;
  1 is the contrast comment), `storefront/components.tsx` ×4 (stepper
  buttons white/15 on brand).
- b3 `StorefrontPage.tsx` ×1: `bg-ink text-white` closed banner — allowed
  text-on-dark (doc 04 §4; saffron clock icon inside it untouched).
- b3 `storefront-theme/ThemePreview.tsx` ×7: storefront preview is an
  always-light island (`bg-white` frames) with white text on the shop's
  deep colour — it previews the pinned-light storefront.

No token was needed from Worker A: `text-on-brand`, `bg-brand`,
`border-strong`, `rounded-badge/control`, `min-h-touch` all already exist.
Note for Worker A: `bg-warning-soft` (DS-02) is still undefined — not touched
here, not used by this round.

## Verification (this worktree, base bffd121)
- `npm run typecheck` — pass (after removing the kitchen badges the DTO
  cannot support, above).
- `npx eslint` on all 15 changed source/test files — pass, no warnings.
- Scoped vitest — pass: misc (8, incl. 4 new DS-06 Chip/CountBadge tests),
  StatusBadge (2), productForm (12), OrderStatusPage (21), CheckoutPage +
  TablePage + density (119), menuScreens (8; one timeout-flake when run
  4-files-parallel on this 1.5-CPU box, passes alone and in the rerun set).
- Grep gates: `bg-brand text-white` = 0 app-wide; white/black occurrences
  98 → 88, all 88 classified above, 0 unclassified; no `rounded-full`
  count/status remains (dots/switches/progress/icon-circles only).
- No browser/screenshot proof — DS-13 owns rendered proof; dark-mode
  shell/auth screenshots from DS-05b acceptance still need a live browser
  pass at integration. Full `npm run ci` (build + bundle) not run.
