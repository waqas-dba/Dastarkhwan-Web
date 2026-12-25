/**
 * FQA-020: progressive rendering window for very large public menus.
 *
 * QA measured a 5,000-item menu at 80,558 DOM nodes (~16 nodes per
 * food card) with the menu visible only after 1.3–2.4s on a 390px
 * phone, even with content-visibility on sections/cards. Rendering
 * every card up front is the cost; this helper decides how many
 * foods (in menu order, across sections) are in the DOM at once.
 *
 * Numbers:
 * - At or below MENU_RENDER_ALL_THRESHOLD foods the window is the
 *   whole (filtered) menu, returned by identity — normal menus
 *   (≤ ~200 foods) render exactly as before this change, with no
 *   sentinel, no "Show more" button and no behaviour difference.
 *   240 ≈ 3,900 card nodes, still cheap, and gives headroom above
 *   a large-but-normal menu so the progressive path never engages
 *   for a typical restaurant.
 * - Above the threshold the first render is
 *   MENU_RENDER_INITIAL_BUDGET foods (≈ 1,900 card nodes instead of
 *   ~80k at 5,000 foods). 120 foods is dozens of phone screens, so
 *   the first paint and ordinary scrolling never wait on a reveal.
 * - Each reveal adds MENU_RENDER_CHUNK foods (≈ 3,200 card nodes):
 *   large enough that reveals are rare while scrolling, small
 *   enough that one reveal is not itself a jank spike.
 *
 * Sections beyond the budget are omitted entirely (no placeholder
 * headers): fake heights would shift scroll position and dozens of
 * empty headings would pollute screen-reader navigation. The
 * category nav is built from the full filtered list, and tapping a
 * category raises the budget to cover that section (see
 * budgetForSection) before scrolling, so no category tap is dead.
 */

export const MENU_RENDER_ALL_THRESHOLD = 240;
export const MENU_RENDER_INITIAL_BUDGET = 120;
export const MENU_RENDER_CHUNK = 200;

/** A menu section paired with its index in the unfiltered menu.
 *  The index is the anchor identity (`menu-section-<idx>`); search
 *  filtering drops sections, so indexes are not contiguous. */
export interface IndexedMenuSection<S extends { items: readonly unknown[] }> {
  idx: number;
  section: S;
}

export interface MenuRenderWindow<S extends { items: readonly unknown[] }> {
  /** Sections to render now, in order. A section cut by the budget
   *  carries only its first foods; later sections are omitted. */
  visible: IndexedMenuSection<S>[];
  totalItems: number;
  shownItems: number;
  remainingItems: number;
  /** True only when progressive rendering is hiding foods. */
  hasMore: boolean;
}

export function countMenuItems<S extends { items: readonly unknown[] }>(
  sections: readonly IndexedMenuSection<S>[],
): number {
  return sections.reduce((sum, { section }) => sum + section.items.length, 0);
}

/**
 * Slice `sections` (already search-filtered by the caller) to the
 * first `budget` foods in order. At or below the threshold the
 * input array is returned unchanged, whatever the budget, so small
 * menus keep the exact pre-FQA-020 render.
 */
export function windowMenuSections<S extends { items: readonly unknown[] }>(
  sections: readonly IndexedMenuSection<S>[],
  budget: number,
): MenuRenderWindow<S> {
  const totalItems = countMenuItems(sections);
  if (totalItems <= MENU_RENDER_ALL_THRESHOLD) {
    return {
      visible: sections as IndexedMenuSection<S>[],
      totalItems,
      shownItems: totalItems,
      remainingItems: 0,
      hasMore: false,
    };
  }

  // A budget below 1 would render an empty menu with no way in;
  // clamp instead of trusting every caller.
  let left = Math.max(1, Math.floor(budget));
  const visible: IndexedMenuSection<S>[] = [];
  let shownItems = 0;
  for (const entry of sections) {
    if (left <= 0) break;
    const { section } = entry;
    if (section.items.length <= left) {
      // Fully inside the budget: keep the original objects so
      // memoised children and keys see no churn on reveal.
      visible.push(entry);
      shownItems += section.items.length;
      left -= section.items.length;
    } else {
      visible.push({
        idx: entry.idx,
        section: { ...section, items: section.items.slice(0, left) } as S,
      });
      shownItems += left;
      left = 0;
    }
  }
  return {
    visible,
    totalItems,
    shownItems,
    remainingItems: totalItems - shownItems,
    hasMore: shownItems < totalItems,
  };
}

/**
 * Budget needed for the section with anchor index `targetIdx` to be
 * fully rendered: every food up to and including that section, in
 * filtered order. Category taps raise the budget to at least this
 * before scrolling. An unknown index reveals everything rather
 * than leaving a dead tap.
 */
export function budgetForSection<S extends { items: readonly unknown[] }>(
  sections: readonly IndexedMenuSection<S>[],
  targetIdx: number,
): number {
  let cumulative = 0;
  for (const { idx, section } of sections) {
    cumulative += section.items.length;
    if (idx === targetIdx) return cumulative;
  }
  return cumulative;
}

/** Next budget after one reveal step, capped at the menu size. */
export function nextMenuBudget(currentBudget: number, totalItems: number): number {
  return Math.min(totalItems, Math.max(1, Math.floor(currentBudget)) + MENU_RENDER_CHUNK);
}
