/**
 * Plain words for plan entitlements. The VALUES always come from the API
 * (GET /subscription/plans carries each plan's entitlements, and
 * GET /subscription/current carries the tenant's) — this file only turns a
 * feature key + value into words a shop owner can read. It never invents a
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
   *  owner typed on the Features page; preferred over key-derived labels. */
  featureName?: string | null;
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
  if (e.unlimited) return { label, state: "unlimited", text: "Unlimited", isOverride };
  if (e.booleanValue != null)
    return e.booleanValue
      ? { label, state: "included", text: "Included", isOverride }
      : { label, state: "not-included", text: "Not included", isOverride };
  if (e.numericValue != null)
    return e.numericValue > 0
      ? { label, state: "limit", text: `Up to ${e.numericValue}`, isOverride }
      : { label, state: "not-included", text: "Not included", isOverride };
  return { label, state: "unset", text: "Not set up yet", isOverride };
}
