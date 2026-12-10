/**
 * Pricing-page honesty helpers (audit 06, M-1/M-2).
 *
 * The public plans payload has no PubliclyDisplayed flag, so internal
 * feature keys cannot be distinguished by data alone — the client shows
 * only the known public-facing feature keys (FEATURE_LABELS) and hides
 * unknown keys rather than leaking internal names prettified. Backend flag:
 * filter the public projection to PubliclyDisplayed features or send the flag.
 */
import { FEATURE_LABELS, type Entitlement } from "@/features/subscription/entitlements";
import type { PlanDto } from "@/features/subscription/api";

/** A plan with no effective version yet has monthlyPrice null — it cannot
 *  be bought, so it is "coming soon", never an eternal skeleton (M-1). */
export function isBuyable(plan: PlanDto): boolean {
  return plan.monthlyPrice != null;
}

export function planCta(plan: PlanDto): string {
  if (!isBuyable(plan)) return "Coming soon";
  return plan.trialDays != null && plan.trialDays > 0 ? "Start free trial" : "Choose this plan";
}

/** Only known public-facing entitlements; numeric 0 means not included. */
export function publicEntitlements(plan: PlanDto): Entitlement[] {
  return (plan.entitlements ?? []).filter((e) => e.featureKey in FEATURE_LABELS);
}

export function entitlementIncluded(e: Entitlement): boolean {
  if (e.unlimited) return true;
  if (e.booleanValue != null) return e.booleanValue;
  if (e.numericValue != null) return e.numericValue > 0;
  return false;
}

/** Plan currency, not hard-coded PKR formatting (M-2). */
export function formatPlanMoney(amount: number, currency: string | null | undefined): string {
  const code = (currency ?? "PKR").toUpperCase();
  try {
    return new Intl.NumberFormat("en-PK", {
      style: "currency",
      currency: code,
      maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    }).format(amount);
  } catch {
    return `${code} ${amount}`;
  }
}
