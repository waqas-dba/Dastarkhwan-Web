import { Link } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SectionCard } from "@/components/shared";
import { formatDate } from "@/lib/format";
import { money, subscriptionStatusName, trialCommissionLine } from "./model";
import type { AssignmentResult } from "./api";

/**
 * Assigned-plan truth (owner 2026-12-28): Dastarkhwan gives every new
 * shop its starting plan — the merchant never selects one, and being
 * given a plan is never the same as paying for it. One shared wording
 * for the wizard, Plan & bills and the dashboard summary:
 *  - assigned + Active (free): plan is on, no payment due.
 *  - assigned + Pending: amount due, how to pay (manual only), the
 *    exact period end, and what waits until payment is verified.
 *  - setup_pending / no plan: plain "being set up" + Retry setup +
 *    contact support — never a silent stall, never an invented plan.
 */
export interface AssignedPlanFacts {
  planName?: string | null;
  /** Backend status (name or number); Pending/Active/Trialing/… */
  status?: string | number | null;
  amountDue?: number | null;
  currency?: string | null;
  periodEndsAtUtc?: string | null;
  message?: string | null;
  assignmentState?: string | null;
}

export function assignmentFacts(result: AssignmentResult | null | undefined): AssignedPlanFacts {
  if (!result) return { assignmentState: "setup_pending" };
  return {
    planName: result.planName,
    status: result.subscriptionStatus,
    amountDue: result.amountDue,
    currency: result.currency,
    periodEndsAtUtc: result.periodEndsAtUtc,
    message: result.message,
    assignmentState: result.assignmentState,
  };
}

export function AssignedPlanNotice({
  facts,
  onRetry,
  retryBusy = false,
  showPayLink = true,
}: {
  facts: AssignedPlanFacts;
  /** Retry setup (POST /subscription/default-assignment/retry). Omit
   *  when the person may not run it — then no dead button is shown. */
  onRetry?: () => void;
  retryBusy?: boolean;
  showPayLink?: boolean;
}) {
  const status =
    facts.status != null
      ? subscriptionStatusName(
          typeof facts.status === "string"
            ? facts.status.charAt(0).toUpperCase() + facts.status.slice(1)
            : facts.status,
        )
      : "";
  const setupPending = facts.assignmentState === "setup_pending" || (!facts.planName && !status);

  if (setupPending) {
    const message = facts.message?.trim();
    return (
      <SectionCard variant="warning" className="mb-0" role="note">
        <p className="font-semibold">Your plan is being set up</p>
        <p className="mt-1 text-sm text-muted">
          {message
            ? message
            : "We have not finished giving your shop its plan yet, so opening your shop and putting your menu live must wait a little. Nothing you saved is lost."}
          {/* D3: the backend message often already ends with the
              contact-support sentence — never say it twice. */}
          {message && /contact support/i.test(message)
            ? null
            : " If this does not clear, please contact support."}
        </p>
        {onRetry ? (
          <Button size="lg" className="mt-3 w-full sm:w-auto" disabled={retryBusy} onClick={onRetry}>
            {retryBusy ? "Please wait…" : "Retry setup"}
          </Button>
        ) : null}
      </SectionCard>
    );
  }

  if (status === "Pending") {
    return (
      <SectionCard variant="warning" className="mb-0" role="note">
        <p className="font-semibold">
          Your plan: {facts.planName ?? "your plan"} — payment pending
        </p>
        <p className="mt-1 text-sm text-muted">
          Dastarkhwan set this plan up for your shop. Being given the plan is not the same as
          paying for it
          {facts.amountDue != null
            ? `: ${money(facts.amountDue, facts.currency)} is due`
            : " — the amount due is on your bill"}
          . Pay by bank transfer, JazzCash or Easypaisa using the details in Plan &amp; bills, tell
          us you paid, and we check and confirm it — there is no online payment.
          {facts.periodEndsAtUtc
            ? ` This plan period ends on ${formatDate(facts.periodEndsAtUtc)}.`
            : ""}{" "}
          Opening your shop and putting your menu live wait until your payment is confirmed.
          Setup you can do now stays saved.
        </p>
        {facts.message?.trim() ? <p className="mt-1 text-sm text-muted">{facts.message}</p> : null}
        {showPayLink ? (
          <Link to="/app/subscription?tab=pay" className="mt-3 inline-block">
            <Button size="lg" className="w-full sm:w-auto">See how to pay</Button>
          </Link>
        ) : null}
      </SectionCard>
    );
  }

  const free = facts.amountDue != null && facts.amountDue === 0;
  return (
    <SectionCard variant="stat" className="mb-0" role="note">
      <p className="flex items-center gap-2 font-semibold">
        <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden />
        Your plan: {facts.planName ?? "your plan"}
        {status === "Trialing" ? " — free trial on" : status ? ` — ${status}` : ""}
      </p>
      <p className="mt-1 text-sm text-muted">
        {free ? "No payment is due for this plan. " : ""}
        {facts.periodEndsAtUtc
          ? status === "Trialing"
            ? `Your free trial ends on ${formatDate(facts.periodEndsAtUtc)}.`
            : `This plan period ends on ${formatDate(facts.periodEndsAtUtc)}.`
          : "See Plan & bills for your plan dates and bills."}
      </p>
      {status === "Trialing" ? (
        // CT-03 (D-176) on the DP assigned-plan surface: a granted
        // trial still states the commission position — never silent.
        // Rate is not known here, so the missing-rate warning is the
        // truthful line; the Commission tab carries the exact rate
        // and records acknowledgement.
        <p className="mt-1 text-sm text-muted">{trialCommissionLine(null)}</p>
      ) : null}
      {facts.message?.trim() ? <p className="mt-1 text-sm text-muted">{facts.message}</p> : null}
    </SectionCard>
  );
}
