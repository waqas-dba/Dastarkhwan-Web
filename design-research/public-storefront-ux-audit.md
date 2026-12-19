# Public storefront UX audit and proposal

**Phase:** Owner approved the proposal on 2026-12-19; implementation and mock-browser verification completed.

## Repository baseline

| Repository | Branch | HEAD | Working tree |
|---|---|---|---|
| Frontend `Dastarkhwan-Web` | `main` | `0d12c88c564ab5ae2e07ba90522e02f5c9cd0edd` | Clean at audit start; `origin/main` matched. |
| Backend `Dastarkhwan` | `master` | `da015f730b60bd3b1ef1b92e9c22cacc5d5bce45` | Clean at audit start; `origin/master` matched. |

## Binding product decisions checked

- **D-155:** GloriaFood is the reference, with Dastarkhwan branding; the approved storefront layout is preserved, one `ShopNavbar` is shared across shop pages, and there is no sticky bottom cart bar.
- **D-159:** valid city and eligible branch must be confirmed before the public menu, including deep links; manual selection always works; contact remains available at the gate; table QR ordering bypasses the gate.
- **D-161:** table QR opens the menu by default; dine-in/table ordering stays intact.
- **D-164 / D-167:** order lookup uses the per-order access token; WhatsApp is a handoff after the order is saved.
- **D-166:** no timetable page; hours use a popup and branch-local availability data. The current record says the popup is shared between menu and footer, and locks the navigation, hero, categories, product cards, menu layout and responsive behavior. The owner approved the hero-only hours entry and removal of menu-page branch/contact sections on 2026-12-19, superseding those presentation details for this implementation.

Decision sources: backend `docs/decisions/D-155-storefront-design-reference.md`, `D-159-mandatory-location-gate.md`, `D-164-public-order-token-anti-spam.md`, `D-166-storefront-view-hours-popup-mandatory-city-branch.md`, and `D-167-whatsapp-persist-first-handoff.md`.

## Current storefront and customer journey

The public home is `/s/{slug}` (and the selected-branch form `/s/{slug}/b/{branchCode}`). `StorefrontPage` loads the store profile and public branches, revalidates any saved location, and renders `LocationGate` before the menu. The gate requires an explicit eligible city/branch and ordering method; browser location is optional help. The same selection is persisted per shop and is shown in the navbar. Changing location uses a sheet and protects a branch-specific cart.

After confirmation, the page loads the selected branch's published menu for the selected channel. It offers category tabs, search, three card-density modes, product cards, an item/options sheet and a cart drawer. Checkout validates the saved branch again, collects the required details, sends one idempotency key and the displayed expected total, and lets the server recalculate price and eligibility. The server creates WhatsApp orders first; the customer then gets a token-backed confirmation/status path. This journey is supported by existing business logic and should be preserved.

The separate `/branches` and `/contact` pages are real information routes and are linked by the shared shop navigation. The opening-hours route no longer exists. Dine-in QR routes remain outside the location gate.

## Duplication audit

| Information/action | Current locations | Authoritative source | Recommendation |
|---|---|---|---|
| Selected branch | Navbar location label; hero facts; a full “Our branches” section; footer address/status | Saved location plus the selected public branch | Keep method + selected branch in the navbar. Remove branch cards from the menu body, remove branch name/area from hero facts, and remove repeated address/status from the menu footer. Keep manual city/branch selection in the gate and change-location sheet. Keep the separate Branches route if owners still publish it. |
| Hours and open state | Hero status and “View hours” button; a second Opening hours section and popup trigger; footer status and another trigger | Public branch availability + weekly hours | Keep the selected branch's open/closed status and one clearly labelled **Opening hours** action in the hero. Remove the hours content section and footer hours trigger/status. Keep one compact popup component and its schedule data. |
| Contact | Mandatory gate phone/WhatsApp; a “Find us” section with address/phone/directions/WhatsApp; footer phone/WhatsApp/directions/contact; Contact us page; WhatsApp floating action | Public store and branch contact fields | Remove the menu-body contact panel. Keep contact reachable at the mandatory gate and keep the separate Contact us route. Make the shared footer a compact shop/legal footer with a Contact link, not another phone/address panel. Review whether to retain the floating WhatsApp shortcut; it is an action, not duplicated information, and should stay if it is a required support path. |
| Shop identity and description | Navbar name/logo; hero name/short description; footer name/logo/short description; optional About section | Public store profile | Keep navbar identity and hero name/short description. Remove repeated footer description. Keep the fuller About section only when configured, after the menu. |
| Main navigation | Header links on desktop, menu sheet on smaller screens, and footer links | One `ShopNavbar` / `ShopInfoNav` set | Keep the shared navbar and active location context. Do not add a second category row or a new page layer. Footer links should be limited to useful secondary navigation. |
| Branch API data | `GET /s/{slug}` already projects `Branches`; the frontend also calls `GET /s/{slug}/branches` with the same public DTO shape | `StoreResolver.BuildPublicBranchesAsync` feeds both profile and branch-list projections | Source inspection confirms duplicated branch data is fetched on initial storefront load. The frontend can use the profile's existing branch array as the single cached source and stop issuing the second request, while keeping the backend route intact. Verify request counts and refresh behavior in browser Network before claiming a performance gain. |
| Profile/menu requests | Profile and branch queries use stable per-shop query keys; menu keys include shop, branch and channel; returning customers prefetch the same menu key | TanStack Query cache and branch/channel-specific menu endpoint | Keep the branch/channel menu key and prefetch pattern. It prevents serial loading on a returning visit and must not be collapsed into a store-wide menu when prices/availability differ by branch or channel. |

