import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MapPin } from "lucide-react";
import { Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/misc";
import {
  useCurrentTenant,
  useMyBranches,
  usePermissions,
  useTenantSession,
  type MyBranch,
} from "@/lib/auth/useSession";
import { shopStatusWords } from "@/lib/shopStatus";
import {
  getSelectedBranchId,
  isClosedBranchStatus,
  persistBranch,
  pickInitialBranch,
  readPersistedBranch,
  setSelectedBranchId,
  subscribeBranch,
  subscribeBranchForbidden,
} from "./branchState";
import { useSyncExternalStore } from "react";

export interface BranchContextValue {
  /** Only branches this person is authorized for. */
  branches: MyBranch[];
  selectedBranch: MyBranch | null;
  selectedBranchId: string | null;
  selectBranch: (branchId: string | null) => void;
  /** Whole-business access (may work across branches / choose "all"). */
  hasTenantWideAccess: boolean;
  /** Access only through branch assignments. */
  isBranchOnly: boolean;
  isLoading: boolean;
  /** my-branches could not be read (older backend / network): the shell
   *  falls back to whole-business permissions and says so where it matters. */
  branchesUnavailable: boolean;
  refetch: () => void;
}

const DEFAULT_VALUE: BranchContextValue = {
  branches: [],
  selectedBranch: null,
  selectedBranchId: null,
  selectBranch: () => undefined,
  hasTenantWideAccess: true,
  isBranchOnly: false,
  isLoading: false,
  branchesUnavailable: false,
  refetch: () => undefined,
};

const BranchContext = createContext<BranchContextValue>(DEFAULT_VALUE);

export function useBranch(): BranchContextValue {
  return useContext(BranchContext);
}

export function BranchProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const tenant = useCurrentTenant();
  const { user } = useTenantSession();
  const { access, refetch: refetchAccess } = usePermissions();
  const myBranches = useMyBranches();
  const selectedBranchId = useSyncExternalStore(subscribeBranch, getSelectedBranchId);
  const tenantId = tenant?.tenantId ?? "";
  const userId = user?.id ?? "";

  // Fallback when the branch endpoint is absent (backend still rolling out):
  // derive branch ids from /access/me so a branch-only person is not locked
  // out; names/status are unknown and labelled honestly as "Your branch".
  const branches: MyBranch[] = useMemo(() => {
    if (myBranches.data) return myBranches.data;
    if (myBranches.isError && access)
      return (access.branches ?? []).map((b) => ({
        branchId: b.branchId,
        name: "Your branch",
        status: "",
        isMain: false,
        accessLevel: "branch" as const,
        roles: b.roles,
        permissions: b.permissions,
      }));
    return [];
  }, [myBranches.data, myBranches.isError, access]);

  const hasTenantWideAccess = useMemo(() => {
    if (branches.some((b) => b.accessLevel === "tenant")) return true;
    // A whole-business job (any tenant permission) is tenant-wide access.
    if ((access?.permissions.length ?? 0) > 0) return true;
    // Endpoint absent and no branch assignments known: legacy behaviour.
    if (myBranches.isError && branches.length === 0) return true;
    return false;
  }, [branches, access, myBranches.isError]);
  const isBranchOnly = !hasTenantWideAccess && branches.length > 0;

  // H3: ONE way to change the working branch — manual pick, initial
  // pick and revoked/closed drop all go through here, so every
  // change invalidates branch-scoped queries exactly like a manual
  // switch (previously the initial pick and the revoked drop set the
  // selection silently and screens kept data fetched for the old /
  // no branch). `persist: false` is the provisional pick from the
  // my-branches ERROR fallback (D-M2): it must not overwrite the
  // person's real persisted pick before real branch data arrives.
  const applyBranch = (branchId: string | null, opts: { persist?: boolean } = {}) => {
    if (opts.persist !== false && tenantId && userId) persistBranch(tenantId, userId, branchId);
    if (getSelectedBranchId() === branchId) return;
    setSelectedBranchId(branchId);
    // Branch-scoped screens must refetch for the new branch; access and
    // business identity do not change with the branch.
    void queryClient.invalidateQueries({
      predicate: (q) => q.queryKey[0] !== "access" && q.queryKey[0] !== "tenants",
    });
  };
  const selectBranch = (branchId: string | null) => applyBranch(branchId);

  // Initial selection per tenant+user: persisted branch if still authorized
  // (stale selections are dropped), else the only branch, else — for a
  // branch-only person — their first branch. Whole-business users with
  // several branches start on "all branches" unless they picked one before.
  // A Closed branch is never picked (R-04): it carries no permissions.
  const initializedFor = useRef<string>("");
  // Branch truth is known on success, or on error once /access/me
  // has answered (the fallback branch list derives from it — before
  // that, an empty list means "not answered yet", not "no branches").
  const branchesKnown = myBranches.isSuccess || (myBranches.isError && !!access);
  useEffect(() => {
    if (!branchesKnown || !tenantId || !userId) return;
    const key = `${tenantId}:${userId}`;
    if (initializedFor.current === key) return;
    // D-M2: an error-fallback pick is provisional — do NOT latch
    // initializedFor and do NOT persist it, so when real branch
    // data arrives the pick is re-made from the person's persisted
    // branch against the real list. Only success latches.
    if (myBranches.isSuccess) initializedFor.current = key;
    const persisted = readPersistedBranch(tenantId, userId);
    const next = pickInitialBranch(branches, persisted, isBranchOnly);
    applyBranch(next, { persist: myBranches.isSuccess });
    // branches/isBranchOnly are read at pick time; the effect
    // re-runs when branch truth first becomes known and again when
    // an error fallback is replaced by real data (isSuccess flip).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchesKnown, myBranches.isSuccess, tenantId, userId]);

  // Revoked/stale/closed selection: once branches are known, a selected
  // branch that is no longer authorized — or has closed — is dropped
  // (branch-only users land on their first remaining open branch instead
  // of a dead screen; with none left the shell shows the closed state).
  useEffect(() => {
    if (!branchesKnown || !selectedBranchId) return;
    const selected = branches.find((b) => b.branchId === selectedBranchId);
    if (selected && !isClosedBranchStatus(selected.status)) return;
    const next = isBranchOnly
      ? (branches.find((b) => !isClosedBranchStatus(b.status))?.branchId ?? null)
      : null;
    // Same applyBranch as a manual switch (invalidation included);
    // provisional (unpersisted) while only the error fallback is
    // known, for the same D-M2 reason as the initial pick.
    applyBranch(next, { persist: myBranches.isSuccess });
    // applyBranch is recreated per render; its inputs are the deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchesKnown, branches, selectedBranchId, isBranchOnly, tenantId, userId, myBranches.isSuccess]);

  // 403 while working in a branch: refresh access + branches (debounced) so
  // a revoked assignment drops the branch instead of erroring forever.
  const lastForbiddenRefresh = useRef(0);
  useEffect(
    () =>
      subscribeBranchForbidden(() => {
        const now = Date.now();
        if (now - lastForbiddenRefresh.current < 5_000) return;
        lastForbiddenRefresh.current = now;
        void refetchAccess();
        void myBranches.refetch();
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const value: BranchContextValue = {
    branches,
    selectedBranch: branches.find((b) => b.branchId === selectedBranchId) ?? null,
    selectedBranchId,
    selectBranch,
    hasTenantWideAccess,
    isBranchOnly,
    isLoading: myBranches.isLoading,
    branchesUnavailable: myBranches.isError,
    refetch: () => void myBranches.refetch(),
  };
  return <BranchContext.Provider value={value}>{children}</BranchContext.Provider>;
}

/** Branch selector for the shell: a picker when there is a choice, a plain
 *  current-branch indicator when there is exactly one, nothing when the
 *  person has no branch (the shell shows the no-branch state instead). */
export function BranchSelector({ compact = false }: { compact?: boolean }) {
  const { branches, selectedBranch, selectedBranchId, selectBranch, hasTenantWideAccess, isLoading } =
    useBranch();
  if (isLoading) return <p className="px-3 py-2 text-sm text-muted">Loading branches…</p>;
  if (branches.length === 0) return null;
  // One branch: plain indicator. Closed branches are not selected (R-04);
  // when every branch is closed the indicator says so instead of offering
  // a picker with nothing pickable.
  const allClosed = branches.every((b) => isClosedBranchStatus(b.status));
  // One status vocabulary (UX-010): hours/plan are not read in the
  // switcher, so an Active branch stays the plain "Open" (no badge,
  // no suffix) and every other state takes the shared words.
  if ((branches.length === 1 && selectedBranch) || allClosed) {
    const shown = selectedBranch ?? branches[0];
    const words = shown ? shopStatusWords({ status: shown.status, subject: "branch" }) : null;
    return (
      <p className="flex min-h-touch items-center gap-2 px-3 text-sm font-medium text-ink" role="status">
        <MapPin className="h-[18px] w-[18px] shrink-0 text-brand" aria-hidden />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {allClosed && branches.length > 1 ? "Your branches" : shown?.name}
        </span>
        {shown?.status && words && words.key !== "open-hours-unknown" ? (
          <Badge tone={words.tone}>{words.label}</Badge>
        ) : null}
      </p>
    );
  }
  const selectedWords = selectedBranch
    ? shopStatusWords({ status: selectedBranch.status, subject: "branch" })
    : null;
  return (
    <div className={compact ? "min-w-0 flex-1" : "px-2 py-1"}>
      <label htmlFor={compact ? "branch-select-mobile" : "branch-select"} className="sr-only">
        Working branch
      </label>
      <Select
        id={compact ? "branch-select-mobile" : "branch-select"}
        aria-label="Working branch"
        value={selectedBranchId ?? ""}
        onChange={(e) => selectBranch(e.target.value || null)}
        className="w-full"
      >
        {hasTenantWideAccess ? <option value="">All branches</option> : null}
        {branches.map((b) => {
          const words = shopStatusWords({ status: b.status, subject: "branch" });
          return (
            <option key={b.branchId} value={b.branchId} disabled={isClosedBranchStatus(b.status)}>
              {b.name}
              {b.isMain ? " (main)" : ""}
              {b.status && words.key !== "open-hours-unknown" ? ` — ${words.label}` : ""}
            </option>
          );
        })}
      </Select>
      {selectedBranch?.status && selectedWords && selectedWords.key !== "open-hours-unknown" ? (
        <p className="px-1 pt-1 text-xs font-medium text-warning" role="note">
          {selectedWords.helper}
        </p>
      ) : null}
    </div>
  );
}
