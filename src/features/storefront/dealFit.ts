import type { PublicDealComponent } from "./types";

/** v7 deal card (owner 2027-01-01): show deal items while they fit
 *  the card's two-line space; when they increase beyond the space,
 *  keep complete items only and end with "… View deal ›" (short
 *  words, never "View all 30 items"). Small deals show everything
 *  and no View deal link. Pure + measured by caller width so it is
 *  testable without layout. */
export function dealComponentLabel(c: PublicDealComponent): string {
  return `${c.name} ×${Math.max(1, c.quantity || 1)}`;
}

export function fitDealItems(
  components: readonly PublicDealComponent[] | null | undefined,
  widthPx: number,
  charWidthPx = 6.4,
): { shown: string[]; truncated: boolean; totalItems: number } {
  const list = components ?? [];
  const totalItems = list.reduce((s, c) => s + Math.max(1, c.quantity || 1), 0);
  if (list.length === 0) return { shown: [], truncated: false, totalItems: 0 };
  const labels = list.map(dealComponentLabel);
  // Two lines at the card's text size.
  const budget = Math.max(24, Math.floor((widthPx * 2) / charWidthPx));
  const full = labels.join(" · ");
  if (full.length <= budget) return { shown: labels, truncated: false, totalItems };
  const suffix = " … View deal ›";
  const shown: string[] = [];
  let used = 0;
  for (const label of labels) {
    const add = (shown.length ? 3 : 0) + label.length;
    if (shown.length > 0 && used + add + suffix.length > budget) break;
    if (shown.length === 0 && label.length + suffix.length > budget) {
      // One over-long item truncates itself, never overflows.
      const keep = Math.max(8, budget - suffix.length - 1);
      shown.push(`${label.slice(0, keep)}…`);
      used = budget;
      break;
    }
    shown.push(label);
    used += add;
  }
  return { shown, truncated: true, totalItems };
}
