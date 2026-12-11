import type { FeatureType } from "./planContract";

/**
 * The feature keys the backend actually reads (StoreFeatureKeys).
 *
 * This is a hand-kept mirror: the backend has no "known keys" endpoint yet,
 * so the list lives here until one exists (reported as a backend gap —
 * a GET endpoint returning key, type and purpose is the proper fix, so the
 * two sides can never drift). Creating a feature with any other key is
 * allowed by the backend but inert: nothing in the system reads it, so it
 * changes nothing for shops. Creating a known key with the wrong kind
 * bricks it (key and kind are immutable), which is why the picker locks
 * the kind to the catalogue value below.
 */
export interface KnownFeatureKey {
  key: string;
  /** Plain-English name, prefilled into the feature name (editable). */
  name: string;
  /** What switching this on / setting this limit does for a shop. */
  purpose: string;
  type: FeatureType;
  /** Suggested unit for Numeric keys. */
  unit?: string;
  /** Numeric keys: whether "unlimited" makes sense as a plan value. */
  unlimitedAllowed?: boolean;
}

export interface KnownFeatureKeyGroup {
  area: string;
  keys: KnownFeatureKey[];
}

export const KNOWN_FEATURE_KEY_GROUPS: KnownFeatureKeyGroup[] = [
  {
    area: "Branches",
    keys: [
      {
        key: "store.max_branches",
        name: "Branches",
        purpose:
          "How many branches (shop locations) a plan allows. If a plan has no value for this, shops on it cannot add branches at all — so every plan should set it.",
        type: "Numeric",
        unit: "branches",
        unlimitedAllowed: true,
      },
    ],
  },
  {
    area: "Ordering channels",
    keys: [
      {
        key: "ordering.dine_in",
        name: "Dine-in ordering (at the table)",
        purpose: "Lets customers order at the table by scanning the table QR code.",
        type: "Boolean",
      },
      {
        key: "ordering.takeaway",
        name: "Takeaway ordering",
        purpose: "Lets customers order ahead and collect from the shop.",
        type: "Boolean",
      },
      {
        key: "ordering.whatsapp",
        name: "WhatsApp ordering",
        purpose: "Lets customers send their order to the shop on WhatsApp.",
        type: "Boolean",
      },
      {
        key: "ordering.delivery",
        name: "Delivery ordering",
        purpose: "Lets customers order for home delivery.",
        type: "Boolean",
      },
    ],
  },
  {
    area: "Menu",
    keys: [
      {
        key: "store.digital_menu",
        name: "Online menu for customers",
        purpose: "Shows the shop's menu online so customers can browse it before ordering.",
        type: "Boolean",
      },
    ],
  },
  {
    area: "Storefront",
    keys: [
      {
        key: "storefront.customization",
        name: "Shop page colours and style",
        purpose: "Lets the shop change the colours and style of its public shop page.",
        type: "Boolean",
      },
    ],
  },
];

export const KNOWN_FEATURE_KEYS: KnownFeatureKey[] = KNOWN_FEATURE_KEY_GROUPS.flatMap((g) => g.keys);

export function knownFeatureKey(key: string): KnownFeatureKey | undefined {
  const normalized = key.trim().toLowerCase();
  return KNOWN_FEATURE_KEYS.find((k) => k.key === normalized);
}

/** Search the catalogue by key, name, purpose or area (all words must match). */
export function searchKnownFeatureKeys(query: string): KnownFeatureKeyGroup[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return KNOWN_FEATURE_KEY_GROUPS;
  return KNOWN_FEATURE_KEY_GROUPS.map((group) => ({
    area: group.area,
    keys: group.keys.filter((k) => {
      const haystack = `${group.area} ${k.key} ${k.name} ${k.purpose}`.toLowerCase();
      return words.every((w) => haystack.includes(w));
    }),
  })).filter((group) => group.keys.length > 0);
}
