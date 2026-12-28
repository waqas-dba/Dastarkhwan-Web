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
  // Merchants never select a starting plan (owner 2026-12-28):
  // Dastarkhwan gives each new shop its plan at setup.
  return "Set up your restaurant";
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

/**
 * Public plan commission line (D8, BILL-10). Deliberately duplicated
 * from subscription/model.ts planCommissionLine: importing that
 * module here would add chunk names to the entry dep map and break
 * the entry bundle budget. A vitest pins both wordings identical.
 * Null/absent = no line (never promise "no commission" when a
 * standard/special rate may govern a shop); explicit 0 = free.
 */
export function planCommissionLine(rate: number | null | undefined): string | null {
  if (rate == null || !Number.isFinite(rate) || rate < 0) return null;
  if (rate === 0)
    return "No commission on this plan, unless Dastarkhwan sets a special rate for your shop or a branch.";
  const example = Math.round(rate * 10 * 100) / 100;
  const exampleText = `Rs ${example.toLocaleString("en-PK", {
    minimumFractionDigits: Number.isInteger(example) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
  const rateText = `${Number(rate.toFixed(4)).toString()}%`;
  return `Commission: ${rateText} of each completed order (${exampleText} on a Rs 1,000 order). Your shop's rate can differ if Dastarkhwan sets a special rate for your shop or a branch.`;
}

/** Trial disclosure (D3), duplicated from subscription/model.ts
 *  trialCommissionLine for the same bundle reason; a test pins the
 *  two wordings identical. Null/0 = no sentence. */
export function trialCommissionLine(rate: number | null | undefined): string | null {
  return rate != null && Number.isFinite(rate) && rate > 0
    ? "Commission is still counted on completed orders during the free trial and billed later — you do not pay it now."
    : null;
}
