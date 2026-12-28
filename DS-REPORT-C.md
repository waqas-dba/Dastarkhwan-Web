# DS-REPORT-C — Worker C (DS-07/08/09/11/12 non-gated slices)

Base `bffd121` (= pushed `217ff21`). Local commits only, no push.
No global CSS / tokens / tailwind config edited (Worker A owns those);
all token classes used already existed (`min-h-control/option/touchxl`,
`text-caption/label/body`, spacing aliases, `bg-brand/accent/muted`).
No new dependency (tailwind-merge NOT added).

## Headline counts (production `src/**/*.tsx`, tests excluded)

| Measure | Before | After |
|---|---:|---:|
| Arbitrary `*-[…]` classes | 431 | 220 |
| Hand-rolled `rounded-card border border-line bg-surface` | 140 | 46 |
| `<SectionCard>` uses | 93 | 193 |
| `<ListCard>` uses | 0 | 22 |
| `<Alert>` uses | 14 (incl. InlineAlert internals) | 29 |
| `text-sm` | 1,587 | 1,546 (primitives only, see DS-07c) |
| Files changed | — | 99 (+ this report) |

Remaining 46 hand-rolled card strings: storefront dialect 17
(Checkout 4 / ShopInfoPages 7 / StorefrontPage 3 / TablePage 2 /
shopLook 1, locked layout, defect-only), storefront-theme 8,
shared primitives themselves 6 (SectionCard/ListCard/TableShell/
FilterBar/ErrorState definitions), named non-cards 15 (below).

## Per-item status

### DS-07a heights — DONE (`a49f6a8`)
`min-h-[38px]`×37→`min-h-control`, `min-h-[56px]`×12→`min-h-touchxl`,
`min-h-[34px]`×7→`min-h-option`. Grep = 0 (incl. tests updated).

### DS-07b micro-type — DONE (`d000499`)
`text-[11px]`×31 + `text-[10px]`×19 = 50 sites: 26 raised to
`text-caption` (12px; `font-normal` added where the text was not
bold, Badge `text-[10px]` overrides deleted so Badge's own 12px
applies, bottom-bar labels now 12px/600) and 24 classified
decoration-only survivors, all miniature theme previews where the
type is part of a scaled mock of the shop page, not UI text:
`storefront-theme/ThemePreview.tsx` ×20, `StorefrontThemePage.tsx`
swatch/preview labels ×4. 0 unclassified.

### DS-07c type renames — PARTIAL (`d000499`, `456f56b`)
`text-[13px]` ×24→`text-label` (25th was in dead `Label`, deleted
under DS-09; grep = 0). `text-sm`→`text-body` ×33 and
`text-xs`→`text-caption` ×4 in primitive files only
(shared/index, guidance, ui/misc, button, input,
searchable-select, tabs). NOT done: `text-sm`/`text-xs` renames in
feature files (1,546 `text-sm` remain) — per-surface slices still
owed; `text-xs`→`text-caption` is not weight-neutral (caption is
600), so it must not be bulk-renamed where text is regular weight.

### DS-07d field widths — DONE (`6773a2a`)
70 `max-w-[…px]` field caps → nearest spacing-scale step
(90→24, 110→28, 120/130→32, 140→36, 160→40, 170/180→44, 190→48,
200→52, 220→56, 240→60, 260→64, 280/300→72, 320→80, 360→96,
420→`max-w-md`). Phone full-width behaviour unchanged (caps only).
Survivors (not field caps): dialog sizes 400/520/700
(`ui/dialog.tsx`), map-editor 1400, ThemePreview 340 phone mock.

### DS-07e spacing aliases — DONE by consumption (`6773a2a`)
Config is Worker A's, so aliases were consumed, not deleted:
Field `mb-field` (existing), SectionCard now `p-card sm:p-page`
+ `mb-section` (identical values). Arbitrary baseline recorded
above (431→220). No-new-arbitrary gate is a review rule, not code.

### DS-08a ListCard — DONE (`e3c2b79`, `7567806`)
`ListCard` primitive in shared/index (padding 0, divide-y rows,
`as` div/section/ul/li, rest-prop forwarding). Audit recount:
only 11 true no-padding bordered containers existed on the
canonical basis (audit's ×30 included divide-y lists already
inside cards, which must stay plain `<ul>` to avoid card-in-card).
Migrated: platform picker results, delivery-zone list, dashboard
working-orders strip, + 18 further `li` row-cards via DS-08b.
Survivors named non-cards: NavSearch/map-editor popovers
(shadow-pop), stepper buttons (PreviewPage/productForm),
ProductsPage food tiles ×2, customer select-row, platform
Overview link tiles, GeoConcepts selectable tiles, details/
aside disclosures (MenuBuilder ×3, catalogUi OptionalDisclosure),
PreviewPage sold-out row button.

