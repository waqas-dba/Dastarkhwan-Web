import { Link } from "react-router-dom";
import { PERM } from "@/lib/permissions";
import { usePlanEntitlements } from "@/features/store-admin/planEntitlements";
import { usePermissions } from "@/lib/auth/useSession";
import { usePlanGate } from "@/features/subscription/gate";

/**
 * Backend truth (D-146F): EVERY catalog write — foods, sizes, extras,
 * prices, branch overrides, publish, import — requires the plan's
 * store.digital_menu entitlement and is refused fail-closed without it.
 * Reads and menu CSV export stay open. When the plan is readable and the
 * feature is absent, catalog screens must pause their write actions up
 * front with the upgrade path instead of letting every save fail.
 * When the plan cannot be read (e.g. a manager without billing
 * permission) nothing is pre-gated; the server's refusal still surfaces.
 */
export function useMenuPlanBlocked(): boolean {
  const plan = usePlanEntitlements();
  const gate = usePlanGate();
  // G-08: a known non-entitled gate (no plan / unpaid / suspended / ended)
  // blocks menu writes even when the entitlement list itself is unreadable
  // (no subscription row, or no billing permission) — previously that read
  // as "unknown" and every save failed server-side instead.
  const gateBlocked = gate.state !== "loading" && gate.state !== "entitled";
  return gateBlocked || (plan.known && !plan.has("store.digital_menu"));
}

export function PlanMenuNote() {
  const plan = usePlanEntitlements();
  const gate = usePlanGate();
  const blocked = useMenuPlanBlocked();
  const { canTenant } = usePermissions();
  const canSeePlans = canTenant(PERM.subscriptionView);
  if (!blocked) return null;
  const missingFeature = gate.state === "entitled" && plan.known && !plan.has("store.digital_menu");
  const message = missingFeature
    ? "Your plan does not include the online menu, so menu changes are paused."
    : gate.state === "no-plan"
      ? "You need an active plan before you can change your menu."
      : gate.state === "pending-payment"
        ? "Menu changes are paused until your plan payment is complete or verified."
        : gate.state === "restricted"
          ? "Menu changes are paused while your upgrade bill is waiting to be paid or checked."
          : gate.state === "suspended"
            ? "Your plan is paused, so menu changes are paused until it is turned back on."
            : gate.state === "ended"
              ? "Your plan has ended, so menu changes are paused until you renew."
              : "Menu changes are paused right now because your plan is not active.";
  return (
    <div className="mb-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
      {message}
      {canSeePlans ? (
        <>
          {" "}
          <Link className="font-semibold underline" to="/app/subscription">
            {missingFeature ? "See plans" : "Open Plan & bills"}
          </Link>
        </>
      ) : (
        " Ask the owner about the plan."
      )}
    </div>
  );
}

/**
 * Deals entitlement (catalog.deals, owner 2026-12-20): creating a NEW
 * deal — add, copy, convert, or putting a not-yet-live deal live —
 * needs the plan's deals feature, refused fail-closed without it.
 * Existing deals are grandfathered: view, change, turn off/on, delete
 * and republishing an already-live deal stay open. Pre-gate only on a
 * positively-read plan (same rule as useMenuPlanBlocked): when the
 * plan cannot be read, nothing is hidden and the server's plain
 * refusal surfaces instead. A known no-plan/paused state is already
 * covered by useMenuPlanBlocked, so this is only the entitled-plan-
 * without-deals case.
 */
export function useDealsNotEntitled(): boolean {
  const plan = usePlanEntitlements();
  return plan.known && !plan.has("catalog.deals");
}

export function DealsPlanNote() {
  const notEntitled = useDealsNotEntitled();
  const { canTenant } = usePermissions();
  if (!notEntitled) return null;
  return (
    <div className="mb-2 rounded-control bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
      Your plan does not include deals, so new deals cannot be added or put live. Your existing
      deals keep working — you can still change them, turn them off or delete them.
      {canTenant(PERM.subscriptionView) ? (
        <>
          {" "}
          <Link className="font-semibold underline" to="/app/subscription">
            See plans
          </Link>
        </>
      ) : (
        " Ask the owner about the plan."
      )}
    </div>
  );
}
