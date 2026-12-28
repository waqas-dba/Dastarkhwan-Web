import { CheckCircle2, Star, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/misc";
import type { PlanDto } from "./api";
import { entitlementView, isStartHerePlan, START_HERE_LINE, type Entitlement } from "./entitlements";
import { money, planCommissionLine, planPriceForCycle } from "./model";

/**
 * Plan card for Plan & bills choose/change (G9), following the onboarding
 * plan-step pattern (name, Recommended badge, price for the chosen cycle,
 * trial terms in plain words, what it includes) — replicated locally
 * rather than extracted into a shared component: the onboarding card is a
 * single <button role="radio">, and this card needs its own expandable
 * "What's included" and call-to-action, which cannot nest inside that
 * button. Extracting would have meant reshaping the verified onboarding
 * step for no user gain; the visual pattern and wording match instead.
 *
 * Everything shown comes from the plans API: prices, description, trial
 * days, includes, and the Recommended badge (backend flag only — never
 * invented). A plan with no purchasable version yet, or no price for the
 * chosen cycle, is "Coming soon" with no call-to-action.
 */

export function EntitlementState({ e }: { e: Entitlement }) {
  const view = entitlementView(e);
  const state =
    view.state === "unlimited" || view.state === "included" ? (
      <Badge tone="success"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> {view.text}</Badge>
    ) : view.state === "not-included" ? (
      <Badge tone="neutral"><XCircle className="h-3.5 w-3.5" aria-hidden /> {view.text}</Badge>
    ) : view.state === "limit" ? (
      <Badge tone="info">{view.text}</Badge>
    ) : (
      <Badge tone="warning">{view.text}</Badge>
    );
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-1.5">
      <span className="min-w-0 break-words">
        {view.label}
        {view.isOverride ? (
          <span className="block text-xs text-muted">Set for your shop by our team — not part of the plan itself</span>
        ) : null}
      </span>
      {state}
    </li>
  );
}

export function EntitlementList({ entitlements }: { entitlements: Entitlement[] }) {
  if (entitlements.length === 0) {
    return (
      <p className="text-sm text-muted">
        The list of what this plan includes is not set up yet — please ask Dastarkhwan before choosing it.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-line">
      {entitlements.map((e) => (
        <EntitlementState key={e.featureKey} e={e} />
      ))}
    </ul>
  );
}

export interface PlanCardProps {
  plan: PlanDto;
  /** 0 = monthly, 1 = yearly. */
  cycle: number;
  /** This is the shop's current plan (same cycle handled by the caller). */
  isCurrent?: boolean;
  /** A pending change already targets this plan. */
  isPendingTarget?: boolean;
  /** Call-to-action label; null renders no button (current plan, coming
   *  soon, or a read-only viewer). */
  ctaLabel: string | null;
  busy?: boolean;
  onChoose?: (plan: PlanDto) => void;
  /** Extra plain-words line under the price (trial terms, change date…). */
  note?: string | null;
}

export function PlanCard({ plan, cycle, isCurrent, isPendingTarget, ctaLabel, busy, onChoose, note }: PlanCardProps) {
  const price = planPriceForCycle(plan, cycle);
  const otherPrice = planPriceForCycle(plan, cycle === 1 ? 0 : 1);
  const comingSoon = !plan.publishedVersionId || (price == null && otherPrice == null);
  // Published but priced on the other cycle only: say so, not "coming soon".
  const otherCycleOnly = !!plan.publishedVersionId && price == null && otherPrice != null;
  const cycleWord = cycle === 1 ? "year" : "month";
  return (
    <article
      className={`flex flex-col rounded-card border p-4 ${
        isCurrent ? "border-brand bg-brand-soft/60" : "border-line bg-surface"
      }`}
      aria-label={`${plan.name} plan`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 break-words text-base font-semibold">{plan.name}</h3>
        {plan.recommended ? (
          <Badge tone="brand">
            <Star className="h-3.5 w-3.5" aria-hidden /> Recommended
          </Badge>
        ) : null}
        {isCurrent ? <Badge tone="success">Your plan now</Badge> : null}
        {isPendingTarget ? <Badge tone="info">Changing to this plan</Badge> : null}
        {comingSoon ? <Badge tone="neutral">Coming soon</Badge> : null}
        {otherCycleOnly ? (
          <Badge tone="neutral">{cycle === 1 ? "Monthly only" : "Yearly only"}</Badge>
        ) : null}
      </div>
      {plan.description ? <p className="mt-1 break-words text-sm text-muted">{plan.description}</p> : null}
      {isStartHerePlan(plan.entitlements) ? (
        <p className="mt-1 text-sm font-medium text-brand-deep">{START_HERE_LINE}</p>
      ) : null}
      {comingSoon ? (
        <p className="mt-2 text-base font-medium">This plan is not ready to choose yet.</p>
      ) : otherCycleOnly ? (
        <p className="mt-2 text-base font-medium">
          {money(otherPrice, plan.currency)}{" "}
          <span className="text-sm text-muted">/ {cycle === 1 ? "month" : "year"}</span>
          <span className="block text-sm font-normal text-muted">
            Only offered paying {cycle === 1 ? "monthly" : "yearly"} — switch above to choose it.
          </span>
        </p>
      ) : (
        <p className="mt-2">
          <span className="text-xl font-bold">{money(price, plan.currency)}</span>{" "}
          <span className="text-sm text-muted">/ {cycleWord}</span>
          {otherPrice != null ? (
            <span className="block text-sm text-muted">
              or {money(otherPrice, plan.currency)} / {cycle === 1 ? "month" : "year"}
            </span>
          ) : null}
        </p>
      )}
      {planCommissionLine(plan.commissionRatePercent) ? (
        <p className="mt-1 text-sm font-medium">{planCommissionLine(plan.commissionRatePercent)}</p>
      ) : null}
      {note ? <p className="mt-1 text-sm font-medium">{note}</p> : null}
      <details className="mt-2">
        <summary className="flex min-h-touch lg:min-h-control cursor-pointer items-center text-sm font-semibold text-brand">
          What&apos;s included
        </summary>
        <div className="pb-1">
          <EntitlementList entitlements={plan.entitlements ?? []} />
        </div>
      </details>
      {ctaLabel && !comingSoon && !otherCycleOnly ? (
        <Button
          className="mt-auto w-full"
          disabled={busy}
          onClick={() => onChoose?.(plan)}
        >
          {busy ? "Please wait…" : ctaLabel}
        </Button>
      ) : null}
    </article>
  );
}
