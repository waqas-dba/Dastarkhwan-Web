import { CheckCircle2, Star, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/misc";
import type { PlanDto } from "./api";
import { entitlementView, isStartHerePlan, START_HERE_LINE, type Entitlement } from "./entitlements";
import { money, planCommissionLine, planPriceForCycle } from "./model";

/**
 * Plan card for Plan & bills change/upgrade (G9): name, Recommended
 * badge, price for the shop's own (locked) billing cycle, what it
 * includes. Initial plan selection is retired (owner 2026-12-28) and
 * a plan change never changes the cycle, so the other cycle's price
 * is never shown as an offer.
 *
 * Everything shown comes from the plans API: price, description,
 * includes, and the Recommended badge (backend flag only — never
 * invented). A plan with no purchasable version yet is "Coming soon"
 * with no call-to-action; a plan priced only on the other cycle says
 * so plainly, also with no call-to-action.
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
        The list of what this plan includes is not set up yet — please ask Dastarkhwan before changing to it.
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
  /** The shop's locked cycle: 0 = monthly, 1 = yearly. */
  cycle: number;
  /** This is the shop's current plan. */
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
        <p className="mt-2 text-base font-medium">This plan is not ready to change to yet.</p>
      ) : otherCycleOnly ? (
        <p className="mt-2 text-base font-medium">
          Only offered paying {cycle === 1 ? "monthly" : "yearly"}
          <span className="block text-sm font-normal text-muted">
            Your billing cycle stays {cycle === 1 ? "yearly" : "monthly"}, so this plan cannot
            be changed to here — contact support if you need it.
          </span>
        </p>
      ) : (
        <p className="mt-2">
          <span className="text-xl font-bold">{money(price, plan.currency)}</span>{" "}
          <span className="text-sm text-muted">/ {cycleWord}</span>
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