Removing a displayed branch list must not remove branch availability data. The selected branch and city remain required inputs to the gate, channel menu, delivery checks and order placement.

## Current opening-hours and popup contract

`StorePublicBranchDto` supplies a seven-day schedule with the branch timezone. Today’s effective intervals and live open/closed verdict come from `Availability`; the backend may include an upcoming special date with its closed/interval values. The operator's reason and holiday name are not part of the public projection. Multiple intervals and overnight closing are supported.

The existing `weeklyHoursOf` formatter uses the branch timezone, substitutes today's effective special-date intervals, and labels overnight intervals. It does not need a new hours API. The shared `Dialog` already provides a visible X close button, Escape/backdrop close, focus trapping/restoration, body scroll lock, and background isolation. Its `mobileSheet` option can provide a bottom sheet on phones. The hero trigger currently says “View hours”, the footer and hours section also mount their own dialog state, and the hours dialog does not currently opt into `mobileSheet`.

Proposed popup: title **Opening Hours**, a touch-sized X in the top-right, today's row first and explicitly marked, the complete week in the branch timezone (“Times shown for this branch”), and only the actual upcoming-special-date facts returned by the API. Use the existing shared dialog with a phone bottom-sheet layout and compact centered dialog at larger widths. Do not invent a timezone abbreviation, holiday label, schedule, or open status when the data is absent.

## Proposed page composition

1. **Shared navbar:** shop name/logo, current method + selected branch, cart action, and existing Menu / Contact / Branches navigation. Preserve one navbar across shop pages.
2. **Compact hero:** shop name and short description; selected-branch open/closed status; one **Opening hours** action. Remove hero facts that repeat the selected branch label already shown in the navbar.
3. **Menu first:** one category strip when there are multiple visible categories, one search/view control area, then the existing menu and cards. Do not insert branch, hours, or contact panels between the hero and the food.
4. **Existing ordering interactions:** cards still open the current product options sheet when choices are required, and add directly where allowed. Cart remains available from the navbar and drawer; no sticky cart bar and no product-detail page.
5. **Compact shared footer:** shop identity, Contact link, Privacy and Terms. No repeated branch address, live hours, or phone panels. Keep the Contact page and gate support actions.

The menu remains the homepage. About content, if configured, can appear after the menu. Branch selection remains in the mandatory gate/change-location sheet; the separate Branches page can remain available from the shared navbar without becoming a second branch-selection workflow.

### Store Look settings dependency

The published theme contract currently contains `showHours`, `showBranches`, and `sectionOrder` values for `hours`, `branches` and `contact`. The proposal needs those no-longer-rendered menu sections removed from the Store Look editing/preview UI so owners are not offered controls with no visible outcome. Preserve and round-trip the existing backend fields for compatibility; do not change the backend schema. Keep `showHours` as the hero action switch, with clearer wording. Do not let `showBranches` disable required location selection. Decide with the owner whether to retain the old value invisibly during migration or reset it to the harmless existing default; no change is proposed to ordering rules or backend contracts.

## Responsive and interaction plan

