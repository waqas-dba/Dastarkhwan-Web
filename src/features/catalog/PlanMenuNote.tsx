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
  const blocked = useMenuPlanBlocked();
  const { canTenant } = usePermissions();
  const canSeePlans = canTenant(PERM.subscriptionView);
  if (!blocked) return null;
  return (
    <div className="mb-4 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-warning" role="note">
      Your plan does not include the online menu, so menu changes are paused — adding or changing foods, sizes,
      extras and prices, and putting the menu live, need a plan with the online menu. You can still look at
      everything here.
      {canSeePlans ? (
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
