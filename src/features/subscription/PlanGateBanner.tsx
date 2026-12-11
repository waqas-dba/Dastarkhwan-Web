import { Link, useLocation } from "react-router-dom";
import { usePermissions } from "@/lib/auth/useSession";
import { PLAN_GATE_MESSAGE, usePlanGate } from "./gate";

/**
 * Shell-wide plain explanation when the shop has no entitled plan
 * (D-146F): exactly the subscription operations are paused, everything
 * else stays usable, and the way back is one tap. Hidden on the
 * Plan & bills page itself, where the choice is made.
 */
export function PlanGateBanner() {
  const location = useLocation();
  const { can } = usePermissions();
  const gate = usePlanGate();
  if (gate.state === "loading" || gate.state === "entitled") return null;
  if (location.pathname.startsWith("/app/subscription")) return null;
  return (
    <div
      role="status"
      className="mb-4 rounded-xl border border-warning/50 bg-warning/10 p-4"
    >
      <p className="font-semibold">Your shop is paused — a plan is needed</p>
      <p className="mt-1 text-sm text-muted">{PLAN_GATE_MESSAGE[gate.state]}</p>
      <Link
        to="/app/subscription"
        className="mt-2 inline-block font-semibold text-brand"
      >
        {!can("subscription.manage")
          ? "See plan & bills"
          : gate.state === "pending-payment"
            ? "See how to pay"
            : "Choose a plan"}
      </Link>
    </div>
  );
}
