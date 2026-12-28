/**
 * No plan, no operations (D-146F, owner directive 2026-12-10).
 *
 * The backend entitlement reader grants a plan's features only while the
 * subscription is Trialing, Active, or PastDue inside its grace window.
 * Pending (chosen but unpaid), Suspended, Expired, Cancelled — and having
 * no subscription at all — grant nothing, and the server refuses the
 * subscription operations fail-closed:
 *   - creating a branch (store.max_branches resolves to 0)
 *   - turning on ordering channels (ordering.dine_in / takeaway /
 *     whatsapp / delivery — the WhatsApp order handoff included, D-171)
 *   - building / publishing the menu (store.digital_menu, catalog.manage)
 *   - the public online menu and customer ordering eligibility
 *   - storefront theme customization (storefront.customization)
 *   - serving on a custom domain (store.custom_domain)
 *   - adding branch employees (store.max_employees_per_branch = 0)
 *   - adding delivery areas (delivery.max_zones_per_branch = 0;
 *     areas already saved keep working)
 *   - creating/publishing NEW deals (catalog.deals; existing deals
 *     keep working — view/edit/turn off/delete/republish stay open)
 *   - the detailed sales reports (reports.advanced; the basic
 *     summary and orders CSV export are never gated)
 *   - phone alerts (notifications.push_alerts, owner 2026-12-21;
 *     gates ALL business push at send time — device setup and alerts
 *     inside Dastarkhwan stay open)
 *   - the kitchen board screen (kitchen.display, owner 2026-12-28;
 *     board queue + kitchen moves only — cooking from Orders and
 *     kitchen-ticket printing stay open; Basic does not include it)
 * Those fourteen are every key the backend reads (KnownEntitlementKeys);
 * this header, the bundled picker fallback and the plain-name labels
 * list all fourteen — the server registry remains the authority.
 * Viewing existing data, shop profile/contacts, hours, tables and team
 * stay open — they are not subscription operations.
 *
 * One more refusal rides on an otherwise-on plan: while an upgrade
 * bill is unpaid / awaiting verification the backend sets
 * operationsRestricted and restricts normal shop work (Plan & bills
 * and paying stay open). That is the "restricted" gate state below.
 *
 * This module mirrors that rule for the UI so gated operations are
 * disabled with a plain explanation instead of failing after the tap.
 * The server remains the authority; a stale UI answer can only ever
 * produce the server's plain refusal, never an admitted operation.
 */
import { useQuery } from "@tanstack/react-query";
import { subscriptionApi, type CurrentSubscription } from "./api";
import { useHasTenantScope } from "@/lib/auth/useSession";
import { displaySubscriptionStatus, isNoCurrentSubscription, subscriptionStatusName } from "./model";

export type PlanGateState =
  | "loading"
  | "entitled"
  | "no-plan"
  | "pending-payment"
  | "restricted"
  | "suspended"
  | "ended";

export function planGateState(
  sub: CurrentSubscription | null | undefined,
  now = new Date(),
): Exclude<PlanGateState, "loading"> {
  if (!sub) return "no-plan";
  // Backend IsEntitled also refuses before the start date and once a
  // scheduled cancellation date has passed, even if the stored status
  // has not been swept yet — mirror both so the UI never promises
  // operations the server will refuse.
  const startsAt = sub.startsAtUtc ? new Date(sub.startsAtUtc).getTime() : NaN;
  if (Number.isFinite(startsAt) && startsAt > now.getTime()) return "pending-payment";
  const cancelAt = sub.cancelAtUtc ? new Date(sub.cancelAtUtc).getTime() : NaN;
  if (Number.isFinite(cancelAt) && cancelAt <= now.getTime()) return "ended";
  let base: Exclude<PlanGateState, "loading" | "restricted">;
  switch (subscriptionStatusName(displaySubscriptionStatus(sub))) {
    case "Trialing":
    case "Active":
      // Past the trial/period end the backend still entitles through the
      // plan's grace days until the lifecycle sweep moves the row to
      // PastDue/Expired; the UI does not know the grace length, so it
      // never locks out early — the server refusal is the backstop.
      base = "entitled";
      break;
    case "PastDue": {
      const graceEnd = sub.graceEndsAtUtc ? new Date(sub.graceEndsAtUtc).getTime() : NaN;
      base = Number.isFinite(graceEnd) && graceEnd > now.getTime() ? "entitled" : "ended";
      break;
    }
    case "Pending":
      base = "pending-payment";
      break;
    case "Suspended":
      base = "suspended";
      break;
    default:
      base = "ended";
  }
  // Upgrade bill unpaid / awaiting verification (owner 2026-12-28):
  // the backend restricts normal shop work even though the current
  // plan itself is on, and refuses those operations fail-closed.
  // Fold that into the gate so controls are paused up front instead
  // of appearing enabled and failing after the tap. Only an
  // otherwise-entitled plan becomes "restricted" — a suspended,
  // ended or unpaid plan keeps its more fundamental reason (the
  // gate is closed either way). Plan & bills and paying stay open;
  // they are not gated by this state.
  if (base === "entitled" && sub.operationsRestricted === true) return "restricted";
  return base;
}

