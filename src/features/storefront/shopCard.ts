/**
 * DS-08d: the ONE storefront card class (p-5 dialect kept — locked
 * GloriaFood-reference layout, defect-only changes). Replaces the
 * three copy-pasted `CARD` constants in Checkout / OrderStatus /
 * Table. Business screens use SectionCard/ListCard instead; this
 * card is storefront-only. Callers append layout classes only
 * (margin/width/sticky); padding/border/radius/shadow live here.
 * A class, not a component: callers need section/div/fieldset
 * semantics (legend, aria-labelledby) that stay visible in place.
 */
export const SHOP_CARD_CLASS =
  "sf-shop-card min-w-0 rounded-card border border-line bg-surface p-5 shadow-card";