| Viewport | Proposal to verify after approval |
|---:|---|
| 320 / 375 / 430 | Compact navbar with visible location and cart; no repeated branch/contact panels; one horizontal category scroller; one-column or readable two-column product layout only when cards keep legible names/prices/actions; hours as a viewport-fitting bottom sheet; preserve safe areas and the WhatsApp action only if retained. |
| 600 / 768 | Keep the single category control; let cards form columns only at a usable minimum width; keep location and cart actions reachable; test navbar transition near the current 970px breakpoint and avoid abrupt cramped inline links. |
| 1024 | Balance the shared header and product grid using actual content width; compact dialogs and dropdowns; avoid table-like dense products on narrow landscape tablets. |
| 1280 / 1440 | Use the available width for a balanced menu grid; cap long text rather than the whole menu unnecessarily; keep hero compact; centered hours dialog; category active state and cart accessible without excessive movement. |

Current source has a compact one-column mode that becomes two columns at `md`, a list mode that adds columns at `sm` and `lg`, and a grid mode that jumps to 3 columns at 480px, 4 at `sm`, then 5 at `xl`. That fixed progression risks cramped cards on narrow phones/tablets. After approval, prefer a minimum card width tied to content (or a deliberate 1/2/3-column progression) and verify 320–1440px, instead of treating a 480px device label as enough width for three complete cards.

Category tabs are built from the filtered/visible sections and tapping scrolls to the correct section; retain this behavior and active state. Do not add a second category control. Product options stay in the existing sheet. Keep quantity controls touch-sized, checkout actions visible, and the current cart persistence / branch-switch guard. Respect reduced motion for any small transitions; no animation library is needed.

## Backend and ordering contract review

- Profile: anonymous `GET /s/{slug}`; explicit public allow-list. It includes active public branches, store contacts, theme, menu entitlement and display-only tax/currency values.
- Branches: anonymous `GET /s/{slug}/branches`; same public branch projection, including address, availability, channel eligibility, delivery data and weekly hours.
- Menu: anonymous published snapshot at `/s/{slug}/branches/{code}/menu?channel=…`. It carries no internal IDs, is branch/channel-specific and omits items not available for that context; sold-out foods are marked.
- Placement: `POST /s/{slug}/branches/{code}/orders`; request contains order-code lines, selections, quantity, customer details, idempotency key and displayed expected total. Server revalidates branch/channel/zones, recalculates all prices and totals and rejects changed totals without creating the order. Success returns an order number/status and one-time public access token. WhatsApp handoff is after persistence.
- Storefront profile/menu/branch reads are anonymous, rate-limited and no-store with ETag revalidation for success; order endpoints are rate-limited and no-store. Do not cache checkout/order credentials or add order-number-only tracking.

No backend contract change is proposed. The branch request reduction uses `Branches` already present in the profile DTO. Before implementation, confirm DTO equality and network counts in the actual app. If later evidence justifies removing the embedded branch array or changing caching semantics, present that as a separate backend decision; do not make it silently.

## Existing files expected to be affected after approval

Frontend source candidates:

- `src/features/storefront/StorefrontPage.tsx` — remove the non-menu branch/contact/hours render slots; preserve the gate, selected location, menu, cart and product sheet.
- `src/features/storefront/shopLook.tsx` — remove menu-page information sections and duplicate footer panels; keep the shared hours popup and compact footer.
- `src/features/storefront/ShopHeader.tsx` — compact hero branch facts and label the single hours action; preserve shared navbar and navigation.
- `src/features/storefront/ShopInfoPages.tsx` — retain separate Contact and Branches pages, with the shared compact footer.
- `src/features/storefront/CheckoutPage.tsx`, `LocationGate.tsx`, `LocationSheet.tsx`, `cart.ts`, `api.ts` — only if a targeted journey defect is confirmed; preserve contracts and business rules.
- `src/features/storefront-theme/theme.ts`, `api.ts`, `StorefrontThemePage.tsx`, `ThemePreview.tsx` — remove stale owner controls/preview for menu sections no longer rendered while round-tripping the fixed backend schema.
- `src/features/storefront/storefront.css` and storefront component tests — only for measured responsive defects and shared behavior; public theme stays light and on the existing allow-list.

No management navigation redesign, Platform desktop change, backend change, or unrelated management page change is included.

## Browser evidence and limits

The live backend remained unavailable at `http://localhost:5000/s/shop` (Chrome returned **ERR_EMPTY_RESPONSE**), so live API requests, Network-panel behavior, console state and real-data results could not be verified. Browser journeys ran against the built frontend in Chrome with the repository's **mock API**. This demonstrates UI behavior, not the real backend contract.

