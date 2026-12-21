/**
 * Plain words for plan entitlements. The VALUES always come from the API
 * (GET /subscription/plans carries each plan's entitlements, and
 * GET /subscription/current carries the tenant's) — and since OB-10 the
 * plain display name + unit come from the backend too (catalogue words,
 * registry fallback), so no client key mapping is needed. FEATURE_LABELS
 * below is only the older-backend fallback. This file never invents a
 * feature or a limit: an unknown key is shown prettified, exactly as the
 * backend sent it.
 */
export interface Entitlement {
  featureKey: string;
  booleanValue?: boolean | null;
  numericValue?: number | null;
  unlimited?: boolean;
  /** Output-only marker (D-146C): "Plan" | "Override" on projections. */
  source?: string | null;
  /** Feature display name from the catalogue (Lane D) — the words the
   *  owner typed on the Features page; preferred over key-derived labels.
   *  OB-10: the backend stamps the registry's plain name when the
   *  catalogue name is blank or the raw key. */
  featureName?: string | null;
  /** OB-10: unit for a numeric limit ("branches", "employees"), from
   *  the catalogue or the registry. Absent on older backends. */
  unit?: string | null;
  /** OB-10: "Boolean" | "Numeric" (enum name or number). */
  type?: string | number | null;
}

export const FEATURE_LABELS: Record<string, string> = {
  "store.max_branches": "Branches",
  "store.max_employees_per_branch": "Employees per branch",
  "ordering.dine_in": "Dine-in ordering (at the table)",
  "ordering.takeaway": "Takeaway ordering",
  "ordering.whatsapp": "WhatsApp ordering",
  "ordering.delivery": "Delivery ordering",
  "store.digital_menu": "Online menu for customers",
  "storefront.customization": "Shop page colours and style",
  "store.custom_domain": "Your own web address",
  // Q-02 (L1-09): the tenth key, plain name — never the prettified
  // "Delivery max zones per branch" on plan/pricing screens.
  "delivery.max_zones_per_branch": "Delivery areas per branch",
  // Owner 2026-12-20: the two added keys, plain names.
  "reports.advanced": "Advanced reports",
  "catalog.deals": "Deals",
  // Owner 2026-12-21: phone alerts (all business push).
  "notifications.push_alerts": "Phone alerts",
};

/** "ordering.dine_in" → "Ordering dine in" for keys we have no label for. */
export function featureLabel(featureKey: string): string {
  const known = FEATURE_LABELS[featureKey];
  if (known) return known;
  const words = featureKey.replace(/[._-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : featureKey;
}

export type EntitlementState = "included" | "not-included" | "limit" | "unlimited" | "unset";

export interface EntitlementView {
  label: string;
  state: EntitlementState;
  /** Short plain text for the value, e.g. "Included", "Up to 3". */
  text: string;
  /** True when a tenant override (not the plan) supplied this value
   *  (backend Source="Override", D-146C) — shown as "set for your shop"
   *  so a plan change is not expected to move it. */
  isOverride: boolean;
}

export function entitlementView(e: Entitlement): EntitlementView {
  const label = e.featureName?.trim() || featureLabel(e.featureKey);
  const isOverride = e.source === "Override";
  const unit = e.unit?.trim();
  if (e.unlimited)
    return { label, state: "unlimited", text: unit ? `Unlimited ${unit}` : "Unlimited", isOverride };
  if (e.booleanValue != null)
    return e.booleanValue
      ? { label, state: "included", text: "Included", isOverride }
      : { label, state: "not-included", text: "Not included", isOverride };
  if (e.numericValue != null)
    return e.numericValue > 0
      ? {
          label,
          state: "limit",
          text: unit ? `Up to ${e.numericValue} ${unit}` : `Up to ${e.numericValue}`,
          isOverride,
        }
      : { label, state: "not-included", text: "Not included", isOverride };
  return { label, state: "unset", text: "Not set up yet", isOverride };
}