### DS-08b/c card consolidation — PARTIAL, large (`7567806`)
140→46 hand-rolled (see headline). Portal + platform + auth
migrated to SectionCard/ListCard/Alert (p-note boxes → Alert info
×12). Platform `Card` alias retired: 40 `<Card>` → `<SectionCard>`,
imports moved to `@/components/shared`. Remaining in portal/
platform scope are the named non-cards above; storefront/theme/
marketing hand-rolled cards (26) intentionally untouched
(locked layout / out of 08b-c scope).

### DS-08d storefront card — DONE (`4339d29`)
3 `const CARD` → 1 `SHOP_CARD_CLASS` in `storefront/shopCard.ts`
(a class, not a component: callers need section/div/fieldset
semantics visible in place). `shopLook` local `SectionCard` →
`ShopSectionCard`. Layout unchanged.

### DS-08e card-in-card — DONE for audited sites (`7567806`)
`ErrorState`/`EmptyState` gained `inCard` (borderless). Applied at
16 verified in-card sites (platform Commission/Members/Operations/
Overview/TenantDetail(Billing), subscription Bills/Payments,
team Employees blocked state). Other nestings may exist beyond the
grep heuristic — primitive is ready for them.

### DS-09 duplicate families — DONE (`e3c2b79`, `c6e6b35`)
- Switch 4→1: shared `Switch` (48×28) gained `layout`
  (label-track / track-word / label-track-word), `ariaLabel`,
  `busy`, `wordAfter`. AvailabilitySwitch and phone-alerts
  category rows are presets; theme `SwitchRow` inlined/deleted.
  `role="switch"` definitions = 1.
- TableShell/Pager/thCls/tdCls: platform twins deleted; shared
  TableShell absorbed `className`/`minWidthClassName`; all
  platform files import from `@/components/shared`. Single
  definition each. Note: platform Pager now has shared `mt-4`.
- Alert family: one `Alert` (4 tones) in shared; `InlineAlert`,
  `SuccessNote`, `StaleDataBanner` are presets; warning tint uses
  existing `bg-warning/10` (no undefined `bg-warning-soft` —
  Worker A token still owed if they want the soft token).
- Dead `Label` (misc) and `SettingsSection` (PageTemplates) deleted.
- Map-pin hex: DOM dots `bg-[#145A46]`→`bg-brand`,
  `bg-[#D99A2B]`→`bg-accent`, `bg-[#8a938e]`→`bg-muted`,
  `accent-[#145A46]`→`accent-brand`. Leaflet path colours keep a
  literal (SVG attributes cannot read CSS variables), now one
  named const per file (`MAP_BRAND` / `BRAND`) citing the token.

### DS-11a target shrinks — DONE (`e8d0865`)
All `sm:`/`md:` min-h/min-w/h/w shrinks → `lg:` (31 sites: map
editor, pickers, kitchen select, delivery/boundary shape cards,
reorder/stepper buttons, cart). Grep = 0. (Audit named 6; the
full family was fixed.)

### DS-11b filter wrap / scroll strips — DONE (`df2a21e`)
`min-w-[200/220/240px] flex-1` search fields ×11 →
`min-w-0 flex-1 basis-52/56/60` (wrap at 320, no fixed min).
Group-jump navs (MenuBuilder, Preview) and onboarding step strip:
scroll → `flex-wrap` (destinations reachable without sideways
scroll). Tabs already scroll active tab into view; storefront
category strips untouched (locked layout). No rendered 320px
screenshots — static only, DS-13 still owes proof.

### DS-11c TableShell card twins — PARTIAL (`df2a21e`)
20 TableShell consumers audited. Twins already present:
Products (lg), Import (lg), Reports (lg), platform Dues/
Payments/Tenants/Users (md), FeatureFlags (lg, 1 of 3 tables).
Twins implemented here: platform Domains, Subscriptions (md).
Named exceptions (contained horizontal scroll inside the card,
page itself never scrolls; desktop-first admin comparative data):
platform Audit ×3, Commission ×2, CommissionShared ×2,
FeatureFlags ×2, Features, Members ×2, Operations ×2, Plans ×2,
TenantCommissionCard, TenantDetailBilling, TenantDetail ×2.
These need per-table twin design, not a mechanical pass.

