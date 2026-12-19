# Ordering management audit and proposal

**Status:** Audit complete; implementation paused for approval of the contract changes below.

## Current capabilities

| Location | Existing order and controls | Persistence and limits |
|---|---|---|
| Menu sections and foods | Menu Builder has move-up/down controls and native HTML drag/drop. Drag handles are `lg` only, so tablet/mobile cannot drag. Filtered views disable movement. Foods can move between sections in the same menu. | `PUT /menus/{menuId}/reorder` sends the full section and per-section item permutation, plus the menu concurrency stamp. Backend validates exact membership, menu scope, duplicates and grouped-food rules, then commits the whole reorder atomically. Permission is resolved as catalog Manage. On failure the caller leaves the prior order in place. This is the strongest existing contract and needs no backend change. |
| Menus themselves | Menus have `displayOrder` and create/update DTOs. The owner sees a menu selector; customers are served one applicable menu, with the default/main menu used first. | There is no menu-list reorder operation or meaningful customer-facing sequence to control. Keep the current main/default and branch applicability behavior; do not add drag here. |
| Reusable add-on groups | Add-on Groups page has move-up/down controls on an unfiltered list. | It computes a full order but saves changed groups through sequential update calls, each with a concurrency stamp. A later failure can leave a partial sequence. No atomic list-reorder contract was found. |
| Add-on groups on one food | The food editor has move-up/down controls for that food's assigned group order. | `PUT /products/{productId}/modifier-groups` saves the ordered group IDs as one assignment operation. This is scoped to that food and keeps shared groups' order on other foods unchanged. The endpoint should be confirmed for its concurrency behavior before extending its use. |
| Add-on choices | The add-on group editor and food editor have move-up/down controls. | The UI updates each affected choice sequentially using individual update calls and concurrency stamps; no atomic choice-list reorder operation was found. A failure can leave part of the old and new positions mixed. |
| Sizes / variants | Food editor has move-up/down controls. | Like choices, it sends individual updates sequentially with per-record concurrency stamps. No atomic variant-list reorder operation was found. |
| Storefront information sections | Shop Look has move-up/down controls for About, Menu, Hours, Branches and Contact. | The order is part of one storefront draft config. Save Draft and Publish save the whole config; unsaved changes are shown. Keep the approved storefront appearance and use the existing draft/save/publish flow. |
| Storefront menu categories and foods | These are the same menu sections and foods shown to customers. | Their authoritative order is the catalog menu reorder above; publishing follows existing menu behavior. Do not create a second storefront-only order setting. |
| Other operational lists | No other owner-customisable sequence with a clear operational meaning was identified in the reviewed Store Management implementation. | Do not make orders, employees, branches, tables, or other records draggable merely because they are lists. |

## Recommended interactions

### Menu Builder: sections and foods

Keep the existing move-up/down controls as the accessible alternative and add a dedicated, labelled drag handle to each movable section and food. Use one shared pointer-based reorder interaction for mouse, pen and touch; keep the handle touch target at least 44px on touch layouts. During a drag, show the dragged row and insertion line, and only accept drops inside the current menu. Foods may move between that menu's sections, as today; do not allow moving across menus or branches. The backend remains the final authority for invalid placement and permissions.

Only allow drag while viewing the complete menu order, with no active search/filter. Keep unavailable and hidden records in the order, even if they are less prominent. Announce the moved record and its new position to screen readers. Do not move a row on pointer-down: require a short handle movement threshold so ordinary touch scrolling and taps remain natural. Keep the full current order visible if saving fails and explain that it was not changed.

The current atomic request is suitable for immediate persistence after a drop. Guard rapid drops while the save is in flight, send the latest concurrency stamp, and use the returned detail as the refreshed authority. If the stamp is stale or the network fails, retain the server order and offer a clear retry/reload action rather than replaying a stale permutation.

### Add-on groups, choices and sizes

Retain the existing up/down controls. Add drag handles only after the backend can save each affected list atomically. Do not simulate atomicity by firing more per-record calls from a drag interaction. Reusable group order is store-wide; assigned group order is per food; choice order belongs to its group; size order belongs to its food. These are distinct scopes and must remain separate.

### Storefront information sections

Add the same handle-and-insertion feedback while retaining Up/Down. Reordering remains a draft edit, with the existing Save Draft, Publish, and discard behavior. Do not change the public storefront layout or introduce a second ordering source.

## Proposed backend work requiring owner approval

Add atomic reorder operations, using the existing ordering fields and parent scopes, for:

1. Store-level reusable add-on groups (`storeId`, full ordered group IDs).
2. Add-on choices in one group (`groupId`, full ordered choice IDs).
3. Sizes for one food (`productId`, full ordered variant IDs).

Each operation should validate that the supplied IDs are an exact permutation of records belonging to the specified parent, resolve the existing Manage permission and tenant scope server-side, check a parent/list concurrency token, write all positions in one transaction, return the refreshed ordered records/token, and make a no-op order a no-op success. Foreign or missing IDs should not reveal cross-tenant record existence. Conflict/network failures must make no partial changes.

Before implementing, review the existing assignment endpoint's transaction and concurrency guarantees. If it does not already guarantee an atomic, concurrency-checked replacement for one food's add-on-group assignment order, include that scope in the contract work rather than layering drag onto weaker semantics.

No menu-list reorder endpoint is recommended: the visible customer menu is selected by default status and branch applicability, not a display sequence. No cross-menu or cross-branch movement is recommended.

## Responsive interaction examples

| Width class | Proposed behavior |
|---|---|
| Desktop (1280–1440px) | Compact row with a visible grip handle, precise insertion line, and existing Up/Down actions available to keyboard and screen-reader users. |
| Tablet (600–1024px) | Keep row controls readable; use a 44px handle and pointer/touch drag. At tighter widths place the handle and move actions in a compact action area without shrinking food names. |
| Mobile (320–430px) | Single-column records and a 44px dedicated handle. Start drag only after movement on the handle; preserve normal vertical scrolling outside it. Show one insertion marker at a time and announce the new position. Up/Down remains available without requiring a drag. |

At every width, sorting/searching must not imply an order different from the saved full list. Lists that cannot be reordered have no handle or drag styling.

## Approval requested

Please approve the three atomic backend reorder operations above (and the assignment-endpoint guarantee review) so implementation can cover all existing meaningful ordering workflows safely. The menu and storefront-information reordering interactions can use their existing contracts; the approval is specifically needed before changing backend contracts for reusable add-on groups, add-on choices and sizes.

No application code, API contract, or public storefront UI was changed for this audit.
