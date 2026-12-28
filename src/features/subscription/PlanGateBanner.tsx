import { Link, useLocation } from "react-router-dom";
import { PERM } from "@/lib/permissions";
import { usePermissions } from "@/lib/auth/useSession";
import { PLAN_GATE_MESSAGE, usePlanGate } from "./gate";
import { PLAN_PAUSED_WORDS } from "@/lib/shopStatus";

/**
 * Shell-wide plain explanation when the shop has no entitled plan
 * (D-146F): exactly the subscription operations are paused, everything
 * else stays usable, and the way back is one tap. Hidden on the
 * Plan & bills page itself, where the choice is made.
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
  if (gate.state === "loading" || gate.state === "entitled") return null;
  if (permissionsLoading) return null;
  if (location.pathname.startsWith("/app/subscription")) return null;
  const canViewPlan = canTenant(PERM.subscriptionView);
  return (
    <div
      role="status"
      className="mb-4 rounded-card border border-warning/50 bg-warning/10 p-4"
    >
      <p className="font-semibold">
        {gate.state === "suspended"
          ? "Your plan is paused by Dastarkhwan"
          : gate.state === "ended"
            ? "Your plan has ended"
            : `Your shop is ${PLAN_PAUSED_WORDS.label.toLowerCase()}`}
      </p>
      <p className="mt-1 text-sm text-muted">{PLAN_GATE_MESSAGE[gate.state]}</p>
      {canViewPlan ? (
        <Link
          to="/app/subscription"
          className="mt-1 inline-flex min-h-touch lg:min-h-control items-center font-semibold text-brand underline"
        >
          {!canTenant(PERM.subscriptionManage)
            ? "See plan & bills"
            : gate.state === "pending-payment"
              ? "See how to pay"
              : gate.state === "suspended"
                ? "See plan & bills"
                : "Choose a plan"}
        </Link>
      ) : (
        <p className="mt-1 flex min-h-touch lg:min-h-control items-center text-sm font-medium">
          Please ask the shop owner to sort out the plan.
        </p>
      )}
    </div>
  );
}
