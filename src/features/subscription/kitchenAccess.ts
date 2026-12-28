import { useQuery } from "@tanstack/react-query";
import { PERM } from "@/lib/permissions";
import { useHasTenantScope, usePermissions } from "@/lib/auth/useSession";
import { subscriptionApi, type KitchenBoardState } from "./api";

/**
 * Kitchen board verdict hook (kitchen.display, owner 2026-12-28).
 * The endpoint is readable without subscription.view, so kitchen-only
 * staff get contextual visibility too. Unknown-safe: while loading,
 * on error, or on an unrecognised state the verdict is undefined and
 * nothing hides — the backend queue refusal is the backstop.
 * Only a known "not_included" hides the board; included, paused
 * (plan paused — data stays viewable, J-06 state 5) and
 * legacy_included (pinned version predates the key) keep it visible.
 */
export function useKitchenBoardAccess(enabled = true, requireKitchenView = true): {
  /** Known verdict, or undefined when unknown (never hides). */
  state: KitchenBoardState | undefined;
  notIncluded: boolean;
  /** Verdict read finished (success or error) — the board waits for
   *  this before polling, so a not-included shop never polls the
   *  queue; on error it proceeds and the backend decides. */
  settled: boolean;
  refetch: () => void;
} {
  const hasScope = useHasTenantScope();
  const { can } = usePermissions();
  const canQuery = enabled && hasScope && (!requireKitchenView || can(PERM.kitchenView));
  const query = useQuery({
    queryKey: ["subscription", "kitchen-board-access"],
    queryFn: subscriptionApi.kitchenBoardAccess,
    // Permission first: no kitchen.view = board hidden absolutely,
    // and no verdict request is fired for people who cannot see it.
    enabled: canQuery,
    retry: false,
    staleTime: 30_000,
  });
  const raw = query.isSuccess ? query.data?.state : undefined;
  const state: KitchenBoardState | undefined =
    raw === "included" || raw === "not_included" || raw === "paused" || raw === "legacy_included"
      ? raw
      : undefined;
  return {
    state,
    notIncluded: state === "not_included",
    settled: !canQuery || query.isSuccess || query.isError,
    refetch: () => void query.refetch(),
  };
}
