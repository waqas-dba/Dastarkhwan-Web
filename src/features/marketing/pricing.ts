/**
 * Pricing-page honesty helpers (audit 06, M-1/M-2; Lane D 2026-12-10).
 *
 * The backend public projection (GET /subscription/plans) already carries
 * ONLY features the platform marked "show on pricing page"
 * (PubliclyDisplayed) — so the page shows every entitlement it receives.
 * The old client-side whitelist of seven known keys hid any feature the
 * owner created themselves, which is exactly the plan/feature mismatch
 * the owner reported: features added in the platform portal never
 * appeared on pricing even when marked public.
 */
import type { Entitlement } from "@/features/subscription/entitlements";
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

/** Every entitlement the backend sent is public by construction. */
export function publicEntitlements(plan: PlanDto): Entitlement[] {
  return plan.entitlements ?? [];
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