### DS-11d grids — PARTIAL (`df2a21e`)
Reports stat grid → 1 col phone (`grid-cols-1 sm:2 lg:4`);
platform Overview counts → `grid-cols-1 sm:3 lg:6`; Products
food grid → `grid-cols-1 min-[430px]:2 sm:3 lg:4` (≥150px cards).
Named exceptions: Dashboard working-orders 3-tile strip (short
count tiles fit 320), other `grid-cols-2` form/choice pairs
(short fields, DS-11f). No auto-fill/minmax migration.

### DS-11f form pairs / dialog shape / image tile — PARTIAL (`df2a21e`)
Image tile: storefront item tile 130px→112px (`h-28 w-28`,
39% of a 288px card at 320; `sm:` 160px kept). Form pairs:
`sm:grid-cols-2` pairs are predominantly short fields
(name/phone, price/qty) — no change made, per-pair audit list
not produced. Dialog shape (Sheet vs Dialog adoption) NOT done —
5 Sheet vs 55 Dialog remains; needs per-dialog judgement.

### DS-12a save-model words — PARTIAL (`df2a21e`)
`SaveStatus` gained `model="live-now" | "not-live-yet"` with the
standard words ("… saved — customers see it now." / "… saved —
not live yet."). Applied where the truth is certain: delivery
settings, branch details, business name (all live-now). Menu
PublishBar already states not-live in its headline/detail.
NOT applied to food/extra-choices editors: whether a food save
auto-republishes a live menu could not be verified statically,
so no claim was written. Store-page three-save-models untouched.

### DS-12d Accept/Refuse — DONE (`df2a21e`)
Already split main/stop actions; now stop block is `mt-4 pt-4
space-y-4` (≥16px separation) and Refuse/Cancel use new Button
`outlineDanger` variant (outline, not filled) with existing
confirm+reason flow intact.

### DS-12f price inputs — DONE (`4545074`)
42 price/money/fee/discount/percent/amount fields
`type="number"` → `type="text" inputMode="decimal"` (catalog,
onboarding, orders, tables, delivery fee, platform
price/commission/amount, tax/service/threshold percents).
Remaining `type="number"` ×21 are qty/count/days/seats/radius/
limit fields, correctly numeric. Existing parse/validate
(regex/Number checks) unchanged; invalid-entry walks not
rendered — DS-13 proof still owed.

## Gated — skipped as instructed
DS-10 Menu/Drawer, DS-11e rail labels, DS-12b Cancel vocabulary,
DS-12c Save & add another, DS-12e add-panel-at-group, DS-12g
sizes-in-panel, sidebar, Phase 5, status renames, tailwind-merge.
Primitives-refuse-layout-className alternative: not attempted
(SectionCard/ListCard className is layout-only by contract +
comment; enforcing it is a breaking API change, not zero-risk).

## Verification
- `tsc --noEmit` (incremental): clean at HEAD.
- ESLint on all 97 changed source files: clean after 1 fix.
- Vitest scoped: components + auth change-password + platform
  pickers + catalog redesign (159 tests; 4 class-assertion
  failures fixed → rerun 32/32), orders detail/today, storefront
  components/shopLook, catalog menuScreens, team employees
  (80/80). Full suite NOT run; no build/bundle check run
  (no new deps; new code is in already-imported shared modules
  + one 1-line storefront class module — bundle impact expected
  negligible, unverified).
- No rendered/browser proof (320px, dark mode, screenshots):
  DS-13 still gates any "done" claim on visual acceptance.

## DP-overlap files edited (integration must expect conflicts)
Onboarding: `onboarding/OnboardingPage.tsx`. Subscription:
`subscription/SubscriptionPage.tsx`. Platform (27 files): all of
`platform/*` incl. `shared.tsx`, `pickers.tsx`, `PlatformShell.tsx`.
Orders: Dashboard, Kitchen, NewOrder, OrderDetail, Orders,
PaymentForm, Receipt, StaffLineDialog. Team:
`team/EmployeesSection.tsx`. Settings:
`settings/PhoneAlertsSection.tsx`. Marketing:
`marketing/pages.tsx`. Nav/shell: `app/shell/TenantShell.tsx`,
`app/AuthShell.tsx`. Most platform edits are import-line +
`<Card>`→`<SectionCard>` renames; orders edits are price-input
type, filter basis, card migration, refuse variant.

## Commits (local, on `bffd121`)
`a49f6a8` DS-07a · `e8d0865` DS-11a · `4339d29` DS-08d ·
`4545074` DS-12f · `e3c2b79` DS-09+08a · `d000499` DS-07b/c ·
`6773a2a` DS-07d/e · `7567806` DS-08b/c/e · `df2a21e`
DS-11b/c/d/f+12a/d · `c6e6b35` DS-09 lint · `456f56b` DS-07c/e tests
(+ this report).