Source-level findings are supported by `StorefrontPage.tsx`, `ShopHeader.tsx`, `shopLook.tsx`, `ShopInfoPages.tsx`, `LocationGate.tsx`, `LocationSheet.tsx`, `CheckoutPage.tsx`, `components.tsx`, `storefront-theme/theme.ts`, backend `CoreKit.Store.Contracts/StoreContracts.cs`, `CoreKit.Catalog.Contracts/CatalogContracts.cs`, `CoreKit.Orders.Contracts/OrdersContracts.cs`, `CoreKit.Store/Services/StoreResolver.cs`, and `Dastarkhwan.Integration/Endpoints/{StoreEndpointExtensions,OrdersEndpointExtensions}.cs`.

The browser swept **320, 375, 430, 600, 768, 1024, 1280 and 1440px**. At each width, the document had no horizontal overflow and the Opening Hours dialog stayed inside the viewport. Mock browser journeys also completed location selection, menu add-to-cart and pickup order placement on desktop and mobile.

Screenshots captured from the mock API browser run:

- Menu: [320px](storefront-evidence/storefront-menu-320.png), [360px](storefront-evidence/storefront-360.png), [768px](storefront-evidence/storefront-menu-768.png), [1440px](storefront-evidence/storefront-menu-1440.png).
- Opening Hours: [320px](storefront-evidence/opening-hours-320.png), [360px](storefront-evidence/opening-hours-360.png), [768px](storefront-evidence/opening-hours-768.png), [1440px](storefront-evidence/opening-hours-1440.png).
- Closed shop: [360px](storefront-evidence/closed-360.png).

## Implementation and checks

- The menu renders only the menu and optional About section. Branch selection remains in the mandatory location gate and selected-location control; the separate Branches and Contact routes remain available.
- The hero is the sole Opening Hours entry point. The shared dialog uses a phone bottom sheet and is portaled to the storefront root so the hero's overflow container cannot clip it. The existing focus, Escape, backdrop and scroll-lock behavior is retained.
- The footer is compact: shop identity, Contact, Privacy and Terms. It no longer repeats branch details, hours, phone panels or menu shortcuts.
- Store Look editing and preview only expose menu/About ordering. Existing `showBranches` and section-order fields remain serialized for compatibility; no backend contract changed.
- Storefront, checkout and info pages now use the public profile's existing branch array instead of issuing the duplicate frontend branch-list request. The branch endpoint itself is unchanged. Live Network-panel request counts remain unverified because the backend did not respond.
- Grid view now progresses from one column below 430px to two at 430px, three at tablet widths, and four at extra-large widths.

Checks:

- `npm run build` (TypeScript and production build): passed.
- `npm run lint`: passed.
- `npm run check:bundle`: passed — first-load 168.5 KB gzip against a 170 KB budget; storefront menu 8.5 KB against a 16 KB budget.
- Focused Vitest checks: 31 passed across Dialog, shop look and theme preview.
- Focused Playwright mock journeys: responsive width sweep, hours popup, closed-shop, location gate, menu add-to-cart and pickup order passed at desktop/mobile browser projects.
- Full `npm run ci` could not complete the Vitest stage in this environment: Node v25 emitted `--localstorage-file` warnings and suites that reset storage failed with `TypeError: localStorage.clear is not a function`. Focused relevant tests passed.

## Approval recorded

The owner replied **“aprove”** on 2026-12-19, authorizing the proposal:

1. Remove branch, hours and contact information sections from the menu body; keep city/branch selection, its selected-branch label, the Contact page, and gate call/WhatsApp support.
2. Make the hero the sole **Opening hours** entry point; remove the extra hours-section and footer triggers/status. This supersedes D-166's shared menu/footer entry.
3. Keep one shared `ShopNavbar`, hero, category tabs, product cards, product/options sheet, cart drawer and menu-first storefront identity; make only the requested compactness, spacing, responsive and accessibility corrections.
4. Use the profile's existing public branch array to eliminate the duplicate frontend branch-list request, then verify actual request counts and live refresh behavior.
5. Update Store Look controls/preview to stop offering non-rendered Branches/Hours/Contact section positions, while preserving the fixed backend config fields and not allowing `showBranches` to bypass location selection.
6. Keep the existing floating WhatsApp shortcut unless a separate owner ruling removes it; Contact remains reachable at the mandatory gate and through the shared shop navigation.

Implementation and mock-browser evidence are recorded above. Real-backend request counts, live refresh behavior and live-data ordering remain unverified until a responding local or staging API is available.