/**
 * Is the setup/onboarding plan leg satisfied? Distinct from
 * `entitled` (may operations proceed): a restricted shop's plan IS
 * on — only normal work waits on the unpaid upgrade bill — so
 * restricted must never read as "plan needed" or send a set-up,
 * open shop back into onboarding (real-stack D1, 2026-12-28).
 * Null while the gate has not answered (unknown, never assumed).
 */
export function setupPlanSatisfied(state: PlanGateState): boolean | null {
  if (state === "loading") return null;
  return state === "entitled" || state === "restricted";
}

/** Plain words for why operations are paused, per gate state. */
export const PLAN_GATE_MESSAGE: Record<Exclude<PlanGateState, "loading" | "entitled">, string> = {
  "no-plan":
    "Your plan is being set up. Building your menu, opening your shop and taking orders need a plan that is on. You can still look at everything here — if this does not clear, use Retry setup in Plan & bills or contact support.",
  "pending-payment":
    "Your plan is set up but not paid yet — being given a plan is not the same as paying for it. Opening your shop and putting your menu live start when your payment is checked and confirmed. You can still look at everything here.",
  restricted:
    "Your upgrade is not active yet. Normal shop work is restricted until the upgrade bill is paid and we confirm it — telling us you paid is not the same as it being checked. Plan & bills and paying stay open, and you can cancel the pending change there. You can still look at everything here.",
  suspended:
    "Your plan is paused by Dastarkhwan — this is not the same as your plan ending, and choosing or paying for another plan will not restart it. Building your menu, opening your shop and taking new orders are paused. Please contact Dastarkhwan to restart it. You can still look at everything here.",
  ended:
    "Your plan has ended. Building your menu, opening your shop and taking new orders need a plan. Orders already placed can still be finished and their cash collected, and everything you saved stays saved. See Plan & bills to open again.",
};

export interface PlanGate {
  state: PlanGateState;
  /** True only when subscription operations may proceed. */
  entitled: boolean;
  subscription: CurrentSubscription | null;
  refetch: () => void;
}

/**
 * Reads GET /subscription/current. A 404 is the no-plan state, not an
 * error. Other errors resolve to "loading" (never a false lockout, never
 * a false entitlement claim — the server still refuses).
 */
export function usePlanGate(enabled = true): PlanGate {
  // No tenant scope yet (fresh sign-up, or bootstrap switch still running):
  // GET /subscription/current would only answer access.scope_required.
  // Stay "loading" — banner hidden, nothing falsely locked or entitled —
  // and the query starts itself once the scoped token lands.
  const hasScope = useHasTenantScope();
  const query = useQuery({
    queryKey: ["subscription", "current"],
    queryFn: subscriptionApi.current,
    enabled: enabled && hasScope,
    retry: false,
  });
  const operations = useQuery({
    queryKey: ["subscription", "operations-entitled"],
    queryFn: subscriptionApi.operationsEntitled,
    enabled: enabled && hasScope && query.isError && !isNoCurrentSubscription(query.error),
    retry: false,
  });
  if (!enabled || !hasScope || query.isLoading) {
    return { state: "loading", entitled: false, subscription: null, refetch: () => void query.refetch() };
  }
  if (query.isError) {
    if (isNoCurrentSubscription(query.error)) {
      return { state: "no-plan", entitled: false, subscription: null, refetch: () => void query.refetch() };
    }
    // G-08: current unreadable (e.g. manager without subscription.view).
    // Fall back to the non-billing operations check when it has landed;
    // unknown still resolves "loading" (no false lockout).
    if (operations.data) {
      return operations.data.entitled
        ? { state: "entitled", entitled: true, subscription: null, refetch: () => void query.refetch() }
        : { state: "no-plan", entitled: false, subscription: null, refetch: () => void query.refetch() };
    }
    return { state: "loading", entitled: false, subscription: null, refetch: () => void query.refetch() };
  }
  const state = planGateState(query.data);
  return {
    state,
    entitled: state === "entitled",
    subscription: query.data ?? null,
    refetch: () => void query.refetch(),
  };
}
