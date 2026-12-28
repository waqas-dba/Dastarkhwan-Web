import {
  featureTypeName,
  type FeatureType,
  type KnownEntitlementKeyDto,
} from "./planContract";

/**
 * The feature keys the backend actually reads.
 *
 * Source of truth: GET /platform/subscriptions/known-entitlement-keys
 * (key, type, purpose, group, plain name, unit, unlimited suggestion) —
 * the picker consumes that endpoint, so the two sides cannot drift. The
 * bundled list below is ONLY a labelled fallback for when that endpoint
 * cannot be loaded, plus display suggestions for older servers that do
 * not send name/unit yet. It never overrides the endpoint's values. Creating a feature with any other (custom/invented) key is
 * not offered at all (owner directive 2026-12-13): nothing in the system
 * reads such a key, so it would enforce nothing. Existing custom-key
 * features stay visible, labelled display-only. The create payload
 * therefore always sends acknowledgeUnknownKey=false.
 * Creating a known key with the wrong kind bricks it (key and kind are
 * immutable), which is why the picker locks the kind to the catalogue.
 */
export interface KnownFeatureKey {
  key: string;
  /** Plain-English name, prefilled into the feature name (editable). */
  name: string;
  /** What switching this on / setting this limit does for a shop. */
  purpose: string;
  type: FeatureType;
  /** Area heading in the picker, e.g. "Ordering". */
  group: string;
  /** Suggested unit for Numeric keys. */
  unit?: string;
  /** Numeric keys: whether "unlimited" makes sense as a plan value. */
  unlimitedAllowed?: boolean;
}

export interface KnownFeatureKeyGroup {
  group: string;
  keys: KnownFeatureKey[];
}

/**
 * FALLBACK ONLY — shown, labelled as the built-in copy, when the
 * known-entitlement-keys endpoint cannot be loaded. Also the source of
 * display-name/unit suggestions for endpoint keys. Keep in step with the
 * backend catalogue; the endpoint wins wherever they disagree.
 */
export const BUNDLED_KNOWN_FEATURE_KEYS: KnownFeatureKey[] = [
  {
    key: "store.max_branches",
    name: "Branches",
    purpose:
      "How many branches (shop locations) a plan allows. If a plan has no value for this, shops on it cannot add branches at all — so every plan should set it.",
    type: "Numeric",
    group: "Store",
    unit: "branches",
    unlimitedAllowed: true,
  },
  {
    key: "store.digital_menu",
    name: "Online menu for customers",
    purpose: "Shows the shop's menu online so customers can browse it before ordering.",
    type: "Boolean",
    group: "Store",
  },
  {
    key: "ordering.dine_in",
    name: "Dine-in ordering (at the table)",
    purpose: "Lets customers order at the table by scanning the table QR code.",
    type: "Boolean",
    group: "Ordering",
  },
  {
    key: "ordering.takeaway",
    name: "Takeaway ordering",
    purpose: "Lets customers order ahead and collect from the shop.",
    type: "Boolean",
    group: "Ordering",
  },
  {
    key: "ordering.whatsapp",
    name: "WhatsApp ordering",
    purpose: "Lets customers send their order to the shop on WhatsApp.",
    type: "Boolean",
    group: "Ordering",
  },
  {
    key: "ordering.delivery",
    name: "Delivery ordering",
    purpose: "Lets customers order for home delivery.",
    type: "Boolean",
    group: "Ordering",
  },
  {
    key: "storefront.customization",
    name: "Shop page colours and style",
    purpose: "Lets the shop change the colours and style of its public shop page.",
    type: "Boolean",
    group: "Online shop",
  },
  {
    key: "store.custom_domain",
    name: "Your own web address (custom domain)",
    purpose: "Lets the shop serve its public shop page on its own verified web address.",
    type: "Boolean",
    group: "Store",
  },
  {
    // Q-02 (L1-09): the tenth key — without it the fallback picker
    // could not create the zones feature at all. Name/unit/unlimited
    // mirror the backend registry (KnownEntitlementKeys.All).
    key: "delivery.max_zones_per_branch",
    name: "Delivery areas per branch",
    purpose:
      "How many delivery areas each branch may have. Areas already saved keep working if a plan lowers this. If a plan has no value for this, shops on it cannot add delivery areas at all — so every plan should set it.",
    type: "Numeric",
    group: "Ordering",
    unit: "delivery areas",
    unlimitedAllowed: true,
  },
  {
    key: "store.max_employees_per_branch",
    name: "Employees per branch",
    purpose:
      "How many employees may be assigned to each branch. If a plan has no value for this, shops on it cannot add branch employees at all — so every plan should set it.",
    type: "Numeric",
    group: "Store",
    unit: "employees",
    unlimitedAllowed: true,
  },
  {
    // Owner 2026-12-20: the eleventh key. Definition only — no plan
    // values are invented; explicit off is a valid plan value, absent
    // fails closed. Basic summary + orders export are never gated.
    key: "reports.advanced",
    name: "Advanced reports",
    purpose:
      "Lets the shop see the detailed sales reports (each day, branches, payment methods, best-selling food, team activity). The basic summary and downloading their own orders stay available on every plan.",
    type: "Boolean",
    group: "Reports",
  },
  {
    // Owner 2026-12-20: the twelfth key. Existing deals are
    // grandfathered — only creating/publishing NEW deals is gated.
    key: "catalog.deals",
    name: "Deals",
    purpose:
      "Lets the shop create and put live new deals (foods sold together for one price). Deals already created keep working — they can be viewed, changed, turned off and deleted — if a plan lowers this.",
    type: "Boolean",
    group: "Menu",
  },
  {
    // Owner 2026-12-21: the thirteenth key. Gates ALL business phone
    // alerts at send time (orders, plan/bills and safety); phones can
    // still be set up without it, and alerts inside Dastarkhwan are
    // never gated. No plan value = no phone alerts (fail closed).
    key: "notifications.push_alerts",
    name: "Phone alerts",
    purpose:
      "Lets the shop's people get alerts on their phones when Dastarkhwan is closed — new orders, plan and bill warnings, and safety alerts. Without this, no phone alert is sent for the shop; alerts inside Dastarkhwan still work.",
    type: "Boolean",
    group: "Notifications",
  },
  {
    // Owner 2026-12-28: the fourteenth key. Basic does not include
    // the kitchen board; absent/off fails closed for the board only —
    // cooking from Orders and kitchen-ticket printing stay open.
    key: "kitchen.display",
    name: "Kitchen board",
    purpose:
      "Lets the shop use the kitchen board screen (the cooking queue). Without this, the board is not shown and its queue is refused; orders can still be cooked from the Orders screen and kitchen tickets can still print.",
    type: "Boolean",
    group: "Kitchen",
  },
];

