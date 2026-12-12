import { apiRequest } from "@/lib/api/client";
import { toPage, type Page } from "@/lib/utils";
import { setUserRolesPayload } from "./model";

export interface MemberDto {
  tenantId: string;
  userId: string;
  /** D-146A: enriched from Identity at the composition layer; null when the
   *  person set no name. Email/mobile identify people with the same name. */
  displayName?: string | null;
  email?: string | null;
  mobile?: string | null;
  isOwner: boolean;
  isDefault: boolean;
  joinedAt: string;
}
export interface RoleDto {
  id: string;
  name: string;
  description?: string | null;
  permissions: string[];
  memberCount: number;
  /** Backend always sends it (IAccessService RoleDto). Required on every
   *  role write: update and set-permissions reject an empty/stale stamp
   *  (access.concurrency_stamp_required / save conflict) — T-1. */
  concurrencyStamp: string;
  /** B8: built-in protected role (tenant Owner) — use this, not the name. */
  isProtected?: boolean;
}
export interface PermissionDto {
  name: string;
  description: string;
}
/** AccessAuditEntryDto / TenantAuditEntryDto: the date field is `occurredAt`
 *  (no Utc suffix) — reading `occurredAtUtc` showed no dates at all (T-7). */
export interface AuditEntryDto {
  id: string;
  action: string;
  actorUserId?: string | null;
  details?: string | null;
  occurredAt: string;
}

/** POST /tenants/{id}/members/lookup — find a signed-up person by email or
 *  mobile before adding them. No invite is sent by this call. */
export interface MemberLookupDto {
  found: boolean;
  userId?: string | null;
  displayName?: string | null;
  emailConfirmed: boolean;
  isAlreadyMember: boolean;
}

/** One person working at a branch (GET /access/branches/{id}/staff). */
export interface BranchStaffDto {
  userId: string;
  displayName?: string | null;
  email?: string | null;
  mobile?: string | null;
  isTenantOwner: boolean;
  roles: { id: string; name: string }[];
}

/** One existing business member a branch manager may give a branch job
 *  (GET /access/branches/{id}/assignable-members). Name only — no contact
 *  details are returned to branch staff. */
export interface AssignableMemberDto {
  userId: string;
  displayName?: string | null;
  isTenantOwner: boolean;
}

export const teamApi = {
  members: (tenantId: string): Promise<Page<MemberDto>> =>
    apiRequest(`/tenants/${tenantId}/members?page=1&pageSize=100`).then(toPage<MemberDto>),
  lookupMember: (tenantId: string, identifier: string) =>
    apiRequest<MemberLookupDto>(`/tenants/${tenantId}/members/lookup`, {
      method: "POST",
      body: { identifier },
    }),
  addMember: (tenantId: string, userId: string, isOwner: boolean) =>
    apiRequest(`/tenants/${tenantId}/members`, { method: "POST", body: { userId, isOwner } }),
  removeMember: (tenantId: string, userId: string) =>
    apiRequest(`/tenants/${tenantId}/members/${userId}`, { method: "DELETE" }),
  setOwner: (tenantId: string, userId: string, isOwner: boolean) =>
    apiRequest(`/tenants/${tenantId}/members/${userId}/owner`, { method: "PUT", body: { isOwner } }),
  tenantAudit: (tenantId: string): Promise<Page<AuditEntryDto>> =>
    apiRequest(`/tenants/${tenantId}/audit?page=1&pageSize=50`).then(toPage<AuditEntryDto>),

  roles: () => apiRequest<RoleDto[]>("/access/roles"),
  role: (id: string) => apiRequest<RoleDto>(`/access/roles/${id}`),
  /** CreateAccessRoleRequest carries Permissions — create in ONE call.
   *  The old create-then-set-permissions flow always failed on the second
   *  call (no stamp) and left an empty role (T-1). */
  createRole: (body: { name: string; description: string | null; permissions: string[] }) =>
    apiRequest<RoleDto>("/access/roles", { method: "POST", body }),
  updateRole: (id: string, body: { name: string; description: string; concurrencyStamp: string }) =>
    apiRequest<RoleDto>(`/access/roles/${id}`, { method: "PUT", body }),
  /** SetAccessRolePermissionsRequest { Permissions, ConcurrencyStamp }.
   *  Callers must thread the stamp from the freshest role read — after an
   *  update that changed anything the stamp has rotated (T-1). */
  setRolePermissions: (id: string, permissions: string[], concurrencyStamp: string) =>
    apiRequest(`/access/roles/${id}/permissions`, {
      method: "PUT",
      body: { permissions, concurrencyStamp },
    }),
  deleteRole: (id: string) => apiRequest(`/access/roles/${id}`, { method: "DELETE" }),
  permissions: () => apiRequest<PermissionDto[]>("/access/permissions"),
  userRoles: (userId: string) => apiRequest<RoleDto[]>(`/access/users/${userId}/roles`),
  setUserRoles: (userId: string, roleIds: string[]) =>
    apiRequest(`/access/users/${userId}/roles`, { method: "PUT", body: setUserRolesPayload(roleIds) }),
  // Branch-scoped access (same role item shape as /access/roles).
  branchRoles: (branchId: string) => apiRequest<RoleDto[]>(`/access/branches/${branchId}/roles`),
  branchStaff: (branchId: string) =>
    apiRequest<BranchStaffDto[]>(`/access/branches/${branchId}/staff`),
  assignableMembers: (branchId: string) =>
    apiRequest<AssignableMemberDto[]>(`/access/branches/${branchId}/assignable-members`),
  branchUserRoles: (branchId: string, userId: string) =>
    apiRequest<RoleDto[]>(`/access/branches/${branchId}/users/${userId}/roles`),
  setBranchUserRoles: (branchId: string, userId: string, roleIds: string[]) =>
    apiRequest(`/access/branches/${branchId}/users/${userId}/roles`, {
      method: "PUT",
      body: setUserRolesPayload(roleIds),
    }),
  accessAudit: (): Promise<Page<AuditEntryDto>> =>
    apiRequest("/access/audit?page=1&pageSize=50").then(toPage<AuditEntryDto>),
};
