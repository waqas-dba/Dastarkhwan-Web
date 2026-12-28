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

/** Trial disclosure (CT-03, D-176), duplicated from
 *  subscription/model.ts trialCommissionLine for the same bundle
 *  reason; a test pins the two wordings identical. Never silent:
 *  missing rate warns, explicit 0 says so with the special-rate
 *  caveat, a set rate names itself. No "you do not pay it now" —
 *  a bill can fall due during a long trial. */
export function trialCommissionLine(
  rate: number | null | undefined,
  source?: string | null,
  branchRates?: Array<{ branchName?: string | null; ratePercent: number }> | null,
): string {
  const branchSuffix =
    branchRates && branchRates.length > 0
      ? ` Branch special rates: ${branchRates
          .map((b) => `${b.branchName ?? "A branch"} pays ${Number(b.ratePercent.toFixed(4)).toString()}%`)
          .join("; ")} — orders at those branches pay that branch rate instead.`
      : "";
  const effective = source != null && source !== "" && source !== "Missing";
  if (rate == null || !Number.isFinite(rate) || rate < 0) {
    return `Free trial means no plan price during the trial. Commission on completed orders may still apply during the trial at the rate Dastarkhwan sets for your shop, billed on the normal statement cycle — a bill can arrive during a long trial.${branchSuffix}`;
  }
  if (rate === 0) {
    // Fix cycle 2: shop-level 0% beside a positive branch special
    // rate must not claim no commission is counted and then list
    // branch rates that do count — scope the zero to the shop.
    const branchCounts =
      branchRates?.some((b) => b.ratePercent > 0) ?? false;
    if (effective && branchCounts)
      return `Free trial means no plan price during the trial, and your shop commission rate is 0%, so no commission is counted on completed orders during the trial — except at branches with their own special rate; orders at those branches are counted at that branch rate, unless Dastarkhwan changes your shop rate and tells you first.${branchSuffix}`;
    return effective
      ? `Free trial means no plan price during the trial, and your commission rate is 0%, so no commission is counted on completed orders during the trial unless Dastarkhwan changes your rate and tells you first.${branchSuffix}`
      : `Free trial means no plan price during the trial, and this plan sets no commission — unless Dastarkhwan sets a special rate for your shop or a branch, which would also count during the trial.${branchSuffix}`;
  }
  const example = Math.round(rate * 10 * 100) / 100;
  const exampleText = `Rs ${example.toLocaleString("en-PK", {
    minimumFractionDigits: Number.isInteger(example) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
  const rateText = `${Number(rate.toFixed(4)).toString()}%`;
  const caveat = effective
    ? ""
    : " Your shop's rate can differ if Dastarkhwan sets a special rate for your shop or a branch.";
  return `Free trial means no plan price during the trial. Commission of ${rateText} is still counted on the full total of each completed order during the trial (${exampleText} on a Rs 1,000 order), billed on the normal statement cycle — a bill can arrive and fall due during a long trial, and paying it does not end or extend your trial.${caveat}${branchSuffix}`;
}
