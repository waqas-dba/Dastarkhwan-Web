import { useMemo, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "../api/client";
import { qk } from "../api/queryKeys";
import {
  getSessionTenantId,
  getTenantSession,
  subscribeSession,
  type SessionUser,
} from "./session";
import { getSelectedBranchId, subscribeBranch } from "../branch/branchState";
import type { Permission } from "../permissions";

export function useTenantSession(): {
  user: SessionUser | null;
  isSignedIn: boolean;
  accessToken: string | null;
} {
  const session = useSyncExternalStore(subscribeSession, getTenantSession);
  return {
    user: session?.user ?? null,
    isSignedIn: !!session?.accessToken,
    accessToken: session?.accessToken ?? null,
  };
}

/** True only when the in-memory token is scoped to a business (carries the
 *  tenant_id claim). Sign-in/refresh issue UNSCOPED tokens and a brand-new
 *  user has no business at all: tenant-scoped queries fired in either state
 *  answer 400 access.scope_required, so they must wait for this. Re-renders
 *  on session change (bootstrap switchTenant emits), so gated queries start
 *  by themselves once the scope lands. */
export function useHasTenantScope(): boolean {
  const { isSignedIn } = useTenantSession();
  return isSignedIn && !!getSessionTenantId();
}

export interface TenantMembership {
  tenantId: string;
  tenantName?: string;
  isOwner?: boolean;
  isDefault?: boolean;
}

/** The user's businesses (GET /tenants/me). The current tenant is the default
 *  one, else the first — the backend resolves tenant context server-side from
 *  the token; the client never invents a tenant id. */
export function useMyTenants() {
  const { isSignedIn } = useTenantSession();
  return useQuery({
    queryKey: qk.tenantsMe,
    enabled: isSignedIn,
    queryFn: async () => {
      const raw = await apiRequest<unknown>("/tenants/me");
      const list = (Array.isArray(raw) ? raw : ((raw as { items?: unknown[] })?.items ?? [])) as Array<
        Record<string, unknown>
      >;
      // Canonical camelCase contract only (G-11): drift fails loudly in
      // dev instead of degrading to blank UI.
      if (import.meta.env.DEV && list.some((t) => typeof t.tenantId !== "string"))
        console.warn("[contract] /tenants/me item missing tenantId", list);
      return list.map((t) => ({
        tenantId: String(t.tenantId ?? ""),
        tenantName: t.tenantName as string | undefined,
        isOwner: Boolean(t.isOwner),
        isDefault: Boolean(t.isDefault),
      })) as TenantMembership[];
    },
  });
}

export function useCurrentTenant(): TenantMembership | null {
  const { data } = useMyTenants();
  if (!data || data.length === 0) return null;
  // The token's tenant claim is the scope every API call actually runs in;
  // the default tenant is only the fallback for an unscoped token.
  const scopedId = getSessionTenantId();
  return (
    (scopedId ? data.find((t) => t.tenantId === scopedId) : undefined) ??
    data.find((t) => t.isDefault) ??
    data[0] ??
    null
  );
}

/** One branch the person may work in, from GET /access/me. */
export interface BranchAccess {
  branchId: string;
  roles: string[];
  permissions: string[];
}

export interface EffectiveAccess {
  isMember: boolean;
  isOwner: boolean;
  /** Whole-business (tenant-wide) permissions only. */
  permissions: string[];
  roles: string[];
  /** Per-branch permissions for branches the person is assigned to. */
  branches?: BranchAccess[];
}

/** A branch the person is authorized for (GET /access/my-branches — only
 *  authorized branches are returned; accessLevel says whether the access is
 *  whole-business or only this branch). */
export interface MyBranch {
  branchId: string;
  name: string;
  status: string;
  isMain: boolean;
  accessLevel: "tenant" | "branch";
  roles: string[];
  permissions: string[];
}

export function useMyBranches() {
  const tenant = useCurrentTenant();
  const { isSignedIn } = useTenantSession();
  const hasScope = useHasTenantScope();
  return useQuery({
    queryKey: qk.myBranches(tenant?.tenantId ?? null),
    enabled: isSignedIn && hasScope && !!tenant,
    retry: false,
    queryFn: async () => {
      const raw = await apiRequest<unknown>("/access/my-branches");
      const list = (Array.isArray(raw) ? raw : ((raw as { items?: unknown[] })?.items ?? [])) as Array<
        Record<string, unknown>
      >;
      return list
        .filter((b) => typeof b.branchId === "string" && b.branchId)
        .map((b) => ({
          branchId: String(b.branchId),
          name: typeof b.name === "string" && b.name ? b.name : "Branch",
          status: typeof b.status === "string" ? b.status : "",
          isMain: Boolean(b.isMain),
          accessLevel: b.accessLevel === "tenant" ? "tenant" : "branch",
          roles: Array.isArray(b.roles) ? b.roles.map(String) : [],
          permissions: Array.isArray(b.permissions) ? b.permissions.map(String) : [],
        })) as MyBranch[];
    },
  });
}

/** Permission-true check (T-3): the backend grants exactly the union of the
 *  user's role permissions — `isOwner` is a separate flag that grants
 *  nothing server-side. No owner bypass here either. */
export function canAccess(
  access: EffectiveAccess | null | undefined,
  permission: string,
): boolean {
  return !!access && access.permissions.includes(permission);
}

/** Whole-business set ∪ every branch's set: the person holds the
 *  permission somewhere, regardless of the branch currently selected.
 *  For device-level controls (e.g. printer paper size) that belong to
 *  the person, not to the working branch. */
export function canAccessAnyBranch(
  access: EffectiveAccess | null | undefined,
  permission: string,
): boolean {
  if (!access) return false;
  if (access.permissions.includes(permission)) return true;
  return (access.branches ?? []).some((b) => b.permissions.includes(permission));
}

/** Whole-business set ∪ one branch's set (or, with no branch named, the
 *  selected branch's; before a selection exists, the union of the person's
 *  branches so navigation does not flicker empty while the provider picks
 *  the working branch). */
export function effectivePermissions(
  access: EffectiveAccess | null | undefined,
  branchId?: string | null,
): Set<string> {
  const set = new Set(access?.permissions ?? []);
  if (!access) return set;
  const branches =
    branchId === undefined
      ? getSelectedBranchId()
        ? (access.branches ?? []).filter((b) => b.branchId === getSelectedBranchId())
        : (access.branches ?? [])
      : branchId
        ? (access.branches ?? []).filter((b) => b.branchId === branchId)
        : [];
  for (const b of branches) for (const p of b.permissions) set.add(p);
  return set;
}

/** Effective permissions from GET /access/me — navigation and buttons render
 *  from THIS, never from a role-template name. `can` is the effective set for
 *  the branch being worked in (whole-business ∪ selected branch);
 *  `canTenant` is whole-business only (shop settings, plan & bills);
 *  `canInBranch` checks a named branch; `canInAnyBranch` checks every
 *  branch (device-level controls). Route guards are UX only; the
 *  server re-checks every permission on every call. */
export function usePermissions() {
  const tenant = useCurrentTenant();
  const { isSignedIn } = useTenantSession();
  const hasScope = useHasTenantScope();
  const selectedBranchId = useSyncExternalStore(subscribeBranch, getSelectedBranchId);
  const query = useQuery({
    queryKey: qk.accessMe(tenant?.tenantId ?? null),
    // Tenant-scoped like useMyBranches: firing /access/me on the
    // unscoped sign-in/refresh token only answers 400
    // access.scope_required and poisons the query as errored before
    // the TenantShell bootstrap switch lands. Wait for the scope;
    // the session subscription re-renders and the query starts then.
    enabled: isSignedIn && hasScope && !!tenant,
    queryFn: async () => {
      const raw = (await apiRequest<Record<string, unknown>>("/access/me")) ?? {};
      if (import.meta.env.DEV && !Array.isArray(raw.permissions))
        console.warn("[contract] /access/me missing permissions[]", raw);
      const perms = (Array.isArray(raw.permissions) ? raw.permissions : []) as unknown[];
      const roles = (Array.isArray(raw.roles) ? raw.roles : []) as unknown[];
      const rawBranches = (Array.isArray(raw.branches) ? raw.branches : []) as Array<
        Record<string, unknown>
      >;
      return {
        isMember: Boolean(raw.isMember ?? true),
        isOwner: Boolean(raw.isOwner),
        permissions: perms.map(String),
        roles: roles.map(String),
        branches: rawBranches
          .filter((b) => typeof b?.branchId === "string" && b.branchId)
          .map((b) => ({
            branchId: String(b.branchId),
            roles: Array.isArray(b.roles) ? b.roles.map(String) : [],
            permissions: Array.isArray(b.permissions) ? b.permissions.map(String) : [],
          })),
      } as EffectiveAccess;
    },
  });
  const access = query.data;
  const effective = useMemo(
    () => effectivePermissions(access, selectedBranchId ?? undefined),
    [access, selectedBranchId],
  );
  const can = (permission: Permission | string): boolean => effective.has(permission);
  const canTenant = (permission: Permission | string): boolean => canAccess(access, permission);
  const canInBranch = (permission: Permission | string, branchId?: string | null): boolean =>
    effectivePermissions(access, branchId === undefined ? (selectedBranchId ?? undefined) : branchId).has(
      permission,
    );
  const canInAnyBranch = (permission: Permission | string): boolean =>
    canAccessAnyBranch(access, permission);
  const canAny = (permissions: readonly (Permission | string)[]): boolean =>
    permissions.some((p) => effective.has(p));
  const canAll = (permissions: readonly (Permission | string)[]): boolean =>
    permissions.every((p) => effective.has(p));
  return {
    access,
    can,
    canTenant,
    canInBranch,
    canInAnyBranch,
    canAny,
    canAll,
    effectivePermissions: effective,
    selectedBranchId,
    // Access is still unanswered while the bootstrap scope is pending
    // (query disabled, so isLoading alone reads false and pages would
    // render their no-permission state for a person who has access).
    isLoading: query.isLoading || (isSignedIn && !!tenant && !hasScope && !query.data),
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}
