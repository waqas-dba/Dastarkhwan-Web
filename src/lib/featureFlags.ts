import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "./api/client";
import { useHasTenantScope } from "./auth/useSession";

/**
 * Evaluated feature flags for the signed-in business (VER-02).
 *
 * GET /feature-flags/evaluated answers every DEFINED flag key mapped
 * to its verdict for this tenant in this environment. This is
 * presentation only: showing/hiding a control. Every gated operation
 * is re-evaluated server-side, so a stale or wrong answer here can
 * only ever produce the server's plain refusal.
 *
 * Fail-closed rule, exactly like the backend: a key that is absent —
 * unknown, not loaded yet, or the read failed — is OFF. Nothing may
 * treat "unknown" as on.
 */
export interface EvaluatedFeatureFlags {
  tenantId: string;
  environment: string;
  generation: number;
  flags: Record<string, boolean>;
}

/** Pure verdict: only an explicit true is on; absence is off. */
export function isFlagEnabled(
  flags: Record<string, boolean> | null | undefined,
  key: string,
): boolean {
  return flags?.[key] === true;
}

export function useEvaluatedFeatureFlags() {
  // The endpoint needs a resolved tenant; before the scoped token
  // lands it would only answer tenant.required, so wait for scope
  // (same rule as the plan gate). Identity/scope changes clear the
  // whole query cache in AppProviders, so one business's verdicts
  // never leak into another's screens.
  const hasScope = useHasTenantScope();
  const query = useQuery({
    queryKey: ["feature-flags", "evaluated"],
    queryFn: () => apiRequest<EvaluatedFeatureFlags>("/feature-flags/evaluated"),
    enabled: hasScope,
    // The backend kill switch lands within 30s; presentation follows
    // the same bound instead of refetching on every screen.
    staleTime: 30_000,
    retry: false,
  });
  const flags = query.data?.flags;
  return {
    /** True once the server answered; false while loading or failed. */
    loaded: query.isSuccess,
    /** True when the read failed: verdicts are unknown, still off.
     *  Lets a consumer say "could not be checked" instead of claiming
     *  the feature was turned off. */
    isError: query.isError,
    error: query.error,
    flags,
    isEnabled: (key: string) => isFlagEnabled(flags, key),
    refetch: () => void query.refetch(),
  };
}

/** One flag's presentation verdict. Off until the server says on. */
export function useFeatureFlag(key: string): boolean {
  return useEvaluatedFeatureFlags().isEnabled(key);
}
