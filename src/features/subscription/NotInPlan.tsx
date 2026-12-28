import { Link } from "react-router-dom";
import { SectionCard } from "@/components/shared";
import { PERM } from "@/lib/permissions";
import { usePermissions } from "@/lib/auth/useSession";
import { useNavVisibility } from "./navVisibility";

/**
 * Contextual visibility (owner 2026-12-28: "if subscription allow than
 * shows ui"): a feature the effective subscription does not include is
 * absent from ordinary nav/pages/controls; only an attempt — typed
 * search or a deep link — lands here and explains, with the upgrade
 * path. Unknown verdicts never hide and never explain: the caller
 * renders its ordinary surface and the backend stays fail-closed.
 */
export function useKnownNotInPlan(featureKey: string): boolean {
  const ctx = useNavVisibility();
  return Boolean(
    ctx.entitlementsKnown && ctx.hasEntitlement && !ctx.hasEntitlement(featureKey),
  );
}

export function NotInPlanExplain({
  title,
  body,
}: {
  title: string;
  body: string;
}) {
  const { canTenant } = usePermissions();
  return (
    <SectionCard ariaLabel={title} className="mb-6">
      <h2 className="mb-1 text-base font-semibold">{title}</h2>
      <p className="text-sm text-muted">
        {body}{" "}
        {canTenant(PERM.subscriptionView) ? (
          <Link className="font-semibold text-brand underline" to="/app/subscription">
            See plans in Plan &amp; bills
          </Link>
        ) : (
          "Ask the owner about the plan."
        )}
      </p>
    </SectionCard>
  );
}