/** Plain-words kind shown wherever a key/feature is selectable. */
export function featureKindLabel(type: FeatureType): string {
  return type === "Boolean" ? "On / off" : "Number limit";
}

/** "ordering.dine_in" → "Dine in" — display name for a key the bundled
 *  suggestions do not know yet (endpoint is ahead of this build). */
function humanizeKey(key: string): string {
  const tail = key.split(".").pop() ?? key;
  const words = tail.replace(/[_-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

/** Endpoint rows → picker keys. Key/kind/purpose/group/name/unit/
 *  unlimited come from the server verbatim; the bundled copy only fills
 *  a name/unit an older server did not send. */
export function knownKeysFromDto(rows: KnownEntitlementKeyDto[]): KnownFeatureKey[] {
  return rows.map((row) => {
    const key = row.key.trim().toLowerCase();
    const suggestion = BUNDLED_KNOWN_FEATURE_KEYS.find((k) => k.key === key);
    return {
      key,
      name: row.name?.trim() || suggestion?.name || humanizeKey(key),
      purpose: row.purpose,
      type: featureTypeName(row.type),
      group: row.group || "Other",
      // Server wins, including an explicit null ("no unit"): only an
      // absent field (older server) falls back to the bundled unit.
      unit: row.unit !== undefined ? (row.unit ?? undefined) : suggestion?.unit,
      unlimitedAllowed: row.unlimitedAllowed ?? suggestion?.unlimitedAllowed,
    };
  });
}

export function findKnownKey(
  keys: KnownFeatureKey[],
  key: string,
): KnownFeatureKey | undefined {
  const normalized = key.trim().toLowerCase();
  return keys.find((k) => k.key === normalized);
}

/** Bundled-copy lookup — fallback paths only (endpoint not loaded). */
export function knownFeatureKey(key: string): KnownFeatureKey | undefined {
  return findKnownKey(BUNDLED_KNOWN_FEATURE_KEYS, key);
}

/** Group keys by their server `group`, preserving server order, and
 *  filter by search words (key, name, purpose or group; all must match). */
export function groupKnownFeatureKeys(
  keys: KnownFeatureKey[],
  query = "",
): KnownFeatureKeyGroup[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups: KnownFeatureKeyGroup[] = [];
  for (const k of keys) {
    if (words.length > 0) {
      const haystack = `${k.group} ${k.key} ${k.name} ${k.purpose}`.toLowerCase();
      if (!words.every((w) => haystack.includes(w))) continue;
    }
    const existing = groups.find((g) => g.group === k.group);
    if (existing) existing.keys.push(k);
    else groups.push({ group: k.group, keys: [k] });
  }
  return groups;
}
