import { useQuery } from "@tanstack/react-query";
import { PERM } from "@/lib/permissions";
import { usePermissions } from "@/lib/auth/useSession";
import { subscriptionApi } from "@/features/subscription/api";

/**
 * Plan-entitlement pre-gating (contract audit 02, M8): theme writes and
 * enabling an ordering channel are refused server-side when the plan lacks
 * the entitlement. The data to say so up front exists on
 * GET /subscription/current — read it when the user may see billing
 * (subscription.view). When it cannot be read (no permission, no
 * subscription yet, request failed) the answer is "unknown" and callers
 * must NOT pre-gate: the editor stays available and the server's refusal
 * is surfaced on save, exactly as before.
 */
export interface PlanEntitlements {
  /** True only when the current subscription was read successfully. */
  known: boolean;
  /** Boolean entitlement included? Meaningful only when `known`. A key the
   *  subscription does not carry counts as not included (backend fails
   *  closed on absent keys). */
  has: (featureKey: string) => boolean;
}

export function usePlanEntitlements(): PlanEntitlements {
  const { canTenant } = usePermissions();
  const mayRead = canTenant(PERM.subscriptionView);
  const current = useQuery({
    queryKey: ["subscription", "current"],
    queryFn: subscriptionApi.current,
    enabled: mayRead,
    retry: false,
  });
  const entitlements = current.data?.entitlements;
  return {
    known: mayRead && current.isSuccess && Array.isArray(entitlements),
    has: (featureKey) =>
      (entitlements ?? []).some(
        (e) => e.featureKey === featureKey && (e.booleanValue === true || e.unlimited === true),
      ),
  };
}
