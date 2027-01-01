import { useQuery } from "@tanstack/react-query";
import type { NavVisibilityContext } from "@/app/nav";
import { PERM } from "@/lib/permissions";
import { usePermissions } from "@/lib/auth/useSession";
import { useBranch } from "@/lib/branch/BranchContext";
import { apiRequest } from "@/lib/api/client";
import { toPage } from "@/lib/utils";
import { usePlanGate } from "./gate";
import { useKitchenBoardAccess } from "./kitchenAccess";
import { useEvaluatedFeatureFlags } from "@/lib/featureFlags";

/**
 * J-06 five-state nav facts. Entitlements are only "known" on an
 * entitled plan whose entitlements were read — a paused/ended/unreadable
 * plan (state 5) or a staff login without subscription.view keeps every
 * nav item the permission allows, and the page explains. Grandfathered
 * probes run only when the entitlement is known-not-included, so the
 * common path adds no requests; until a probe answers, the item stays.
 */
export function useNavVisibility(): NavVisibilityContext {
  const { canTenant } = usePermissions();
  const branchCtx = useBranch();
  const gate = usePlanGate();
  const flags = useEvaluatedFeatureFlags();
  // Kitchen verdict rides its own endpoint (no subscription.view
  // needed); unknown/error leaves it undefined = never hides.
  const kitchen = useKitchenBoardAccess();
  const entitlements = gate.subscription?.entitlements;
  const known = gate.entitled && Array.isArray(entitlements);
  const hasEntitlement = (key: string) =>
    (entitlements ?? []).some(
      (e) =>
        e.featureKey === key &&
        (e.booleanValue === true || e.unlimited === true || (e.numericValue ?? 0) > 0),
    );

  const dealsProbe = useQuery({
    queryKey: ["nav-grandfathered", "deals"],
    queryFn: async () => {
      const page = toPage<unknown>(
        await apiRequest("/catalog/products?page=1&pageSize=1&search=&isDeal=true"),
      );
      return page.totalCount > 0 || page.items.length > 0;
    },
    enabled: known && !hasEntitlement("catalog.deals") && canTenant(PERM.catalogManage),
    retry: false,
    staleTime: 60_000,
  });
  const domainsProbe = useQuery({
    queryKey: ["nav-grandfathered", "domains"],
    queryFn: async () => {
      const raw = await apiRequest<unknown>("/store/domains");
      if (Array.isArray(raw)) return raw.length > 0;
      return toPage<unknown>((raw ?? {}) as Record<string, unknown>).items.length > 0;
    },
    enabled: known && !hasEntitlement("store.custom_domain") && canTenant(PERM.storeManage),
    retry: false,
    staleTime: 60_000,
  });

  return {
    entitlementsKnown: known,
    hasEntitlement,
    // Prices tab exists only with a real branch choice for THIS
    // person (single-menu prototype, owner 2027-01-01): owner of a
    // multi-branch shop, or a manager assigned 2+ branches. Owner
    // single-branch and manager assigned one branch get no Prices
    // tab — Foods "Prices for" (chip) already does that branch.
    // Unknown branch facts never hide.
    branchCount:
      branchCtx.isLoading || branchCtx.branchesUnavailable
        ? null
        : (branchCtx.branches?.length ?? null),
    flagsKnown: flags.loaded,
    isFlagOn: flags.isEnabled,
    kitchenBoardState: kitchen.state,
    hasGrandfathered: (kind) =>
      kind === "deals"
        ? dealsProbe.isSuccess
          ? dealsProbe.data
          : undefined
        : domainsProbe.isSuccess
          ? domainsProbe.data
          : undefined,
  };
}
