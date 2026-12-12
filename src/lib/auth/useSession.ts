import { useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "../api/client";
import { qk } from "../api/queryKeys";
import {
  getSessionTenantId,
  getTenantSession,
  subscribeSession,
  type SessionUser,
} from "./session";

export function useTenantSession(): { user: SessionUser | null; isSignedIn: boolean } {
  const session = useSyncExternalStore(subscribeSession, getTenantSession);
  return { user: session?.user ?? null, isSignedIn: !!session?.accessToken };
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

export interface EffectiveAccess {
  isMember: boolean;
  isOwner: boolean;
  permissions: string[];
  roles: string[];
}

/** Permission-true check (T-3): the backend grants exactly the union of the
 *  user's role permissions — `isOwner` is a separate flag that grants
 *  nothing server-side (AccessService.ResolveAsync). An owner bypass here
 *  showed every screen to an owner whose Owner-role assignment was removed
 *  while every API call 403'd. The Owner template already carries every
 *  tenant permission, so a correctly provisioned owner loses nothing. */
export function canAccess(
  access: EffectiveAccess | null | undefined,
  permission: string,
): boolean {
  return !!access && access.permissions.includes(permission);
}

/** Effective permissions from GET /access/me — navigation and buttons render
 *  from THIS, never from a role-template name. Route guards are UX only; the
 *  server re-checks every permission on every call. */
export function usePermissions() {
  const tenant = useCurrentTenant();
  const { isSignedIn } = useTenantSession();
  const query = useQuery({
    queryKey: qk.accessMe(tenant?.tenantId ?? null),
    enabled: isSignedIn && !!tenant,
    queryFn: async () => {
      const raw = (await apiRequest<Record<string, unknown>>("/access/me")) ?? {};
      if (import.meta.env.DEV && !Array.isArray(raw.permissions))
        console.warn("[contract] /access/me missing permissions[]", raw);
      const perms = (Array.isArray(raw.permissions) ? raw.permissions : []) as unknown[];
      const roles = (Array.isArray(raw.roles) ? raw.roles : []) as unknown[];
      return {
        isMember: Boolean(raw.isMember ?? true),
        isOwner: Boolean(raw.isOwner),
        permissions: perms.map(String),
        roles: roles.map(String),
      } as EffectiveAccess;
    },
  });
  const access = query.data;
  const can = (permission: string): boolean => canAccess(access, permission);
  return { access, can, isLoading: query.isLoading };
}
