import { Link, useLocation } from "react-router-dom";
import { PERM } from "@/lib/permissions";
import { usePermissions } from "@/lib/auth/useSession";
import { PLAN_GATE_MESSAGE, usePlanGate } from "./gate";
import { PLAN_PAUSED_WORDS } from "@/lib/shopStatus";

/**
 * Shell-wide plain explanation when the shop has no entitled plan
 * (D-146F): exactly the subscription operations are paused, everything
 * else stays usable, and the way back is one tap. Hidden on the
 * Plan & bills page itself, where the plan truth lives.
 *
 * G6: staff without subscription.view are never linked to a screen the
 * route guard will refuse — they get the same plain explanation plus
 * "ask the shop owner", with no link. While permissions are still
 * loading the banner waits rather than flashing the wrong version.
 */
export function PlanGateBanner() {
  const location = useLocation();
  const { isLoading: permissionsLoading, canTenant } = usePermissions();
  const gate = usePlanGate();
  // Upgrade bill unpaid/awaiting verification (owner 2026-12-28):
  // explicit backend restriction shows even while entitled.
  const upgradeRestricted =
    gate.subscription?.operationsRestricted === true &&
    !!gate.subscription?.pendingPlanChangeStatus;
  if (gate.state === "loading") return null;
  if (gate.state === "entitled" && !upgradeRestricted) return null;
  if (permissionsLoading) return null;
  if (location.pathname.startsWith("/app/subscription")) return null;
  const canViewPlan = canTenant(PERM.subscriptionView);
  return (
    <div
      role="status"
      className="mb-4 rounded-card border border-warning/50 bg-warning/10 p-4"
    >
      <p className="font-semibold">
        {upgradeRestricted
          ? "Upgrade waiting — normal shop work is restricted"
          : gate.state === "suspended"
          ? "Your plan is paused by Dastarkhwan"
          : gate.state === "ended"
            ? "Your plan has ended"
            : gate.state === "no-plan"
              ? "Your plan is being set up"
              : `Your shop is ${PLAN_PAUSED_WORDS.label.toLowerCase()}`}
      </p>
      <p className="mt-1 text-sm text-muted">
        {upgradeRestricted
          ? `Your upgrade to ${gate.subscription?.pendingPlanName ?? "another plan"} is not active yet. Pay the upgrade bill and wait for us to confirm it — telling us you paid is not the same as it being checked. Plan & bills and paying stay open, and you can cancel the pending change there.`
          : gate.state !== "entitled"
            ? PLAN_GATE_MESSAGE[gate.state]
            : ""}
      </p>
      {canViewPlan ? (
        <Link
          to="/app/subscription"
          className="mt-1 inline-flex min-h-touch lg:min-h-control items-center font-semibold text-brand underline"
        >
          {upgradeRestricted && canTenant(PERM.subscriptionManage)
            ? "See how to pay"
            : gate.state === "pending-payment" && canTenant(PERM.subscriptionManage)
            ? "See how to pay"
            : gate.state === "no-plan" && canTenant(PERM.subscriptionManage)
              ? "Retry setup in Plan & bills"
              : "See plan & bills"}
        </Link>
      ) : (
        <p className="mt-1 flex min-h-touch lg:min-h-control items-center text-sm font-medium">
          Please ask the shop owner to sort out the plan.
        </p>
      )}
    </div>
  );
}
